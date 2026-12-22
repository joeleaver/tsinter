/* `await` of a `void | T` in void mode (types/void-slot.ts, SEMANTICS.md
 * S083).
 *
 * What a `() => void` call gave is awaited as a promise adopts it; any
 * other member is awaited as in the union without that arm. The value is a
 * member of the same kind of union: the kept value itself where a promise
 * adopts nothing of it, and undefined where one does (the value of an
 * adopted promise is not kept, GH #686). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, type IrExpr, type IrStmt, type IrType, typeKey, UNDEFINED_T, VOID_RESULT, VOID_VALUE } from "../../../ir/nodes.js";
import { givenInto, takesGiven } from "./given-value.js";
import { undefinedLit } from "./settle.js";
import { asKept, keptUnlessAdopted, valueTag } from "./void-kept.js";
import { adoptVoid } from "./void-narrow.js";

/** `await operand`, a `void | T`, by `awaited`, which awaits a void call's
 * value (voidResult) and a member of the union without its arm. */
export function awaitVoidUnion(L: Lowerer, operand: IrExpr & { type: { kind: "union" } }, awaited: (operand: IrExpr) => IrExpr): IrExpr {
  const { loc } = operand;
  const { unionId } = operand.type;
  const tag = valueTag(L, unionId);
  const sorted = (arms: readonly IrType[]): IrType => {
    const own = new Map(arms.map((a) => [typeKey(a), a] as const));
    return { kind: "union", unionId: L.unions.intern([...own.values()].sort((a, b) => (typeKey(a) < typeKey(b) ? -1 : 1))) };
  };
  const local = L.declareHiddenLocal("%awaited", operand.type);
  const held: IrExpr = { kind: "varRef", localId: local.id, type: operand.type, loc };
  const rest = sorted(L.unions.get(unionId)!.arms.filter((_, i) => i !== tag));
  const other = awaited(L.coerceToExpected(held, rest));
  const { type } = other;
  const arms = type.kind === "void" ? [] : type.kind === "union" ? L.unions.get(type.unionId)!.arms : [type];
  const result = sorted([UNDEFINED_T, VOID_VALUE, ...arms]);
  const run = (expr: IrExpr): IrStmt => ({ kind: "exprStmt", expr, loc });
  const kept = asKept(L, held);
  const own = { ...keptUnlessAdopted(L, kept), type: VOID_RESULT } as IrExpr;
  const adopted: IrExpr = { kind: "seqExpr", stmts: [run(awaited({ ...kept, type: VOID_RESULT } as IrExpr))], result: L.coerceToExpected(own, result), type: result, loc };
  const plain: IrExpr = type.kind === "void"
    ? { kind: "seqExpr", stmts: [run(other)], result: L.coerceToExpected(undefinedLit(loc), result), type: result, loc }
    : L.coerceToExpected(other, result);
  return {
    kind: "seqExpr",
    stmts: [{ kind: "varDecl", localId: local.id, init: operand, loc }],
    result: { kind: "ternary", cond: { kind: "unionIsTag", unionId, tag, negated: false, value: held, type: BOOL, loc }, then: adopted, else_: plain, type: result, loc },
    type: result,
    loc,
  };
}

/** The kept value `expr`, which the callback of a promise's `then`, `catch`
 * or `finally` returns (at `node`) as a `void | PromiseLike<void>`, or null:
 * another value, or another place. Only the promise ever sees it, so what it
 * does not adopt needs no place (the value it fulfils with: #686). */
export function handedToPromise(L: Lowerer, node: ts.Node, expr: IrExpr, expected: IrType): IrExpr | null {
  if (expr.type.kind !== "voidResult" || !takesGiven(L, expected)) return null;
  let at = node;
  while (ts.isParenthesizedExpression(at.parent) || ts.isConditionalExpression(at.parent) || ts.isBinaryExpression(at.parent)) at = at.parent;
  if (ts.isReturnStatement(at.parent)) at = at.parent;
  let fn: ts.Node = at.parent;
  if (ts.isReturnStatement(at)) while (!ts.isFunctionLike(fn)) fn = fn.parent;
  if (!(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) || !(ts.isReturnStatement(at) || fn.body === at)) return null;
  const call = fn.parent;
  if (!ts.isCallExpression(call) || !call.arguments.some((a) => a === fn) || !ts.isPropertyAccessExpression(call.expression)) return null;
  if (!["then", "catch", "finally"].includes(call.expression.name.text) || L.mapTypeOf(L.typeOf(call.expression.expression))?.kind !== "promise") return null;
  return givenInto(L, adoptVoid(L, expr), expected);
}
