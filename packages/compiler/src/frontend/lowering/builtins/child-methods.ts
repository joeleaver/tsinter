/* Methods of a spawned child, of its stdio streams, and of the process's own stdio streams. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { isChildSurfaceMember } from "../surfaces/provenance.js";
import { builtinEventName } from "../events/builtin-names.js";
import { BOOL, IrExpr, IrType, STRING, VOID } from "../../../ir/nodes.js";

/** Method calls on ChildProcess receivers: `child.on("exit"|"error", cb)`
   * registers a listener with the event loop's child registry. The event
   * name must be one of the two terminal-event LITERALS; the callback
   * takes at most one parameter — `(code: number | null)` for exit (the
   * signal parameter has no lowering), `(err: Error)` for error — or none.
   * `on` is statement-only (Node returns the child for chaining; here the
   * result is void and chaining is fenced). kill(signal?) and unref()
   * lower too (the property reads — pid/exitCode/killed — live in
   * lowerIntrinsicProperty). Everything else @types/node declares on
   * ChildProcess (stdout, once, ...) fences member-qualified. Null for
   * non-child receivers. */
  export function lowerChildMethodCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken || access.questionDotToken) return null;
    if (L.mapTypeOf(L.typeOf(access.expression))?.kind !== "child") return null;
    if (!isChildSurfaceMember(L, access)) return null;
    const name = access.name.text;
    const loc = locOf(call);
    // `once("exit", cb)` registers the same listener as `on`: 'exit' is
    // delivered at most once per child, so a once-listener and an
    // on-listener run exactly as often, and nothing here can count or
    // remove them. REVISIT when child listenerCount/off land: a counted or
    // removable once-listener is observable, and this fold must become a
    // real once registration. 'error' can fire more than once (each
    // failed kill), so once("error") keeps the fence until then.
    if ((name === "on" || name === "once") && call.arguments.length === 2) {
      const evT = L.typeOf(call.arguments[0]!);
      const event = evT.isStringLiteralType() ? evT.value : null;
      if (name === "once" && event === "error") {
        L.noLowering(
          'child.once("error", ...)',
          call.arguments[0]!,
          "'error' can fire more than once (each failed kill) and a once-listener cannot be removed here — use child.on(\"error\", cb)",
        );
      }
      if (event !== "exit" && event !== "error") {
        L.noLowering(
          `child.${name}(${event === null ? "non-literal event" : `"${event}"`}, ...)`,
          call.arguments[0]!,
          '"exit" and "error" are the supported child events (as literals)',
        );
      }
      if (!ts.isExpressionStatement(call.parent)) {
        L.unsupported(
          "SC1090",
          call,
          `chaining child.${name}(...) (the result is void here — register each listener as its own statement)`,
        );
      }
      const named = builtinEventName(L, call.arguments[0]!, event, 1, "a child process event name");
      const receiver = L.lowerExpr(access.expression);
      const cb = L.lowerExpr(call.arguments[1]!);
      if (cb.type.kind !== "func" || cb.type.params.length > (event === "exit" ? 2 : 1)) {
        L.unsupported(
          "SC1090",
          call.arguments[1]!,
          event === "exit"
            ? "exit listeners with more than two parameters (use (code, signal), (code), or ())"
            : "error listeners with more than one parameter (use (err) or ())",
        );
      }
      if (cb.type.ret.kind !== "void") {
        // `() => 5` IS assignable to a void-returning listener slot; the
        // registry's call ABI is void, so a value-returning closure is
        // fenced instead of silently called wrong.
        L.unsupported(
          "SC1090",
          call.arguments[1]!,
          "listeners returning a value (make the callback body a block, or return nothing)",
        );
      }
      const param = cb.type.params[0];
      if (event === "exit") {
        const armsOk =
          param === undefined ||
          (param.kind === "union" &&
            (() => {
              const def = L.unions.get(param.unionId);
              return (
                def?.arms.length === 2 &&
                def.arms[0]!.kind === "f64" &&
                def.arms[1]!.kind === "nullT"
              );
            })());
        if (!armsOk) {
          L.unsupported(
            "SC1090",
            call.arguments[1]!,
            `exit listeners whose parameter is not 'number | null' (got '${L.fmt(param!)}')`,
          );
        }
        // The optional SECOND parameter is Node's signal: the terminating
        // signal's name as `Signals | null` — a string | null union here
        // (the interned adapter builds it at fire time).
        const sigParam = cb.type.params[1];
        const sigOk =
          sigParam === undefined ||
          (sigParam.kind === "union" &&
            (() => {
              const def = L.unions.get(sigParam.unionId);
              return (
                def?.arms.length === 2 &&
                def.arms.some((a) => a.kind === "string") &&
                def.arms.some((a) => a.kind === "nullT")
              );
            })());
        if (!sigOk) {
          L.unsupported(
            "SC1090",
            call.arguments[1]!,
            `exit listeners whose signal parameter is not 'Signals | null' (got '${L.fmt(sigParam!)}')`,
          );
        }
        return named({ kind: "libCall", fn: "child.onExit", args: [receiver, cb], type: VOID, loc });
      }
      if (param !== undefined && !(param.kind === "object" && param.className === "%Error")) {
        L.unsupported(
          "SC1090",
          call.arguments[1]!,
          `error listeners whose parameter is not 'Error' (got '${L.fmt(param)}')`,
        );
      }
      return named({ kind: "libCall", fn: "child.onError", args: [receiver, cb], type: VOID, loc });
    }
    // child.kill(signal?) — Node's semantics exactly: the name resolves
    // through Node's signal table (unknown names throw the ERR_UNKNOWN_SIGNAL
    // TypeError), numbers pass through (0 probes), the omitted signal is
    // SIGTERM; true when the signal was sent, false once the child was
    // reaped or never spawned (Node's null-handle answer), and a successful
    // send sets `killed`.
    if (name === "kill") {
      if (call.arguments.length > 1) {
        L.noLowering(`child.kill with ${call.arguments.length} arguments`, call);
      }
      const receiver = L.lowerExpr(access.expression);
      const sigNode = call.arguments[0];
      if (!sigNode) {
        const dflt: IrExpr = { kind: "strLit", value: "SIGTERM", type: STRING, loc };
        return { kind: "libCall", fn: "child.kill", args: [receiver, dflt], type: BOOL, loc };
      }
      const sig = L.lowerExpr(sigNode);
      if (sig.type.kind === "f64") {
        return { kind: "libCall", fn: "child.killNum", args: [receiver, sig], type: BOOL, loc };
      }
      if (sig.type.kind === "string") {
        return { kind: "libCall", fn: "child.kill", args: [receiver, sig], type: BOOL, loc };
      }
      L.noLowering(
        `child.kill with a '${L.fmt(sig.type)}' signal`,
        sigNode,
        "pass a signal name string or number (narrow unions first)",
      );
    }
    // child.unref(): drops the child from the event loop's keep-alive set
    // (the process may exit while the child runs — Node's semantics; the
    // child is still reaped while the loop runs for other reasons).
    if (name === "unref" && call.arguments.length === 0) {
      const receiver = L.lowerExpr(access.expression);
      return { kind: "libCall", fn: "child.unref", args: [receiver], type: VOID, loc };
    }
    L.noLowering(
      `ChildProcess.${name}`,
      call,
      "on(\"exit\" | \"error\", cb), once(\"exit\", cb), pid, exitCode, signalCode, killed, kill(signal?), and unref() are the supported ChildProcess members",
      L.checker.getSymbolAtLocation(access.name),
    );
  }

/** Method calls on piped child-output stream receivers (child.stdout /
   * child.stderr — the childStream kind): on/once("data" | "end").
   * 'data' listeners take zero parameters, `(chunk: Buffer)`, or a
   * `Buffer | string`-union chunk (the ngrok appendOutput shape — the
   * runtime only ever fires Buffers; the compiler-emitted adapter wraps
   * the chunk at the union's Buffer arm); 'end' listeners take none.
   * Statement position only (Node returns the stream for chaining; here
   * the result is void). Chained receivers (`child.stdout?.on(...)`)
   * ride the optional-chain re-dispatch (chainBlocked). Everything else
   * @types/node declares on Readable fences member-qualified. Null for
   * non-stream receivers. */
  export function lowerChildStreamMethodCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (L.chainBlocked(call, access)) return null;
    if (L.mapTypeOf(L.typeOf(access.expression))?.kind !== "childStream") return null;
    if (!L.isStdlibMember(access)) return null;
    const name = access.name.text;
    const loc = locOf(call);
    if ((name === "on" || name === "once") && call.arguments.length === 2) {
      const evT = L.typeOf(call.arguments[0]!);
      const event = evT.isStringLiteralType() ? evT.value : null;
      if (event !== "data" && event !== "end") {
        L.noLowering(
          `stream.${name}(${event === null ? "non-literal event" : `"${event}"`}, ...)`,
          call.arguments[0]!,
          '"data" and "end" are the supported child-stream events (as literals)',
        );
      }
      if (!ts.isExpressionStatement(call.parent)) {
        L.unsupported(
          "SC1090",
          call,
          "chaining stream listener registration (the result is void here — register each listener as its own statement)",
        );
      }
      const named = builtinEventName(L, call.arguments[0]!, event, 1, "a child stream event name");
      const receiver = L.lowerExpr(access.expression);
      const cb = L.lowerExpr(call.arguments[1]!);
      const once: IrExpr = { kind: "boolLit", value: name === "once", type: BOOL, loc };
      if (cb.type.kind !== "func" || cb.type.ret.kind !== "void" ||
          cb.type.params.length > (event === "data" ? 1 : 0)) {
        L.unsupported(
          "SC1090",
          call.arguments[1]!,
          event === "data"
            ? "data listeners with more than one parameter or a return value (use (chunk) or ())"
            : "end listeners with parameters or a return value (use ())",
        );
      }
      if (event === "end") {
        return named({ kind: "libCall", fn: "stream.onEnd", args: [receiver, cb, once], type: VOID, loc });
      }
      const param = cb.type.params[0];
      const unionOk = (p: IrType): boolean => {
        if (p.kind !== "union") return false;
        const def = L.unions.get(p.unionId);
        return !!def && def.arms.some((a) => a.kind === "bytes" && a.elem === "u8");
      };
      if (param !== undefined && !(param.kind === "bytes" && param.elem === "u8") && !unionOk(param)) {
        L.unsupported(
          "SC1090",
          call.arguments[1]!,
          `data listeners whose parameter is not 'Buffer' (or a Buffer-armed union; got '${L.fmt(param)}')`,
        );
      }
      return named({ kind: "libCall", fn: "stream.onData", args: [receiver, cb, once], type: VOID, loc });
    }
    L.noLowering(
      `ReadableStream.${name}`,
      call,
      'on/once("data" | "end", cb) are the supported child-stream members',
      L.checker.getSymbolAtLocation(access.name),
    );
  }

/** Method calls on first-class process-stream receivers (procStream —
   * a WritableStream-typed value like prefixStream's `output` param):
   * write(data) with one string, dispatched at runtime onto the exact
   * stdout/stderr write paths (the fd IS the value). Everything else
   * @types/node declares on WritableStream fences member-qualified.
   * Null for non-procStream receivers. */
  export function lowerProcStreamMethodCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (L.chainBlocked(call, access)) return null;
    if (L.mapTypeOf(L.typeOf(access.expression))?.kind !== "procStream") return null;
    if (!L.isStdlibMember(access)) return null;
    const name = access.name.text;
    const loc = locOf(call);
    if (name === "write" && call.arguments.length === 1) {
      const receiver = L.lowerExpr(access.expression);
      const data = L.lowerExpr(call.arguments[0]!);
      if (data.type.kind !== "string") {
        L.noLowering(
          `write of '${L.fmt(data.type)}' data on a stream value`,
          call.arguments[0]!,
          "one string is the supported form here — narrow unions first",
        );
      }
      return { kind: "libCall", fn: "procStream.write", args: [receiver, data], type: BOOL, loc };
    }
    L.noLowering(
      `WritableStream.${name}`,
      call,
      "write(data) with one string is the supported stream-value member",
      L.checker.getSymbolAtLocation(access.name),
    );
  }
