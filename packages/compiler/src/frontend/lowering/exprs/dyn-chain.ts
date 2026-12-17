/* The tail of an optional chain over a dynamic value: `x?.a.b`,
 * `x?.a.m()`, `x?.[i].b` where the checker types `x` `any` or `unknown`.
 *
 * JS short-circuits the whole tail when `x` is null or undefined, and only
 * then: `x?.a.b` throws when `x.a` is undefined. So the tail lowers inside
 * the guard, as optional-chain.ts does for a typed receiver, where every
 * value it meets is one the program read. Reading a member of the finished
 * `x?.a` instead cannot tell the two undefineds apart. */
import * as ts from "../../ts7/adapter.js";
import { BOOL, DYN, JSVAL, type IrExpr } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { lowerReceiver } from "../isarray-narrowing.js";
import type { Lowerer } from "../lowerer.js";
import { chainGuardedByQuestionDot, chainTailDot, insideHandledChain } from "./optional-chain.js";

/** `expr` as the tail of a chain whose guarded receiver is a dynamic value,
 * lowered whole; null when it is no such tail. */
export function lowerDynChainTail(
  L: Lowerer, expr: ts.CallExpression | ts.PropertyAccessExpression | ts.ElementAccessExpression,
): IrExpr | null {
  if (!L.sharedDynamic) return null;
  const dot = chainTailDot(L, expr);
  if (dot === null) return null;
  const recvNode = dot.expression;
  const kind = L.mapTypeOf(L.typeOf(recvNode))?.kind;
  if (kind !== "dyn" && kind !== "jsval") return null;
  const value = lowerReceiver(L, recvNode);
  if (value.type.kind !== "dyn" && value.type.kind !== "jsval") return null;
  const receiver = L.jsvalIn(value, recvNode);
  const loc = locOf(expr);
  const id = `chain.${L.chainCounter++}`;
  const body = insideGuard(L, dot, { kind: "chainRecv", id, type: JSVAL, loc: locOf(recvNode) }, () => L.lowerExpr(expr));
  return { kind: "optChain", id, receiver, body: L.jsvalIn(body, expr), type: JSVAL, loc };
}

type ChainStep = ts.PropertyAccessExpression | ts.ElementAccessExpression;

/** `lower()`, with the receiver of the `?.` step `dot` read as `recv` and
 * its test passed. */
function insideGuard(L: Lowerer, dot: ChainStep, recv: IrExpr, lower: () => IrExpr): IrExpr {
  L.chainRecvByNode.set(dot.expression, recv);
  L.chainHandled.add(dot);
  try {
    return lower();
  } finally {
    L.chainRecvByNode.delete(dot.expression);
    L.chainHandled.delete(dot);
  }
}

/** `delete x?.a.b`: `del()`, the delete of `target` over a dynamic value,
 * or true where the chain short-circuits before it. */
export function lowerDynChainDelete(L: Lowerer, target: ChainStep, del: () => IrExpr): IrExpr {
  const own = target.questionDotToken !== undefined && !L.chainHandled.has(target);
  const dot = own ? target : chainTailDot(L, target);
  const kind = dot === null ? undefined : L.mapTypeOf(L.typeOf(dot.expression))?.kind;
  if (dot === null || (kind !== "dyn" && kind !== "jsval")) return del();
  const loc = locOf(target);
  const t = L.declareHiddenLocal("%chain", JSVAL);
  const recv: IrExpr = { kind: "varRef", localId: t.id, type: JSVAL, loc };
  const value = L.lowerExprExpecting(dot.expression, JSVAL);
  return {
    kind: "seqExpr",
    stmts: [{ kind: "varDecl", localId: t.id, init: value, loc }],
    result: {
      kind: "ternary",
      cond: { kind: "dynTest", test: "nullish", value: { kind: "dynFromJsval", value: recv, type: DYN, loc }, type: BOOL, loc },
      then: { kind: "boolLit", value: true, type: BOOL, loc },
      else_: insideGuard(L, dot, recv, del),
      type: BOOL,
      loc,
    },
    type: BOOL,
    loc,
  };
}

/** Is `recv`, the receiver of a dynamic member read, the finished value of
 * a chain that may have short-circuited? The read then answers undefined
 * for undefined. Inside a guard whose test has passed it throws, as Node
 * does. */
export function dynChainPending(L: Lowerer, recv: ts.Expression): boolean {
  return chainGuardedByQuestionDot(recv) && !insideHandledChain(L, recv);
}
