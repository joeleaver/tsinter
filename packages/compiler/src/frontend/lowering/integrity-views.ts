/* SEMANTICS.md S156: a typed value's integrity level, seen and raised
 * through its live VIEW (island-views/view-factory.ts viewFactory, class-views.ts
 * classViewFactory) in dynamic code.
 *
 * `Object.isFrozen`, `isSealed` and `isExtensible` of a dynamic value lower
 * to `om.isIntegrity`, `Object.freeze`, `seal` and `preventExtensions` to
 * `om.integrity`, and `delete` to `om.delete` (objmodel/operators.ts). None of
 * them knows a typed value's level: a view reads as a snapshot, which
 * would answer as a fresh extensible object. So the view of a type whose
 * level dynamic code can meet carries an integrity accessor (`jsView.integ`,
 * the view's VIEW_F4 slot), `integ(q, k)`:
 *
 *   q 0, 1, 2   isExtensible, isSealed, isFrozen (om.isIntegrity's own
 *               numbering): 1 or 0, by lower-integrity.ts compositeQuery's
 *               formulas over the level and the value's presence;
 *   q 3, 4, 5   preventExtensions, seal, freeze: raises the level to
 *               max(level, q - 2) (a `typedIntegrity`), answers 0;
 *   q 6, 7      `delete` of key k in strict (6) or sloppy (7) code: a
 *               present property of a sealed or frozen value refuses (Node's
 *               TypeError in strict code; 1 in sloppy code, the delete's
 *               false); 2 when k is no own property (the delete's true);
 *               0 otherwise (om.delete keeps its stop for a view).
 *
 * A write through the view already meets the level: its set accessor
 * lowers to the typed writes the integrity pass guards (integrity-writes.ts).
 *
 * Which views carry one, and what makes a type's level live, is the
 * integrity pass's (integrity-crossing.ts): only a program that asks a
 * dynamic value's integrity or raises it gets any, so every other module
 * is unchanged. */
import {
  BOOL, F64, JSVAL, STRING,
  type IrExpr, type IrFunction, type IrStmt, type IrType, type SrcLoc,
} from "../../ir/nodes.js";
import { isPropField, levelOf, presenceHelper, writeHelper } from "./integrity-helpers.js";
import { arrayPresenceHelper } from "./integrity-arrays.js";
import { addMessage, deleteMessage, str } from "./integrity-messages.js";
import type { PresenceTable } from "./integrity-presence.js";
import type { Lowerer } from "./lowerer.js";

type JsView = IrExpr & { kind: "jsView" };

/** Which integrity operations dynamic code runs anywhere in the program. */
export interface DynIntegrityUse {
  /** An `om.isIntegrity` (Object.isFrozen, isSealed, isExtensible). */
  asks: boolean;
  /** An `om.integrity` (Object.freeze, seal, preventExtensions). */
  raises: boolean;
}

/** One view factory: its static type and its jsView node. */
export interface ViewSite {
  name: string;
  t: IrType;
  view: JsView;
  /** A template strings array's FROZEN view (writes all throw). */
  frozenView: boolean;
  loc: SrcLoc;
}

const num = (value: number, loc: SrcLoc): IrExpr => ({ kind: "numLit", value, type: F64, loc });
const ref = (localId: string, type: IrType, loc: SrcLoc): IrExpr => ({ kind: "varRef", localId, type, loc });
const cmp = (op: "===" | "!==" | ">=" | "<", left: IrExpr, right: IrExpr | number, loc: SrcLoc): IrExpr =>
  ({ kind: "bin", op, left, right: typeof right === "number" ? num(right, loc) : right, type: BOOL, loc });
const and = (...parts: IrExpr[]): IrExpr => parts.reduce((left, right) => ({ kind: "logical", op: "&&", left, right, type: BOOL, loc: left.loc }));
const or = (...parts: IrExpr[]): IrExpr => parts.reduce((left, right) => ({ kind: "logical", op: "||", left, right, type: BOOL, loc: left.loc }));
const not = (e: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "unary", op: "!", operand: e, type: BOOL, loc });
const ret = (value: IrExpr, loc: SrcLoc): IrStmt => ({ kind: "return", value, loc });
const ifThen = (cond: IrExpr, then: IrStmt[], loc: SrcLoc): IrStmt => ({ kind: "if", cond, then, else_: null, loc });
const strIs = (k: IrExpr, s: string, loc: SrcLoc): IrExpr => ({ kind: "strEq", negated: false, left: k, right: str(s, loc), type: BOOL, loc });
/** 1 when `cond` holds, else 0. */
const asNum = (cond: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "ternary", cond, then: num(1, loc), else_: num(0, loc), type: F64, loc });

/** Scans the program for dynamic integrity operations. */
export function dynIntegrityUse(functions: IrFunction[]): DynIntegrityUse {
  const use: DynIntegrityUse = { asks: false, raises: false };
  const visit = (n: unknown): void => {
    if ((use.asks && use.raises) || n === null || typeof n !== "object") return;
    if (Array.isArray(n)) {
      for (const x of n) visit(x);
      return;
    }
    const r = n as Record<string, unknown>;
    if (r["kind"] === "libCall" && r["fn"] === "om.isIntegrity") use.asks = true;
    if (r["kind"] === "libCall" && r["fn"] === "om.integrity") use.raises = true;
    for (const k of Object.keys(r)) if (k !== "type" && k !== "loc") visit(r[k]);
  };
  for (const f of functions) visit(f.body);
  return use;
}

/** The view factory `fn`'s jsView node (its last statement's value). */
function jsViewOf(fn: IrFunction): JsView | null {
  const last = fn.body[fn.body.length - 1];
  if (last?.kind !== "return" || last.value === null || last.value.kind !== "jsView") return null;
  return last.value;
}

/** Every view factory of the program: records, tuples, arrays and class
 * instances. */
export function viewSites(L: Lowerer, functions: IrFunction[]): ViewSite[] {
  const byName = new Map(functions.map((f) => [f.name, f]));
  const out: ViewSite[] = [];
  for (const [key, name] of L.jsinHelpers) {
    const frozenView = key.startsWith("viewfrozen:");
    if (!frozenView && !key.startsWith("view:") && !key.startsWith("cview:")) continue;
    const fn = byName.get(name);
    const t = fn?.params[0]?.type;
    if (fn === undefined || t === undefined || (t.kind !== "array" && t.kind !== "record" && t.kind !== "object")) continue;
    const view = jsViewOf(fn);
    if (view === null || view.integ !== undefined) continue;
    out.push({ name, t, view, frozenView, loc: fn.loc });
  }
  return out;
}

/** The answer to query q (0, 1, 2) of `x`, whose level is in `lv`;
 * `presence` is lower-integrity.ts's p (0 none, 1 accessors only, 2 a
 * data property), run only where the level alone does not answer. */
function queryStmts(q: IrExpr, lv: IrExpr, presence: () => IrExpr, loc: SrcLoc): IrStmt[] {
  const sealed = or(cmp(">=", lv, 2, loc), and(cmp("===", lv, 1, loc), cmp("===", presence(), 0, loc)));
  const frozen = or(cmp("===", lv, 3, loc), and(cmp("===", lv, 2, loc), cmp("<", presence(), 2, loc)), and(cmp("===", lv, 1, loc), cmp("===", presence(), 0, loc)));
  return [
    ifThen(cmp("===", q, 0, loc), [ret(asNum(cmp("===", lv, 0, loc), loc), loc)], loc),
    ifThen(cmp("===", q, 1, loc), [ret(asNum(sealed, loc), loc)], loc),
    ret(asNum(frozen, loc), loc),
  ];
}

/** A delete the `%ti` write helper `helper(sloppy)` decides: sloppy code
 * (q 7) answers 1 when it refuses; strict code throws there. Otherwise
 * the delete stays om.delete's (0). */
function helperDelete(q: IrExpr, helper: (sloppy: boolean) => IrExpr, loc: SrcLoc): IrStmt[] {
  return [
    ifThen(cmp("===", q, 7, loc), [ifThen(not(helper(true), loc), [ret(num(1, loc), loc)], loc), ret(num(0, loc), loc)], loc),
    { kind: "exprStmt", expr: helper(false), loc },
    ret(num(0, loc), loc),
  ];
}

/** The delete check (q 6, 7) of a record or tuple shape. */
function recordDelete(L: Lowerer, x: IrExpr, t: IrType & { kind: "record" }, q: IrExpr, k: IrExpr, presence: PresenceTable, loc: SrcLoc): IrStmt[] {
  const shape = L.shapes.get(t.shapeId)!;
  const call = (field: string | null) => (sloppy: boolean): IrExpr =>
    ({ kind: "call", callee: writeHelper(L, { type: t, field, op: "delete", sloppy }, presence, loc), args: field === null ? [x, k] : [x], type: BOOL, loc });
  // An index signature's keyed helper decides every key.
  if (shape.indexValue !== undefined) return helperDelete(q, call(null), loc);
  const out: IrStmt[] = [];
  for (const f of shape.fields) {
    if (!isPropField(f.name, f.internal)) continue;
    out.push(ifThen(strIs(k, f.name, loc), helperDelete(q, call(f.name), loc), loc));
  }
  // A tuple's length is an array's: never deletable, om.delete's to say.
  if (shape.tuple === true) out.push(ifThen(strIs(k, "length", loc), [ret(num(0, loc), loc)], loc));
  out.push(ret(num(2, loc), loc));
  return out;
}

/** The delete check (q 6, 7) of a class instance: its public fields, each
 * a property once defined (integrity-presence.ts); a method or anything
 * else is no own property. */
function classDelete(L: Lowerer, x: IrExpr, t: IrType & { kind: "object" }, q: IrExpr, k: IrExpr, presence: PresenceTable, loc: SrcLoc): IrStmt[] {
  const info = L.classes.get(t.className);
  if (info === undefined) throw new Error(`lowerer bug: integrity view of unknown class ${t.className}`);
  const out: IrStmt[] = [];
  for (const field of info.fields.keys()) {
    if (!isPropField(field)) continue;
    const p = presence.presenceOf(t.className, field);
    const call = (sloppy: boolean): IrExpr => ({
      kind: "call",
      callee: writeHelper(L, { type: t, field, op: "delete", sloppy, ...(p !== null ? { presence: p } : {}) }, presence, loc),
      args: [x],
      type: BOOL,
      loc,
    });
    out.push(ifThen(strIs(k, field, loc), helperDelete(q, call, loc), loc));
  }
  out.push(ret(num(2, loc), loc));
  return out;
}

/** The delete check (q 6, 7) of an array: an index inside the length is a
 * data property (a sealed or frozen array refuses it), any other index or
 * key none; `length` stays om.delete's. */
function arrayDelete(L: Lowerer, x: IrExpr, t: IrType & { kind: "array" }, q: IrExpr, k: IrExpr, loc: SrcLoc): IrStmt[] {
  const n = ref("n.0", F64, loc);
  const len: IrExpr = { kind: "arrIntrinsic", method: "length", receiver: x, args: [], type: F64, loc };
  const canonical = and(
    { kind: "strEq", negated: false, left: { kind: "toString", operand: n, type: STRING, loc }, right: k, type: BOOL, loc },
    cmp(">=", n, 0, loc),
    cmp("===", { kind: "bin", op: "%", left: n, right: num(1, loc), type: F64, loc }, 0, loc),
  );
  const refuse: IrStmt[] = [
    // The presence helper stops by name where a hole could be the answer.
    { kind: "exprStmt", expr: { kind: "call", callee: arrayPresenceHelper(L, t, loc), args: [x], type: F64, loc }, loc },
    ifThen(cmp("===", q, 7, loc), [ret(num(1, loc), loc)], loc),
    {
      kind: "throw",
      value: { kind: "libCall", fn: "error.new", args: [deleteMessage(k, str("[object Array]", loc), loc)], type: { kind: "object", className: "%TypeError" }, loc },
      loc,
    },
  ];
  return [
    ifThen(strIs(k, "length", loc), [ret(num(0, loc), loc)], loc),
    { kind: "varDecl", localId: "n.0", init: { kind: "libCall", fn: "num.parseFloat", args: [k], type: F64, loc }, loc },
    ifThen(and(canonical, cmp("<", n, len, loc)), [ifThen(cmp(">=", levelOf(x, loc), 2, loc), refuse, loc), ret(num(0, loc), loc)], loc),
    ret(num(2, loc), loc),
  ];
}

/** What addIntegrityViews needs of the integrity pass. */
export interface IntegrityViewCx {
  use: DynIntegrityUse;
  /** Does `t` carry a level that dynamic code can meet? */
  leveled: (t: IrType) => boolean;
  presence: PresenceTable;
}

/** Gives every view of a leveled type its integrity accessor. The
 * accessors land in `L.liftedFns`. */
export function addIntegrityViews(L: Lowerer, sites: readonly ViewSite[], cx: IntegrityViewCx): void {
  if (!cx.use.asks && !cx.use.raises) return;
  for (const site of sites) {
    const t = site.t;
    if (!site.frozenView && !cx.leveled(t)) continue;
    const loc = site.loc;
    const x = ref("x.0", t, loc);
    const q = ref("q.0", F64, loc);
    const k = ref("k.0", STRING, loc);
    const lv = ref("lv.0", F64, loc);
    const body: IrStmt[] = [];
    if (site.frozenView) {
      // A template strings array is frozen from its creation: nothing to
      // raise, and its deletes stay om.delete's.
      body.push(
        ifThen(cmp(">=", q, 3, loc), [ret(num(0, loc), loc)], loc),
        ret(asNum(cmp("!==", q, 0, loc), loc), loc),
      );
    } else {
      const del = t.kind === "record"
        ? recordDelete(L, x, t, q, k, cx.presence, loc)
        : t.kind === "object"
          ? classDelete(L, x, t, q, k, cx.presence, loc)
          : arrayDelete(L, x, t as IrType & { kind: "array" }, q, k, loc);
      body.push(ifThen(cmp(">=", q, 6, loc), del, loc));
      if (cx.use.raises) {
        for (const level of [0, 1, 2] as const) {
          body.push(ifThen(cmp("===", q, 3 + level, loc), [
            { kind: "exprStmt", expr: { kind: "typedIntegrity", value: x, level, type: t, loc }, loc },
            ret(num(0, loc), loc),
          ], loc));
        }
      }
      const presence = (): IrExpr => t.kind === "object"
        ? { kind: "ternary", cond: { kind: "typedLevel", value: x, anyDefined: true, type: BOOL, loc }, then: num(2, loc), else_: num(0, loc), type: F64, loc }
        : t.kind === "record"
          ? { kind: "call", callee: presenceHelper(L, t.shapeId, loc), args: [x], type: F64, loc }
          : { kind: "call", callee: arrayPresenceHelper(L, t as IrType & { kind: "array" }, loc), args: [x], type: F64, loc };
      body.push({ kind: "varDecl", localId: "lv.0", init: levelOf(x, loc), loc }, ...queryStmts(q, lv, presence, loc));
    }
    const fnName = `${site.name}.integ`;
    L.liftedFns.push({
      name: fnName,
      params: [{ localId: "q.0", name: "q", type: F64 }, { localId: "k.0", name: "k", type: STRING }],
      returnType: F64,
      captures: [{ localId: "x.0", name: "x", type: t }],
      locals: [
        { id: "x.0", name: "x", type: t, mutable: false, boxed: true },
        { id: "q.0", name: "q", type: F64, mutable: true },
        { id: "k.0", name: "k", type: STRING, mutable: true },
        { id: "lv.0", name: "lv", type: F64, mutable: true },
        { id: "n.0", name: "n", type: F64, mutable: true },
      ],
      body,
      loc,
    });
    const fnT: IrType = { kind: "func", params: [F64, STRING], ret: F64 };
    site.view.integ = { kind: "jsMarshal", value: { kind: "closure", fnName, captures: ["x.0"], type: fnT, loc }, type: JSVAL, loc };
  }
}

/** The view's own accessor `i` (0 keys/len, 1 get, 2 set, ...). */
function accessorOf(view: JsView, i: number, byName: ReadonlyMap<string, IrFunction>): IrFunction | null {
  const f = view.fns[i];
  if (f?.kind !== "jsMarshal" || f.value.kind !== "closure") return null;
  return byName.get(f.value.fnName) ?? null;
}

/** A dynamic write of a key a record or class instance's view does not
 * have stops by name (S115: its shape is fixed), but on a non-extensible,
 * sealed or frozen value Node's answer does not depend on the shape: the
 * add is refused (TypeError in strict code, ignored in sloppy code). The
 * view's set accessor answers that before its stop. `sloppy` is the
 * crossing site's mode, as for the set accessor's other writes. */
export function guardViewAdds(L: Lowerer, sites: readonly ViewSite[], functions: IrFunction[], leveled: (t: IrType) => boolean, sloppy: (loc: SrcLoc) => boolean): void {
  const byName = new Map(functions.map((f) => [f.name, f]));
  for (const site of sites) {
    const t = site.t;
    if (site.frozenView || (t.kind !== "record" && t.kind !== "object") || !leveled(t)) continue;
    const set = accessorOf(site.view, 2, byName);
    const last = set?.body[set.body.length - 1];
    // A record's or instance's set(k, v) (a tuple's is set(i, v)).
    if (set === null || last?.kind !== "runtimeFence" || set.params[0]?.localId !== "k.0") continue;
    const loc = last.loc;
    const refuse: IrStmt = sloppy(site.loc)
      ? { kind: "return", value: null, loc }
      : {
        kind: "throw",
        value: { kind: "libCall", fn: "error.new", args: [addMessage(ref("k.0", STRING, loc), loc)], type: { kind: "object", className: "%TypeError" }, loc },
        loc,
      };
    set.body.splice(set.body.length - 1, 0, ifThen(cmp(">=", levelOf(ref("x.0", t, loc), loc), 1, loc), [refuse], loc));
  }
}
