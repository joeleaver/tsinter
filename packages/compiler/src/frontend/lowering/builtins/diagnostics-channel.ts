/* diagnostics_channel channels and tracing channels (their methods and
 * properties), and async_hooks' AsyncLocalStorage. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { dynUndefinedExpr } from "../binding-types.js";
import { locOf } from "../../program.js";
import { asDynOperand } from "../exprs/unary.js";
import { BOOL, DYN, F64, IrExpr, STRING, SrcLoc, VOID, canBoxFuncIntoDyn, canConvertToDyn } from "../../../ir/nodes.js";

/** Method calls on readline Interface receivers: `rl.question(query, cb)`
   * writes the query to stdout and delivers the next stdin line's text to
   * the callback (one (answer: string) parameter, or none); `rl.close()`
   * fires the 'close' listeners synchronously (Node's inline emit) and
   * releases the loop; `rl.on("close", cb)` registers a zero-arg
   * listener. Everything else the lib declares (on("line"), prompt,
   * setPrompt, ...) fences member-qualified. Null for non-Interface
   * receivers. */
  /** The channel-name argument of the diagnostics_channel surface: a
   * string (dyn names ride the validated extraction — Node's non-string
   * names would throw ERR_INVALID_ARG_TYPE where the dynCheck throws its
   * annotated TypeError; symbol names have no lowering and fence through
   * the coercion's own rejection). */
  export function dcChannelNameArg(L: Lowerer, node: ts.Expression): IrExpr {
    return L.lowerExprExpecting(node, STRING);
  }

  /** A diagnostics_channel subscriber as a dyn value: dyn callables pass
   * through (test/common's mustCall wrapper — an untyped JS function
   * value), boxable typed closures ride dynFrom. Identity is preserved
   * either way, so unsubscribe(fn) finds the subscribe(fn) entry. */
  export function dcSubscriberArg(L: Lowerer, node: ts.Expression): IrExpr {
    // The stdlib GLOBAL setImmediate as a function value (the Node-suite
    // traceCallback shape): a minted native dyn callable — the identifier
    // has no other first-class story.
    if (ts.isIdentifier(node) && node.text === "setImmediate") {
      const sym = L.checker.getSymbolAtLocation(node);
      const decls = sym ? L.checker.declarationsOf(sym) : [];
      if (decls.length > 0 && decls.every((d) => L.isStdlibFile(d.getSourceFile()))) {
        return { kind: "libCall", fn: "timers.setImmediateFnValue", args: [], type: DYN, loc: locOf(node) };
      }
    }
    const cb = L.lowerExpr(node);
    if (cb.type.kind === "dyn") return cb;
    if (
      cb.type.kind === "func" &&
      canBoxFuncIntoDyn(cb.type, (id) => L.shapes.get(id), (id) => L.unions.get(id))
    ) {
      return { kind: "dynFrom", value: cb, type: DYN, loc: locOf(node) };
    }
    L.unsupported(
      "SC1090",
      node,
      `channel subscribers of type '${L.fmt(cb.type)}' (subscribers cross as dyn functions — parameters must be dyn-representable)`,
    );
  }

  /** A published message as a dyn value: dyn passes through, everything
   * in the dynFrom domain (JSON-safe data, bytes, %Error, boxable
   * functions, handle kinds) boxes; the rest fences with the domain named. */
  function dcMessageArg(L: Lowerer, node: ts.Expression): IrExpr {
    // An explicit `undefined` argument (tracePromise(fn, ctx, undefined,
    // ...args) — Node's own no-this spelling) is the undefined dyn value,
    // exactly what an omitted slot defaults to.
    if (ts.isIdentifier(node) && node.text === "undefined") {
      return dynUndefinedExpr(locOf(node));
    }
    const msg0 = L.lowerExpr(node);
    // One world (U1a): an island message is the same \$dyn value.
    const msg = L.sharedDynamic ? asDynOperand(msg0) : msg0;
    if (msg.type.kind === "dyn") return msg;
    if (canConvertToDyn(msg.type, (id) => L.shapes.get(id), (id) => L.unions.get(id))) {
      return { kind: "dynFrom", value: msg, type: DYN, loc: locOf(node) };
    }
    L.unsupported(
      "SC1090",
      node,
      `publishing '${L.fmt(msg.type)}' messages (messages cross as dyn values — JSON-safe data, Uint8Array, errors, and functions)`,
    );
  }

  /** True when `node`'s checker type is diagnostics_channel's Channel
   * (stdlib provenance plus the ambient module, the readline.Interface
   * technique — the value itself is an f64 handle, types.ts). */
  function isDcChannelTyped(L: Lowerer, node: ts.Expression): boolean {
    const t = L.checker.getTypeAtLocation(node);
    const sym = t.getAliasSymbol() ?? t.getSymbol();
    if (sym?.name !== "Channel") return false;
    return L.checker.declarationsOf(sym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        L.isStdlibFile(d.getSourceFile()),
    );
  }

  /** Method calls on diagnostics_channel Channel receivers:
   * publish(message), subscribe(fn), unsubscribe(fn) — over the f64
   * channel handle. The rest of the declared surface (bindStore,
   * runStores) fences member-qualified. Null for non-Channel receivers. */
  export function lowerDcChannelMethodCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken || access.questionDotToken) return null;
    if (!isDcChannelTyped(L, access.expression)) return null;
    if (!L.isStdlibMember(access)) return null;
    const name = access.name.text;
    const loc = locOf(call);
    if (name === "publish" && call.arguments.length === 1) {
      const receiver = L.lowerExprExpecting(access.expression, F64);
      const msg = dcMessageArg(L, call.arguments[0]!);
      return { kind: "libCall", fn: "dc.publish", args: [receiver, msg], type: VOID, loc };
    }
    if ((name === "subscribe" || name === "unsubscribe") && call.arguments.length === 1) {
      const receiver = L.lowerExprExpecting(access.expression, F64);
      const cb = dcSubscriberArg(L, call.arguments[0]!);
      return name === "subscribe"
        ? { kind: "libCall", fn: "dc.chanSubscribe", args: [receiver, cb], type: VOID, loc }
        : { kind: "libCall", fn: "dc.chanUnsubscribe", args: [receiver, cb], type: BOOL, loc };
    }
    // bindStore(store[, transform]) / unbindStore(store) / runStores(data,
    // fn[, thisArg[, ...args]]): the AsyncLocalStorage integration — the
    // store argument is the ALS f64 handle; the transform crosses as a
    // dyn function (absent = identity, the undefined dyn value); runStores
    // enters the bound stores, publishes inside them, and forwards
    // this/arguments to fn exactly like the trace calls.
    if ((name === "bindStore" || name === "unbindStore") &&
        call.arguments.length >= 1 && call.arguments.length <= (name === "bindStore" ? 2 : 1)) {
      if (!isAlsTyped(L, call.arguments[0]!)) {
        L.noLowering(
          `Channel.${name} with this store argument`,
          call.arguments[0]!,
          "an AsyncLocalStorage instance (node:async_hooks) is the supported store",
        );
      }
      const receiver = L.lowerExprExpecting(access.expression, F64);
      const store = L.lowerExprExpecting(call.arguments[0]!, F64);
      if (name === "unbindStore") {
        return { kind: "libCall", fn: "dc.chanUnbindStore", args: [receiver, store], type: BOOL, loc };
      }
      const transform: IrExpr = call.arguments[1] !== undefined
        ? dcSubscriberArg(L, call.arguments[1]!)
        : dynUndefinedExpr(loc);
      return { kind: "libCall", fn: "dc.chanBindStore", args: [receiver, store, transform], type: VOID, loc };
    }
    if (name === "runStores" && call.arguments.length >= 2) {
      const receiver = L.lowerExprExpecting(access.expression, F64);
      const data = dcMessageArg(L, call.arguments[0]!);
      const fn = dcSubscriberArg(L, call.arguments[1]!);
      const thisArg: IrExpr = call.arguments[2] !== undefined
        ? dcMessageArg(L, call.arguments[2]!)
        : dynUndefinedExpr(loc);
      const rest = dcTraceArgsArr(L, call.arguments.slice(3), loc);
      return { kind: "libCall", fn: "dc.chanRunStores", args: [receiver, data, fn, thisArg, rest], type: DYN, loc };
    }
    L.noLowering(
      `Channel.${name}`,
      call,
      "publish(message), subscribe(fn), unsubscribe(fn), bindStore/unbindStore/runStores, and the name/hasSubscribers reads are the supported Channel members",
      L.checker.getSymbolAtLocation(access.name),
    );
  }

  /** True when `node`'s checker type is async_hooks' AsyncLocalStorage
   * (the Channel detection's shape — the value is an f64 store handle,
   * types.ts). */
  function isAlsTyped(L: Lowerer, node: ts.Expression): boolean {
    const t = L.checker.getTypeAtLocation(node);
    const sym = t.getAliasSymbol() ?? t.getSymbol();
    if (sym?.name !== "AsyncLocalStorage") return false;
    return L.checker.declarationsOf(sym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        L.isStdlibFile(d.getSourceFile()),
    );
  }

  /** Method calls on AsyncLocalStorage receivers: run(store, fn, ...args),
   * exit(fn, ...args), getStore(), enterWith(store), disable() — over the
   * f64 store handle (als.* libCalls; values cross as dyn values). Null
   * for non-ALS receivers. */
  export function lowerAlsMethodCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken || access.questionDotToken) return null;
    if (!isAlsTyped(L, access.expression)) return null;
    if (!L.isStdlibMember(access)) return null;
    const name = access.name.text;
    const loc = locOf(call);
    if (name === "getStore" && call.arguments.length === 0) {
      const receiver = L.lowerExprExpecting(access.expression, F64);
      return { kind: "libCall", fn: "als.get", args: [receiver], type: DYN, loc };
    }
    if (name === "run" && call.arguments.length >= 2) {
      const receiver = L.lowerExprExpecting(access.expression, F64);
      const value = dcMessageArg(L, call.arguments[0]!);
      const fn = dcSubscriberArg(L, call.arguments[1]!);
      const rest = dcTraceArgsArr(L, call.arguments.slice(2), loc);
      return { kind: "libCall", fn: "als.run", args: [receiver, value, fn, rest], type: DYN, loc };
    }
    if (name === "exit" && call.arguments.length >= 1) {
      const receiver = L.lowerExprExpecting(access.expression, F64);
      const fn = dcSubscriberArg(L, call.arguments[0]!);
      const rest = dcTraceArgsArr(L, call.arguments.slice(1), loc);
      return { kind: "libCall", fn: "als.exitRun", args: [receiver, fn, rest], type: DYN, loc };
    }
    if (name === "enterWith" && call.arguments.length === 1) {
      const receiver = L.lowerExprExpecting(access.expression, F64);
      const value = dcMessageArg(L, call.arguments[0]!);
      return { kind: "libCall", fn: "als.enterWith", args: [receiver, value], type: VOID, loc };
    }
    if (name === "disable" && call.arguments.length === 0) {
      const receiver = L.lowerExprExpecting(access.expression, F64);
      return { kind: "libCall", fn: "als.disable", args: [receiver], type: VOID, loc };
    }
    L.noLowering(
      `AsyncLocalStorage.${name}`,
      call,
      "run(store, fn, ...args), exit(fn, ...args), getStore(), enterWith(store), and disable() are the supported AsyncLocalStorage members",
      L.checker.getSymbolAtLocation(access.name),
    );
  }

  /** Property reads on Channel receivers: `.name` (the registration
   * string) and `.hasSubscribers` (the publish guard). Null for
   * non-Channel receivers and other members (the method fence owns them). */
  export function lowerDcChannelProperty(L: Lowerer, access: ts.PropertyAccessExpression): IrExpr | null {
    if (access.questionDotToken) return null;
    const name = access.name.text;
    if (name !== "name" && name !== "hasSubscribers") return null;
    if (!isDcChannelTyped(L, access.expression)) return null;
    if (!L.isStdlibMember(access)) return null;
    const loc = locOf(access);
    const receiver = L.lowerExprExpecting(access.expression, F64);
    return name === "name"
      ? { kind: "libCall", fn: "dc.chanName", args: [receiver], type: STRING, loc }
      : { kind: "libCall", fn: "dc.chanHasSubscribers", args: [receiver], type: BOOL, loc };
  }

  /** True when `node`'s checker type is diagnostics_channel's
   * TracingChannel (the Channel detection's shape — the value is an f64
   * handle into the tracing registry, types.ts). */
  function isDcTracingChannelTyped(L: Lowerer, node: ts.Expression): boolean {
    const t = L.checker.getTypeAtLocation(node);
    const sym = t.getAliasSymbol() ?? t.getSymbol();
    if (sym?.name !== "TracingChannel") return false;
    return L.checker.declarationsOf(sym).some(
      (d) =>
        (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
        L.isStdlibFile(d.getSourceFile()),
    );
  }

  export const DC_TRACE_EVENTS = ["start", "end", "asyncStart", "asyncEnd", "error"] as const;

  /** A TracingChannel handlers object as a dyn value: dyn passes through;
   * an INLINE object literal of plain event-name properties builds the checked-dynamic tree
   * object member-by-member (each value through the message conversion —
   * closures box by identity, so unsubscribe still matches), covering the
   * `{ start: () => {} }` spelling whose record type (function members)
   * has no whole-value conversion. Everything else rides dcMessageArg. */
  function dcHandlersArg(L: Lowerer, node: ts.Expression): IrExpr {
    let e = node;
    while (ts.isParenthesizedExpression(e)) e = e.expression;
    if (
      ts.isObjectLiteralExpression(e) &&
      L.mapTypeOf(L.typeOf(e))?.kind === "record" &&
      e.properties.length > 0 &&
      e.properties.every((p) => ts.isPropertyAssignment(p) && ts.isIdentifier(p.name))
    ) {
      const loc = locOf(e);
      return {
        kind: "dynObjLit",
        fields: e.properties.map((p) => {
          const pa = p as ts.PropertyAssignment;
          return {
            key: { kind: "strLit", value: (pa.name as ts.Identifier).text, type: STRING, loc: locOf(pa) },
            value: dcMessageArg(L, pa.initializer),
          };
        }),
        type: DYN,
        loc,
      };
    }
    return dcMessageArg(L, node);
  }

  /** A trace-call argument list's tail as ONE dyn array (dynArrLit over
   * per-element conversions). Spread arguments fence — the built array
   * must mirror the call site's argument vector exactly. */
  export function dcTraceArgsArr(L: Lowerer, args: readonly ts.Expression[], loc: SrcLoc): IrExpr {
    const elems = args.map((a) => {
      if (ts.isSpreadElement(a)) {
        L.noLowering(
          "trace calls with spread arguments",
          a,
          "write the traced arguments positionally",
        );
      }
      return dcMessageArg(L, a);
    });
    return { kind: "dynArrLit", elems, type: DYN, loc };
  }

  /** Method calls on TracingChannel receivers: subscribe/unsubscribe over
   * a dyn handlers object, traceSync/traceCallback through the runtime's
   * publish choreography (dc.tcTraceSync/dc.tcTraceCallback — fn, context,
   * thisArg, and the argument vector all cross as dyn values; context
   * defaults to a fresh `{}` and thisArg to undefined, Node's defaults),
   * and tracePromise through the reaction-fiber choreography
   * (dc.tcTracePromise — the result is the reaction promise, typed
   * promise<dyn> so .then/.catch chains ride the promise lowerings).
   * Null for non-TracingChannel receivers. */
  export function lowerDcTracingChannelMethodCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken || access.questionDotToken) return null;
    if (!isDcTracingChannelTyped(L, access.expression)) return null;
    if (!L.isStdlibMember(access)) return null;
    const name = access.name.text;
    const loc = locOf(call);
    if ((name === "subscribe" || name === "unsubscribe") && call.arguments.length === 1) {
      const receiver = L.lowerExprExpecting(access.expression, F64);
      const handlers = dcHandlersArg(L, call.arguments[0]!);
      return name === "subscribe"
        ? { kind: "libCall", fn: "dc.tcSubscribe", args: [receiver, handlers], type: VOID, loc }
        : { kind: "libCall", fn: "dc.tcUnsubscribe", args: [receiver, handlers], type: BOOL, loc };
    }
    if ((name === "traceSync" || name === "traceCallback" || name === "tracePromise") &&
        call.arguments.length >= 1) {
      const receiver = L.lowerExprExpecting(access.expression, F64);
      const fn = dcSubscriberArg(L, call.arguments[0]!);
      // traceCallback hands the traced function Node's wrappedCallback,
      // which reads (err, res) and forwards every argument. A function-
      // typed parameter of the traced function declaring fewer than two
      // parameters (TypeScript infers it from the trailing callback, e.g.
      // `() => {}`) would lower `cb(null, v)` with the arguments dropped —
      // a silent wrong result and a lost error event — so it refuses.
      if (name === "traceCallback") {
        const fnT = fn.kind === "dynFrom" ? fn.value.type : fn.type;
        if (fnT.kind === "func" &&
            fnT.params.some((p) => p.kind === "func" && p.rest !== true && p.params.length < 2)) {
          L.noLowering(
            "traceCallback over a function whose callback parameter declares fewer than two parameters",
            call.arguments[0]!,
            "declare the callback as (err, result) => ... (or (...args) => ...) so the traced function's calls keep their arguments",
          );
        }
      }
      // traceSync(fn, context?, thisArg?, ...args) /
      // tracePromise(fn, context?, thisArg?, ...args) /
      // traceCallback(fn, position?, context?, thisArg?, ...args)
      const shift = name === "traceCallback" ? 1 : 0;
      const ctxNode = call.arguments[1 + shift];
      const thisNode = call.arguments[2 + shift];
      const ctx: IrExpr = ctxNode !== undefined
        ? dcMessageArg(L, ctxNode)
        : { kind: "dynObjLit", fields: [], type: DYN, loc };
      const thisArg: IrExpr = thisNode !== undefined ? dcMessageArg(L, thisNode) : dynUndefinedExpr(loc);
      const rest = dcTraceArgsArr(L, call.arguments.slice(3 + shift), loc);
      if (name === "traceSync") {
        return { kind: "libCall", fn: "dc.tcTraceSync", args: [receiver, fn, ctx, thisArg, rest], type: DYN, loc };
      }
      if (name === "tracePromise") {
        // The runtime returns the REACTION promise (dyn payload), so the
        // call site's .then/.catch chains ride the promise<dyn> lowerings.
        // A non-promise traced return wraps (PromiseResolve, Node) — on
        // the no-subscriber early exit too, where Node returns it raw
        // (SEMANTICS.md).
        return {
          kind: "libCall",
          fn: "dc.tcTracePromise",
          args: [receiver, fn, ctx, thisArg, rest],
          type: { kind: "promise", inner: DYN },
          loc,
        };
      }
      const pos: IrExpr = call.arguments[1] !== undefined
        ? L.lowerExprExpecting(call.arguments[1]!, F64)
        : { kind: "numLit", value: -1, type: F64, loc };
      return {
        kind: "libCall",
        fn: "dc.tcTraceCallback",
        args: [receiver, fn, pos, ctx, thisArg, rest],
        type: DYN,
        loc,
      };
    }
    L.noLowering(
      `TracingChannel.${name}`,
      call,
      "subscribe(handlers), unsubscribe(handlers), traceSync(fn, ...), traceCallback(fn, ...), tracePromise(fn, ...), and the per-event channel/hasSubscribers reads are the supported TracingChannel members",
      L.checker.getSymbolAtLocation(access.name),
    );
  }

  /** Property reads on TracingChannel receivers: the five event channels
   * (`.start` … `.error` — Channel-typed f64 handles the Channel lowerings
   * take over) and `.hasSubscribers` (the five-channel disjunction). Null
   * for other members and non-TracingChannel receivers. */
  export function lowerDcTracingChannelProperty(L: Lowerer, access: ts.PropertyAccessExpression): IrExpr | null {
    if (access.questionDotToken) return null;
    const name = access.name.text;
    const idx = (DC_TRACE_EVENTS as readonly string[]).indexOf(name);
    if (idx < 0 && name !== "hasSubscribers") return null;
    if (!isDcTracingChannelTyped(L, access.expression)) return null;
    if (!L.isStdlibMember(access)) return null;
    const loc = locOf(access);
    const receiver = L.lowerExprExpecting(access.expression, F64);
    return idx >= 0
      ? {
          kind: "libCall",
          fn: "dc.tcChannel",
          args: [receiver, { kind: "numLit", value: idx, type: F64, loc }],
          type: F64,
          loc,
        }
      : { kind: "libCall", fn: "dc.tcHasSubscribers", args: [receiver], type: BOOL, loc };
  }
