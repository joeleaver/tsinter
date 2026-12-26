/* Timer calls (setTimeout and friends, globals and node:timers members):
 * callback adaptation and extra-argument thunks. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { DYN, F64, IrExpr, IrStmt, IrType, SrcLoc, UNDEFINED_T, VOID, canBoxFuncIntoDyn } from "../../../ir/nodes.js";
import { typeKey } from "../../../ir/nodes.js";
import { readLater } from "../exprs/operand-hold.js";
import { checkAfterArgs, undefFnParamGuard } from "../exprs/undef-guards.js";

/** setTimeout invokes its callback with NO arguments, but @types/node's
   * generic signature admits callbacks DECLARED with parameters — the
   * `setTimeout(resolve, ms)` sleep idiom, where Promise<unknown>'s
   * resolve is (value: unknown) => void, i.e. func(dyn)=>void. That one
   * shape adapts through an interned wrapper closure that calls the
   * callback with the dyn undefined — exactly what JS's zero-argument
   * invocation delivers (resolve(undefined) fulfills with undefined).
   * Zero-param callbacks pass through; any other parameterized callback
   * fences (a value for its parameter would have to be invented). */
  export function adaptZeroArgTimerCallback(L: Lowerer, cb: IrExpr, node: ts.Node, loc: SrcLoc): IrExpr {
    // A REST-marked callback is not the zero-param ABI even with an empty
    // fixed-param list — `setTimeout(function(){ arguments }, 0)` infers
    // func(...dyn[])=>void (the variadic `arguments` form), and passing it
    // through unadapted hands the libCall a shape it does not accept (the
    // 12-settimeout-arguments ICE). It adapts below like any other
    // parameterized callback: boxed through the checked-dynamic boundary
    // when boxable, the named fence otherwise.
    if (cb.type.kind !== "func" || (cb.type.params.length === 0 && !cb.type.rest && cb.type.ret.kind === "void")) return cb;
    // A zero-param callback whose RETURN isn't void (`setTimeout(push, 1)`
    // where push answers boolean|undefined; async callbacks — func()=>
    // promise): JS ignores a timer callback's return value, so the shape
    // adapts through an interned return-dropping wrapper that calls the
    // callback and discards the result (a returned promise is Node's own
    // fire-and-forget — rejections take the unhandled-rejection path,
    // exactly as if the async callback ran under the timer directly).
    if (cb.type.params.length === 0 && !cb.type.rest) {
      const fromT = cb.type;
      const toT: IrType = { kind: "func", params: [], ret: VOID };
      const key = `timer.dropret:${typeKey(fromT)}`;
      const existing = L.arrHofHelpers.get(key);
      const name = existing ?? `%timer.dropret.${L.arrHofHelpers.size}`;
      if (!existing) {
        L.arrHofHelpers.set(key, name);
        const impl = `${name}.impl`;
        L.liftedFns.push({
          name: impl,
          params: [],
          returnType: VOID,
          captures: [{ localId: "f.0", name: "f", type: fromT }],
          locals: [{ id: "f.0", name: "f", type: fromT, mutable: false, boxed: true }],
          body: [
            {
              kind: "exprStmt",
              expr: {
                kind: "callValue",
                callee: { kind: "varRef", localId: "f.0", type: fromT, loc },
                args: [],
                complete: true,
                type: fromT.ret,
                loc,
              },
              loc,
            },
          ],
          loc,
        });
        L.liftedFns.push({
          name,
          params: [{ localId: "f.0", name: "f", type: fromT }],
          returnType: toT,
          locals: [{ id: "f.0", name: "f", type: fromT, mutable: false, boxed: true }],
          body: [
            { kind: "return", value: { kind: "closure", fnName: impl, captures: ["f.0"], type: toT, loc }, loc },
          ],
          loc,
        });
      }
      return { kind: "call", callee: name, args: [cb], type: toT, loc };
    }
    const fromT = cb.type;
    const toT0: IrType = { kind: "func", params: [], ret: VOID };
    if (fromT.rest || fromT.params.length !== 1 || fromT.params[0]!.kind !== "dyn" || fromT.ret.kind !== "void") {
      // Any other BOXABLE signature rides the checked-dynamic function
      // boundary instead: box the closure (dynFrom), adapt to () => void
      // (dynCheck) — the thunk delivers JS's zero-argument invocation
      // (each param sees undefined; a param type undefined fails checks
      // throws the catchable TypeError, the SEMANTICS.md 117 stance).
      // The JS-inferred mustCall wrapper (func(dyn,dyn)=>dyn) lands here.
      if (canBoxFuncIntoDyn(fromT, (id) => L.shapes.get(id), (id) => L.unions.get(id))) {
        const boxed: IrExpr = { kind: "dynFrom", value: cb, type: DYN, loc };
        return { kind: "dynCheck", value: boxed, type: toT0, loc };
      }
      L.noLowering(
        "setTimeout with a callback that takes arguments",
        node,
        "the callback is invoked with no arguments — wrap it: setTimeout(() => cb(...), ms)",
      );
    }
    const toT: IrType = { kind: "func", params: [], ret: VOID };
    const key = `timer.droparg:${typeKey(fromT)}`;
    const existing = L.arrHofHelpers.get(key);
    const name = existing ?? `%timer.droparg.${L.arrHofHelpers.size}`;
    if (!existing) {
      L.arrHofHelpers.set(key, name);
      const impl = `${name}.impl`;
      L.liftedFns.push({
        name: impl,
        params: [],
        returnType: VOID,
        captures: [{ localId: "f.0", name: "f", type: fromT }],
        locals: [{ id: "f.0", name: "f", type: fromT, mutable: false, boxed: true }],
        body: [
          {
            kind: "exprStmt",
            expr: {
              kind: "callValue",
              callee: { kind: "varRef", localId: "f.0", type: fromT, loc },
              args: [{ kind: "dynFrom", value: { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc }, type: DYN, loc }],
              complete: true,
              type: VOID,
              loc,
            },
            loc,
          },
        ],
        loc,
      });
      L.liftedFns.push({
        name,
        params: [{ localId: "f.0", name: "f", type: fromT }],
        returnType: toT,
        locals: [{ id: "f.0", name: "f", type: fromT, mutable: false, boxed: true }],
        body: [
          { kind: "return", value: { kind: "closure", fnName: impl, captures: ["f.0"], type: toT, loc }, loc },
        ],
        loc,
      });
    }
    return { kind: "call", callee: name, args: [cb], type: toT, loc };
  }

/** The trailing-argument timer forms — `setTimeout(cb, ms, ...args)`,
   * `setInterval(cb, ms, ...args)`, `setImmediate(cb, ...args)` — invoke
   * the callback WITH those arguments (Node passes them through). The
   * callback and every argument box into dyn and an interned per-arity
   * thunk delivers the dynCall at fire time: JS's exact call semantics
   * (per-argument checks against the callee's declared signature, extras
   * ignored, a non-function callee throwing the catchable TypeError).
   * Non-boxable callbacks fence. */
  export function timerStyleCallback(L: Lowerer, callArgs: readonly ts.Expression[], what: string, loc: SrcLoc): IrExpr {
    // The shared callback adaptation for timer-shaped surfaces whose
    // trailing arguments start right after the callback (setImmediate,
    // process.nextTick): zero-arg callbacks pass through, boxable
    // parameterized ones ride the checked-dynamic boundary, trailing
    // call arguments ride the interned per-arity dyn thunk.
    return callArgs.length > 1
      ? makeTimerArgsThunk(L, callArgs[0]!, callArgs.slice(1), what, loc)
      : adaptZeroArgTimerCallback(L, undefFnParamGuard(L, L.lowerExpr(callArgs[0]!), "callback", loc), callArgs[0]!, loc);
  }

  function makeTimerArgsThunk(L: Lowerer, cbNode: ts.Expression, argNodes: readonly ts.Expression[], what: string, loc: SrcLoc, cbPre?: IrExpr): IrExpr {
    const cbLowered = cbPre ?? L.lowerExpr(cbNode);
    let boxedCb: IrExpr;
    if (cbLowered.type.kind === "dyn") {
      boxedCb = cbLowered;
    } else if (
      cbLowered.type.kind === "func" &&
      canBoxFuncIntoDyn(cbLowered.type, (id) => L.shapes.get(id), (id) => L.unions.get(id))
    ) {
      boxedCb = { kind: "dynFrom", value: cbLowered, type: DYN, loc };
    } else {
      L.noLowering(
        `${what} with trailing arguments and a '${L.fmt(cbLowered.type)}' callback`,
        cbNode,
        "the callback must be a boxable function (or wrap it: () => cb(...))",
      );
    }
    const args = argNodes.map((a) => L.lowerExprExpecting(a, DYN));
    const n = args.length;
    const toT: IrType = { kind: "func", params: [], ret: VOID };
    const key = `timer.argsthunk:${n}`;
    const existing = L.arrHofHelpers.get(key);
    const name = existing ?? `%timer.argsthunk.${L.arrHofHelpers.size}`;
    if (!existing) {
      L.arrHofHelpers.set(key, name);
      const impl = `${name}.impl`;
      const capIds = ["f.0", ...args.map((_, i) => `a${i}.0`)];
      const capNames = ["f", ...args.map((_, i) => `a${i}`)];
      L.liftedFns.push({
        name: impl,
        params: [],
        returnType: VOID,
        captures: capIds.map((id, i) => ({ localId: id, name: capNames[i]!, type: DYN })),
        locals: capIds.map((id, i) => ({ id, name: capNames[i]!, type: DYN, mutable: false, boxed: true })),
        body: [
          {
            kind: "exprStmt",
            expr: {
              kind: "dynCall",
              callee: { kind: "varRef", localId: "f.0", type: DYN, loc },
              calleeName: "callback",
              args: args.map((_, i) => ({ kind: "varRef", localId: `a${i}.0`, type: DYN, loc }) as IrExpr),
              type: DYN,
              loc,
            },
            loc,
          },
        ],
        loc,
      });
      L.liftedFns.push({
        name,
        params: capIds.map((id, i) => ({ localId: id, name: capNames[i]!, type: DYN })),
        returnType: toT,
        locals: capIds.map((id, i) => ({ id, name: capNames[i]!, type: DYN, mutable: false, boxed: true })),
        body: [
          { kind: "return", value: { kind: "closure", fnName: impl, captures: capIds, type: toT, loc }, loc },
        ],
        loc,
      });
    }
    // GH #104 (SEMANTICS.md S119): a callback slot holding undefined is
    // Node's ERR_INVALID_ARG_TYPE, after every argument evaluated.
    if (cbLowered.type.kind === "func") {
      return checkAfterArgs(L, cbLowered, args, loc,
        (r) => ({ kind: "dynFrom", value: undefFnParamGuard(L, r, "callback", loc), type: DYN, loc }),
        (cb, rest) => ({ kind: "call", callee: name, args: [cb, ...rest], type: toT, loc }));
    }
    return { kind: "call", callee: name, args: [boxedCb, ...args], type: toT, loc };
  }

  /** `setTimeout(cb, ms, ...args)` / setInterval's: JS evaluates the
   * callback, then the delay, then the trailing arguments — the callback
   * and delay bind first (unless nothing can change them), the thunk's arguments
   * evaluate after them. */
  function timerWithArgs(L: Lowerer, expr: ts.CallExpression, what: string, loc: SrcLoc, build: (cb: IrExpr, ms: IrExpr) => IrExpr): IrExpr {
    const stmts: IrStmt[] = [];
    const bind = (e: IrExpr): IrExpr => {
      const now = readLater(L, e, stmts, loc);
      if (now !== null) return now;
      const t = L.declareHiddenLocal("%targ", e.type);
      stmts.push({ kind: "varDecl", localId: t.id, init: e, loc });
      return { kind: "varRef", localId: t.id, type: e.type, loc };
    };
    const raw = bind(L.lowerExpr(expr.arguments[0]!));
    const ms = bind(L.lowerExpr(expr.arguments[1]!));
    const cb = makeTimerArgsThunk(L, expr.arguments[0]!, expr.arguments.slice(2), what, loc, raw);
    const result = build(cb, ms);
    return stmts.length === 0 ? result : { kind: "seqExpr", stmts, result, type: result.type, loc };
  }

/** The timer surface's member names — the ambient globals AND the
   * node:timers module's exports (one set: Node's timers module re-exports
   * the globals). */
  export const TIMER_MODULE_MEMBERS: ReadonlySet<string> = new Set([
    "setTimeout", "clearTimeout", "setInterval", "clearInterval", "setImmediate", "clearImmediate",
  ]);

/** Node tolerates clearTimeout/clearInterval/clearImmediate of anything
   * that is not a live handle — null, undefined, plain objects, or no
   * argument at all are silent no-ops. The SYNTACTICALLY side-effect-free
   * spellings of those (the shapes Node's own tests use) lower to the
   * dropped VOID no-op; an expression that must evaluate keeps the typed
   * path. Null when the argument might be a real handle. */
  function tolerantClearNoop(L: Lowerer, expr: ts.CallExpression, loc: SrcLoc): IrExpr | null {
    const noop: IrExpr = { kind: "libCall", fn: "timers.clearNoop", args: [], type: VOID, loc };
    if (expr.arguments.length === 0) return noop;
    if (expr.arguments.length !== 1) return null;
    let arg = expr.arguments[0]!;
    // `{} as never` / parenthesized spellings: the cast changes no value.
    while (ts.isAsExpression(arg) || ts.isTypeAssertion(arg) || ts.isParenthesizedExpression(arg)) arg = arg.expression;
    if (arg.kind === ts.SyntaxKind.NullKeyword) return noop;
    if (ts.isObjectLiteralExpression(arg) && arg.properties.length === 0) return noop;
    if (ts.isIdentifier(arg)) {
      const t = L.mapTypeOf(L.typeOf(arg));
      if (t && (t.kind === "nullT" || t.kind === "undefinedT")) return noop;
      if (arg.text === "undefined") return noop;
    }
    return null;
  }

/** One timer call by MEMBER NAME — the shared lowering behind the ambient
   * globals, the node:timers named/destructured imports, and the namespace
   * form (`timers.setTimeout(...)`). Null when the member isn't a lowered
   * timer function (the caller's fence machinery takes over). */
  export function lowerTimersMemberCall(L: Lowerer, expr: ts.CallExpression, member: string, loc: SrcLoc): IrExpr | null {
    // setTimeout: the loop-owned one-shot. The one-argument form defaults
    // the delay to 1ms (Node coerces an absent delay to 1); trailing
    // arguments beyond the delay pass to the callback at fire time via
    // the interned dyn thunk.
    if (member === "setTimeout") {
      if (expr.arguments.length === 0) {
        L.noLowering("setTimeout with 0 arguments", expr, "the supported form is setTimeout(callback, ms?, ...args)");
      }
      const resultT = L.mapTypeOf(L.typeOf(expr));
      // The use position decides the shape: a Timeout handle (mapped to
      // f64) when the call is USED (assigned, `.unref()`d, cleared) — the
      // clearable-handle timer; plain void in statement position (the
      // historic fire-and-forget setTimeout, no clear surface). Both ride
      // the same heap; only the handle form can be unref'd/cleared.
      const handle = resultT?.kind === "f64" && !ts.isExpressionStatement(expr.parent);
      const build = (cb: IrExpr, ms: IrExpr): IrExpr => handle
        ? { kind: "libCall", fn: "timers.setTimeoutHandle", args: [cb, ms], type: F64, loc }
        : { kind: "libCall", fn: "timers.setTimeout", args: [cb, ms], type: VOID, loc };
      if (expr.arguments.length > 2) {
        return timerWithArgs(L, expr, "setTimeout", loc, build);
      }
      // GH #104 (SEMANTICS.md S119): a callback slot holding undefined is
      // Node's ERR_INVALID_ARG_TYPE, after the delay evaluated.
      const raw = L.lowerExpr(expr.arguments[0]!);
      const ms: IrExpr = expr.arguments.length >= 2
        ? L.lowerExpr(expr.arguments[1]!)
        : { kind: "numLit", value: 1, type: F64, loc };
      return checkAfterArgs(L, raw, [ms], loc,
        (r) => adaptZeroArgTimerCallback(L, undefFnParamGuard(L, r, "callback", loc), expr.arguments[0]!, loc),
        (cb, [m]) => build(cb, m!));
    }
    // clearTimeout(handle): shares the interval clear (the handle ids
    // share one space). A `Timeout | null` handle narrows first, like
    // clearInterval.
    if (member === "clearTimeout") {
      const noop = tolerantClearNoop(L, expr, loc);
      if (noop) return noop;
      if (expr.arguments.length !== 1) {
        L.noLowering(`clearTimeout with ${expr.arguments.length} arguments`, expr);
      }
      const handle = L.lowerExpr(expr.arguments[0]!);
      if (handle.type.kind !== "f64") {
        L.noLowering(
          `clearTimeout of '${L.fmt(handle.type)}' handles`,
          expr.arguments[0]!,
          "the handle is the Timeout setTimeout returned (narrow 'Timeout | null' first)",
        );
      }
      return { kind: "libCall", fn: "timers.clearTimeout", args: [handle], type: VOID, loc };
    }
    // setInterval/clearInterval: the repeating pair. The Timeout handle
    // maps to the f64 interval id; a live interval keeps the event loop
    // alive and clearInterval releases it, like Node. The callback adapts
    // exactly like setTimeout's: zero-param passes through, the
    // one-dyn-param sleep idiom drops its argument, any other boxable
    // shape (the JS-inferred mustCall wrapper) rides the checked-dynamic
    // function boundary; trailing arguments beyond the delay pass to the
    // callback each tick via the interned dyn thunk.
    if (member === "setInterval") {
      if (expr.arguments.length === 0) {
        L.noLowering("setInterval with 0 arguments", expr, "the supported form is setInterval(callback, ms?, ...args)");
      }
      if (expr.arguments.length > 2) {
        return timerWithArgs(L, expr, "setInterval", loc, (cb, ms) => ({ kind: "libCall", fn: "timers.setInterval", args: [cb, ms], type: F64, loc }));
      }
      // GH #104 (SEMANTICS.md S119): setTimeout's callback check.
      const raw = L.lowerExpr(expr.arguments[0]!);
      const ms: IrExpr = expr.arguments.length >= 2
        ? L.lowerExpr(expr.arguments[1]!)
        : { kind: "numLit", value: 1, type: F64, loc };
      return checkAfterArgs(L, raw, [ms], loc,
        (r) => adaptZeroArgTimerCallback(L, undefFnParamGuard(L, r, "callback", loc), expr.arguments[0]!, loc),
        (cb, [m]) => ({ kind: "libCall", fn: "timers.setInterval", args: [cb, m!], type: F64, loc }));
    }
    if (member === "clearInterval") {
      const noop = tolerantClearNoop(L, expr, loc);
      if (noop) return noop;
      if (expr.arguments.length !== 1) {
        L.noLowering(`clearInterval with ${expr.arguments.length} arguments`, expr);
      }
      const handle = L.lowerExpr(expr.arguments[0]!);
      if (handle.type.kind !== "f64") {
        L.noLowering(
          `clearInterval of '${L.fmt(handle.type)}' handles`,
          expr.arguments[0]!,
          "the handle is the number setInterval returned (narrow `number | null` first)",
        );
      }
      return { kind: "libCall", fn: "timers.clearInterval", args: [handle], type: VOID, loc };
    }
    // setImmediate/clearImmediate: Node's check-phase pair. The handle is
    // the f64 immediate id (its own space — clearTimeout of an Immediate
    // no-ops, like Node); the callback adapts like setTimeout's.
    if (member === "setImmediate") {
      if (expr.arguments.length === 0) {
        L.noLowering("setImmediate with 0 arguments", expr, "the supported form is setImmediate(callback, ...args)");
      }
      const cb = expr.arguments.length > 1
        ? makeTimerArgsThunk(L, expr.arguments[0]!, expr.arguments.slice(1), "setImmediate", loc)
        : adaptZeroArgTimerCallback(L, undefFnParamGuard(L, L.lowerExpr(expr.arguments[0]!), "callback", loc), expr.arguments[0]!, loc);
      return { kind: "libCall", fn: "timers.setImmediate", args: [cb], type: F64, loc };
    }
    if (member === "clearImmediate") {
      const noop = tolerantClearNoop(L, expr, loc);
      if (noop) return noop;
      if (expr.arguments.length !== 1) {
        L.noLowering(`clearImmediate with ${expr.arguments.length} arguments`, expr);
      }
      const handle = L.lowerExpr(expr.arguments[0]!);
      if (handle.type.kind !== "f64") {
        L.noLowering(
          `clearImmediate of '${L.fmt(handle.type)}' handles`,
          expr.arguments[0]!,
          "the handle is the Immediate setImmediate returned (narrow 'Immediate | undefined' first)",
        );
      }
      return { kind: "libCall", fn: "timers.clearImmediate", args: [handle], type: VOID, loc };
    }
    return null;
  }
