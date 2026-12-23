/* What a `throw` stores (GH #683): the thrown value itself, whatever reads
 * it later.
 *
 * The exception cell — and the rejection payload an async function's throw
 * becomes — keeps a number, a string, a boolean, an Error and a dynamic
 * value by their own kinds. Any other typed value (a record, array,
 * closure, class instance, Map, ...) is stored as it is, at no cost, and
 * the throw names its LIFTER: an interned function that makes the value's
 * dynamic form, run only when something reads the caught value
 * dynamically (the backend's thrown-lift helper), and built only in a
 * program that can (finishThrownLifts). The form is what an
 * `any` binding of the value holds — the live view of typed storage
 * (SEMANTICS.md S115), a boxed function — so identity, writes and keys are
 * the thrown object's own at every catch. A value with no dynamic form (a
 * Map, an EventEmitter) lifts to an OPAQUE view: its kind, truthiness and
 * identity answer as Node's, and any read inside it stops by name
 * (SEMANTICS.md S022). Throwing never stops a program by itself. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { dynUndefinedExpr } from "../binding-types.js";
import { BOOL, DYN, JSVAL, STRING, VOID, type IrExpr, type IrFunction, type IrStmt, type IrType, type SrcLoc, isUnitType, typeKey } from "../../../ir/nodes.js";
import { unitEffects } from "../unit-values.js";
import { readVoid } from "../thenables/void-narrow.js";
import { liftersLive } from "../../../ir/thrown-lift.js";
import { unseenThrows } from "../../../ir/thrown-unseen.js";
import { locOf } from "../../program.js";
import { mayHoldSlotUndef } from "../exprs/undef-values.js";

/** Does the cell keep a value of type `t` by its own kind (no lifter)? */
function keptByKind(L: Lowerer, t: IrType): boolean {
  if (t.kind === "f64" || t.kind === "bool" || t.kind === "string" || t.kind === "dyn" || t.kind === "jsval") return true;
  if (isUnitType(t)) return true;
  // an Error of any class keeps its own class in the cell
  return t.kind === "object" && L.errorHierarchyClassOf(t.className);
}

/** The lifter of a thrown `t` — `%thrown.lift.<n>(x: t): jsval`, the
 * value's dynamic form — by name, or null when the cell keeps `t` by its
 * own kind (or the module shares nothing with dynamic code). Its body is
 * built by finishThrownLifts, and only for a program that can read a
 * caught value dynamically: elsewhere no view of `t` is made at all, so
 * a program that throws one costs what it did before lifting. */
export function thrownLift(L: Lowerer, t: IrType, loc: SrcLoc): string | null {
  if (!L.sharedDynamic || L.engine || keptByKind(L, t)) return null;
  const key = `thrownLift:${typeKey(t)}`;
  const hit = L.jsinHelpers.get(key);
  if (hit !== undefined) return hit;
  const name = `%thrown.lift.${L.jsinHelpers.size}`;
  L.jsinHelpers.set(key, name);
  L.thrownLifters.set(name, { t, loc, built: false });
  return name;
}

/** Builds lifter `name`'s body (once). */
function buildThrownLift(L: Lowerer, name: string): void {
  const lifter = L.thrownLifters.get(name)!;
  if (lifter.built) return;
  lifter.built = true;
  const { t, loc } = lifter;
  const x: IrExpr = { kind: "varRef", localId: "x.0", type: t, loc };
  const lifted = L.coerceToExpected(x, JSVAL);
  const value = lifted.type.kind === "jsval" ? lifted : opaqueView(L, x, loc);
  L.liftedFns.push({
    name,
    params: [{ localId: "x.0", name: "x", type: t }],
    returnType: JSVAL,
    locals: [{ id: "x.0", name: "x", type: t, mutable: false }],
    body: [{ kind: "return", value, loc }],
    loc,
  });
}

/** Once every function is lowered: a program that can read a caught value
 * dynamically (ir/thrown-lift.ts) gets the lifter bodies its throws need;
 * any other drops the throws' lifter names, as nothing can run one. A
 * throw whose every catcher drops the value (ir/thrown-unseen.ts) drops
 * its name either way, so what one throw costs and exposes (a lifter is
 * its type's escape to the width-copy pass) is decided by its own
 * catchers, not by a dynamic read of some other caught value. */
export function finishThrownLifts(L: Lowerer, functions: readonly IrFunction[]): void {
  if (L.thrownLifters.size === 0) return;
  const all = [...functions, ...L.implicitFns, ...L.liftedFns];
  const unbuilt = (use: { lift?: string }): boolean => use.lift !== undefined && !L.thrownLifters.get(use.lift)!.built;
  if (!liftersLive(all)) {
    for (const use of L.thrownLiftUses) if (unbuilt(use)) delete use.lift;
    return;
  }
  // (A class's members are called by dispatch and by the runtime too.)
  const members = [...L.classes.keys()].map((c) => `%${c}.`);
  const unseen = unseenThrows(all, (name) => L.externalFns.has(name) || members.some((m) => name.startsWith(m)));
  const named = new Set<string>();
  for (const use of L.thrownLiftUses) {
    if (unseen.has(use) && unbuilt(use)) {
      delete use.lift;
      continue;
    }
    // A function's dynamic form carries its name and length, which only
    // the thrown expression shows (the box's facts, lowererb/presence.ts):
    // it is boxed at the throw, as an `any` binding of it would be.
    const key = use.kind === "throw" ? "value" : "arg";
    const value = (use as unknown as Record<string, IrExpr>)[key]!;
    if (value.type.kind === "func") {
      const boxed = L.coerceToExpected(value, DYN);
      if (boxed.type.kind === "dyn") {
        (use as unknown as Record<string, IrExpr>)[key] = boxed;
        delete use.lift;
        continue;
      }
    }
    named.add(use.lift!);
  }
  for (const name of named) buildThrownLift(L, name);
}

/** Notes a throw (or `.throw()`) node naming a lifter. */
export function noteThrownLift<N extends { kind: string; lift?: string }>(L: Lowerer, node: N): N {
  if (node.lift !== undefined) L.thrownLiftUses.push(node);
  return node;
}

/** The names a Map's and a Set's prototype chain answers (Node's own
 * names of Map.prototype / Set.prototype, and of Object.prototype): what
 * an opaque view of one cannot read. Checked against Node by
 * wasm-gh155-throw-unit.test.ts. */
const OBJECT_MEMBERS = ["constructor", "__proto__", "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__",
  "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "toLocaleString", "toString", "valueOf"];
export const MAP_MEMBERS: readonly string[] = [...OBJECT_MEMBERS, "get", "set", "has", "delete", "clear", "entries", "forEach", "keys", "size", "values",
  "getOrInsert", "getOrInsertComputed"];
export const SET_MEMBERS: readonly string[] = [...OBJECT_MEMBERS, "has", "add", "delete", "difference", "clear", "entries", "forEach", "intersection",
  "isSubsetOf", "isSupersetOf", "isDisjointFrom", "size", "symmetricDifference", "union", "values", "keys"];
/** A generator's, a sync one's, which has the Iterator helpers too. */
export const GENERATOR_MEMBERS: readonly string[] = [...OBJECT_MEMBERS, "next", "return", "throw",
  "drop", "every", "filter", "find", "flatMap", "forEach", "map", "reduce", "some", "take", "toArray"];

/** The opaque view of `x`, a thrown value with no dynamic form: a record
 * view (so `typeof`, truthiness, `===` and a class test answer by the
 * value's identity, S115) whose every accessor stops by name — listing
 * its keys, reading, writing or testing a member, printing it, converting
 * it to JSON. A `() => void` function's kept result (`from` "returned",
 * thenables/void-kept.ts) with no dynamic form is seen the same way, and
 * thenables/number-of-object.ts later gives its view the function that
 * converts it to a library method's number. */
export function opaqueView(L: Lowerer, x: IrExpr, loc: SrcLoc, from: "thrown" | "returned" = "thrown"): IrExpr {
  const t = x.type;
  const label = L.fmt(t);
  const message = from === "thrown"
    ? `reading a caught value that has no dynamic form (a thrown '${label}') is not supported yet (SEMANTICS.md S022)`
    : `reading a '() => void' function's result that has no dynamic form (a returned '${label}') is not supported yet (SEMANTICS.md S083)`;
  const undef: IrExpr = { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc };
  const fence: IrStmt = { kind: "runtimeFence", code: "SC1090", message, loc } as IrStmt;
  const ret = (value: IrExpr | null): IrStmt => ({ kind: "return", value, loc });
  const bool = (b: boolean): IrExpr => ({ kind: "jsMarshal", value: { kind: "boolLit", value: b, type: BOOL, loc }, type: JSVAL, loc });
  // A typed Map or Set never has an own property (nothing can add one), so
  // its view knows its keys — none, Node's for Object.keys and
  // JSON.stringify — and that a read of any other name than its
  // prototype's members finds nothing, as a class view answers the
  // Object.prototype names (class-views.ts), and which names its prototype
  // has (`k in e`). A member's value it cannot give: reading one stops by
  // name. So does a generator's, except that `k in e` for one of those names
  // stops: its type may be an async generator's, which has fewer. Every
  // accessor of any other opaque value stops by name.
  const members = t.kind === "map" ? MAP_MEMBERS : t.kind === "set" ? SET_MEMBERS : t.kind === "generator" ? GENERATOR_MEMBERS : null;
  const k: IrExpr = { kind: "varRef", localId: "p0.0", type: STRING, loc };
  const isMember = (names: readonly string[]): IrExpr => names.map((n): IrExpr => ({ kind: "strEq", negated: false, left: k, right: { kind: "strLit", value: n, type: STRING, loc }, type: BOOL, loc }))
    .reduce((a, b) => ({ kind: "logical", op: "||", left: a, right: b, type: BOOL, loc }));
  const bodyOf = (suffix: string): IrStmt[] => {
    if (members === null || suffix === "set") return [fence, ret(suffix === "set" ? null : undef)];
    if (suffix === "keys") return [ret({ kind: "jsOp", op: "arrLit", args: [], type: JSVAL, loc })];
    if (suffix === "has") return [{ kind: "if", cond: isMember(members), then: t.kind === "generator" ? [fence, ret(undef)] : [ret(bool(true))], else_: null, loc }, ret(bool(false))];
    return [{ kind: "if", cond: isMember(members), then: [fence, ret(undef)], else_: null, loc }, ret(undef)];
  };
  const fnOf = (suffix: string, params: IrType[], ret: IrType): IrExpr => {
    const key = `${from}Opaque:${typeKey(t)}:${suffix}`;
    let name = L.jsinHelpers.get(key);
    if (name === undefined) {
      name = `%${from}.opaque.${L.jsinHelpers.size}.${suffix}`;
      L.jsinHelpers.set(key, name);
      const ps = params.map((type, i) => ({ localId: `p${i}.0`, name: `p${i}`, type }));
      L.liftedFns.push({
        name,
        params: ps,
        returnType: ret,
        locals: ps.map((p) => ({ id: p.localId, name: p.name, type: p.type, mutable: false })),
        body: bodyOf(suffix),
        loc,
      });
    }
    return { kind: "jsMarshal", value: { kind: "closure", fnName: name, captures: [], type: { kind: "func", params, ret }, loc }, type: JSVAL, loc };
  };
  return {
    kind: "jsView",
    value: x,
    typeKey: `${from}-opaque:${typeKey(t)}`,
    record: true,
    opaque: true,
    label,
    fns: [fnOf("keys", [], JSVAL), fnOf("get", [STRING], JSVAL), fnOf("set", [STRING, JSVAL], VOID), fnOf("has", [STRING], JSVAL)],
    type: JSVAL,
    loc,
  };
}

/** `throw value`, with the lifter its type needs. */
function throwStmt(L: Lowerer, value: IrExpr, loc: SrcLoc): IrStmt {
  const lift = thrownLift(L, value.type, loc);
  return lift === null ? { kind: "throw", value, loc } : noteThrownLift<IrStmt & { kind: "throw" }>(L, { kind: "throw", value, lift, loc });
}

/** A generator's `.throw(v)` argument and its lifter: what lowerThrow's
 * blocks do for an empty slot and for a union's arms, as one expression.
 * A union throws the dynamic form of the arm it holds. */
export function thrownArgument(L: Lowerer, value: IrExpr): { arg: IrExpr; lift?: string } {
  if (!L.sharedDynamic || L.engine) return { arg: value };
  if (value.type.kind === "union") {
    const helper = thrownUnionHelper(L, value.type.unionId, value.loc);
    return { arg: { kind: "call", callee: helper, args: [value], type: DYN, loc: value.loc } };
  }
  const t = value.type;
  if ((t.kind === "f64" || t.kind === "bool" || t.kind === "string") && mayHoldSlotUndef(value)) return { arg: L.coerceToExpected(value, DYN) };
  const lift = thrownLift(L, t, value.loc);
  return lift === null ? { arg: value } : { arg: value, lift };
}

/** Interned `%thrown.union.<n>(u)`: the arm a union holds, as the dynamic
 * value throwing that arm fills the cell from. */
function thrownUnionHelper(L: Lowerer, unionId: string, loc: SrcLoc): string {
  const key = `thrown:${unionId}`;
  const existing = L.jsinHelpers.get(key);
  if (existing !== undefined) return existing;
  const name = `%thrown.union.${L.jsinHelpers.size}`;
  L.jsinHelpers.set(key, name);
  const from: IrType = { kind: "union", unionId };
  const u: IrExpr = { kind: "varRef", localId: "u.0", type: from, loc };
  const body: IrStmt[] = [];
  for (const [tag, arm] of L.unions.get(unionId)!.arms.entries()) {
    let value: IrExpr;
    if (isUnitType(arm)) {
      value = L.coerceToExpected({ kind: "unitLit", unit: arm.kind === "nullT" ? "null" : "undefined", type: arm, loc }, DYN);
    } else {
      const held: IrExpr = { kind: "unionNarrow", unionId, tag, value: u, type: arm, loc };
      const lift = thrownLift(L, arm, loc);
      // The helper runs at the throw, so its lifters are built now.
      if (lift !== null) buildThrownLift(L, lift);
      value = lift === null
        ? L.coerceToExpected(held, DYN)
        : { kind: "dynFromJsval", value: { kind: "call", callee: lift, args: [held], type: JSVAL, loc }, type: DYN, loc } as IrExpr;
    }
    if (value.type.kind !== "dyn") throw new Error(`lowerer bug: a thrown '${L.fmt(arm)}' arm has no dynamic value`);
    const cond: IrExpr = { kind: "unionIsTag", unionId, tag, negated: false, value: u, type: BOOL, loc };
    body.push({ kind: "if", cond, then: [{ kind: "return", value, loc }], else_: null, loc });
  }
  body.push({ kind: "return", value: dynUndefinedExpr(loc), loc });
  L.liftedFns.push({ name, params: [{ localId: "u.0", name: "u", type: from }], returnType: DYN, locals: [{ id: "u.0", name: "u", type: from, mutable: true }], body, loc });
  return name;
}

/** The dynamic `undefined` / `null` a unit-typed value throws. */
function unitThrow(t: IrType, loc: SrcLoc): IrStmt {
  const unit: IrExpr = { kind: "unitLit", unit: t.kind === "nullT" ? "null" : "undefined", type: t, loc };
  return { kind: "throw", value: { kind: "dynFrom", value: unit, type: DYN, loc }, loc };
}

/** `throw e`. */
export function lowerThrow(L: Lowerer, stmt: ts.ThrowStatement): IrStmt {
  const loc = locOf(stmt);
  // `throw e` of a catch binding is a RETHROW: the saved exception is
  // re-raised exactly (kind and payload preserved), whatever the
  // checker narrowed e to at this point (same value either way, and
  // the snapshot keeps un-narrowed rethrows working).
  const caughtLocal = L.caughtLocalOf(stmt.expression);
  if (caughtLocal) return { kind: "rethrow", localId: caughtLocal.id, loc };
  // Any supported value type can be thrown; ownership moves into the
  // runtime's exception cell. `throw f()` of a void call has no value —
  // rejected via the type fence.
  // (A `() => void` call's value in void mode is the value it gave:
  // thenables/void-narrow.ts.)
  const value = readVoid(L, L.lowerExpr(stmt.expression));
  if (value.type.kind === "void") L.badType(stmt.expression, L.typeOf(stmt.expression));
  // GH #155: `throw undefined` / `throw null` (and `throw void 0`, a
  // value typed `undefined` / `null`, a call returning one) throws the
  // dynamic undefined / null — the same cell #127's unit arm fills, so
  // a catch binding reads back `e === undefined` / `e === null` and an
  // uncaught one reports "Uncaught undefined" (SEMANTICS.md S007).
  // A unit kind has no standalone runtime value, so a non-literal
  // operand runs for its effects first.
  if (isUnitType(value.type)) {
    const thrown = unitThrow(value.type, loc);
    const effects = unitEffects(value, loc);
    return effects.length === 0 ? thrown : { kind: "block", body: [...effects, thrown], loc };
  }
  const throwOf = (v: IrExpr): IrStmt => throwStmt(L, v, loc);
  // GH #104 (SEMANTICS.md S119): a plain slot holding undefined throws
  // undefined itself — the dynamic undefined, which a catch binding
  // reads back as Node's.
  if (value.type.kind !== "dyn" && value.type.kind !== "union" && mayHoldSlotUndef(value)) {
    const t = L.declareHiddenLocal("%thrown", value.type);
    const read: IrExpr = { kind: "varRef", localId: t.id, type: value.type, loc };
    return {
      kind: "block",
      body: [
        { kind: "varDecl", localId: t.id, init: value, loc },
        { kind: "if", cond: { kind: "isUndef", operand: read, type: BOOL, loc }, then: [{ kind: "throw", value: dynUndefinedExpr(loc), loc }], else_: [throwOf(read)], loc },
      ],
      loc,
    };
  }
  // GH #127: a union-typed value throws AS ITS ARM. The exception cell
  // records the thrown value's kind from its static type, so a union
  // thrown whole would hide which arm it holds. A switch on the tag throws
  // each arm with the arm's own static type: a number, string or boolean
  // arm fills the cell's scalar kinds, an Error arm its class kind, a unit
  // arm the dynamic undefined / null — exactly what throwing that value
  // directly does.
  if (value.type.kind === "union") {
    const ut = value.type;
    const def = L.unions.get(ut.unionId);
    if (def !== undefined) {
      const t = L.declareHiddenLocal("%thrown", ut);
      const read = (): IrExpr => ({ kind: "varRef", localId: t.id, type: ut, loc });
      const throwArm = (tag: number): IrStmt => {
        const arm = def.arms[tag]!;
        if (isUnitType(arm)) return unitThrow(arm, loc);
        return throwOf({ kind: "unionNarrow", unionId: ut.unionId, tag, value: read(), type: arm, loc });
      };
      let chain: IrStmt = throwArm(def.arms.length - 1);
      for (let tag = def.arms.length - 2; tag >= 0; tag--) {
        chain = {
          kind: "if",
          cond: { kind: "unionIsTag", unionId: ut.unionId, tag, negated: false, value: read(), type: BOOL, loc },
          then: [throwArm(tag)],
          else_: [chain],
          loc,
        };
      }
      // Unit U (SEMANTICS.md S119): the union may hold its slot's
      // undefined (an array hole, a fall-off return), which is none of
      // its arms — it throws the dynamic undefined, as Node throws
      // undefined.
      chain = {
        kind: "if",
        cond: { kind: "isUndef", operand: read(), type: BOOL, loc },
        then: [{ kind: "throw", value: dynUndefinedExpr(loc), loc }],
        else_: [chain],
        loc,
      };
      return { kind: "block", body: [{ kind: "varDecl", localId: t.id, init: value, loc }, chain], loc };
    }
  }
  return throwOf(value);
}
