/* Tuple indexing by a union of literal indices: `pair[which]` with
 * `which: 0 | 1`. The checker types the read as the union of the named
 * elements, so the read is honest: one positional-field read per index,
 * chosen at run time (the receiver and the index evaluate once, in that
 * order); an index that is none of them goes the way of other-key.ts. A
 * write stores into the chosen element. Any other non-literal
 * index keeps the SC1090 tuple fence. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { BOOL, F64, type IrExpr, type IrRecordShape, type IrStmt, type SrcLoc } from "../../../ir/nodes.js";
import type { ElementWriteSite } from "./element-write.js";
import { keyText, receiverThenKey } from "./literal-key.js";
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

const isIndex = (idx: IrExpr, n: number, loc: SrcLoc): IrExpr => ({
  kind: "bin", op: "===", left: idx, right: { kind: "numLit", value: n, type: F64, loc }, type: BOOL, loc,
});

/** `t[which]`: the chosen element, as the read's checker type. */
export function lowerTupleUnionRead(L: Lowerer, expr: ts.ElementAccessExpression, obj: IrExpr, shape: IrRecordShape, indices: number[]): IrExpr {
  const loc = locOf(expr);
  const resultT = L.irTypeOf(expr);
  const index = L.lowerExpr(expr.argumentExpression);
  if (index.type.kind !== "f64") L.badType(expr.argumentExpression, L.typeOf(expr.argumentExpression));
  return receiverThenKey(L, expr, obj, index, (o, i) => {
    const elem = (n: number): IrExpr => {
      const f = shape.fields.find((x) => x.name === String(n))!;
      return L.coerceInto(expr, { kind: "recordGet", obj: o, shapeId: shape.id, field: f.name, single: true, type: f.type, loc }, resultT);
    };
    let chain = otherKeyRead(L, o, shape, keyText(L, i, expr.argumentExpression, loc), resultT, loc);
    for (let k = indices.length - 1; k >= 0; k--) {
      chain = { kind: "ternary", cond: isIndex(i, indices[k]!, loc), then: elem(indices[k]!), else_: chain, type: resultT, loc };
    }
    return chain;
  });
}

/** `t[which] = v`: the receiver, the index, then the value, evaluated
 * once each; the value stored into the chosen element. */
export function lowerTupleUnionWrite(L: Lowerer, expr: ElementWriteSite, target: ts.ElementAccessExpression, shape: IrRecordShape, indices: number[]): IrStmt {
  const loc = locOf(expr.at);
  const obj = L.lowerExpr(target.expression);
  const index = L.lowerExpr(target.argumentExpression);
  if (index.type.kind !== "f64") L.badType(target.argumentExpression, L.typeOf(target.argumentExpression));
  const value = L.lowerExpr(expr.right);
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
  let chain: IrStmt = otherKeyWrite(L, oRef, shape, keyText(L, iRef, target.argumentExpression, loc), vRef, indices.map(String), loc, (field, v2) =>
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
