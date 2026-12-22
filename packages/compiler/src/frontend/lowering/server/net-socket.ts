/* lowerNetSocketMethodCall: method calls on netSocket receivers. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { nodeThrowExpr } from "../lower-errors.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { knownBufEncoding } from "../containers/buf-encoding.js";
import { argGuard, guardedOperands } from "../exprs/literal-arg.js";
import { isDefaultOrUtf8, rejectedCall, utf8ArgGuard } from "../stream/encoding-args.js";
import { builtinEventName } from "../events/builtin-names.js";
import {
  BOOL,
  BYTES_U8,
  DYN,
  F64,
  IrExpr,
  IrLibFn,
  IrType,
  NETSOCKET_T,
  NULL_T,
  STRING,
  VOID,
} from "../../../ir/nodes.js";
import {
  NARROW_DATA_HINT,
  requireStatementPosition,
  ERROR_T,
  lowerCallbackArg,
  boolLit,
  handleReceiver,
} from "./shared.js";

/** Method calls on net.Socket receivers: write/end/destroy/pipe and
 * on/once("data" | "end" | "close" | "error" | "connect"). Null for
 * other receivers. */
export function lowerNetSocketMethodCall(L: Lowerer, call: ts.CallExpression,
  access: ts.PropertyAccessExpression,): IrExpr | null {
  if (L.mapTypeOf(L.typeOf(access.expression))?.kind !== "netSocket") return null;
  if (!L.isStdlibMember(access)) return null;
  const name = access.name.text;
  const loc = locOf(call);
  const args = call.arguments;
  if (name === "write" || name === "end") {
    requireStatementPosition(L, call, `socket.${name}(...)`);
    // write(chunk, encoding) — the two-argument encoding form: 'buffer'
    // beside a string chunk is Node's stream_base typecheck ("Second
    // argument must be a buffer", thrown synchronously on an established
    // socket — the invalid-input probes' shape); utf8 spellings and '' are
    // the plain write (that IS the encoding written); a Buffer chunk
    // ignores the encoding like Node does, once Node knows its name. Other
    // encodings keep the fence.
    if (name === "write" && args.length === 2) {
      const encT = L.typeOf(args[1]!);
      const chunkT = L.mapTypeOf(L.typeOf(args[0]!));
      if (encT.isStringLiteralType() && chunkT !== null) {
        const what = "the encoding of socket.write";
        const lit = encT.value;
        const bytes = chunkT.kind === "bytes" && chunkT.elem === "u8";
        const unknown = lit !== "" && knownBufEncoding(lit) === undefined;
        const rejected = (code: string, message: string): IrExpr =>
          rejectedCall(L, what, args[1]!, lit, [handleReceiver(L, access.expression, NETSOCKET_T), L.lowerExpr(args[0]!)],
            nodeThrowExpr(1, code, message, VOID, loc), loc);
        if (lit === "buffer" && chunkT.kind === "string" && isJsSourceFile(call.getSourceFile())) {
          return rejected("ERR_INVALID_ARG_TYPE", "Second argument must be a buffer");
        }
        if (bytes && unknown && lit !== "buffer") return rejected("ERR_UNKNOWN_ENCODING", `Unknown encoding: ${lit}`);
        if (bytes || (chunkT.kind === "string" && isDefaultOrUtf8(lit))) {
          const receiver2 = handleReceiver(L, access.expression, NETSOCKET_T);
          const data2 = L.lowerExpr(args[0]!);
          const fn: IrLibFn = data2.type.kind === "string" ? "net.sockWrite" : "net.sockWriteBytes";
          const guard = unknown ? argGuard(L, args[1]!, [lit], what) : utf8ArgGuard(L, what, args[1]!, lit, bytes ? "bytes" : "text");
          return guardedOperands(L, guard, [receiver2, data2], [], (operands) => ({ kind: "libCall", fn, args: operands, type: VOID, loc }), loc);
        }
      }
    }
    const maxArgs = name === "write" ? 1 : 1;
    const minArgs = name === "write" ? 1 : 0;
    if (args.length < minArgs || args.length > maxArgs) {
      L.noLowering(
        `${name} with ${args.length} arguments`,
        call,
        name === "write"
          ? "the supported form is write(data) — one string or Buffer"
          : "the supported forms are end() and end(data)",
      );
    }
    const receiver = handleReceiver(L, access.expression, NETSOCKET_T);
    if (args.length === 0) {
      return { kind: "libCall", fn: "net.sockEnd", args: [receiver], type: VOID, loc };
    }
    const data = L.lowerExpr(args[0]!);
    if (data.type.kind === "string") {
      const fn: IrLibFn = name === "write" ? "net.sockWrite" : "net.sockEndStr";
      return { kind: "libCall", fn, args: [receiver, data], type: VOID, loc };
    }
    if (data.type.kind === "bytes" && data.type.elem === "u8") {
      const fn: IrLibFn = name === "write" ? "net.sockWriteBytes" : "net.sockEndBytes";
      return { kind: "libCall", fn, args: [receiver, data], type: VOID, loc };
    }
    if (data.type.kind === "dyn") {
      // An untyped JS payload (a helper's parameter): the runtime
      // dispatches STR/BYTES and throws Node's chunk TypeError otherwise.
      const fn: IrLibFn = name === "write" ? "net.sockWriteDyn" : "net.sockEndDyn";
      return { kind: "libCall", fn, args: [receiver, data], type: VOID, loc };
    }
    L.noLowering(`${name} of '${L.fmt(data.type)}' data`, args[0] ?? call, NARROW_DATA_HINT);
  }
  if (name === "destroy") {
    requireStatementPosition(L, call, "socket.destroy()");
    if (args.length !== 0) {
      L.noLowering(`destroy with ${args.length} arguments`, call, "destroy() takes no arguments here");
    }
    const receiver = handleReceiver(L, access.expression, NETSOCKET_T);
    return { kind: "libCall", fn: "net.sockDestroy", args: [receiver], type: VOID, loc };
  }
  if (name === "setEncoding") {
    // The req twin: utf8 flips 'data' delivery to strings.
    requireStatementPosition(L, call, "socket.setEncoding(...)");
    if (args.length !== 1) {
      L.noLowering(`setEncoding with ${args.length} arguments`, call, "the supported form is setEncoding(encoding)");
    }
    const receiver = handleReceiver(L, access.expression, NETSOCKET_T);
    const enc = L.lowerExprExpecting(args[0]!, STRING);
    return { kind: "libCall", fn: "net.sockSetEncoding", args: [receiver, enc], type: VOID, loc };
  }
  if (name === "setTimeout") {
    requireStatementPosition(L, call, "socket.setTimeout(...)");
    if (args.length !== 1) {
      L.noLowering(
        `setTimeout with ${args.length} arguments`,
        call,
        "the supported form is setTimeout(ms) — register the callback separately: socket.once('timeout', ...)",
      );
    }
    const receiver = handleReceiver(L, access.expression, NETSOCKET_T);
    const ms = L.lowerExprExpecting(args[0]!, F64);
    return { kind: "libCall", fn: "net.sockSetTimeout", args: [receiver, ms], type: VOID, loc };
  }
  if (name === "pause" || name === "resume") {
    // Flow control (the former C runtime's socket-flag comments): pause
    // holds reads off — kernel/TCP backpressure is the buffer; resume flows
    // (and discards sans listeners, so 'end' is reachable). Both answer
    // the socket, Node's chaining.
    if (args.length !== 0) {
      L.noLowering(`${name} with ${args.length} arguments`, call, `the form is ${name}()`);
    }
    const receiver = handleReceiver(L, access.expression, NETSOCKET_T);
    const fn: IrLibFn = name === "pause" ? "net.sockPause" : "net.sockResume";
    return { kind: "libCall", fn, args: [receiver], type: NETSOCKET_T, loc };
  }
  if (name === "setNoDelay") {
    // TCP_NODELAY on the live fd; missing/undefined means true (Node).
    // Answers the socket, Node's chaining.
    if (args.length > 1) {
      L.noLowering(`setNoDelay with ${args.length} arguments`, call, "the form is setNoDelay(noDelay?)");
    }
    const receiver = handleReceiver(L, access.expression, NETSOCKET_T);
    const enable: IrExpr = args.length === 1
      ? L.lowerExprExpecting(args[0]!, BOOL)
      : boolLit(true, loc);
    return { kind: "libCall", fn: "net.sockSetNoDelay", args: [receiver, enable], type: NETSOCKET_T, loc };
  }
  if (name === "destroySoon") {
    // end() now, destroy once the FIN actually flushed — Node's
    // 'finish'-then-destroy.
    requireStatementPosition(L, call, "socket.destroySoon()");
    if (args.length !== 0) {
      L.noLowering(`destroySoon with ${args.length} arguments`, call, "the form is destroySoon()");
    }
    const receiver = handleReceiver(L, access.expression, NETSOCKET_T);
    return { kind: "libCall", fn: "net.sockDestroySoon", args: [receiver], type: VOID, loc };
  }
  if (name === "read") {
    // socket.read(n?) — the demux peek. Answers the interned
    // `Buffer | null` union: exactly n buffered bytes, or null (Node's
    // less-than-n answer); read() drains the whole buffer.
    if (args.length > 1) {
      L.noLowering(`read with ${args.length} arguments`, call, "the supported forms are read() and read(n)");
    }
    const receiver = handleReceiver(L, access.expression, NETSOCKET_T);
    const n: IrExpr = args.length === 1
      ? L.lowerExprExpecting(args[0]!, F64)
      : { kind: "numLit", value: 0, type: F64, loc };
    const type: IrType = { kind: "union", unionId: L.unions.intern([BYTES_U8, NULL_T]) };
    return { kind: "libCall", fn: "net.sockRead", args: [receiver, n], type, loc };
  }
  if (name === "unshift") {
    requireStatementPosition(L, call, "socket.unshift(...)");
    if (args.length !== 1) {
      L.noLowering(`unshift with ${args.length} arguments`, call, "the supported form is unshift(buffer)");
    }
    const receiver = handleReceiver(L, access.expression, NETSOCKET_T);
    const data = L.lowerExpr(args[0]!);
    if (data.type.kind !== "bytes" || data.type.elem !== "u8") {
      L.noLowering(
        `unshift of '${L.fmt(data.type)}' data`,
        args[0]!,
        "unshift takes one Buffer/Uint8Array (narrow unions first — the read(1) result needs its null arm checked)",
      );
    }
    return { kind: "libCall", fn: "net.sockUnshift", args: [receiver, data], type: VOID, loc };
  }
  if (name === "pipe") {
    requireStatementPosition(L, call, "socket.pipe(...)");
    if (args.length !== 1) {
      L.noLowering(`pipe with ${args.length} arguments`, call, "the supported form is pipe(destination)");
    }
    const receiver = handleReceiver(L, access.expression, NETSOCKET_T);
    const dst = L.lowerExpr(args[0]!);
    if (dst.type.kind === "httpRes") {
      // socket → ServerResponse (the extended-CONNECT bridge leg): raw
      // chunks become response body writes; EOF ends the response.
      return { kind: "libCall", fn: "net.sockPipeRes", args: [receiver, dst], type: VOID, loc };
    }
    if (dst.type.kind !== "netSocket") {
      L.noLowering(
        `pipe into '${L.fmt(dst.type)}' destinations`,
        args[0]!,
        "a socket pipes into another socket or a ServerResponse",
      );
    }
    return { kind: "libCall", fn: "net.sockPipe", args: [receiver, dst], type: VOID, loc };
  }
  if ((name === "on" || name === "once" || name === "addListener") && args.length === 2) {
    requireStatementPosition(L, call, `socket.${name}(...)`);
    const once = boolLit(name === "once", loc);
    const evT = L.typeOf(args[0]!);
    const event = evT.isStringLiteralType() ? evT.value : null;
    const named = builtinEventName(L, args[0]!, event, 1, "a net socket event name");
    const receiver = handleReceiver(L, access.expression, NETSOCKET_T);
    if (event === "data") {
      const { cb } = lowerCallbackArg(
        L, args[1]!, "data listeners", 1,
        (p) => p.kind === "bytes" && p.elem === "u8",
        "use (chunk: Buffer) or ()",
        [DYN],
      );
      return named({ kind: "libCall", fn: "net.sockOnData", args: [receiver, cb, once], type: VOID, loc });
    }
    if (event === "error") {
      const { cb } = lowerCallbackArg(
        L, args[1]!, "error listeners", 1,
        (p) => p.kind === "object" && p.className === "%Error",
        "use (err) or ()",
        [ERROR_T],
      );
      return named({ kind: "libCall", fn: "net.sockOnError", args: [receiver, cb, once], type: VOID, loc });
    }
    if (event === "end" || event === "close" || event === "connect" || event === "timeout" ||
        event === "readable") {
      const { cb } = lowerCallbackArg(L, args[1]!, `${event} listeners`, 0, () => false, "use ()", []);
      const fn: IrLibFn =
        event === "end" ? "net.sockOnEnd"
        : event === "close" ? "net.sockOnClose"
        : event === "timeout" ? "net.sockOnTimeout"
        : event === "readable" ? "net.sockOnReadable"
        : "net.sockOnConnect";
      return named({ kind: "libCall", fn, args: [receiver, cb, once], type: VOID, loc });
    }
    if (event === "finish") {
      // Fires once when the FIN goes out — once either way (the event
      // happens at most once per socket).
      const { cb } = lowerCallbackArg(L, args[1]!, "finish listeners", 0, () => false, "use ()", []);
      return named({ kind: "libCall", fn: "net.sockOnFinish", args: [receiver, cb], type: VOID, loc });
    }
    if (event === "secureConnect") {
      // The TLS client's post-handshake event: on a TLS socket the
      // 'connect' list already fires at establishment (the former C
      // runtime's transport pump); the runtime gates on the transport so a
      // plain socket's registration never fires — Node's exact split.
      const { cb } = lowerCallbackArg(L, args[1]!, "secureConnect listeners", 0, () => false, "use ()", []);
      return named({ kind: "libCall", fn: "tls.sockOnSecureConnect", args: [receiver, cb, once], type: VOID, loc });
    }
    if (event === "session") {
      // The received-ticket event: fires once per TLS client socket with
      // the serialized session (a Buffer); plain sockets never fire it.
      const { cb } = lowerCallbackArg(
        L, args[1]!, "session listeners", 1,
        (p) => p.kind === "bytes" && p.elem === "u8",
        "use (session: Buffer) or ()",
        [DYN],
      );
      return named({ kind: "libCall", fn: "tls.sockOnSession", args: [receiver, cb, once], type: VOID, loc });
    }
    L.noLowering(
      `socket.${name}(${event === null ? "non-literal event" : `"${event}"`}, ...)`,
      args[0]!,
      '"data", "end", "close", "error", "connect", "timeout", "readable", "secureConnect", and "session" are the supported socket events (as literals)',
    );
  }
  L.noLowering(
    `Socket.${name}`,
    call,
    "write, end, destroy, pipe, setTimeout, remoteAddress, read, unshift, and on/once of data/end/close/error/connect/timeout/readable are the supported Socket members",
    L.checker.getSymbolAtLocation(access.name),
  );
}
