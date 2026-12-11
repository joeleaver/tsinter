/* The callee-as-value call, lowerCallInner's last form (calls/call-inner.ts
 * dispatches here). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  DYN,
  IrExpr,
  JSVAL,
  canBoxFuncIntoDyn,
  SrcLoc,
} from "../../../ir/nodes.js";
import { isJsSourceFile } from "../../program.js";
import { undefIterGuard } from "../exprs/undef-guards.js";
import { calleeSpelling } from "./call.js";
import { omittedArgFor } from "./params.js";
import { lowerPrimitiveProtoCall } from "./proto-methods.js";
import { lowerSpreadArgsCall } from "./spread-args.js";
import { elementCallOf, v8CallSpelling } from "./v8-spelling.js";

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
  // Everything else: evaluate the callee as a value and call through it
  // (func-typed locals/params/captures, self-recursion, IIFEs, results of
  // calls). tsc guarantees the callee is callable; anything that lowers to
  // a non-func IR type was already rejected while lowering the callee.
  // HYBRID (function-with-properties) values call through their %call slot.
  let callee = L.lowerExpr(expr.expression);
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
    const args = expr.arguments.map((a) => L.lowerExprExpecting(a, DYN));
    // GH #133: an element callee binds `this` to its receiver.
    const { recvThis, elemSpelling } = elementCallOf(expr, callee);
    const calleeName = elemSpelling ?? v8CallSpelling(expr.expression) ?? "value";
    return { kind: "dynCall", callee, calleeName, args, ...(recvThis ? { recvThis: true as const } : {}), type: DYN, loc };
  }
  if (callee.type.kind !== "func") {
    L.badType(expr.expression, L.typeOf(expr.expression));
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
  // An ISLAND-REST func value called directly (`f(1, 2)` where f is the
  // --dynamic `(...args) =>` lambda): the type SPELLS its trailing
  // engine-array param — complete the call exactly like completeArgs'
  // island pack (fixed slots positionally, missing ones with the
  // engine's undefined, the surplus marshaled into one fresh engine
  // array). JS arity, no runtime machinery.
  if (
    callee.type.rest === true &&
    callee.type.restAbi === "jsval" &&
    callee.type.params.length >= 1 &&
    callee.type.params[callee.type.params.length - 1]!.kind === "jsval" &&
    !expr.arguments.some((a) => ts.isSpreadElement(a))
  ) {
    const fixed = callee.type.params.slice(0, -1);
    const args: IrExpr[] = fixed.map((p, i) => {
      const a = expr.arguments[i];
      if (a) return L.lowerExprExpecting(a, p);
      const absent = omittedArgFor(L, p, loc);
      if (!absent) {
        L.unsupported("SC1090", expr, "calls omitting a non-optional parameter of the callee's type");
      }
      return absent;
    });
    const restArgs = expr.arguments.slice(fixed.length).map((a) => L.lowerExprExpecting(a, JSVAL));
    args.push({ kind: "jsOp", op: "arrLit", args: restArgs, type: JSVAL, loc });
    return { kind: "callValue", callee, args, type: callee.type.ret, loc };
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
    const args = expr.arguments.map((a) => L.lowerExprExpecting(a, DYN));
    const calleeName = v8CallSpelling(expr.expression) ?? "value";
    const boxed: IrExpr = { kind: "dynFrom", value: callee, type: DYN, loc };
    return { kind: "dynCall", callee: boxed, calleeName, args, type: DYN, loc };
  }
  const params = callee.type.params;
  const args = expr.arguments.map((a, i) => L.lowerExprExpecting(a, params[i]));
  // Optional-param func TYPES map their `x?: T` slots as `T | undefined`
  // ABI unions, and tsc admits calls that omit the optional suffix —
  // complete the missing trailing args with the interned undefined arm,
  // exactly what completeArgs does for direct calls (the ABI stays
  // count-exact). A missing arg whose param has no undefined arm means
  // the callee value's type spelled a required param tsc let the caller
  // skip — not a shape this surface models; fence.
  for (let i = args.length; i < params.length; i++) {
    // A missing argument completes with the slot's absent value — the
    // interned undefined arm, the dyn undefined for checked-dynamic
    // slots (a JS-inferred wrapper like mustCall's, called short), or
    // the engine undefined for island slots.
    const absent = omittedArgFor(L, params[i]!, loc);
    if (!absent) {
      L.unsupported("SC1090", expr, "calls omitting a non-optional parameter of the callee's type");
    }
    args.push(absent);
  }
  // Unit U (S119 (a)): a function-typed value holding undefined, called —
  // Node's catchable `TypeError: <f> is not a function` (V8's spelling
  // of a plain callee; anything else meets the named fence).
  const spelled = calleeSpelling(expr.expression);
  const checked = undefIterGuard(L, callee, spelled === null ? null : `${spelled} is not a function`, loc);
  return { kind: "callValue", callee: checked, args, type: callee.type.ret, loc };
}
