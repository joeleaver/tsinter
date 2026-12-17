/* Island and checked-dynamic calls (lowerCallInner, calls/call-inner.ts,
 * dispatches here). */
import * as ts from "../../ts7/adapter.js";
import { lowerReceiver, narrowedArrayResult } from "../isarray-narrowing.js";
import type { Lowerer } from "../lowerer.js";
import { DYN, IrExpr, JSVAL, SrcLoc } from "../../../ir/nodes.js";
import { isJsSourceFile } from "../../program.js";
import { declaredOverDynamic } from "../../declared-dynamic.js";
import { probeLower } from "../exprs/probes.js";
import { liftClassReceiver } from "../class-views.js";
import { lowerDynReceiverMethodCall } from "./dyn-receiver.js";
import { islandPrimitiveExit, lowerSpreadArgsCall, islandMethodSpreadCall } from "./spread-args.js";
import { v8SpreadSpelling, elementCallOf, v8CallSpelling, v8MemberSpelling, v8MethodCallee } from "./v8-spelling.js";

/** Island and checked-dynamic calls: the composed Date forms, method calls on
 * an island or dynamic receiver (dot and literal-key element spellings), and
 * calls of an island callee. Undefined for any other call. */
export function lowerIslandCall(L: Lowerer, expr: ts.CallExpression, loc: SrcLoc): IrExpr | undefined {
  // Island calls. A property-access callee whose receiver is an 'any'
  // value is an engine method call (this = receiver, JS-exact); any other
  // 'any'-typed callee is an engine function call. Arguments marshal in;
  // results stay island values.
  // A questionDotToken here is always chain-handled (the gate at the top
  // of lowerCall routed unhandled ones to the chain lowering), so
  // `x?.y(...)` re-dispatches into this same method-call form with the
  // receiver reading back as the chain's bound handle.
  // The composed Date forms (`new Date(x).toISOString()/getTime()/
  // getTimezoneOffset()`) before the island dispatch: a Date value is the
  // dynamic value on the one-world lanes (SEMANTICS.md S149), so the
  // receiver would otherwise read as an island value and build a Date.
  if (ts.isPropertyAccessExpression(expr.expression) && ts.isNewExpression(expr.expression.expression)) {
    const composed = L.lowerDateCall(expr, expr.expression);
    if (composed) return composed;
  }
  if (
    ts.isPropertyAccessExpression(expr.expression) &&
    L.isIslandExpr(expr.expression.expression)
  ) {
    // The one-world lanes: the island value is the \$dyn value, and the
    // checked-dynamic method machinery (validated receiver, then the
    // static string/regex tables, the runtime's receiver-kind dispatch)
    // answers every method it answered for `unknown` — the island
    // dispatch knows far fewer. Under --dynamic an `any` receiver keeps
    // the island dispatch it always had (main's parity there).
    const recvTs0 = L.typeOf(expr.expression.expression);
    const recvAny = (recvTs0.flags & ts.TypeFlags.Any) !== 0 ||
      (L.checker.isArrayType(recvTs0) && ((L.checker.getTypeArguments(recvTs0 as ts.TypeReference)[0]?.flags ?? 0) & ts.TypeFlags.Any) !== 0);
    // Only the dynamic types themselves route: a library-typed island
    // value (a fetch Response, Headers) keeps the island dispatch that
    // serves its own members.
    // A declared interface over a dynamic implementation (S133 (k)) is
    // that dynamic value too: its methods are the implementation's own.
    const recvDynamic =
      recvAny ||
      (recvTs0.flags & (ts.TypeFlags.Unknown | ts.TypeFlags.NonPrimitive)) !== 0 ||
      declaredOverDynamic(L.checker.getNonNullableType(recvTs0), L.typeCtx);
    if (L.sharedDynamic && recvDynamic && !(L.engine && recvAny)) {
      const served = lowerDynReceiverMethodCall(L, expr, expr.expression);
      if (served) return narrowedArrayResult(L, expr, expr.expression, served);
    }
    // A typed class instance behind the checker's `any` (commander's
    // `this.parent?._findCommand(alias)` over a `Command | null` field):
    // its live view, made here while lowering — never the late boundary
    // pass, whose view factories would miss their method bodies.
    const receiver = liftClassReceiver(L, lowerReceiver(L, expr.expression.expression));
    // A checker-`any` receiver whose VALUE lives in the checked-dynamic tree (a
    // checked-dynamic local behind the any-typed spelling — the JS
    // WeakSet placeholder, rest-args arrays): the checked-dynamic
    // method machinery owns it — receiver-kind dispatch, stored-member
    // calls, honest fences — never an engine op over a dyn value.
    if (receiver.type.kind === "dyn") {
      const served = lowerDynReceiverMethodCall(L, expr, expr.expression);
      if (served) return served;
      // A JavaScript source (U1b): main's checked-dynamic receiver call —
      // the runtime's receiver-kind dispatch (Object.prototype's own
      // methods included, board #191), as for every dyn receiver there.
      if (isJsSourceFile(expr.getSourceFile()) && !expr.questionDotToken && !expr.expression.questionDotToken &&
          !expr.arguments.some((a) => ts.isSpreadElement(a))) {
        return {
          kind: "dynInvoke",
          recv: receiver,
          method: expr.expression.name.text,
          calleeName: v8MethodCallee(expr.expression),
          args: expr.arguments.map((a) => L.lowerExprExpecting(a, DYN)),
          type: DYN,
          loc,
        };
      }
      L.unsupported(
        "SC1100",
        expr,
        `'.${expr.expression.name.text}()' calls through 'unknown'-valued receivers in dynamically-executed positions`,
      );
    }
    if (expr.arguments.some((a) => ts.isSpreadElement(a))) {
      return islandMethodSpreadCall(L, expr, receiver, expr.expression.name.text, expr.expression.getText(), loc);
    }
    L.markIslandArrayCallbackParams(expr, expr.expression.expression);
    const args = expr.arguments.map((a) => L.jsvalIn(L.lowerExpr(a), a));
    const spelling = v8SpreadSpelling(expr.expression.getText()) || (v8MemberSpelling(expr.expression) ?? "");
    const result: IrExpr = {
      kind: "jsOp", op: "callMethod", name: expr.expression.name.text,
      ...(spelling !== "" ? { spelling } : {}),
      args: [receiver, ...args], type: JSVAL, loc,
    };
    return islandPrimitiveExit(L, expr, result);
  }
  // `o["m"](...)` — an ELEMENT-access callee on an island (or checked-
  // dynamic) receiver is a METHOD call too: `this` is the receiver, as in
  // JS (board #243 — it lowered as a plain call of the member read, so
  // `this` was undefined and `a["push"](x)` threw). A literal key is the
  // method name, so the call takes the property-access forms exactly. A
  // COMPUTED key (`o[k](...)`) has no method-call form with a runtime
  // name: it takes the ELEMENT call below (GH #133 — the member read,
  // then the call with `this` bound to the receiver: SEMANTICS.md S043's
  // GH #133 amendment; it was called with `this` undefined).
  //
  // GH #133: an INDEX key (`handlers[0](4)`, `a["0"]()`) names an
  // element, not a method — the method-call forms would look "0" up as a
  // method name (an array has none: "handlers[0] is not a function"). In
  // the one world it takes the element call below too; the
  // checked-dynamic world's dynInvoke/callMethod forms answer it through
  // the invoke ladder's index arm (dyn.ts).
  const elemKeyNode = ts.isElementAccessExpression(expr.expression) ? expr.expression.argumentExpression : null;
  const indexKey = elemKeyNode !== null && L.sharedDynamic &&
    (ts.isNumericLiteral(elemKeyNode) ||
      ((ts.isStringLiteral(elemKeyNode) || ts.isNoSubstitutionTemplateLiteral(elemKeyNode)) && /^(0|[1-9][0-9]*)$/.test(elemKeyNode.text))) &&
    (L.isIslandExpr(expr.expression) || probeLower(L, (expr.expression as ts.ElementAccessExpression).expression)?.type.kind === "dyn");
  if (
    elemKeyNode !== null &&
    !indexKey &&
    (ts.isStringLiteral(elemKeyNode) || ts.isNoSubstitutionTemplateLiteral(elemKeyNode) || ts.isNumericLiteral(elemKeyNode)) &&
    ts.isElementAccessExpression(expr.expression) &&
    !expr.expression.questionDotToken &&
    !expr.questionDotToken &&
    (L.isIslandExpr(expr.expression.expression) ||
      L.isIslandExpr(expr.expression) ||
      probeLower(L, expr.expression.expression)?.type.kind === "dyn")
  ) {
    const keyNode = elemKeyNode;
    const key: string = ts.isNumericLiteral(keyNode) ? String(Number(keyNode.text)) : keyNode.text;
    const recvProbe = probeLower(L, expr.expression.expression);
    if (recvProbe?.type.kind === "jsval") {
      if (expr.arguments.some((a) => ts.isSpreadElement(a))) {
        return islandMethodSpreadCall(L, expr, recvProbe, key, expr.expression.getText(), loc);
      }
      const args = expr.arguments.map((a) => L.jsvalIn(L.lowerExpr(a), a));
      const spelling = v8SpreadSpelling(expr.expression.getText());
      const result: IrExpr = {
        kind: "jsOp", op: "callMethod", name: key,
        ...(spelling !== "" ? { spelling } : {}),
        args: [recvProbe, ...args], type: JSVAL, loc,
      };
      return islandPrimitiveExit(L, expr, result);
    }
    // (Spread arguments on a checked-dynamic receiver keep the
    // stored-member path below, as for `o.m(...xs)`.)
    if (recvProbe?.type.kind === "dyn" && !expr.arguments.some((a) => ts.isSpreadElement(a))) {
      const args = expr.arguments.map((a) => L.lowerExprExpecting(a, DYN));
      return {
        kind: "dynInvoke",
        recv: recvProbe,
        method: key,
        // V8's spelling of the whole callee (`o['f']` reads `o.f`,
        // `o["list"][0]` reads `o.list[0]`); a callee it does not render
        // keeps the receiver's source text and the key's own form.
        calleeName:
          v8SpreadSpelling(expr.expression.getText()) ||
          (ts.isNumericLiteral(keyNode)
            ? `${expr.expression.expression.getText()}[${key}]`
            : `${expr.expression.expression.getText()}.${key}`),
        args,
        type: DYN,
        loc,
      };
    }
  }
  if (L.isIslandExpr(expr.expression)) {
    // `o.m(...)` where o LOWERS checked-dynamic and the checker types
    // `o.m` 'any' (a member read behind an 'object'/'unknown'-typed
    // bag): METHOD-CALL semantics — receiver-kind dispatch (dynInvoke),
    // so `this` binds and a WRAPPED island receiver runs the ENGINE's
    // own method (the routed-ops lane). A stored-member dynCall would
    // call engine prototype methods receiverless — the this-less
    // `list.slice()` ToObject TypeError. Spread arguments keep the
    // stored-member path below (the runtime-arity lane owns them).
    if (
      ts.isPropertyAccessExpression(expr.expression) &&
      !expr.expression.questionDotToken &&
      !expr.questionDotToken &&
      !expr.arguments.some((a) => ts.isSpreadElement(a))
    ) {
      const recvProbe = probeLower(L, expr.expression.expression);
      if (recvProbe?.type.kind === "dyn") {
        const args = expr.arguments.map((a) => L.lowerExprExpecting(a, DYN));
        return {
          kind: "dynInvoke",
          recv: recvProbe,
          method: expr.expression.name.text,
          calleeName: v8MethodCallee(expr.expression),
          args,
          type: DYN,
          loc,
        };
      }
    }
    const callee = L.lowerExpr(expr.expression);
    // GH #133: an ELEMENT callee (`fns[i](2)`, `handlers[0](4)`,
    // `o[k](1)`) is a method call in JavaScript — the keyed read, then
    // the arguments, then the call with `this` bound to the read's
    // receiver (SEMANTICS.md S043's GH #133 amendment). `recvThis` asks
    // the backend for that binding: the receiver evaluates once, inside
    // the read, and the backend keeps it for the call. Only the bare
    // keyed reads carry it (the validator checks the shape); `a?.[k]()`
    // and `a[k]?.()` keep their own lowerings.
    const { recvThis, elemSpelling } = elementCallOf(expr, callee);
    // A checker-`any` callee that LOWERED checked-dynamic (a dyn member
    // chain's stored function): the checked-dynamic tree's own call — dynCall reads and
    // calls the stored member with Node's is-not-a-function TypeError
    // on refusal.
    if (callee.type.kind === "dyn") {
      // One world in JS sources (U1b): an island callee retypes to the
      // checked-dynamic value, so its spread arguments take the JS
      // lane's runtime-arity spread call (V8's spread-call texts, any
      // spread position) exactly as a dyn-typed callee did on main.
      if (expr.arguments.some((a) => ts.isSpreadElement(a))) {
        const spreadServed = lowerSpreadArgsCall(L, expr, callee, loc);
        if (spreadServed) return spreadServed;
      }
      const args = expr.arguments.map((a) => L.lowerExprExpecting(a, DYN));
      const calleeName = elemSpelling ?? v8CallSpelling(expr.expression) ?? "value";
      return { kind: "dynCall", callee, calleeName, args, ...(recvThis ? { recvThis: true as const } : {}), type: DYN, loc };
    }
    // `fn(...args)` — a TRAILING spread into an island call: the
    // engine's own spread application (jsOp callSpread — the leading
    // plain arguments, then the spread source through the iterator
    // protocol, with V8's spread-call TypeErrors). It was `fn.apply(
    // undefined, argsArray)`, which is not spread: a string source
    // threw CreateListFromArrayLike's text and a nullish one called
    // with no arguments (unit A1 review). Arguments evaluate in source
    // order. Other spread shapes keep the syntax fence.
    if (
      expr.arguments.length > 0 &&
      ts.isSpreadElement(expr.arguments[expr.arguments.length - 1]!) &&
      expr.arguments.slice(0, -1).every((a) => !ts.isSpreadElement(a))
    ) {
      const spread = expr.arguments[expr.arguments.length - 1] as ts.SpreadElement;
      const leading = expr.arguments.slice(0, -1).map((a) => L.jsvalIn(L.lowerExpr(a), a));
      const spreadV = L.jsvalIn(L.lowerExpr(spread.expression), spread.expression);
      const result: IrExpr = {
        kind: "jsOp",
        op: "callSpread",
        name: v8SpreadSpelling(spread.expression.getText()),
        args: [callee, { kind: "jsOp", op: "arrLit", args: leading, type: JSVAL, loc }, spreadV],
        type: JSVAL,
        loc,
      };
      return islandPrimitiveExit(L, expr, result);
    }
    const args = expr.arguments.map((a) => L.jsvalIn(L.lowerExpr(a), a));
    // The callee as V8 spells it in "<x> is not a function" (dynCall's
    // calleeName rule, v8CallSpelling).
    const spelling = elemSpelling ?? v8CallSpelling(expr.expression);
    const result: IrExpr = {
      kind: "jsOp", op: "callFn", ...(spelling !== undefined ? { spelling } : {}),
      ...(recvThis ? { recvThis: true as const } : {}),
      args: [callee, ...args], type: JSVAL, loc,
    };
    return islandPrimitiveExit(L, expr, result);
  }
  return undefined;
}
