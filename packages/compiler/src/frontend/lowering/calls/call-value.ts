/* The callee-as-value call, lowerCallInner's last form (calls/call-inner.ts
 * dispatches here). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  DYN,
  IrExpr,
  IrStmt,
  IrType,
  spellsRest,
  canBoxFuncIntoDyn,
  SrcLoc,
} from "../../../ir/nodes.js";
import { passedAsItIs, spreadsTuple } from "./tuple-spread.js";
import { isJsSourceFile } from "../../program.js";
import { undefIterGuard } from "../exprs/undef-guards.js";
import { slotTakesAbsent } from "../fn-value-arity.js";
import { omittedArgFor, type ParamShape } from "./params.js";
import { lowerKnownMathCall } from "../island/method-calls.js";
import { lowerPrimitiveProtoCall } from "./proto-methods.js";
import { lowerSpreadArgsCall, spreadNeedsRuntimeArity } from "./spread-args.js";
import { calleeNameOf, elementCallBindsThis, v8Callee } from "./call-printer.js";

/** The last forms: the element spelling of a primitive method call, then the
 * callee evaluated as a value and called through it (func values, hybrids,
 * checked-dynamic callees, spread and island-rest calls). */
export function lowerCallThroughValue(L: Lowerer, expr: ts.CallExpression, loc: SrcLoc): IrExpr {
  // The ELEMENT spelling of a primitive method call — `x['toString']()`,
  // `s['charAt'](0)`: JS resolves it exactly like the dot form, so the
  // literal-keyed shapes with a static lowering route there before the
  // callee-as-value path could fence on the member read.
  if (
    ts.isElementAccessExpression(expr.expression) &&
    !expr.expression.questionDotToken &&
    !expr.questionDotToken &&
    ts.isStringLiteralLike(expr.expression.argumentExpression)
  ) {
    const memberName = expr.expression.argumentExpression.text;
    // ts7's getSymbolAtLocation does not resolve element accesses; the
    // member symbol comes from the receiver's (apparent) type instead —
    // same provenance answer as the dot spelling's name symbol.
    const recvType = L.typeOf(expr.expression.expression);
    const memberSym = L.checker.getPropertyOfType(recvType, memberName);
    const prim = lowerPrimitiveProtoCall(
      L,
      expr,
      expr.expression.expression,
      memberName,
      memberSym,
    );
    if (prim) return prim;
  }
  // A const that is a Math method: the method's direct call (GH #1105).
  const math = lowerKnownMathCall(L, expr, loc);
  if (math !== null) return math;
  // Everything else: evaluate the callee as a value and call through it
  // (func-typed locals/params/captures, self-recursion, IIFEs, results of
  // calls). tsc guarantees the callee is callable; anything that lowers to
  // a non-func IR type was already rejected while lowering the callee.
  return callThroughValue(L, expr, L.lowerExpr(expr.expression), loc);
}

/** The call `expr` through `callee`, the value of its callee expression. */
export function callThroughValue(L: Lowerer, expr: ts.CallExpression, callee: IrExpr, loc: SrcLoc): IrExpr {
  // HYBRID (function-with-properties) values call through their %call slot.
  if (callee.type.kind === "record") callee = L.hybridCallUnwrap(callee);
  // A CHECKED-DYNAMIC callee — `fn(a, b)` where fn is an implicit-any
  // JS binding (the mustCall body's `fn(...args)`), a dyn capture, or a
  // keyed read off a dyn value: the dynCall boundary. Arguments convert
  // INTO dyn (typed values through dynFrom — closures box); the boxed
  // thunk validates them against the callee's declared signature and a
  // non-function callee throws Node's catchable "<name> is not a
  // function" TypeError. The result is dyn (checked per use like every
  // any-origin value). Spread arguments keep their fence.
  if (callee.type.kind === "dyn") {
    if (expr.arguments.some((a) => ts.isSpreadElement(a))) {
      // The runtime-arity lane: a dyn callee is already boxed — the
      // spread-marked dynCall applies through a fresh dyn argument
      // array (lowerSpreadArgsCall). Sources outside it keep the fence.
      const spreadServed = lowerSpreadArgsCall(L, expr, callee, loc);
      if (spreadServed) return spreadServed;
      L.unsupported("SC1090", expr, "spread arguments in calls through 'unknown' values");
    }
    const calleeName = calleeNameOf(L, expr.expression);
    const args = expr.arguments.map((a) => L.lowerExprExpecting(a, DYN));
    // GH #133: an element callee binds `this` to its receiver.
    const recvThis = elementCallBindsThis(expr, callee, L.chainHandled);
    return { kind: "dynCall", callee, calleeName, args, ...(recvThis ? { recvThis: true as const } : {}), type: DYN, loc };
  }
  if (callee.type.kind !== "func") {
    L.badType(expr.expression, L.typeOf(expr.expression));
  }
  // A SPELLED-REST func value (restAbi "array" or "jsval", GH #725): the
  // type spells its rest container as the last parameter, so the call
  // completes exactly as a direct call to the function does (valueCallArgs).
  // A spread landing on a fixed position, or into an island rest, takes
  // the runtime-arity lane below.
  if (spellsRest(callee.type) && !spreadNeedsRuntimeArity(valueCallShapes(L, callee.type), expr.arguments)) {
    return testedCall(L, expr, callee, callee.type, loc);
  }
  // A SPREAD argument on a func-typed callee — the rest-forwarding
  // idiom (`(...args) => from(...args)`): the runtime-arity lane boxes
  // or marshals the callee and applies through a runtime-built argument
  // list (lowerSpreadArgsCall). Shapes outside its lanes fall through
  // to the historical fences.
  if (expr.arguments.some((a) => ts.isSpreadElement(a))) {
    const spreadServed = lowerSpreadArgsCall(L, expr, callee, loc);
    if (spreadServed) return spreadServed;
  }
  // A JS call with MORE arguments than the callee's lowered signature
  // (`cb(1, 'x')` where the mustCall wrapper's inferred type declared
  // fewer params — tsc's JS world doesn't police arity): ride the
  // checked-dynamic boundary — box the callee, dynCall — which delivers
  // JS arity exactly (the thunk ignores extras). Result dyn, checked
  // per use like every any-origin value.
  if (
    (expr.arguments.length > callee.type.params.length || callee.type.rest === true) &&
    isJsSourceFile(expr.getSourceFile()) &&
    !expr.arguments.some((a) => ts.isSpreadElement(a)) &&
    canBoxFuncIntoDyn(callee.type, (id) => L.shapes.get(id), (id) => L.unions.get(id))
  ) {
    const calleeName = calleeNameOf(L, expr.expression);
    const args = expr.arguments.map((a) => L.lowerExprExpecting(a, DYN));
    const boxed: IrExpr = { kind: "dynFrom", value: callee, type: DYN, loc };
    return { kind: "dynCall", callee: boxed, calleeName, args, type: DYN, loc };
  }
  return testedCall(L, expr, callee, callee.type, loc);
}

/** The call `expr` of the func value `callee`, of type `t`, tested where it
 * may hold undefined. Unit U (S119 (a)): calling that is Node's catchable
 * `TypeError: <f> is not a function`, the callee as V8 prints it (a callee
 * it does not print meets the named fence). */
function testedCall(L: Lowerer, expr: ts.CallExpression, callee: IrExpr, t: IrType & { kind: "func" }, loc: SrcLoc): IrExpr {
  const args = valueCallArgs(L, t, expr.arguments, loc, expr);
  const tuple = spreadsTuple(L, expr.arguments);
  const spelled = v8Callee(expr.expression);
  const message =
    tuple && !passedAsItIs(expr.arguments)
      ? "Function.prototype.apply was called on undefined, which is a undefined and not a function"
      : spelled === null
        ? null
        : `${spelled} is not a function`;
  const checked = undefIterGuard(L, callee, message, loc);
  if (checked === callee || !tuple) return { kind: "callValue", callee: checked, args, type: t.ret, loc };
  // Node runs the arguments before it tests the function.
  const stmts: IrStmt[] = [];
  const [fn, ...held] = [callee, ...args].map((init): IrExpr => {
    const { id: localId } = L.declareHiddenLocal("%called", init.type);
    stmts.push({ kind: "varDecl", localId, init, loc });
    return { kind: "varRef", localId, type: init.type, loc };
  });
  const result: IrExpr = { kind: "callValue", callee: undefIterGuard(L, fn!, message, loc), args: held, type: t.ret, loc };
  return { kind: "seqExpr", stmts, result, type: t.ret, loc };
}

/** The parameter shapes a call through a SPELLED-REST func value
 * completes against: each fixed slot required, or omittable when it takes
 * the absent value (an optional or defaulted parameter's `T | undefined`,
 * a dynamic slot), and the last slot the rest container — a typed rest's
 * array or tuple, or the island rest's engine array. */
function valueCallShapes(L: Lowerer, t: IrType & { kind: "func" }): ParamShape[] {
  const fixed = t.params.slice(0, -1).map((type) => fixedShape(L, type));
  return [...fixed, { type: t.params[t.params.length - 1]!, mode: t.restAbi === "jsval" ? "islandRest" : "rest" }];
}

const fixedShape = (L: Lowerer, type: IrType): ParamShape => ({ type, mode: slotTakesAbsent(L, type) ? "omittable" : "required" });

/** The arguments of a call through a func VALUE of type `t` — the one
 * completion every callee-as-value site uses. A spelled rest (GH #725)
 * completes as a direct call does (completeArgs: fixed slots positionally,
 * the surplus packed into the rest container, spreads into a typed rest
 * included). Any other signature takes its arguments positionally, and a
 * call omitting a trailing parameter passes that slot's absent value
 * (optional-param func TYPES map `x?: T` as `T | undefined`, and tsc
 * admits omitting the optional suffix — the interned undefined arm, the
 * dyn undefined for a checked-dynamic slot, the engine undefined for an
 * island slot); a missing parameter with no absent value is a call form
 * this surface does not model, refused by name. */
export function valueCallArgs(
  L: Lowerer,
  t: IrType & { kind: "func" },
  argNodes: readonly ts.Expression[],
  loc: SrcLoc,
  blame: ts.Node,
): IrExpr[] {
  if (spellsRest(t)) return L.completeArgs(argNodes, valueCallShapes(L, t), loc, blame);
  // A tuple's items are arguments of their own (tuple-spread.ts).
  if (t.rest !== true && argNodes.some((a) => ts.isSpreadElement(a))) return L.completeArgs(argNodes, t.params.map((type) => fixedShape(L, type)), loc, blame);
  const params = t.params;
  const args = argNodes.map((a, i) => L.lowerExprExpecting(a, params[i]));
  for (let i = args.length; i < params.length; i++) {
    const absent = omittedArgFor(L, params[i]!, loc);
    if (!absent) {
      L.unsupported("SC1090", blame, "calls omitting a non-optional parameter of the callee's type");
    }
    args.push(absent);
  }
  return args;
}
