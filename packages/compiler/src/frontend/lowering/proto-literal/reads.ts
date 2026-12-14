/* Reads that meet a prototype literal's method (SEMANTICS.md S161,
 * frontend/types/proto-literal.ts), outside a direct call:
 *
 *   - `"m" in x` with a literal key: x's own data keys answer as for any
 *     record; P's method names answer whether x's prototype is P (Node's
 *     HasProperty walks the prototype chain).
 *   - Version 1 refuses by name: `x.m` or `x["m"]` read as a value (method
 *     extraction, method identity, `typeof x.m`), an `in` test with a
 *     run-time key, and for-in over such a record (it would also list P's
 *     enumerable methods). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, type IrExpr, type SrcLoc } from "../../../ir/nodes.js";
import type { ProtoLiteral } from "../../types/proto-literal.js";
import { protoIndex } from "./methods.js";
import { protoMethodOf, protoRecordOf } from "./calls.js";

const S161 = "(SEMANTICS.md S161)";

/** The prototype-literal method an element read with a literal key names. */
function elementMethodOf(L: Lowerer, e: ts.ElementAccessExpression): { lit: ProtoLiteral; name: string } | undefined {
  const k = e.argumentExpression;
  if (!ts.isStringLiteralLike(k)) return undefined;
  const lit = protoRecordOf(L, e.expression);
  return lit !== undefined && lit.methods.has(k.text) ? { lit, name: k.text } : undefined;
}

/** Refuses a prototype-literal method read as a value (lowerExprUntagged's
 * hook: a direct call never lowers its callee as a value). */
export function fenceProtoMethodRead(L: Lowerer, expr: ts.Expression): void {
  const index = protoIndex(L);
  if (index === undefined || index.all.length === 0) return;
  const hit = ts.isPropertyAccessExpression(expr) ? protoMethodOf(L, expr) : ts.isElementAccessExpression(expr) ? elementMethodOf(L, expr) : undefined;
  if (hit !== undefined) {
    L.unsupported("SC1090", expr, `the prototype-literal method '${hit.lit.iface.name}.${hit.name}' read as a value (method extraction or identity; call it directly) ${S161}`);
  }
}

/** `k in x` over a prototype literal's record, or undefined to take the
 * ordinary path (its own data keys). */
export function lowerProtoIn(L: Lowerer, expr: ts.BinaryExpression, loc: SrcLoc): IrExpr | undefined {
  const index = protoIndex(L);
  if (index === undefined || index.all.length === 0) return undefined;
  const lit = protoRecordOf(L, expr.right);
  if (lit === undefined) return undefined;
  let k: ts.Expression = expr.left;
  while (ts.isParenthesizedExpression(k)) k = k.expression;
  if (!ts.isStringLiteralLike(k)) {
    L.unsupported("SC1090", expr, `an 'in' test with a run-time key on a '${lit.iface.name}', whose prototype may be a prototype literal ${S161}`);
  }
  if (!lit.methods.has(k.text)) return undefined;
  const recv = L.lowerExpr(expr.right);
  return { kind: "recordProto", value: recv, proto: lit.id, type: BOOL, loc };
}

/** Refuses for-in over a prototype literal's record. */
export function fenceProtoForIn(L: Lowerer, stmt: ts.ForInStatement): void {
  const index = protoIndex(L);
  if (index === undefined || index.all.length === 0) return;
  const lit = protoRecordOf(L, stmt.expression);
  if (lit !== undefined) {
    L.unsupported("SC1090", stmt.expression, `a for-in loop over a '${lit.iface.name}' (its prototype may be a prototype literal, whose methods are enumerable) ${S161}`);
  }
}
