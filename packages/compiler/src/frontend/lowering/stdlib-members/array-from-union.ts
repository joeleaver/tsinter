/* `Array.from(x)` and `Array.from(x, mapFn)` where x is a union of arrays
 * and typed arrays (`readonly number[] | Float32Array`): the value's tag
 * says which arm it holds, and that arm goes through what Array.from does
 * with an array or a typed array alone.
 *
 * As at the other reads of such a union (exprs/array-union.ts), the
 * run-time union may still have arms the checker narrowed away. Null,
 * undefined and a slot's undefined (SEMANTICS.md S119) throw Node's
 * TypeError; any other ends the program by name (S122).
 *
 * After `Array.isArray(x)` the checker calls such a value `any[]`
 * (isarray-narrowing.ts), and with it the answer: a dynamic array, filled
 * as `[...x]` fills one. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL, DYN, F64, JSVAL, STRING, arrayOf, isUnitType, typeEquals,
  type IrExpr, type IrType, type SrcLoc,
} from "../../../ir/nodes.js";
import { strayChecked } from "../exprs/array-union.js";
import { isAnyArray } from "../isarray-narrowing.js";
import { bindOnce } from "../exprs/operands.js";
import { nodeThrowExpr } from "../lower-errors.js";
import { NOT_ITERABLE, emptyList, fromMapHelper, mappedType } from "./iterables.js";
import { decl, ref, ternary } from "./shared.js";

type UnionType = IrType & { kind: "union" };
/** What the call answers: a typed array, or the dynamic one `any[]` is. */
export type FromResult = IrType & { kind: "array" | "jsval" };
type ListArm = { tag: number; type: IrType & { kind: "array" | "bytes" } };

const NULL_NOT_ITERABLE = "object null is not iterable (cannot read property Symbol(Symbol.iterator))";

const isList = (t: IrType | null | undefined): t is ListArm["type"] => t?.kind === "array" || t?.kind === "bytes";

/** The arms of the union `t` that `node` may hold, beside null and
 * undefined, when every one of them is an array or a typed array. Where the
 * union has other arms, the checker must have narrowed them away. */
function listArms(L: Lowerer, node: ts.Expression, t: UnionType): ListArm[] | null {
  const all = L.unions.get(t.unionId)?.arms ?? [];
  const lists = all.flatMap((type, tag) => (isList(type) ? [{ tag, type }] : []));
  if (lists.length === 0) return null;
  if (all.every((a) => isList(a) || isUnitType(a))) return lists;
  const checked = L.typeOf(node);
  const admitted = new Set<number>();
  for (const part of checked.isUnionType() ? checked.getTypes() : [checked]) {
    if (isAnyArray(L, part)) {
      for (const { tag, type } of lists) if (type.kind === "array") admitted.add(tag);
      continue;
    }
    const type = L.mapTypeOf(part);
    const tag = isList(type) ? L.armTag(t.unionId, type) : -1;
    if (tag < 0) return null;
    admitted.add(tag);
  }
  return lists.filter(({ tag }) => admitted.has(tag));
}

/** How an element of type `from` becomes a `to`, where that is the same
 * value (at most wrapped or re-tagged into a union, or boxed where it is a
 * scalar): null where only a converted copy of it would fit. */
function sameValue(L: Lowerer, from: IrType, to: IrType): ((value: IrExpr) => IrExpr) | null {
  if (to.kind === "jsval") return scalar(L, from) ? (value) => L.jsvalLiftExpr(value, value.loc) : null;
  const lift = L.widthLiftPlan(from, to);
  if (lift === null || (lift.how !== "copy" && lift.how !== "wrap" && lift.how !== "retag")) return null;
  return (value) => L.applyWidthLift(lift, value, to, value.loc);
}

const elemOf = (arm: ListArm["type"]): IrType => (arm.kind === "array" ? arm.elem : F64);

/** Is a `t` never an array or an object? Wrapping one into a union then
 * shares nothing for SEMANTICS.md S125 to judge. */
function scalar(L: Lowerer, t: IrType): boolean {
  if (t.kind === "union") return (L.unions.get(t.unionId)?.arms ?? []).every((a) => isUnitType(a) || scalar(L, a));
  return t.kind === "f64" || t.kind === "string" || t.kind === "bool" || t.kind === "bigint";
}

/** A new array of `resT` with the values of `list`, the value `node` holds. */
function copied(L: Lowerer, node: ts.Expression, list: IrExpr & { type: ListArm["type"] }, resT: FromResult, loc: SrcLoc): IrExpr | null {
  if (resT.kind === "jsval") {
    // The drain `[...x]` does (exprs/expr-island-literal.ts), of the values
    // where x is a typed array: a dynamic one has no walk yet. An array
    // always iterates: the text is never thrown.
    const values = list.type.kind === "bytes"
      ? L.jsvalLiftExpr({ kind: "bytesIntrinsic", method: "toArray", receiver: list, args: [], type: arrayOf(F64), loc }, loc)
      : L.jsvalIn(list, node);
    const source: IrExpr = { kind: "dynFromJsval", value: values, type: DYN, loc };
    const text: IrExpr = { kind: "strLit", value: NOT_ITERABLE, type: STRING, loc };
    return { kind: "jsMarshal", value: { kind: "libCall", fn: "dyn.iterPack", args: [source, text], type: DYN, loc }, type: JSVAL, loc };
  }
  const elem = elemOf(list.type);
  const lift = sameValue(L, elem, resT.elem);
  if (lift === null) return null;
  if (typeEquals(elem, resT.elem)) {
    return list.type.kind === "array"
      ? { kind: "arrIntrinsic", method: "slice", receiver: list, args: [], type: resT, loc }
      : { kind: "bytesIntrinsic", method: "toArray", receiver: list, args: [], type: resT, loc };
  }
  if (!scalar(L, elem)) return L.widthCoerce(list, resT);
  return { kind: "call", callee: fromMapHelper(L, list.type, resT, loc, lift), args: [list], type: resT, loc };
}

/** The mapping loop over `list` with the mapper `f`. A mapper whose
 * parameter is another union than the elements' takes scalars only: what
 * a callback does with an array or an object is judged by the type it was
 * stored as (SEMANTICS.md S125). */
function mapped(L: Lowerer, list: IrExpr & { type: ListArm["type"] }, f: IrExpr, resT: FromResult, loc: SrcLoc): IrExpr | null {
  if (f.type.kind !== "func") return null;
  const [param] = f.type.params;
  const elem = elemOf(list.type);
  if (param !== undefined && !typeEquals(param, elem) && !scalar(L, elem)) return null;
  const lift = param === undefined ? undefined : sameValue(L, elem, param);
  if (lift === null) return null;
  return { kind: "call", callee: fromMapHelper(L, list.type, f.type, loc, lift), args: [list, f], type: resT, loc };
}

/** Array.from over the lowered `src`, the union value of `srcNode`, with
 * the mapper `mapNode` where the call has one. Null where some arm the
 * value may hold, or the mapper, has no lowering. */
export function arrayFromUnion(
  L: Lowerer, srcNode: ts.Expression, src: IrExpr, mapNode: ts.Expression | null, resT: FromResult, loc: SrcLoc,
): IrExpr | null {
  if (src.type.kind !== "union") return null;
  const type = src.type;
  const arms = listArms(L, srcNode, type);
  if (arms === null) return null;
  if (mapNode === null) return bindOnceOrNull(L, src, loc, (x) => perArm(L, x, type, arms, resT, loc, (list) => copied(L, srcNode, list, resT, loc)));
  const f = L.lowerExpr(mapNode);
  if (f.type.kind !== "func" || f.type.rest === true || f.type.params.length > 2) return null;
  if (f.type.params.length === 2 && f.type.params[1]!.kind !== "f64") return null;
  if (!typeEquals(mappedType(f.type.ret), resT)) return null;
  // Node's order: the source, the mapper, and only then the iterator.
  const x = L.declareHiddenLocal("%from", type);
  const g = L.declareHiddenLocal("%fromMap", f.type);
  const result = perArm(L, ref(x.id, type, loc), type, arms, resT, loc, (list) => mapped(L, list, ref(g.id, f.type, loc), resT, loc));
  if (result === null) return null;
  return { kind: "seqExpr", stmts: [decl(x.id, src, loc), decl(g.id, f, loc)], result, type: resT, loc };
}

function bindOnceOrNull(L: Lowerer, e: IrExpr, loc: SrcLoc, f: (read: IrExpr) => IrExpr | null): IrExpr | null {
  let some = true;
  const bound = bindOnce(L, e, loc, (read) => {
    const r = f(read);
    if (r === null) some = false;
    return r ?? read;
  });
  return some ? bound : null;
}

/** `answer` on the list `x` holds, by its tag. */
function perArm(
  L: Lowerer, x: IrExpr, type: UnionType, admitted: readonly ListArm[], resT: FromResult, loc: SrcLoc,
  answer: (list: IrExpr & { type: ListArm["type"] }) => IrExpr | null,
): IrExpr | null {
  const { unionId } = type;
  const is = (tag: number, u: IrExpr): IrExpr => ({ kind: "unionIsTag", unionId, tag, negated: false, value: u, type: BOOL, loc });
  const answers: { tag: number; value: (u: IrExpr) => IrExpr }[] = [];
  for (const { tag, type: arm } of admitted) {
    const list = (u: IrExpr) => ({ kind: "unionNarrow" as const, unionId, tag, value: u, type: arm, loc });
    if (answer(list(x)) === null) return null;
    answers.push({
      tag,
      value: (u) => {
        const values = answer(list(u))!;
        if (arm.kind !== "bytes" || arm.elem !== "u8") return values;
        // A DataView shares the Uint8Array's type, and a cast can put one
        // here: it has no iterator and no length, so no values.
        const dataView: IrExpr = { kind: "bytesIntrinsic", method: "isDataView", receiver: list(u), args: [], type: BOOL, loc };
        return ternary(dataView, emptyList(resT, loc), values, resT, loc);
      },
    });
  }
  const all = L.unions.get(unionId)!.arms;
  const strays = [...all.keys()].filter((tag) => !isUnitType(all[tag]!) && !admitted.some((a) => a.tag === tag));
  const nullTag = all.findIndex((a) => a.kind === "nullT");
  return bindOnce(L, strayChecked(L, { type, strays }, x, "Array.from", loc), loc, (u) => {
    // Past the guards only the admitted arms are left: the last needs no test.
    const values = answers.slice(0, -1).reduceRight<IrExpr>(
      (rest, { tag, value }) => ternary(is(tag, u), value(u), rest, resT, loc),
      answers.at(-1)!.value(u),
    );
    const nonNull = nullTag < 0 ? values : ternary(is(nullTag, u), nodeThrowExpr(1, "", NULL_NOT_ITERABLE, resT, loc), values, resT, loc);
    return ternary({ kind: "isUndef", operand: u, type: BOOL, loc }, nodeThrowExpr(1, "", NOT_ITERABLE, resT, loc), nonNull, resT, loc);
  });
}
