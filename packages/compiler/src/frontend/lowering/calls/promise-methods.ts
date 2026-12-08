/* Promise instance methods (then, catch, finally), and the storage type
 * of an island promise receiver. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  CAUGHT,
  DYN,
  IrExpr,
  IrFunction,
  IrStmt,
  IrType,
  JSVAL,
  UNDEFINED_T,
  VOID,
  canBoxFuncIntoDyn,
  canConvertToDyn,
  typeEquals,
} from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { newFnCtx } from "../fn-ctx.js";
import { dynUndefinedExpr, importCallHandleType } from "../binding-types.js";
import { jsFuncNameOf } from "../fn-names.js";
import { isGlobalUndefined } from "../exprs/undef-values.js";
import { undefFenceGuard } from "../exprs/undef-guards.js";
import { markJsvalHandlerParams, PROMISE_HANDLER_UNDEF } from "./promise-handlers.js";

/** `p.then(f)` / `p.catch(handler)` / `p.finally(cb)` — fiber-level
   * DESUGARS. Each synthesizes a small async wrapper (lifted like a
   * lambda) and calls it with the receiver, so promise machinery,
   * microtask ordering, and rejection bookkeeping all ride the existing
   * await path:
   *
   *   p.then(f)    ≡ (async (pp, f) => { return f(await pp); })(p, f)
   *   p.catch(h)   ≡ (async (pp) => { try { return await pp; } catch (e) { <h's body> } })(p)
   *   p.finally(f) ≡ (async (pp, f) => { try { const v = await pp; f(); return v; } catch (e) { f(); throw e; } })(p, f)
   *
   * Node-exact by construction: the wrapper's await parks on pending
   * receivers and takes the settled-await microtask hop otherwise; the
   * catch handler's parameter binds the rejection reason as a CAUGHT
   * local — the typed-catch machinery (instanceof/typeof narrowing,
   * rethrow) IS the handler's surface; a handler throw rejects the
   * result; a handler falling off its end resolves with undefined
   * (checker-typed — the result union carries the arm); an unawaited
   * rejected result enters the unhandled-rejection ledger. The catch
   * HANDLER must be an inline arrow/function expression: its parameter
   * becomes the catch binding, and a handler VALUE would need a
   * caught-typed closure parameter, which cannot exist. finally takes
   * any () => void closure (its callback sees no arguments). then takes
   * exactly one FULFILLMENT handler (any closure value of the settled
   * value's type — the two-argument onRejected form stays fenced toward
   * .catch); a promise-returning handler flattens through the async
   * return path, a receiver rejection passes through untouched (the
   * wrapper's await re-throws it), and a handler throw rejects the
   * result — the spec's onFulfilled rules by construction. Null for
   * non-promise receivers and other members. */
  /** The storage type behind a promise-valued expression whose CHECKER type
   * has no mapping — the dynamic-import receiver rule (--dynamic): a direct
   * `import("...")` call is the island promise itself; an identifier bound
   * to a promise-of-jsval local or module global answers the binding's
   * type. Null everywhere else. */
  function islandPromiseStorageTypeOf(L: Lowerer, e: ts.Expression): IrType | null {
    const direct = importCallHandleType(e);
    if (direct?.kind === "promise") return direct;
    if (!ts.isIdentifier(e)) return null;
    const local = L.resolveLocal(e);
    if (local?.type.kind === "promise" && local.type.inner.kind === "jsval") return local.type;
    if (local) return null;
    let sym = L.checker.getSymbolAtLocation(e);
    if (sym && sym.flags & ts.SymbolFlags.Alias) sym = L.checker.getAliasedSymbol(sym);
    const g = sym ? L.globalsBySymbol.get(sym) : undefined;
    if (g?.type.kind === "promise" && g.type.inner.kind === "jsval") return g.type;
    return null;
  }

export function lowerPromiseMethodCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken || access.questionDotToken) return null;
    const member = access.name.text;
    if (member !== "then" && member !== "catch" && member !== "finally") return null;
    let recvT = L.mapTypeOf(L.typeOf(access.expression));
    // A dynamic-import promise under an unmappable checker type
    // (`Promise<typeof import("./m")>` — module-namespace types have no
    // static mapping): the BINDING holds the island promise
    // (importCallHandleType / the island-HANDLE var rules), so the storage
    // type is the receiver's truth. Direct `import("./m").then(...)`
    // spells the same promise with no binding at all.
    if (!recvT && L.dynamic) recvT = islandPromiseStorageTypeOf(L, access.expression);
    if (recvT?.kind !== "promise") return null;
    if (!L.isStdlibMember(access)) return null;
    const loc = locOf(call);
    // Handler-less spellings — `p.then()`, `p.catch()`, `p.finally()`,
    // and the explicit `undefined`/`null` handler: the spec substitutes
    // identity/thrower/no-op, so each is the PASSTHROUGH promise — a
    // fresh promise settling exactly as the receiver does (never the
    // receiver itself: `p.catch() !== p` in JS). Detected here; built
    // after the receiver lowers below.
    const isAbsentHandler = (a: ts.Expression | undefined): boolean => {
      if (a === undefined) return true;
      let e = a;
      while (ts.isParenthesizedExpression(e)) e = e.expression;
      return e.kind === ts.SyntaxKind.NullKeyword ||
        (ts.isIdentifier(e) && e.text === "undefined" &&
          (L.typeOf(e).flags & ts.TypeFlags.Undefined) !== 0);
    };
    const passthrough =
      call.arguments.length === 0 ||
      (call.arguments.length === 1 && isAbsentHandler(call.arguments[0]));
    if (call.arguments.length !== 1 && !passthrough) {
      L.noLowering(
        `${member} with ${call.arguments.length} arguments`,
        call,
        member === "then"
          ? "the supported form takes exactly one fulfillment handler — chain .catch(...) for the rejection half"
          : `the supported form takes exactly one ${member === "catch" ? "inline handler" : "callback"}`,
      );
    }
    // The receiver evaluates FIRST, in the enclosing function, like JS.
    let receiver = L.lowerExpr(access.expression);
    // A PACKAGE-returned promise lowers as an island value (jsval): the
    // promise lives in the engine, so bridge it — a static promise the
    // engine promise settles (fulfillment = the retained handle or void,
    // rejection = the bridged reason) — and desugar over the BRIDGE
    // exactly like a native receiver. This is the classic CLI entry line,
    // `program.parseAsync(process.argv).catch(handler)`.
    if (receiver.type.kind === "jsval") {
      receiver = {
        kind: "jsBridgePromise",
        value: receiver,
        type: { kind: "promise", inner: recvT.inner.kind === "void" ? VOID : JSVAL },
        loc,
      };
    }
    if (receiver.type.kind !== "promise") {
      // mapTypeOf said promise but the value lowered as something else —
      // a lowering gap, named rather than ICEd on.
      L.unsupported("SC1090", call, `'.${member}' on this receiver`);
    }
    // The wrapper types follow the RECEIVER's promise type (the bridge's
    // promise-of-jsval for package receivers, the mapped type otherwise);
    // typed uses of the settled value exit through coerceInto below.
    const promT = receiver.type;
    const inner = promT.inner;

    if (passthrough) {
      // The absent-handler forms: a lifted `async (p) => await p` — the
      // fresh promise adopts p's settlement exactly (fulfillment value
      // through the await, rejection through the await's rethrow), which
      // IS the spec's identity/thrower/no-op substitution for all three
      // members. An argument expression, when present, is undefined/null
      // by construction — nothing to evaluate.
      const fnName = `%fn${L.lambdaCounter++}_${member}pass`;
      const funcType: IrType & { kind: "func" } = { kind: "func", params: [promT], ret: promT };
      const fnCtx = newFnCtx(true, null, funcType, inner);
      fnCtx.isAsync = true;
      L.fnStack.push(fnCtx);
      try {
        const pLocal = L.declareHiddenLocal("p", promT);
        const awaitE: IrExpr = {
          kind: "awaitExpr",
          value: { kind: "varRef", localId: pLocal.id, type: promT, loc },
          type: inner,
          loc,
        };
        const body: IrStmt[] =
          inner.kind === "void"
            ? [{ kind: "exprStmt", expr: awaitE, loc }, { kind: "return", value: null, loc }]
            : [{ kind: "return", value: awaitE, loc }];
        const ctx = L.ctx;
        const lifted: IrFunction = {
          name: fnName,
          params: [{ localId: pLocal.id, name: pLocal.name, type: promT }],
          returnType: inner,
          locals: ctx.locals,
          captures: ctx.captures!,
          body,
          loc,
          async: true,
        };
        L.liftedFns.push(lifted);
        const closure: IrExpr = { kind: "closure", fnName, captures: ctx.captureSources, type: funcType, loc };
        return { kind: "callValue", callee: closure, args: [receiver], type: promT, loc };
      } finally {
        L.fnStack.pop();
      }
    }

    if (member === "then") {
      // The settled value is an island HANDLE: an inline handler's
      // unannotated parameter binds it as jsval, whatever the checker's
      // contextual type spelled (a module-namespace type has no mapping —
      // the handle is the value's only story, isIslandExpr's local rule).
      if (inner.kind === "jsval") markJsvalHandlerParams(L, call.arguments[0]!);
      let cb = undefFenceGuard(L, L.lowerExpr(call.arguments[0]!), PROMISE_HANDLER_UNDEF, loc);
      // A TYPED handler on a DYN-settling promise (the tracePromise
      // result's `.then((value) => ...)` — the checker's generic
      // instantiation typed the parameter, but the settled value is a
      // dyn value): box the handler and ride the dyn-handler desugar
      // below — its call thunk validates the settled value into the
      // declared parameter type (the per-arg dynCheck), Node's own
      // runtime contract for a value that came off the wire untyped.
      if (
        inner.kind === "dyn" &&
        cb.type.kind === "func" &&
        cb.type.params.some((p) => p.kind !== "dyn") &&
        canBoxFuncIntoDyn(cb.type, (id) => L.shapes.get(id), (id) => L.unions.get(id))
      ) {
        cb = { kind: "dynFrom", value: cb, type: DYN, loc };
      }
      // A CHECKED-DYNAMIC handler VALUE (`p.then(common.mustCall())` — the
      // Node-suite wrapper is an untyped rest-args function): the same
      // async desugar with the handler called through the checked-dynamic tree — the
      // settled value boxes (dyn passes through; void arrives as JS's
      // explicit undefined argument), the result promise settles with the
      // handler's dyn result. A receiver rejection passes through the
      // await like the typed path; the dyn call's own argument checking
      // throws Node's TypeError for non-callables.
      if (cb.type.kind === "dyn") {
        const settledToDyn = (v: IrExpr): IrExpr => {
          if (v.type.kind === "dyn") return v;
          if (canConvertToDyn(v.type, (id) => L.shapes.get(id), (id) => L.unions.get(id))) {
            return { kind: "dynFrom", value: v, type: DYN, loc };
          }
          L.unsupported(
            "SC1090",
            call.arguments[0]!,
            `then handlers receiving '${L.fmt(v.type)}' values through an untyped handler (the settled value cannot cross the checked-dynamic tree boundary)`,
          );
        };
        const resultT: IrType & { kind: "promise" } = { kind: "promise", inner: DYN };
        const fnName = `%fn${L.lambdaCounter++}_then`;
        const funcType: IrType & { kind: "func" } = { kind: "func", params: [promT, DYN], ret: resultT };
        const fnCtx = newFnCtx(true, null, funcType, DYN);
        fnCtx.isAsync = true;
        L.fnStack.push(fnCtx);
        try {
          const pLocal = L.declareHiddenLocal("p", promT);
          const cbLocal = L.declareHiddenLocal("cb", DYN);
          const awaitE: IrExpr = {
            kind: "awaitExpr",
            value: { kind: "varRef", localId: pLocal.id, type: promT, loc },
            type: inner,
            loc,
          };
          const body: IrStmt[] = [];
          let handlerArgs: IrExpr[];
          if (inner.kind === "void") {
            body.push({ kind: "exprStmt", expr: awaitE, loc });
            handlerArgs = [dynUndefinedExpr(loc)];
          } else {
            const vLocal = L.declareHiddenLocal("v", inner);
            body.push({ kind: "varDecl", localId: vLocal.id, init: awaitE, loc });
            handlerArgs = [settledToDyn({ kind: "varRef", localId: vLocal.id, type: inner, loc })];
          }
          body.push({
            kind: "return",
            value: {
              kind: "dynCall",
              callee: { kind: "varRef", localId: cbLocal.id, type: DYN, loc },
              calleeName: jsFuncNameOf(call.arguments[0]!) ?? "onFulfilled",
              args: handlerArgs,
              type: DYN,
              loc,
            },
            loc,
          });
          const ctx = L.ctx;
          const lifted: IrFunction = {
            name: fnName,
            params: [
              { localId: pLocal.id, name: pLocal.name, type: promT },
              { localId: cbLocal.id, name: cbLocal.name, type: DYN },
            ],
            returnType: DYN,
            locals: ctx.locals,
            captures: ctx.captures!,
            body,
            loc,
            async: true,
          };
          L.liftedFns.push(lifted);
          const closure: IrExpr = { kind: "closure", fnName, captures: ctx.captureSources, type: funcType, loc };
          return { kind: "callValue", callee: closure, args: [receiver, cb], type: resultT, loc };
        } finally {
          L.fnStack.pop();
        }
      }
      if (cb.type.kind !== "func" || cb.type.params.length > 1) {
        L.unsupported(
          "SC1090",
          call.arguments[0]!,
          "then handlers with more than one parameter (the two-argument onRejected form has no lowering — chain .catch(...) instead)",
        );
      }
      const param = cb.type.params[0];
      if (param !== undefined && !typeEquals(param, inner)) {
        L.unsupported(
          "SC1090",
          call.arguments[0]!,
          `then handlers whose parameter is not the settled value's type (expected '${L.fmt(inner)}', got '${L.fmt(param)}')`,
        );
      }
      const resultT = L.mapTypeOf(L.typeOf(call));
      if (resultT?.kind !== "promise") {
        L.noLowering(
          "then with this handler's result type",
          call,
          "the combined result must be a representable promise",
        );
      }
      const R = resultT.inner;
      const fnName = `%fn${L.lambdaCounter++}_then`;
      const funcType: IrType & { kind: "func" } = { kind: "func", params: [promT, cb.type], ret: resultT };
      const fnCtx = newFnCtx(true, null, funcType, R);
      fnCtx.isAsync = true;
      L.fnStack.push(fnCtx);
      try {
        const pLocal = L.declareHiddenLocal("p", promT);
        const cbLocal = L.declareHiddenLocal("cb", cb.type);
        const awaitE: IrExpr = {
          kind: "awaitExpr",
          value: { kind: "varRef", localId: pLocal.id, type: promT, loc },
          type: inner,
          loc,
        };
        const body: IrStmt[] = [];
        // The settled value: awaited into a local when the handler wants
        // it (a zero-param handler still awaits — the receiver must settle
        // before the handler runs, and a rejection must pass through).
        let handlerArgs: IrExpr[] = [];
        if (param !== undefined && inner.kind !== "void") {
          const vLocal = L.declareHiddenLocal("v", inner);
          body.push({ kind: "varDecl", localId: vLocal.id, init: awaitE, loc });
          handlerArgs = [{ kind: "varRef", localId: vLocal.id, type: inner, loc }];
        } else {
          body.push({ kind: "exprStmt", expr: awaitE, loc });
        }
        const handlerCall: IrExpr = {
          kind: "callValue",
          callee: { kind: "varRef", localId: cbLocal.id, type: cb.type, loc },
          args: handlerArgs,
          type: cb.type.ret,
          loc,
        };
        // The handler's result: promise returns are ADOPTED exactly like
        // `return p` in any async body (Lowerer.adoptPromise — the spec's
        // thenable job, then the await, which re-throws rejections);
        // everything else coerces into R.
        if (R.kind === "void") {
          if (handlerCall.type.kind === "promise") {
            body.push({ kind: "exprStmt", expr: L.adoptPromise(handlerCall), loc });
          } else {
            body.push({ kind: "exprStmt", expr: handlerCall, loc });
          }
          body.push({ kind: "return", value: null, loc });
        } else if (handlerCall.type.kind === "promise" && R.kind !== "promise") {
          body.push({ kind: "return", value: L.coerceInto(call, L.adoptPromise(handlerCall), R), loc });
        } else {
          body.push({ kind: "return", value: L.coerceInto(call, handlerCall, R), loc });
        }
        const ctx = L.ctx;
        const lifted: IrFunction = {
          name: fnName,
          params: [
            { localId: pLocal.id, name: pLocal.name, type: promT },
            { localId: cbLocal.id, name: cbLocal.name, type: cb.type },
          ],
          returnType: R,
          locals: ctx.locals,
          captures: ctx.captures!,
          body,
          loc,
          async: true,
        };
        L.liftedFns.push(lifted);
        const closure: IrExpr = { kind: "closure", fnName, captures: ctx.captureSources, type: funcType, loc };
        return { kind: "callValue", callee: closure, args: [receiver, cb], type: resultT, loc };
      } finally {
        L.fnStack.pop();
      }
    }

    if (member === "finally") {
      const cb = undefFenceGuard(L, L.lowerExpr(call.arguments[0]!), PROMISE_HANDLER_UNDEF, loc);
      if (cb.type.kind !== "func" || cb.type.params.length !== 0 || cb.type.ret.kind !== "void") {
        L.unsupported(
          "SC1090",
          call.arguments[0]!,
          "finally callbacks with parameters or a return value (use () => { ... })",
        );
      }
      const fnName = `%fn${L.lambdaCounter++}_finally`;
      const funcType: IrType & { kind: "func" } = { kind: "func", params: [promT, cb.type], ret: promT };
      const fnCtx = newFnCtx(true, null, funcType, inner);
      fnCtx.isAsync = true;
      L.fnStack.push(fnCtx);
      try {
        const pLocal = L.declareHiddenLocal("p", promT);
        const cbLocal = L.declareHiddenLocal("cb", cb.type);
        const cbCall = (): IrStmt => ({
          kind: "exprStmt",
          expr: {
            kind: "callValue",
            callee: { kind: "varRef", localId: cbLocal.id, type: cb.type, loc },
            args: [],
            type: VOID,
            loc,
          },
          loc,
        });
        const awaitE: IrExpr = {
          kind: "awaitExpr",
          value: { kind: "varRef", localId: pLocal.id, type: promT, loc },
          type: inner,
          loc,
        };
        const tryBody: IrStmt[] = [];
        if (inner.kind === "void") {
          tryBody.push({ kind: "exprStmt", expr: awaitE, loc });
          tryBody.push(cbCall());
          tryBody.push({ kind: "return", value: null, loc });
        } else {
          const vLocal = L.declareHiddenLocal("v", inner);
          tryBody.push({ kind: "varDecl", localId: vLocal.id, init: awaitE, loc });
          tryBody.push(cbCall());
          tryBody.push({
            kind: "return",
            value: { kind: "varRef", localId: vLocal.id, type: inner, loc },
            loc,
          });
        }
        // catch (e) { cb(); throw e; } — a throwing callback replaces the
        // in-flight rejection, exactly the spec's onFinally rule.
        const eLocal = L.declareHiddenLocal("e", CAUGHT);
        const catchBody: IrStmt[] = [cbCall(), { kind: "rethrow", localId: eLocal.id, loc }];
        const ctx = L.ctx;
        const lifted: IrFunction = {
          name: fnName,
          params: [
            { localId: pLocal.id, name: pLocal.name, type: promT },
            { localId: cbLocal.id, name: cbLocal.name, type: cb.type },
          ],
          returnType: inner,
          locals: ctx.locals,
          captures: ctx.captures!,
          body: [{ kind: "tryCatch", tryBody, catchBody, catchLocalId: eLocal.id, finallyBody: null, loc }],
          loc,
          async: true,
        };
        L.liftedFns.push(lifted);
        const closure: IrExpr = { kind: "closure", fnName, captures: ctx.captureSources, type: funcType, loc };
        return { kind: "callValue", callee: closure, args: [receiver, cb], type: promT, loc };
      } finally {
        L.fnStack.pop();
      }
    }

    // .catch on a DYN-SETTLING promise (the tracePromise result's
    // `.catch((e) => ...)`): the rejection reason is a dyn value, so the
    // handler runs through the checked-dynamic tree — a lifted async helper awaits the
    // receiver, passes fulfillments through as dyn, and on rejection
    // calls the boxed handler with caughtToDyn's identity-preserving
    // snapshot (the dyn-then desugar's catch twin).
    if (member === "catch" && inner.kind === "dyn") {
      let cb = L.lowerExpr(call.arguments[0]!);
      if (
        cb.type.kind === "func" &&
        canBoxFuncIntoDyn(cb.type, (id) => L.shapes.get(id), (id) => L.unions.get(id))
      ) {
        cb = { kind: "dynFrom", value: cb, type: DYN, loc };
      }
      if (cb.type.kind === "dyn") {
        const resultT: IrType & { kind: "promise" } = { kind: "promise", inner: DYN };
        const fnName = `%fn${L.lambdaCounter++}_catchdyn`;
        const funcType: IrType & { kind: "func" } = { kind: "func", params: [promT, DYN], ret: resultT };
        const fnCtx = newFnCtx(true, null, funcType, DYN);
        fnCtx.isAsync = true;
        L.fnStack.push(fnCtx);
        try {
          const pLocal = L.declareHiddenLocal("p", promT);
          const cbLocal = L.declareHiddenLocal("cb", DYN);
          const eLocal = L.declareHiddenLocal("e", CAUGHT);
          const vLocal = L.declareHiddenLocal("v", DYN);
          const tryBody: IrStmt[] = [
            {
              kind: "varDecl",
              localId: vLocal.id,
              init: {
                kind: "awaitExpr",
                value: { kind: "varRef", localId: pLocal.id, type: promT, loc },
                type: DYN,
                loc,
              },
              loc,
            },
            { kind: "return", value: { kind: "varRef", localId: vLocal.id, type: DYN, loc }, loc },
          ];
          const catchBody: IrStmt[] = [
            {
              kind: "return",
              value: {
                kind: "dynCall",
                callee: { kind: "varRef", localId: cbLocal.id, type: DYN, loc },
                calleeName: jsFuncNameOf(call.arguments[0]!) ?? "onRejected",
                args: [
                  {
                    kind: "caughtToDyn",
                    value: { kind: "varRef", localId: eLocal.id, type: CAUGHT, loc },
                    type: DYN,
                    loc,
                  },
                ],
                type: DYN,
                loc,
              },
              loc,
            },
          ];
          const body: IrStmt[] = [
            { kind: "tryCatch", tryBody, catchBody, catchLocalId: eLocal.id, finallyBody: null, loc },
          ];
          const ctx = L.ctx;
          const lifted: IrFunction = {
            name: fnName,
            params: [
              { localId: pLocal.id, name: pLocal.name, type: promT },
              { localId: cbLocal.id, name: cbLocal.name, type: DYN },
            ],
            returnType: DYN,
            locals: ctx.locals,
            captures: ctx.captures!,
            body,
            loc,
            async: true,
          };
          L.liftedFns.push(lifted);
          const closure: IrExpr = { kind: "closure", fnName, captures: ctx.captureSources, type: funcType, loc };
          return { kind: "callValue", callee: closure, args: [receiver, cb], type: resultT, loc };
        } finally {
          L.fnStack.pop();
        }
      }
    }

    // .catch: the handler must be INLINE — its parameter becomes the
    // catch binding.
    let handlerNode: ts.Expression = call.arguments[0]!;
    while (ts.isParenthesizedExpression(handlerNode)) handlerNode = handlerNode.expression;
    if (!ts.isArrowFunction(handlerNode) && !ts.isFunctionExpression(handlerNode)) {
      L.unsupported(
        "SC1090",
        call.arguments[0]!,
        "catch handlers that are not inline function literals (the handler's parameter " +
          "becomes a typed-catch binding, which only an inline `(e) => ...` can receive)",
      );
    }
    if (handlerNode.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) {
      L.unsupported("SC1090", handlerNode, "async catch handlers");
    }
    if (handlerNode.parameters.length > 1) {
      L.unsupported("SC1090", handlerNode, "catch handlers with more than one parameter");
    }
    const param = handlerNode.parameters[0];
    if (param && (!ts.isIdentifier(param.name) || param.dotDotDotToken || param.initializer)) {
      L.unsupported("SC1062", param);
    }
    if (
      param?.type &&
      param.type.kind !== ts.SyntaxKind.AnyKeyword &&
      param.type.kind !== ts.SyntaxKind.UnknownKeyword
    ) {
      L.unsupported(
        "SC1090",
        param,
        "catch handlers with a typed parameter (the reject payload can be any thrown " +
          "value — take `(e)` or `(e: unknown)` and narrow with instanceof)",
      );
    }
    let resultT = L.mapTypeOf(L.typeOf(call));
    // `p.catch(() => undefined)` over a Promise<void> (paperclip's cleanup
    // idiom): the checker's `Promise<void | undefined>` holds one value,
    // undefined, either way — the void promise.
    if (resultT === null && promT.kind === "promise" && promT.inner.kind === "void") {
      const ct = L.typeOf(call);
      const arg = ct.getSymbol()?.name === "Promise" ? L.checker.getTypeArguments(ct as ts.TypeReference)[0] : undefined;
      const parts = arg === undefined ? [] : arg.isUnionType() ? arg.getTypes() : [arg];
      if (parts.length > 0 && parts.every((p) => (p.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined)) !== 0)) resultT = promT;
    }
    if (resultT?.kind !== "promise") {
      L.noLowering(
        "catch with this handler's result type",
        call,
        "the combined result must be representable — a handler with no return value over a " +
          "non-void promise makes the result 'T | void': return a fallback of the promise's " +
          "own type, or annotate the handler `(): undefined =>` for the T | undefined result",
      );
    }
    const R = resultT.inner;
    const fnName = `%fn${L.lambdaCounter++}_catch`;
    const funcType: IrType & { kind: "func" } = { kind: "func", params: [promT], ret: resultT };
    const fnCtx = newFnCtx(true, null, funcType, R);
    fnCtx.isAsync = true;
    L.fnStack.push(fnCtx);
    try {
      const pLocal = L.declareHiddenLocal("p", promT);
      const awaitE: IrExpr = {
        kind: "awaitExpr",
        value: { kind: "varRef", localId: pLocal.id, type: promT, loc },
        type: inner,
        loc,
      };
      const tryBody: IrStmt[] =
        R.kind === "void"
          ? [
              { kind: "exprStmt", expr: awaitE, loc },
              { kind: "return", value: null, loc },
            ]
          : [{ kind: "return", value: L.coerceInto(call, awaitE, R), loc }];
      // The handler body lowers as the catch clause, its parameter bound
      // as the CAUGHT local — exactly `catch (e) { ... }`.
      let catchLocalId: string | null = null;
      let catchBody: IrStmt[];
      L.scopes.push(new Map());
      try {
        if (param && ts.isIdentifier(param.name)) {
          catchLocalId = L.declareLocal(param.name, param.name.text, CAUGHT, false).id;
        }
        const hb = handlerNode.body;
        if (ts.isBlock(hb)) {
          catchBody = L.lowerStmts(hb.statements);
        } else if (R.kind === "void") {
          // `() => undefined` over a void promise: nothing to evaluate
          catchBody = ts.isIdentifier(hb) && hb.text === "undefined" && isGlobalUndefined(L, hb)
            ? []
            : [{ kind: "exprStmt", expr: L.lowerExpr(hb), loc: locOf(hb) }];
        } else {
          // Bare-expression handler: `(e) => v` (promise results flatten
          // through the async-return path, like any `return v`).
          catchBody = [{ kind: "return", value: L.lowerReturnValue(hb), loc: locOf(hb) }];
        }
      } finally {
        L.scopes.pop();
      }
      // A handler falling off its end resolves with undefined — the
      // checker already typed R with the undefined arm; the appended wrap
      // also satisfies the validator's always-returns analysis.
      if (R.kind === "union") {
        const def = L.unions.get(R.unionId);
        const undefTag = def ? def.arms.findIndex((a) => a.kind === "undefinedT") : -1;
        if (undefTag >= 0) {
          catchBody.push({
            kind: "return",
            value: {
              kind: "unionWrap",
              unionId: R.unionId,
              tag: undefTag,
              value: { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc },
              type: R,
              loc,
            },
            loc,
          });
        }
      } else if (R.kind === "void") {
        catchBody.push({ kind: "return", value: null, loc });
      } else if (R.kind === "dyn") {
        // A checked-dynamic result (the dyn-handler .then's promise-of-dyn
        // chained into .catch): falling off the handler's end resolves
        // with the dyn undefined.
        catchBody.push({ kind: "return", value: dynUndefinedExpr(loc), loc });
      } else if (R.kind === "jsval") {
        // A package-typed result (Promise<Command> — the parseAsync().catch
        // entry line): falling off the handler's end resolves with
        // undefined, which on the island side is the engine's own
        // undefined. Also what makes a never-returning handler (ending in
        // process.exit) satisfy the always-returns analysis.
        catchBody.push({
          kind: "return",
          value: { kind: "jsOp", op: "globalGet", name: "undefined", args: [], type: JSVAL, loc },
          loc,
        });
      }
      const ctx = L.ctx;
      const lifted: IrFunction = {
        name: fnName,
        params: [{ localId: pLocal.id, name: pLocal.name, type: promT }],
        returnType: R,
        locals: ctx.locals,
        captures: ctx.captures!,
        body: [{ kind: "tryCatch", tryBody, catchBody, catchLocalId, finallyBody: null, loc }],
        loc,
        async: true,
      };
      L.liftedFns.push(lifted);
      const closure: IrExpr = { kind: "closure", fnName, captures: ctx.captureSources, type: funcType, loc };
      return { kind: "callValue", callee: closure, args: [receiver], type: resultT, loc };
    } finally {
      L.fnStack.pop();
    }
  }
