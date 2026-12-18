/* Reads of a union whose arms are all arrays (`A[] | B[]`, `readonly`
 * arrays alike): `x.length`, `x[i]`, and the two reads a `for…of` walk makes
 * per step (stmts/for-of-array-union.ts). Each is a call of an interned
 * helper taking the union (and the index): the receiver evaluates once and
 * before the index, as a call's arguments do, and the helper answers from
 * the arm the value holds, by its tag. An element comes back as the union
 * of the arms' element types: the same value, wrapped or re-tagged, never
 * copied. An index naming no element, and a hole, read the element's
 * undefined as on a plain array (SEMANTICS.md S119).
 *
 * The run-time union may still have null and undefined arms the checker
 * narrowed away (a sub-union keeps its declaration's tags, exprs/
 * narrowing.ts), or hold a slot's undefined: those throw Node's TypeError.
 * Any other arm (a string, a tuple, a typed array) is not this file's, and
 * the read keeps its refusal, as do element writes. */
import type { Lowerer } from "../lowerer.js";
import {
  BOOL, F64, STRING, isUnitType, typeEquals, typeKey, unionFuncSetArmsOk,
  type IrExpr, type IrStmt, type IrType, type SrcLoc,
} from "../../../ir/nodes.js";

type ArrayType = IrType & { kind: "array" };

/** A union of arrays: its array arms by tag, and the type an element of
 * any of them reads as. */
export interface ArrayUnion {
  type: IrType & { kind: "union" };
  arrays: readonly { tag: number; type: ArrayType }[];
  elem: IrType;
}

/** `t` as a union of two or more array types beside at most null and
 * undefined, or null when it is not one, or when no union can hold its
 * elements (a Map beside a number, say). */
export function arrayUnionOf(L: Lowerer, t: IrType): ArrayUnion | null {
  if (t.kind !== "union") return null;
  const arrays: { tag: number; type: ArrayType }[] = [];
  for (const [tag, arm] of (L.unions.get(t.unionId)?.arms ?? []).entries()) {
    if (arm.kind === "array") arrays.push({ tag, type: arm });
    else if (!isUnitType(arm)) return null;
  }
  if (arrays.length < 2) return null;
  const elem = joinedElement(L, arrays.map((a) => a.type.elem));
  return elem === null ? null : { type: t, arrays, elem };
}

/** The union of `elems`, as the checker's `A | B` maps (types/
 * map-type-union.ts), or null where no such union exists. */
function joinedElement(L: Lowerer, elems: readonly IrType[]): IrType | null {
  const arms = new Map<string, IrType>();
  for (const e of elems) {
    for (const arm of e.kind === "union" ? (L.unions.get(e.unionId)?.arms ?? []) : [e]) arms.set(typeKey(arm), arm);
  }
  const list = [...arms.values()];
  const unmixed = list.some((a) =>
    a.kind === "void" || a.kind === "union" || a.kind === "dyn" || a.kind === "jsval" || a.kind === "generator" ||
    a.kind === "caught" || (a.kind === "promise" && !list.every((b) => b === a || isUnitType(b))));
  if (list.length < 2 || unmixed || !unionFuncSetArmsOk(list)) return null;
  list.sort((a, b) => (typeKey(a) < typeKey(b) ? -1 : 1));
  const type: IrType = { kind: "union", unionId: L.unions.intern(list) };
  const fits = (e: IrType): boolean => e.kind !== "union" || typeEquals(e, type) || L.unionRetagMappable(e.unionId, type.unionId);
  return elems.every(fits) ? type : null;
}

/** An element `e` read from one arm, as the joined element type. */
function intoElement(L: Lowerer, e: IrExpr, elem: IrType, loc: SrcLoc): IrExpr {
  if (elem.kind !== "union" || typeEquals(e.type, elem)) return e;
  if (e.type.kind === "union") {
    const retag = L.unionRetagHelper(e.type.unionId, elem.unionId, loc);
    if (retag === null) throw new Error("lowerer bug: a union of arrays' element union does not re-tag into the joined one");
    return { kind: "call", callee: retag, args: [e], type: elem, loc };
  }
  return { kind: "unionWrap", unionId: elem.unionId, tag: L.armTag(elem.unionId, e.type), value: e, type: elem, loc };
}

/** `throw new TypeError("Cannot read properties of <what> (reading '<key>')")`. */
function readThrow(what: "null" | "undefined", key: IrExpr, loc: SrcLoc): IrStmt {
  const str = (value: string): IrExpr => ({ kind: "strLit", value, type: STRING, loc });
  const concat = (left: IrExpr, right: IrExpr): IrExpr => ({ kind: "strConcat", left, right, type: STRING, loc });
  const message = key.kind === "strLit"
    ? str(`Cannot read properties of ${what} (reading '${key.value}')`)
    : concat(concat(str(`Cannot read properties of ${what} (reading '`), key), str("')"));
  return {
    kind: "throw",
    value: { kind: "libCall", fn: "error.new", args: [message], type: { kind: "object", className: "%TypeError" }, loc },
    loc,
  };
}

/** The tests for a union `u` holding no array: each nullish value it may
 * hold, with the statement `fail` gives for it. */
export function nullishGuards(L: Lowerer, u: IrExpr, unionId: string, loc: SrcLoc, fail: (what: "null" | "undefined") => IrStmt): IrStmt[] {
  const guards: IrStmt[] = [
    // The undefined arm, or (S119) the undefined of a slot of this union.
    { kind: "if", cond: { kind: "isUndef", operand: u, type: BOOL, loc }, then: [fail("undefined")], else_: null, loc },
  ];
  const nullTag = (L.unions.get(unionId)?.arms ?? []).findIndex((a) => a.kind === "nullT");
  if (nullTag >= 0) {
    guards.push({ kind: "if", cond: { kind: "unionIsTag", unionId, tag: nullTag, negated: false, value: u, type: BOOL, loc }, then: [fail("null")], else_: null, loc });
  }
  return guards;
}

/** The interned helper `what` over `au`: the nullish guards, then
 * `answer` on the array the value holds. */
function helper(
  L: Lowerer, au: ArrayUnion, what: "len" | "get", returnType: IrType, key: IrExpr, loc: SrcLoc, answer: (arr: IrExpr) => IrExpr,
): string {
  const { unionId } = au.type;
  const id = `arrunion:${what}:${unionId}`;
  const known = L.retagHelpers.get(id);
  if (known !== undefined) return known;
  const name = `%arrunion.${what}.${L.retagHelpers.size}`;
  L.retagHelpers.set(id, name);
  const u: IrExpr = { kind: "varRef", localId: "u.0", type: au.type, loc };
  const body = nullishGuards(L, u, unionId, loc, (nullish) => readThrow(nullish, key, loc));
  au.arrays.forEach(({ tag, type }, k) => {
    const ret: IrStmt = { kind: "return", value: answer({ kind: "unionNarrow", unionId, tag, value: u, type, loc }), loc };
    // The guards leave the array arms only: the last needs no test.
    body.push(k === au.arrays.length - 1
      ? ret
      : { kind: "if", cond: { kind: "unionIsTag", unionId, tag, negated: false, value: u, type: BOOL, loc }, then: [ret], else_: null, loc });
  });
  const params = [
    { localId: "u.0", name: "u", type: au.type as IrType },
    ...(what === "get" ? [{ localId: "i.0", name: "i", type: F64 }] : []),
  ];
  L.liftedFns.push({
    name, params, returnType,
    locals: params.map((p) => ({ id: p.localId, name: p.name, type: p.type, mutable: false })),
    body, loc,
  });
  return name;
}

/** `value.length`. */
export function arrayUnionLength(L: Lowerer, au: ArrayUnion, value: IrExpr, loc: SrcLoc): IrExpr {
  const callee = helper(L, au, "len", F64, { kind: "strLit", value: "length", type: STRING, loc }, loc, (arr) => (
    { kind: "arrIntrinsic", method: "length", receiver: arr, args: [], type: F64, loc }));
  return { kind: "call", callee, args: [value], type: F64, loc };
}

/** `value[index]`, `index` a number. */
export function arrayUnionGet(L: Lowerer, au: ArrayUnion, value: IrExpr, index: IrExpr, loc: SrcLoc): IrExpr {
  const i: IrExpr = { kind: "varRef", localId: "i.0", type: F64, loc };
  const callee = helper(L, au, "get", au.elem, { kind: "toString", operand: i, type: STRING, loc }, loc, (arr) => (
    intoElement(L, { kind: "arrayGet", arr, index: i, type: (arr.type as ArrayType).elem, loc }, au.elem, loc)));
  return { kind: "call", callee, args: [value, index], type: au.elem, loc };
}
