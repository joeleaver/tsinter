/* Reads that meet a prototype literal's method (SEMANTICS.md S161,
 * frontend/types/proto-literal.ts), outside a direct call:
 *
 *   - `"m" in x` with a literal key: x's own data keys answer as for any
 *     record; P's method names answer whether x's prototype is P (Node's
 *     HasProperty walks the prototype chain).
 *   - Version 1 refuses by name: `x.m` or `x[k]` read as a value (method
 *     extraction, method identity, `typeof x.m`; a key that may spell a
 *     method name, or any string), an `in` test with a
 *     run-time key, and for-in over such a record (it would also list P's
 *     enumerable methods). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, type IrExpr, type SrcLoc } from "../../../ir/nodes.js";
import type { ProtoLiteral } from "../../types/proto-literal.js";
import { foldedStringKeyOf } from "../exprs/object-literal-keys.js";
import { keyIs, lowerKeyValue, provenKey } from "../exprs/literal-key.js";
import { heldFirst } from "../exprs/operand-hold.js";
import { pureReemittable } from "../exprs/operands.js";
import { protoIndex } from "./methods.js";
import { protoMethodOf, protoRecordsOf } from "./calls.js";

const S161 = "(SEMANTICS.md S161)";

/** The names a key expression may spell: its folded spelling (a literal, a
 * const, a template the checker types as one literal), each arm of a
 * union of string literals, or null where it may be any string. */
function keyNamesOf(L: Lowerer, k: ts.Expression): string[] | null {
  const folded = foldedStringKeyOf(L, k);
  if (folded !== null) return [folded];
  const t = L.typeOf(k);
  const arms = t.isUnionType() ? t.getTypes() : [t];
  const out: string[] = [];
  for (const arm of arms) {
    if (arm.isStringLiteralType()) out.push(arm.value);
    else if (!arm.isNumberLiteralType()) return null;
  }
  return out;
}

/** The prototype-literal method an element read may name (`x[k]`, x of a
 * prototype literal's record shape), or undefined. A key that may be any
 * string names the first literal's first method: the read is refused
 * either way. */
function elementMethodOf(L: Lowerer, e: ts.ElementAccessExpression): { lit: ProtoLiteral; name: string } | undefined {
  const lits = protoRecordsOf(L, e.expression);
  if (lits.length === 0) return undefined;
  const names = keyNamesOf(L, e.argumentExpression);
  for (const lit of lits) {
    if (names === null) return { lit, name: [...lit.methods.keys()][0]! };
    const name = names.find((n) => lit.methods.has(n));
    if (name !== undefined) return { lit, name };
  }
  return undefined;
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

/** `k in x` over a prototype literal's record shape, or undefined to take
 * the ordinary path (its own data keys). A method name answers whether
 * x's prototype is a literal that has it (one test per literal of the
 * shape that does). A key whose type names a method but which may hold
 * another string (SEMANTICS.md S162) is evaluated first, once, and
 * `otherwise` answers for that string on the receiver. */
export function lowerProtoIn(L: Lowerer, expr: ts.BinaryExpression, loc: SrcLoc, otherwise: (recv: IrExpr, key: IrExpr) => IrExpr): IrExpr | undefined {
  const lits = protoRecordsOf(L, expr.right);
  if (lits.length === 0) return undefined;
  const key = foldedStringKeyOf(L, expr.left);
  if (key === null) {
    L.unsupported("SC1090", expr, `an 'in' test with a run-time key on a '${lits[0]!.iface.name}', whose prototype may be a prototype literal ${S161}`);
  }
  const having = lits.filter((lit) => lit.methods.has(key));
  if (having.length === 0) return undefined;
  if (!provenKey(L, expr.left, key)) {
    const named = lowerKeyValue(L, expr.left);
    const recv = L.lowerExpr(expr.right);
    return heldFirst(L, named, [recv], "%rkk", loc, (k) => {
      const answer = (r: IrExpr): IrExpr => ({ kind: "ternary", cond: keyIs(k, key, loc), then: hasProto(L, having, r, loc), else_: otherwise(r, k), type: BOOL, loc });
      if (pureReemittable(recv)) return answer(recv);
      const t = L.declareHiddenLocal("%pin", recv.type);
      return { kind: "seqExpr", stmts: [{ kind: "varDecl", localId: t.id, init: recv, loc }], result: answer({ kind: "varRef", localId: t.id, type: recv.type, loc }), type: BOOL, loc };
    });
  }
  return hasProto(L, having, L.lowerExpr(expr.right), loc);
}

/** Is `recv`'s prototype one of the literals `having`? */
function hasProto(L: Lowerer, having: readonly ProtoLiteral[], recv: IrExpr, loc: SrcLoc): IrExpr {
  if (having.length === 1) return { kind: "recordProto", value: recv, proto: having[0]!.id, type: BOOL, loc };
  const tmp = L.declareHiddenLocal("%pin", recv.type);
  const ref: IrExpr = { kind: "varRef", localId: tmp.id, type: recv.type, loc };
  const test = having
    .map((lit): IrExpr => ({ kind: "recordProto", value: ref, proto: lit.id, type: BOOL, loc }))
    .reduce((left, right): IrExpr => ({ kind: "logical", op: "||", left, right, type: BOOL, loc }));
  return { kind: "seqExpr", stmts: [{ kind: "varDecl", localId: tmp.id, init: recv, loc }], result: test, type: BOOL, loc };
}

/** Refuses for-in over a prototype literal's record. */
export function fenceProtoForIn(L: Lowerer, stmt: ts.ForInStatement): void {
  const index = protoIndex(L);
  if (index === undefined || index.all.length === 0) return;
  const lit = protoRecordsOf(L, stmt.expression)[0];
  if (lit !== undefined) {
    L.unsupported("SC1090", stmt.expression, `a for-in loop over a '${lit.iface.name}' (its prototype may be a prototype literal, whose methods are enumerable) ${S161}`);
  }
}
