/* Tuple indexing by a run-time number: by a union of literal indices, and
 * by any number where every element has the same type.
 *
 * The union (`pair[which]` with `which: 0 | 1`): the checker types the read
 * as the union of the named elements, so the read is honest: one
 * positional-field read per index, chosen at run time (the receiver and the
 * index evaluate once, in that order); an index that is none of them goes
 * the way of other-key.ts. A write stores into the chosen element.
 *
 * Any number (`v[i]` on a `[number, number, number]`): the same chain over
 * every position. The read has the element's type, as an array's has; an
 * index that is no position reads undefined, unless an array alias changed
 * the length (SEMANTICS.md S164's stop), and a write there stops by name:
 * Node would grow the tuple (S162). Every other index keeps the SC1090 tuple
 * fence. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { wideIndex } from "../big-widen.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { BOOL, F64, type IrExpr, type IrRecordShape, type IrStmt, type IrType, type SrcLoc, typeEquals } from "../../../ir/nodes.js";
import type { ElementWriteSite } from "./element-write.js";
import { keyText, receiverThenKey, stopStmt } from "./literal-key.js";
import { otherKeyRead, otherKeyWrite } from "./other-key.js";
import { keyWriteGuard } from "./element-write.js";

/** The element indices `node`'s type allows when it is a union of
 * integer literals naming fields of `shape` (sorted), else null. */
export function tupleUnionIndices(L: Lowerer, node: ts.Expression, shape: IrRecordShape): number[] | null {
  const t = L.checker.getTypeAtLocation(node);
  const parts: readonly ts.Type[] = t.isUnionType() ? t.getTypes() : [t];
  const out = new Set<number>();
  for (const p of parts) {
    if (!p.isNumberLiteralType()) return null;
    const n = p.value;
    if (!Number.isInteger(n) || n < 0 || !shape.fields.some((f) => f.name === String(n))) return null;
    out.add(n);
  }
  return out.size > 1 ? [...out].sort((a, b) => a - b) : null;
}

/** Every position of `shape`, for an index that may be any number; null
 * unless `node` is a number and the elements share one type.
 *
 * Null in a JavaScript source too. A refused statement is a stop at run
 * time there, so a program that never reaches it builds; lowered, the read
 * or write counts for S125, which then can refuse the whole program for a
 * copy of the tuple elsewhere. */
export function tupleNumberIndices(L: Lowerer, node: ts.Expression, shape: IrRecordShape): number[] | null {
  const first = shape.fields[0]?.type;
  if (first === undefined || isJsSourceFile(node.getSourceFile()) || L.mapTypeOf(L.typeOf(node))?.kind !== "f64") return null;
  return shape.fields.every((f) => typeEquals(f.type, first)) ? shape.fields.map((_, n) => n) : null;
}

/** What the refusal of any other index calls it. */
export function tupleIndexRefusal(node: ts.Expression): string {
  const allowed = isJsSourceFile(node.getSourceFile()) ? "" : ", unless it is a number and every element has the same type";
  return `tuple indexing with a non-literal index${allowed} (tuples are fixed-shape — use t[0], t[1], ...)`;
}

const NO_POSITION = "(a write past a tuple's end would make it longer than its type — SEMANTICS.md S162)";

const isIndex = (idx: IrExpr, n: number, loc: SrcLoc): IrExpr => ({
  kind: "bin", op: "===", left: idx, right: { kind: "numLit", value: n, type: F64, loc }, type: BOOL, loc,
});

/** `t[i]` for a number `i`: the element, narrowed as an array's is. */
export function lowerTupleNumberRead(L: Lowerer, expr: ts.ElementAccessExpression, obj: IrExpr, shape: IrRecordShape, indices: number[]): IrExpr {
  return L.maybeNarrow(chosenElement(L, expr, obj, shape, indices, shape.fields[0]!.type, true), expr);
}

/** `t[which]`: the chosen element, as the read's checker type. */
export function lowerTupleUnionRead(L: Lowerer, expr: ts.ElementAccessExpression, obj: IrExpr, shape: IrRecordShape, indices: number[]): IrExpr {
  return chosenElement(L, expr, obj, shape, indices, L.irTypeOf(expr), false);
}

function chosenElement(L: Lowerer, expr: ts.ElementAccessExpression, obj: IrExpr, shape: IrRecordShape, indices: number[], resultT: IrType, anyNumber: boolean): IrExpr {
  const loc = locOf(expr);
  const lowered = L.lowerExpr(expr.argumentExpression);
  const index = anyNumber ? wideIndex(L, lowered) : lowered;
  if (index.type.kind !== "f64") L.badType(expr.argumentExpression, L.typeOf(expr.argumentExpression));
  return receiverThenKey(L, expr, obj, index, (o, i) => {
    const elem = (n: number): IrExpr => {
      const f = shape.fields.find((x) => x.name === String(n))!;
      return L.coerceInto(expr, { kind: "recordGet", obj: o, shapeId: shape.id, field: f.name, single: true, type: f.type, loc }, resultT);
    };
    let chain = otherKeyRead(L, o, shape, keyText(L, i, expr.argumentExpression, loc), resultT, loc, "", anyNumber);
    for (let k = indices.length - 1; k >= 0; k--) {
      chain = { kind: "ternary", cond: isIndex(i, indices[k]!, loc), then: elem(indices[k]!), else_: chain, type: resultT, loc };
    }
    return chain;
  });
}

/** `t[which] = v`: the receiver, the index, then the value, evaluated
 * once each; the value stored into the chosen element. With `anyNumber` the
 * index is any number and `indices` every position. */
export function lowerTupleUnionWrite(L: Lowerer, expr: ElementWriteSite, target: ts.ElementAccessExpression, shape: IrRecordShape, indices: number[], anyNumber = false): IrStmt {
  const loc = locOf(expr.at);
  const obj = L.lowerExpr(target.expression);
  const lowered = L.lowerExpr(target.argumentExpression);
  const index = anyNumber ? wideIndex(L, lowered) : lowered;
  if (index.type.kind !== "f64") L.badType(target.argumentExpression, L.typeOf(target.argumentExpression));
  const value = anyNumber ? L.lowerExprExpecting(expr.right, shape.fields[0]!.type) : L.lowerExpr(expr.right);
  const o = L.declareHiddenLocal("%tup", obj.type);
  const i = L.declareHiddenLocal("%tupi", F64);
  const v = L.declareHiddenLocal("%tupv", value.type);
  const oRef: IrExpr = { kind: "varRef", localId: o.id, type: obj.type, loc };
  const iRef: IrExpr = { kind: "varRef", localId: i.id, type: F64, loc };
  const vRef: IrExpr = { kind: "varRef", localId: v.id, type: value.type, loc };
  const store = (n: number): IrStmt => {
    const f = shape.fields.find((x) => x.name === String(n))!;
    return { kind: "recordSet", obj: oRef, shapeId: shape.id, field: f.name, value: L.coerceInto(expr.right, vRef, f.type), loc };
  };
  let chain: IrStmt = anyNumber
    ? stopStmt(L, "a write to a tuple at an index that is none of its positions", loc, NO_POSITION)
    : otherKeyWrite(L, oRef, shape, keyText(L, iRef, target.argumentExpression, loc), vRef, indices.map(String), loc, (field, v2) =>
    ({ kind: "recordSet", obj: oRef, shapeId: shape.id, field, value: v2, loc }));
  for (let k = indices.length - 1; k >= 0; k--) {
    chain = { kind: "if", cond: isIndex(iRef, indices[k]!, loc), then: [store(indices[k]!)], else_: [chain], loc };
  }
  return {
    kind: "block",
    body: [
      { kind: "varDecl", localId: o.id, init: obj, loc },
      { kind: "varDecl", localId: i.id, init: index, loc },
      { kind: "varDecl", localId: v.id, init: value, loc },
      ...keyWriteGuard(L, obj, oRef, iRef, loc),
      chain,
    ],
    loc,
  };
}
