/* Calls with spread arguments, and island calls' primitive results. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { DYN, IrExpr, JSVAL, STRING, SrcLoc, canBoxFuncIntoDyn, canConvertToDyn } from "../../../ir/nodes.js";
import { asDynOperand } from "../exprs/unary.js";
import { isJsSourceFile, locOf } from "../../program.js";
import type { ParamShape } from "./params.js";
import { calleeNameOf, elementCallBindsThis, v8Source } from "./call-printer.js";

/** An island call result the .d.ts DECLARES as a primitive exits eagerly
 * to that static type — the member-read rule's call sibling (see the
 * getProp lowering in exprs/expr-member.ts): primitives copy by value, every
 * static consumer works on the result, and a lying declaration throws the
 * catchable TypeError. Chain-handled forms stay jsval (the optChain's
 * unit path is the engine's undefined). */
export function islandPrimitiveExit(L: Lowerer, call: ts.CallExpression, result: IrExpr): IrExpr {
  if (call.questionDotToken) return result;
  if (ts.isPropertyAccessExpression(call.expression) && call.expression.questionDotToken) return result;
  const declared = L.mapTypeOf(L.typeOf(call));
  if (declared && (declared.kind === "f64" || declared.kind === "bool" || declared.kind === "string")) {
    return { kind: "jsExit", value: result, type: declared, loc: result.loc };
  }
  return result;
}

/** The RUNTIME-ARITY spread call — `f(...args)`, the rest-forwarding idiom
   * (`const f = (...args) => from(...args)`): a spread whose length is a
   * runtime fact has no home in the compile-time completion, so the call
   * rides a dynamic boundary instead. Two lanes, picked by the spread
   * source's tier:
   *
   * - CHECKED-DYNAMIC (dyn spread sources — a JS rest binding, a dyn
   *   value): box the callee (dynFrom; a dyn callee is already boxed),
   *   convert every argument into dyn, and emit the spread-marked dynCall
   *   — the emitters build one fresh dyn argument array (spreads flatten
   *   left-to-right, non-iterables throw V8's TypeError) and apply through
   *   it; the boxed thunk delivers JS arity exactly. Result dyn, checked
   *   per use like every any-origin value.
   * - ISLAND (a jsval spread source — the --dynamic rest binding is the
   *   engine's own arguments array): marshal the callee in and emit jsOp
   *   callSpread — the prelude helper's REAL `f(...pre, ...s)`, so
   *   iterator protocols and the not-iterable TypeError are the engine's
   *   own. One trailing spread after the fixed arguments is the modeled
   *   shape (exactly the forwarding idiom).
   *
   * Answers null when neither lane fits (typed .ts spreads keep
   * completeArgs' rest packing and its fences). JS sources only — the
   * same guard as the over-arity dynCall precedent. */
  export function lowerSpreadArgsCall(L: Lowerer, expr: ts.CallExpression, callee: IrExpr, loc: SrcLoc): IrExpr | null {
    if (!isJsSourceFile(expr.getSourceFile())) return null;
    if (!expr.arguments.some((a) => ts.isSpreadElement(a))) return null;
    if (callee.type.kind !== "dyn" && callee.type.kind !== "func" && callee.type.kind !== "jsval") return null;
    const calleeName = calleeNameOf(L, expr.expression);
    // Lower every argument ONCE, in source order (the IR nests them in
    // exactly this order, so runtime evaluation order is JS's).
    const parts = expr.arguments.map((a) =>
      ts.isSpreadElement(a)
        ? { spreadOf: a.expression, node: null, v: L.lowerExpr(a.expression) }
        : { spreadOf: null, node: a as ts.Expression, v: L.lowerExpr(a) },
    );
    const spreadParts = parts.filter((p) => p.spreadOf !== null);
    const getR = (id: string) => L.shapes.get(id);
    const getU = (id: string) => L.unions.get(id);
    const anyJsvalSpread = spreadParts.some((p) => p.v.type.kind === "jsval");
    if (
      !anyJsvalSpread &&
      (callee.type.kind === "dyn" || (callee.type.kind === "func" && canBoxFuncIntoDyn(callee.type, getR, getU))) &&
      spreadParts.every((p) => p.v.type.kind === "dyn" || canConvertToDyn(p.v.type, getR, getU))
    ) {
      const args: IrExpr[] = [];
      const spreads: { arg: number; what: string }[] = [];
      for (const p of parts) {
        if (p.spreadOf !== null) {
          // The spelling rides along for V8's nullish spread-call
          // TypeError ("v is not iterable (cannot read property ...)").
          spreads.push({ arg: args.length, what: v8Source(p.spreadOf) ?? "" });
          args.push(L.coerceInto(p.spreadOf, p.v, DYN));
        } else {
          args.push(L.coerceInto(p.node!, p.v, DYN));
        }
      }
      const boxed = callee.type.kind === "dyn" ? callee : L.coerceInto(expr.expression, callee, DYN);
      const recvThis = elementCallBindsThis(expr, boxed, L.chainHandled);
      return { kind: "dynCall", callee: boxed, calleeName, args, spreads, ...(recvThis ? { recvThis: true as const } : {}), type: DYN, loc };
    }
    if (
      spreadParts.length > 0 &&
      spreadParts.every((p) => p.v.type.kind === "jsval") &&
      (callee.type.kind === "jsval" || callee.type.kind === "func")
    ) {
      if (spreadParts.length !== 1 || parts[parts.length - 1]!.spreadOf === null) {
        L.unsupported(
          "SC1090",
          expr,
          "spread arguments before positional arguments in island calls (one trailing spread after the fixed arguments is the supported form)",
        );
      }
      const f = L.coerceInto(expr.expression, callee, JSVAL);
      const pre: IrExpr[] = parts
        .slice(0, -1)
        .map((p) => L.coerceInto(p.node!, p.v, JSVAL));
      const preArr: IrExpr = { kind: "jsOp", op: "arrLit", args: pre, type: JSVAL, loc };
      const last = parts[parts.length - 1]!;
      // The spelling rides in `name` for V8's nullish spread-call
      // TypeError ("v is not iterable (cannot read property ...)"), the
      // callee's in `spelling` for "<f> is not a function".
      const recvThis = elementCallBindsThis(expr, f, L.chainHandled);
      return { kind: "jsOp", op: "callSpread", name: v8Source(last.spreadOf!) ?? "", spelling: calleeName, ...(recvThis ? { recvThis: true as const } : {}), args: [f, preArr, last.v], type: JSVAL, loc };
    }
    // No lane fits (a spread source outside both tiers, a callee neither
    // boxable nor marshalable, mixed dyn/jsval spreads): fence HERE — the
    // arguments are already lowered, and falling back to the historical
    // per-site fences would lower them a second time (duplicate lambda
    // lifts, duplicated diagnostics).
    L.unsupported("SC1090", expr, "spread arguments");
  }

/** True when a spread argument lands where the compile-time completion
   * cannot take it — a FIXED parameter position, or a dynamic rest slot
   * (dynRest/islandRest, whose packs are built per-argument): the shapes
   * the runtime-arity lane (lowerSpreadArgsCall) serves. Typed `rest`
   * slots keep completeArgs' same-element spread packing. */
  export function spreadNeedsRuntimeArity(shapes: readonly ParamShape[], argNodes: readonly ts.Expression[]): boolean {
    const restAt = shapes.findIndex((s) => s.mode === "rest" || s.mode === "dynRest" || s.mode === "islandRest");
    return argNodes.some(
      (a, i) =>
        ts.isSpreadElement(a) && (restAt < 0 || i < restAt || shapes[restAt]!.mode !== "rest"),
    );
  }

/** `o.m(...xs)` on the checked-dynamic `recv` of the one-world lanes: the
 * island method form below over the same value. Null for a call with no
 * spread; a spread that is not the one last argument refuses. */
export function dynMethodSpreadCall(L: Lowerer, expr: ts.CallExpression, recv: IrExpr, method: string): IrExpr | null {
  const at = expr.arguments.findIndex((a) => ts.isSpreadElement(a));
  if (at < 0) return null;
  if (!L.sharedDynamic || at !== expr.arguments.length - 1) {
    L.unsupported("SC1090", expr, "spread arguments in calls through 'unknown' values");
  }
  return asDynOperand(islandMethodSpreadCall(L, expr, L.coerceToExpected(recv, JSVAL), method, locOf(expr)));
}

/** `o.m(...pre, ...s)` / `o["m"](...)` on an island receiver (board #243):
 * jsOp callSpread's METHOD form — args (receiver, pre, spread, the method
 * name, the callee spelling for "<x> is not a function"), the receiver
 * read once, `this` bound to it, the spread through the iterator protocol
 * with V8's texts. One trailing spread after plain arguments, as for a
 * function callee; other spread shapes keep the fence. */
export function islandMethodSpreadCall(
  L: Lowerer,
  expr: ts.CallExpression,
  receiver: IrExpr,
  method: string,
  loc: SrcLoc,
): IrExpr {
  const args = expr.arguments;
  const last = args[args.length - 1]!;
  if (!ts.isSpreadElement(last) || args.slice(0, -1).some((a) => ts.isSpreadElement(a))) {
    L.unsupported(
      "SC1090",
      expr,
      "spread arguments before positional arguments in island calls (one trailing spread after the fixed arguments is the supported form)",
    );
  }
  const spread = last as ts.SpreadElement;
  const leading = args.slice(0, -1).map((a) => L.jsvalIn(L.lowerExpr(a), a));
  const spreadV = L.jsvalIn(L.lowerExpr(spread.expression), spread.expression);
  const str = (value: string): IrExpr => ({ kind: "jsMarshal", value: { kind: "strLit", value, type: STRING, loc }, type: JSVAL, loc });
  const calleeName = calleeNameOf(L, expr.expression);
  const result: IrExpr = {
    kind: "jsOp",
    op: "callSpread",
    name: v8Source(spread.expression) ?? "",
    args: [
      receiver,
      { kind: "jsOp", op: "arrLit", args: leading, type: JSVAL, loc },
      spreadV,
      str(method),
      str(calleeName),
    ],
    type: JSVAL,
    loc,
  };
  return islandPrimitiveExit(L, expr, result);
}
