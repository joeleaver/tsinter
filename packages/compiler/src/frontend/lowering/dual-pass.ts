/* The dual-member pass (types/dual-members.ts): over the finished function
 * list, before the integrity pass (SEMANTICS.md S156).
 *
 * A dual member `x` keeps a data field and two closure slots, `%get:x` and
 * `%set:x`, each holding its slot's undefined when the value has no such
 * accessor. Every read and write of the field, wherever the lowering made
 * it (a dot access, destructuring, a spread, a default, a compound
 * assignment), goes through one helper per (shape, member):
 *
 *   read:  getter set?  call it.  Otherwise read the field.
 *   write: setter set?  call it.  Getter set?  throw Node's TypeError
 *          (strict code; sloppy code skips the write).  Otherwise write
 *          the field.
 *
 * A test that only asks whether the member is there (`in`, a for-in
 * re-check, `Object.keys`' guards) reads the field too, but Node answers it
 * without calling the getter, so it goes through a third helper (GH #856):
 *
 *   presence: getter or setter set?  the key is there.  Otherwise the
 *          test itself, on the field.
 *
 * The integrity pass then guards the helper's field write like any other,
 * so a frozen value refuses the field write and still runs a setter, as in
 * Node. The helpers read and write the slots themselves (raw), and so do
 * the functions that copy or print a dual shape knowing its layout (width
 * copies, the inspect helpers): those are skipped by name.
 *
 * Keyed reads and writes by a run-time key, and a delete, of a dual
 * member stop by name (SC1090): they reach the field without the
 * dispatch. */
import { unsupportedDiag } from "../../diagnostics/registry/unsupported.js";
import {
  BOOL, STRING, VOID,
  type IrExpr, type IrFunction, type IrRecordShape, type IrStmt, type IrType, type SrcLoc,
} from "../../ir/nodes.js";
import { type IrKeyQuestion, isKeyQuestion, isPlainField } from "../../ir/copied-keys.js";
import { dualMembersOf } from "./dual-shape.js";
import { strictAt } from "./integrity-writes.js";
import type { Lowerer } from "./lowerer.js";
import { childKeys, standingFor } from "./exprs/carried-tests.js";

/** Function-name prefixes whose bodies handle dual members themselves. */
const RAW_PREFIXES = ["%dual.", "%rec.width.", "%util.insp."];

const ref = (localId: string, type: IrType, loc: SrcLoc): IrExpr => ({ kind: "varRef", localId, type, loc });
const isUndef = (operand: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "isUndef", operand, type: BOOL, loc });
const not = (operand: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "unary", op: "!", operand, type: BOOL, loc });

/** The pass's per-run state. */
interface DualCx {
  L: Lowerer;
  /** Dual member names by shape id (empty sets cached too). */
  duals: Map<string, Set<string>>;
  strict: Map<string, boolean>;
  reported: Set<string>;
}

function dualsOf(cx: DualCx, shapeId: string): Set<string> {
  let hit = cx.duals.get(shapeId);
  if (hit === undefined) {
    const shape = cx.L.shapes.get(shapeId);
    hit = shape === undefined ? new Set() : dualMembersOf(shape);
    cx.duals.set(shapeId, hit);
  }
  return hit;
}

function refuse(cx: DualCx, loc: SrcLoc, what: string): void {
  const at = `${loc.file}:${loc.start}`;
  if (cx.reported.has(at)) return;
  cx.reported.add(at);
  cx.L.pushDiag(unsupportedDiag("SC1090", loc, what));
}

/** Interns a helper under `key` (a lifted function named `%dual.<n>`). */
function lift(L: Lowerer, key: string, params: { id: string; type: IrType }[], retT: IrType, loc: SrcLoc, build: () => IrStmt[]): string {
  const hit = L.retagHelpers.get(key);
  if (hit !== undefined) return hit;
  const name = `%dual.${L.retagHelpers.size}`;
  L.retagHelpers.set(key, name);
  L.liftedFns.push({
    name,
    params: params.map((p) => ({ localId: p.id, name: p.id.split(".")[0]!, type: p.type })),
    returnType: retT,
    locals: params.map((p) => ({ id: p.id, name: p.id.split(".")[0]!, type: p.type, mutable: true })),
    body: build(),
    loc,
  });
  return name;
}

function slotOf(shape: IrRecordShape, name: string): IrType & { kind: "func" } {
  const f = shape.fields.find((x) => x.name === name);
  if (f === undefined || f.type.kind !== "func") throw new Error(`lowerer bug: dual slot ${name} missing on ${shape.id}`);
  return f.type as IrType & { kind: "func" };
}

/** `(o) => o.%get:x is set ? o.%get:x() : o.x`. A receiver holding its
 * slot's undefined reads the field itself, which throws Node's TypeError
 * naming `x`. */
function readHelper(cx: DualCx, shapeId: string, field: string, type: IrType, loc: SrcLoc): string {
  const shape = cx.L.shapes.get(shapeId)!;
  const recT: IrType = { kind: "record", shapeId };
  return lift(cx.L, `dual.r:${shapeId}:${field}`, [{ id: "o.0", type: recT }], type, loc, () => {
    const o = ref("o.0", recT, loc);
    const getT = slotOf(shape, `%get:${field}`);
    const getter: IrExpr = { kind: "recordGet", obj: o, shapeId, field: `%get:${field}`, type: getT, loc };
    const data: IrExpr = { kind: "recordGet", obj: o, shapeId, field, type, loc };
    return [
      { kind: "if", cond: isUndef(o, loc), then: [{ kind: "return", value: data, loc }], else_: null, loc },
      {
        kind: "if",
        cond: not(isUndef(getter, loc), loc),
        then: [{ kind: "return", value: { kind: "callValue", callee: getter, args: [], type, loc }, loc }],
        else_: null,
        loc,
      },
      { kind: "return", value: data, loc },
    ];
  });
}

/** `(o, v) => setter set ? setter(v) : getter set ? throw : o.x = v`. */
function writeHelper(cx: DualCx, shapeId: string, field: string, type: IrType, sloppy: boolean, loc: SrcLoc): string {
  const shape = cx.L.shapes.get(shapeId)!;
  const recT: IrType = { kind: "record", shapeId };
  const params = [{ id: "o.0", type: recT }, { id: "v.0", type }];
  return lift(cx.L, `dual.w:${shapeId}:${field}:${sloppy ? "s" : "x"}`, params, VOID, loc, () => {
    const o = ref("o.0", recT, loc);
    const v = ref("v.0", type, loc);
    const setter: IrExpr = { kind: "recordGet", obj: o, shapeId, field: `%set:${field}`, type: slotOf(shape, `%set:${field}`), loc };
    const getter: IrExpr = { kind: "recordGet", obj: o, shapeId, field: `%get:${field}`, type: slotOf(shape, `%get:${field}`), loc };
    const message: IrExpr = { kind: "strLit", value: `Cannot set property ${field} of #<Object> which has only a getter`, type: STRING, loc };
    const refused: IrStmt = sloppy
      ? { kind: "return", value: null, loc }
      : { kind: "throw", value: { kind: "libCall", fn: "error.new", args: [message], type: { kind: "object", className: "%TypeError" }, loc }, loc };
    return [
      {
        kind: "if",
        cond: not(isUndef(setter, loc), loc),
        then: [
          { kind: "exprStmt", expr: { kind: "callValue", callee: setter, args: [v], type: VOID, loc }, loc },
          { kind: "return", value: null, loc },
        ],
        else_: null,
        loc,
      },
      { kind: "if", cond: not(isUndef(getter, loc), loc), then: [refused], else_: null, loc },
      { kind: "recordSet", obj: o, shapeId, field, value: v, loc },
    ];
  });
}

/** The field read under a key-presence test: a test L.markPresence marked,
 * or a question of its key (IrKeyQuestion, over `isUndef(o.x)`). Null for any
 * other node. */
function presenceRead(cx: DualCx, e: IrExpr): (IrExpr & { kind: "recordGet" }) | null {
  let value: IrExpr | undefined;
  if (e.kind === "unionIsTag" && cx.L.presenceTests.has(e)) value = e.value;
  else if (e.kind === "libCall" && isKeyQuestion(e.fn) && e.args[0]?.kind === "isUndef") value = e.args[0].operand;
  return value?.kind === "recordGet" ? value : null;
}

/** `(o) => getter or setter set ? <the key is there> : <test on o.x>`, for
 * the presence test `test` over the field read `read`. The test keeps its
 * mark: resolvePresenceTests still answers it for a required field. */
function presenceHelper(cx: DualCx, test: IrExpr, read: IrExpr & { kind: "recordGet" }): string {
  const { shapeId, field, loc } = read;
  const shape = cx.L.shapes.get(shapeId)!;
  const recT: IrType = { kind: "record", shapeId };
  const absence = test.kind === "libCall";
  return lift(cx.L, `dual.${test.kind === "libCall" ? test.fn : "p"}:${shapeId}:${field}`, [{ id: "o.0", type: recT }], BOOL, loc, () => {
    const o = ref("o.0", recT, loc);
    const isSet = (slot: string): IrExpr =>
      not(isUndef({ kind: "recordGet", obj: o, shapeId, field: slot, type: slotOf(shape, slot), loc }, loc), loc);
    const data: IrExpr = { ...read, obj: o };
    const onField: IrExpr = test.kind === "unionIsTag"
      ? cx.L.markPresence({ ...test, value: data }, shapeId, field)
      : { ...(test as IrExpr & { kind: "libCall" }), args: [isUndef(data, loc)] };
    return [
      {
        kind: "if",
        cond: { kind: "logical", op: "||", left: isSet(`%get:${field}`), right: isSet(`%set:${field}`), type: BOOL, loc },
        then: [{ kind: "return", value: { kind: "boolLit", value: !absence, type: BOOL, loc }, loc }],
        else_: null,
        loc,
      },
      { kind: "return", value: onField, loc },
    ];
  });
}

/** The replacement for an expression node, or null to keep it. */
function rewriteExpr(cx: DualCx, r: Record<string, unknown>): IrExpr | null {
  switch (r["kind"]) {
    case "unionIsTag":
    case "libCall": {
      const e = r as unknown as IrExpr;
      const read = presenceRead(cx, e);
      if (read === null || !dualsOf(cx, read.shapeId).has(read.field)) return null;
      return { kind: "call", callee: presenceHelper(cx, e, read), args: [read.obj], type: BOOL, loc: e.loc };
    }
    case "recordGet": {
      const e = r as unknown as IrExpr & { kind: "recordGet" };
      if (!dualsOf(cx, e.shapeId).has(e.field)) return null;
      // A copy of the key hands its question on with the call.
      const { shapeId } = e;
      const ask = (fn: IrKeyQuestion): string => presenceHelper(cx, { kind: "libCall", fn, args: [isUndef(e, e.loc)], type: BOOL, loc: e.loc }, e);
      const asks = e.spreadCopy !== true || !isPlainField(e.type) ? {} : { copiesKey: { shapeId, asks: { "undef.fieldMark": ask("undef.fieldMark"), "undef.fieldUnlisted": ask("undef.fieldUnlisted") } } };
      return { kind: "call", callee: readHelper(cx, shapeId, e.field, e.type, e.loc), args: [e.obj], type: e.type, ...asks, loc: e.loc };
    }
    case "recordKeyGet": {
      const e = r as unknown as IrExpr & { kind: "recordKeyGet" };
      if (e.obj.type.kind !== "record" || e.overflowOnly === true || dualsOf(cx, e.obj.type.shapeId).size === 0) return null;
      refuse(cx, e.loc, "a keyed read of a record whose members a get accessor may satisfy (the read would skip the getter — read the member by name)");
      return null;
    }
    case "unionDisc":
    case "unionKeyGet": {
      const e = r as unknown as IrExpr & { kind: "unionDisc" | "unionKeyGet"; unionId: string };
      const field = e.kind === "unionDisc" ? (e as { field: string }).field : null;
      const arms = cx.L.unions.get(e.unionId)?.arms ?? [];
      const hit = arms.some((a) => a.kind === "record" && (field === null ? dualsOf(cx, a.shapeId).size > 0 : dualsOf(cx, a.shapeId).has(field)));
      if (hit) refuse(cx, e.loc, "a read through a union whose record arm's member a get accessor may satisfy (narrow to the arm first)");
      return null;
    }
    default:
      return null;
  }
}

/** The replacement statements for a statement node, or null to keep it. */
function rewriteStmt(cx: DualCx, r: Record<string, unknown>): IrStmt[] | null {
  switch (r["kind"]) {
    case "recordSet": {
      const s = r as unknown as IrStmt & { kind: "recordSet" };
      if (!dualsOf(cx, s.shapeId).has(s.field)) return null;
      if ((s as { delete?: true }).delete === true) {
        refuse(cx, s.loc, `a delete of '${s.field}', which a get/set accessor may satisfy`);
        return null;
      }
      const sloppy = !strictAt(cx.L, s.loc, cx.strict);
      const callee = writeHelper(cx, s.shapeId, s.field, s.value.type, sloppy, s.loc);
      return [{ kind: "exprStmt", expr: { kind: "call", callee, args: [s.obj, s.value], type: VOID, loc: s.loc }, loc: s.loc }];
    }
    case "recordKeySet":
    case "recordKeyDelete": {
      const s = r as unknown as { obj: IrExpr; loc: SrcLoc; overflowOnly?: true };
      if (s.obj.type.kind !== "record" || s.overflowOnly === true || dualsOf(cx, s.obj.type.shapeId).size === 0) return null;
      refuse(cx, s.loc, "a keyed write of a record whose members a get/set accessor may satisfy (write the member by name)");
      return null;
    }
    default:
      return null;
  }
}

/** Applies the pass to `functions`; the helpers it lifts land in
 * `L.liftedFns` (the caller appends them). */
export function dualMemberPass(L: Lowerer, functions: IrFunction[], anyDual: boolean): void {
  if (!anyDual) return;
  const cx: DualCx = { L, duals: new Map(), strict: new Map(), reported: new Set() };
  const visit = (node: unknown): void => {
    if (node === null || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        const el = node[i] as unknown;
        if (el !== null && typeof el === "object" && "kind" in el) {
          const stmts = rewriteStmt(cx, el as Record<string, unknown>);
          if (stmts !== null) {
            node.splice(i, 1, ...stmts);
            for (const s of stmts) visit(s);
            i += stmts.length - 1;
            continue;
          }
          const rep = rewriteExpr(cx, el as Record<string, unknown>);
          if (rep !== null) node[i] = standingFor(el, rep);
        }
        visit(node[i]);
      }
      return;
    }
    const r = node as Record<string, unknown>;
    for (const key of childKeys(r)) {
      if (key === "type" || key === "loc") continue;
      const child = r[key];
      if (child !== null && typeof child === "object" && !Array.isArray(child) && "kind" in child) {
        const stmts = rewriteStmt(cx, child as Record<string, unknown>);
        if (stmts !== null) r[key] = stmts.length === 1 ? stmts[0] : { kind: "block", body: stmts, loc: (child as unknown as { loc: SrcLoc }).loc };
        else {
          const rep = rewriteExpr(cx, child as Record<string, unknown>);
          if (rep !== null) r[key] = standingFor(child, rep);
        }
      }
      visit(r[key]);
    }
  };
  for (const fn of functions) {
    if (RAW_PREFIXES.some((p) => fn.name.startsWith(p))) continue;
    visit(fn.body);
  }
}

