/* Values that may hold undefined (Unit U): the slot test, undefined as
 * text, number or absent, and the numeric canonicalizations. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, F64, IrExpr, IrStmt, IrType, STRING, SrcLoc, isUnitType, typeEquals } from "../../../ir/nodes.js";
import { bindOnce, pureReemittable } from "./operands.js";
import { readableLater } from "./operand-hold.js";
import { afterStmts, testedNow } from "./carried-tests.js";

/** Unit U (SEMANTICS.md S119): a value TypeScript types as a plain `T`
 * can still hold its slot kind's undefined — an array read past the end,
 * a missing record key, a destructured element past the end. True when
 * `e` might: the kind has a plain-slot undefined, and `e` is not a fresh
 * value that never is one (literals, arithmetic, comparisons,
 * conversions, fresh allocations). */
export function mayHoldSlotUndef(e: IrExpr): boolean {
  if (definedReads.has(e) || e.kind === "present") return false;
  const k = e.type.kind;
  if (isUnitType(e.type) || k === "void" || k === "dyn" || k === "jsval" || k === "caught") return false;
  switch (e.kind) {
    case "tupleLength":
      return e.dropped !== true; // (evaluated first, its receiver may)
    case "lengthHeld":
      return mayHoldSlotUndef(e.value);
    case "numLit":
    case "strLit":
    case "boolLit":
    case "bin":
    case "unary":
    case "strConcat":
    case "toString":
    case "toBool":
    case "strEq":
    case "strCmp":
    case "unionIsTag":
    case "isUndef":
    case "arrayLit":
    case "recordLit":
    case "closure":
    case "new":
    case "regexLit":
    case "classRef":
      return false;
    default:
      return true;
  }
}

/** The kinds whose uses the missing-value pass checks (backend/shared/
 * missing/): a read of one says that it is known to hold a value. */
const CHECKED_LATER: ReadonlySet<IrType["kind"]> = new Set(["map", "set", "bigint", "symbol", "regex", "bytes", "arraybuffer", "url", "searchParams"]);

/** GH #101: reads undefElse hands its continuation — known to hold a
 * value, so nothing under them re-tests for undefined. */
const definedReads = new WeakSet<IrExpr>();

/** A copy of `e` that answers mayHoldSlotUndef as `e` does. */
export function copyRead<T extends IrExpr>(e: T): T {
  const copy = { ...e };
  if (definedReads.has(e)) definedReads.add(copy);
  return copy;
}

/** GH #101 (SEMANTICS.md S119): an observer of `e` that answers otherwise
 * where `e` holds its slot's undefined — `onUndef` there (its result type
 * is `f`'s), `f(read)` elsewhere, `e` evaluated once. `f` sees a read
 * known to hold a value, so its own lowering adds no second test. With no
 * undefined possible this is `f(e)`. */
export function undefElse(L: Lowerer, e: IrExpr, loc: SrcLoc, onUndef: (t: IrType) => IrExpr, f: (read: IrExpr) => IrExpr): IrExpr {
  if (!mayHoldSlotUndef(e)) return f(e);
  return bindOnce(L, e, loc, (read) => {
    const known: IrExpr = read.kind === "varRef" && CHECKED_LATER.has(read.type.kind) ? { ...read, known: true } : { ...read };
    definedReads.add(known);
    const body = f(known);
    return { kind: "ternary", cond: isUndefExpr(read, false, loc), then: onUndef(body.type), else_: body, type: body.type, loc };
  });
}

/** undefElse's undefined answer for an observer whose result is a value
 * of its own (`slotUndef` of the result type). */
export function slotUndefOf(loc: SrcLoc): (t: IrType) => IrExpr {
  return (t) => ({ kind: "slotUndef", type: t, loc });
}

/** undefElse's undefined answer for an observer that walks nothing: a
 * fresh empty array of the result type. */
export function emptyArrayOf(loc: SrcLoc): (t: IrType) => IrExpr {
  return (t) => ({ kind: "arrayLit", elems: [], type: t, loc });
}

/** GH #104: `build(subject)` for a regex subject that may hold its slot's
 * undefined, searched as the text "undefined". A BINDING read keeps its
 * own shape (a ToString around it would flatten a rope or slice view at
 * every call — the tokenizer loops' linear scaling): the binding's value
 * slot is tested and the operation built once per answer. */
export function undefTextSubject(L: Lowerer, recv: IrExpr, s: IrExpr, loc: SrcLoc, build: (recv: IrExpr, s: IrExpr) => IrExpr): IrExpr {
  if (s.type.kind !== "string" || !mayHoldSlotUndef(s)) return build(recv, s);
  // JS order: the receiver evaluates, then the subject, then the test —
  // a receiver that reassigns the subject's binding is seen (review o1/o3).
  const stmts: IrStmt[] = [];
  const bind = (e: IrExpr): IrExpr => {
    const t = L.declareHiddenLocal("%rsubj", e.type);
    stmts.push({ kind: "varDecl", localId: t.id, init: e, loc });
    return { kind: "varRef", localId: t.id, type: e.type, loc };
  };
  // A receiver with a missing-value test takes it here, once, ahead of the
  // subject; both answers then read a value known to be there.
  const tested = (e: IrExpr & { kind: "present" }): IrExpr => {
    if (e.value.kind !== "varRef" || !readableLater(L, e.value, [s])) return bind(e);
    stmts.push({ kind: "exprStmt", expr: e, loc });
    return { ...e.value, known: true };
  };
  const r = recv.kind === "present" ? tested(recv) : readableLater(L, recv, [s]) ? testedNow(recv, stmts) : bind(recv);
  const sr = pureReemittable(s) ? testedNow(s, stmts) : bind(s);
  const yes = build(r, { kind: "strLit", value: "undefined", type: STRING, loc });
  const no = build(r, sr);
  const result: IrExpr = { kind: "ternary", cond: isUndefExpr(sr, false, loc), then: yes, else_: no, type: no.type, loc };
  return afterStmts(stmts, result, loc);
}

/** Unit U: a string value whose undefined reads as the text "undefined"
 * (ToString of undefined). */
export function undefinedAsText(e: IrExpr, loc: SrcLoc): IrExpr {
  if (!mayHoldSlotUndef(e)) return e;
  // ToString of a string slot: the emitter replaces its undefined (null)
  // with the text, evaluating the operand once.
  return { kind: "toString", operand: e, type: STRING, loc };
}

/** Unit U (SEMANTICS.md S119): `a + b` where at least one side is a
 * string-typed value that may hold its slot's undefined. JS's `+` only
 * concatenates when an operand IS a string at run time: `undefined + 1`,
 * `undefined + true` and `undefined + undefined` are the number NaN, which
 * this string-typed result cannot hold — so exactly then the program ends
 * at a named fence (S122) instead of printing "undefined1". Every other
 * combination concatenates as before ("undefined" + a real string). `build`
 * makes the concatenation from the (once-evaluated) operands. */
export function undefPlusGuard(L: Lowerer, left: IrExpr, right: IrExpr, loc: SrcLoc, build: (l: IrExpr, r: IrExpr) => IrExpr): IrExpr {
  const maybeUndefStr = (e: IrExpr): boolean => e.type.kind === "string" && mayHoldSlotUndef(e);
  const numeric = (e: IrExpr): boolean => e.type.kind === "f64" || e.type.kind === "bool";
  // A union operand: which of its arms are NOT strings at run time (a
  // number, boolean, null or undefined arm makes `+` numeric against
  // undefined). Its string arm concatenates, so the test is on the tag.
  const unionNonString = (e: IrExpr): number[] | null => {
    if (e.type.kind !== "union") return null;
    const def = L.unions.get(e.type.unionId);
    if (!def || def.arms.some((a) => a.kind !== "string" && a.kind !== "f64" && a.kind !== "bool" && !isUnitType(a))) return null;
    const tags = def.arms.flatMap((a, i) => (a.kind === "string" ? [] : [i]));
    return tags.length > 0 ? tags : null;
  };
  const lU = maybeUndefStr(left);
  const rU = maybeUndefStr(right);
  const side: "left" | "right" | "both" | null =
    lU && rU ? "both" : lU && numeric(right) ? "left" : rU && numeric(left) ? "right" : null;
  if (side === null && (lU || rU)) {
    const other = lU ? right : left;
    const tags = unionNonString(other);
    if (tags !== null) {
      // The union operand runs once, into a hidden local the concatenation
      // and the tag test both read.
      return bindOnce(L, other, loc, (read) => {
        const result = lU ? build(left, read) : build(read, right);
        if (result.kind !== "strConcat") return result;
        const unionId = (read.type as IrType & { kind: "union" }).unionId;
        let test: IrExpr = { kind: "unionIsTag", unionId, tag: tags[0]!, negated: false, value: read, type: BOOL, loc };
        for (const t of tags.slice(1)) {
          test = { kind: "logical", op: "||", left: test, right: { kind: "unionIsTag", unionId, tag: t, negated: false, value: read, type: BOOL, loc }, type: BOOL, loc };
        }
        return { ...result, undefNaN: { side: lU ? "left" : "right", when: test, message: plusNaNMessage(L, loc) } };
      });
    }
  }
  const result = build(left, right);
  if (side === null || result.kind !== "strConcat") return result;
  // The annotation keeps the concatenation's own shape (the rope and view
  // machinery recognise `s += x` by it); the backend tests inline.
  return { ...result, undefNaN: { side, message: plusNaNMessage(L, loc) } };
}

function plusNaNMessage(L: Lowerer, loc: SrcLoc): string {
  const sf = L.program.getSourceFile(loc.file);
  const line = sf !== undefined ? ts.getLineAndCharacterOfPosition(sf, loc.start).line + 1 : 0;
  return (
    "'+' of a string-typed value holding undefined and a non-string (Node answers the number NaN, which this string-typed result cannot hold — SEMANTICS.md S119) " +
    `[SC1090 at ${loc.file}:${line}]`
  );
}

/** Unit U (SEMANTICS.md S119): ToNumber of a number that may hold the f64
 * slot's undefined — exactly that pattern becomes NaN (ToNumber(undefined));
 * every other value passes through bit for bit (a real signaling NaN
 * included, S100). A number that cannot hold it passes through. */
export function toNumberCanon(L: Lowerer, e: IrExpr): IrExpr {
  if (e.type.kind !== "f64" || !mayHoldSlotUndef(e)) return e;
  const loc = e.loc;
  return bindOnce(L, e, loc, (read) => ({
    kind: "ternary",
    cond: isUndefExpr(read, false, loc),
    then: { kind: "numLit", value: NaN, type: F64, loc },
    else_: read,
    type: F64,
    loc,
  }));
}

/** Unit U: ToNumber of a boolean — `b ? 1 : 0`, and NaN for the bool
 * slot's undefined. */
export function boolToNumber(L: Lowerer, e: IrExpr, loc: SrcLoc): IrExpr {
  const plain = (b: IrExpr): IrExpr => ({
    kind: "ternary",
    cond: b,
    then: { kind: "numLit", value: 1, type: F64, loc },
    else_: { kind: "numLit", value: 0, type: F64, loc },
    type: F64,
    loc,
  });
  if (!mayHoldSlotUndef(e)) return plain(e);
  return bindOnce(L, e, loc, (read) => ({
    kind: "ternary",
    cond: isUndefExpr(read, false, loc),
    then: { kind: "numLit", value: NaN, type: F64, loc },
    else_: plain(read),
    type: F64,
    loc,
  }));
}

/** Unit U: ToBoolean of a boolean that may hold the bool slot's undefined
 * (2) — `!!b` reads it through the condition mask, answering false. */
export function boolCanon(e: IrExpr): IrExpr {
  if (e.type.kind !== "bool" || !mayHoldSlotUndef(e)) return e;
  const loc = e.loc;
  return { kind: "unary", op: "!", operand: { kind: "unary", op: "!", operand: e, type: BOOL, loc }, type: BOOL, loc };
}

/** Unit U (SEMANTICS.md S119): an OPTIONAL builtin argument holding its
 * slot's undefined is an ABSENT argument in JS (`s.slice(0, undefined)`
 * slices to the end) — `dflt` (the lowering's own completion of the
 * omitted argument) replaces it at run time.
 *
 * GH #632: an argument TypeScript types `T | undefined` is the union of
 * those two arms; its undefined arm is the absent argument the same way,
 * and the result is the plain `T` — the narrowed `nullish` shape (the
 * union has no other unit arm, so only undefined takes the default; null
 * is a value: `join(null)` joins with "null"). `nullish` tests the
 * union's reserved undefined tag, which its undefined arm and its slot's
 * undefined share (backend unions.ts), so both take the default. Every
 * other union — more arms (`string | null | undefined`), no undefined
 * arm (`string | number`, which still holds the reserved tag after an
 * out-of-bounds read), or a `T | undefined` whose `T` is not `dflt`'s
 * type — comes back UNCHANGED, still typed as that union: the caller
 * tests it (join's separator, by undefElse) or refuses it by name (a
 * string slice end's or pad fill's type check). `dflt` may be built from
 * the argument's present type (an empty array of the seed's own array
 * type). */
export function undefinedAsAbsent(L: Lowerer, e: IrExpr, dflt: IrExpr | ((present: IrType) => IrExpr)): IrExpr {
  const loc = e.loc;
  const present = optionalArmOf(L, e.type);
  if (present !== null) {
    const right = typeof dflt === "function" ? dflt(present) : dflt;
    if (!typeEquals(right.type, present)) return e;
    return { kind: "nullish", left: e, right, type: present, loc };
  }
  if (e.type.kind === "union" || !mayHoldSlotUndef(e)) return e;
  const then = typeof dflt === "function" ? dflt(e.type) : dflt;
  return bindOnce(L, e, loc, (read) => ({
    kind: "ternary",
    cond: isUndefExpr(read, false, loc),
    then,
    else_: read,
    type: e.type,
    loc,
  }));
}

/** GH #632: the arm of an optional value's type — `T` for the union
 * `T | undefined` (exactly those two arms, `T` no unit) — or null. */
export function optionalArmOf(L: Lowerer, t: IrType): IrType | null {
  if (t.kind !== "union") return null;
  const arms = L.unions.get(t.unionId)?.arms;
  if (arms === undefined || arms.length !== 2) return null;
  const i = arms.findIndex((a) => a.kind === "undefinedT");
  if (i < 0) return null;
  const other = arms[1 - i]!;
  return isUnitType(other) ? null : other;
}

/** True iff `e` is the identifier `undefined` naming the GLOBAL value — not
 * a parameter, variable or import that shadows the name (`function
 * f(undefined: string)`): the global is tsc's intrinsic symbol, which has
 * no declaration. */
export function isGlobalUndefined(L: Lowerer, e: ts.Expression): boolean {
  if (!ts.isIdentifier(e) || e.text !== "undefined") return false;
  const sym = L.checker.getSymbolAtLocation(e);
  return sym === undefined || L.checker.declarationsOf(sym).length === 0;
}

/** Unit U: `isUndef(e)` (negated: its `!`). */
export function isUndefExpr(e: IrExpr, negated: boolean, loc: SrcLoc): IrExpr {
  const test: IrExpr = { kind: "isUndef", operand: e, type: BOOL, loc };
  return negated ? { kind: "unary", op: "!", operand: test, type: BOOL, loc } : test;
}
