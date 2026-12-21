/* lowerProcessMethodCall: calls of `process`'s methods. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { nodeThrowExpr } from "../lower-errors.js";
import { own } from "../own.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { undefElse } from "../exprs/undef-values.js";
import { timerStyleCallback } from "../calls/timers.js";
import {
  BOOL,
  DYN,
  F64,
  IrExpr,
  IrLibFn,
  STRING,
  VOID,
  arrayOf,
  canBoxFuncIntoDyn,
  funcOf,
} from "../../../ir/nodes.js";
import { dcSubscriberArg, dcTraceArgsArr } from "./diagnostics-channel.js";
import { writeCallbackThunk } from "./process-properties.js";
import { builtinEventName } from "../events/builtin-names.js";

/** `process.exit(code)` / `process.cwd()` → libCall. The fallback
   * declaration makes exit's code required; @types/node declares it
   * optional, and a bare `process.exit()` lowers as exit(0) — exactly
   * Node's behavior when process.exitCode was never set (setting exitCode
   * is fenced like every other unsupported process member, so "never set"
   * always holds in a compiled program). */
  export function lowerProcessMethodCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken) return null;
    // process.stdout.write(s) / process.stderr.write(s): the raw byte
    // write — no newline, no formatting. stdout shares console.log's
    // promptly-submitted stream, preserving source order. Node's boolean
    // is a backpressure signal; this synchronous write is constantly true.
    // @types/node's wider forms (Buffer data, encoding, callback) typecheck
    // and fence here.
    // process.stdin.destroy(): a deliberate no-op — no stream machinery
    // exists to tear down, and no other stdin surface observes the
    // destroyed state (SEMANTICS.md documents it).
    if (
      access.name.text === "destroy" &&
      ts.isPropertyAccessExpression(access.expression) &&
      L.stdlibGlobalMember(access.expression, "process") === "stdin"
    ) {
      if (call.arguments.length !== 0) {
        L.noLowering("stdin.destroy with arguments", call);
      }
      return { kind: "libCall", fn: "process.stdinDestroy", args: [], type: VOID, loc: locOf(call) };
    }
    // process.stdin.setRawMode(mode): termios raw mode when stdin IS a
    // TTY (libuv's UV_TTY_MODE_RAW — the flag set Node applies; false
    // restores the entry state). When stdin is NOT a TTY, Node's
    // process.stdin is a Socket with no setRawMode member at all, so the
    // call throws Node's exact catchable TypeError — the portless
    // exit-hook wraps it in try/catch and relies on exactly that. Node
    // returns `this` for chaining; that composition has no lowering, so
    // statement position (or a concise arrow body) is required.
    if (
      access.name.text === "setRawMode" &&
      ts.isPropertyAccessExpression(access.expression) &&
      L.stdlibGlobalMember(access.expression, "process") === "stdin"
    ) {
      const loc = locOf(call);
      if (!ts.isExpressionStatement(call.parent) && !ts.isArrowFunction(call.parent)) {
        L.unsupported(
          "SC1090",
          call,
          "using the result of stdin.setRawMode(...) (the ReadStream chain — call it as its own statement)",
        );
      }
      if (call.arguments.length !== 1) {
        L.noLowering(
          `stdin.setRawMode with ${call.arguments.length} arguments`,
          call,
          "the supported form is setRawMode(mode) with one boolean",
        );
      }
      const mode = L.lowerExpr(call.arguments[0]!);
      if (mode.type.kind !== "bool") {
        L.noLowering(
          `stdin.setRawMode of '${L.fmt(mode.type)}' modes`,
          call.arguments[0]!,
          "the mode is a boolean here — narrow unions first",
        );
      }
      return { kind: "libCall", fn: "process.stdinSetRawMode", args: [mode], type: VOID, loc };
    }
    // process.stdin.on/once("data" | "end" | "error", cb): the piped-stdin
    // event slice. A 'data' listener keeps the event loop alive until EOF
    // (Node's flowing stdin); 'end'/'error' listeners alone do not. `once`
    // auto-removes after the first delivery. Listener shapes are pinned
    // per event — the runtime adapters cover exactly these.
    if (
      (access.name.text === "on" || access.name.text === "once") &&
      ts.isPropertyAccessExpression(access.expression) &&
      L.stdlibGlobalMember(access.expression, "process") === "stdin"
    ) {
      const loc = locOf(call);
      const once = access.name.text === "once";
      if (call.arguments.length !== 2) {
        L.noLowering(`stdin.${access.name.text} with ${call.arguments.length} arguments`, call);
      }
      const evT = L.typeOf(call.arguments[0]!);
      const event = evT.isStringLiteralType() ? evT.value : null;
      if (event !== "data" && event !== "end" && event !== "error") {
        L.noLowering(
          `stdin.${access.name.text}(${event === null ? "non-literal event" : `"${event}"`}, ...)`,
          call.arguments[0]!,
          '"data", "end", and "error" are the supported stdin events (as literals)',
        );
      }
      if (!ts.isExpressionStatement(call.parent)) {
        L.unsupported(
          "SC1090",
          call,
          "chaining stdin listener registration (the result is void here — register each listener as its own statement)",
        );
      }
      const named = builtinEventName(L, call.arguments[0]!, event, 0, "a stdin event name");
      const cb = L.lowerExpr(call.arguments[1]!);
      if (cb.type.kind !== "func" || cb.type.ret.kind !== "void" || cb.type.params.length > 1) {
        L.unsupported(
          "SC1090",
          call.arguments[1]!,
          "stdin listeners with more than one parameter or a return value",
        );
      }
      const param = cb.type.params[0];
      const onceArg: IrExpr = { kind: "boolLit", value: once, type: BOOL, loc };
      if (event === "data") {
        if (param !== undefined && !(param.kind === "bytes" && param.elem === "u8")) {
          L.unsupported(
            "SC1090",
            call.arguments[1]!,
            `data listeners whose parameter is not 'Uint8Array' (got '${L.fmt(param)}')`,
          );
        }
        return named({ kind: "libCall", fn: "stdin.onData", args: [cb, onceArg], type: VOID, loc });
      }
      if (event === "end") {
        if (param !== undefined) {
          L.unsupported("SC1090", call.arguments[1]!, "end listeners with parameters (use ())");
        }
        return named({ kind: "libCall", fn: "stdin.onEnd", args: [cb, onceArg], type: VOID, loc });
      }
      if (param !== undefined && !(param.kind === "object" && param.className === "%Error")) {
        L.unsupported(
          "SC1090",
          call.arguments[1]!,
          `error listeners whose parameter is not 'Error' (got '${L.fmt(param)}')`,
        );
      }
      return named({ kind: "libCall", fn: "stdin.onError", args: [cb, onceArg], type: VOID, loc });
    }
    if (access.name.text === "write" && ts.isPropertyAccessExpression(access.expression)) {
      const stream = L.stdlibGlobalMember(access.expression, "process");
      if (stream === "stdout" || stream === "stderr") {
        const loc = locOf(call);
        // write(chunk, callback): Node writes, then calls back with null on
        // the tick queue (Writable's afterWrite, deferred because the write
        // completed synchronously). A callback spelled as a function or
        // arrow literal only (never undefined, nothing to evaluate).
        const cbNode = call.arguments.length === 2 ? call.arguments[1]! : null;
        const cbOk = cbNode !== null && (ts.isArrowFunction(cbNode) || ts.isFunctionExpression(cbNode));
        if (call.arguments.length !== 1 && !cbOk) {
          L.noLowering(
            `process.${stream}.write with ${call.arguments.length} arguments`,
            call,
            "the supported forms are write(data) and write(data, callback) — encodings have no lowering",
          );
        }
        const withCallback = (write: IrExpr): IrExpr => {
          if (cbNode === null) return write;
          const thunk = writeCallbackThunk(L, cbNode, `process.${stream}.write`, loc);
          const t = L.declareHiddenLocal("%wcb.r", BOOL);
          return {
            kind: "seqExpr",
            stmts: [
              { kind: "varDecl", localId: t.id, init: write, loc },
              { kind: "exprStmt", expr: { kind: "libCall", fn: "process.nextTick", args: [thunk], type: VOID, loc }, loc },
            ],
            result: { kind: "varRef", localId: t.id, type: BOOL, loc },
            type: BOOL,
            loc,
          };
        };
        let data = L.lowerExpr(call.arguments[0]!);
        // A checked-dynamic argument in a JS file takes the validated
        // string exit (the trust-but-verify boundary: commander's
        // `writeOut: (str) => process.stdout.write(str)` — str untyped):
        // a runtime string writes; anything else throws the dynCheck's
        // honest TypeError at the call.
        if (data.type.kind === "dyn" && isJsSourceFile(call.getSourceFile())) {
          data = { kind: "dynCheck", value: data, type: STRING, loc };
        }
        // (One world — the WasmGC lanes: the untyped parameter is the
        // shared dynamic value; the same validated string exit.)
        if (data.type.kind === "jsval" && L.sharedDynamic) {
          data = { kind: "jsExit", value: data, type: STRING, loc };
        }
        // GH #104 (SEMANTICS.md S119): a chunk holding undefined is Node's
        // type error, thrown at the call.
        const chunkChecked = (build: (read: IrExpr) => IrExpr): IrExpr =>
          undefElse(L, data, loc, () => nodeThrowExpr(1, "ERR_INVALID_ARG_TYPE", 'The "chunk" argument must be of type string or an instance of Buffer, TypedArray, or DataView. Received undefined', BOOL, loc), build);
        // The Buffer overload writes raw bytes through the same promptly
        // submitted streams.
        if (data.type.kind === "bytes" && data.type.elem === "u8") {
          return withCallback(chunkChecked((read) => ({
            kind: "libCall",
            fn: stream === "stdout" ? "process.stdoutWriteBytes" : "process.stderrWriteBytes",
            args: [read],
            type: BOOL,
            loc,
          })));
        }
        if (data.type.kind !== "string") {
          L.noLowering(
            `process.${stream}.write of non-string data`,
            call.arguments[0]!,
            "strings and Buffer/Uint8Array values write; narrow unions first",
          );
        }
        return withCallback(chunkChecked((read) => ({
          kind: "libCall",
          fn: stream === "stdout" ? "process.stdoutWrite" : "process.stderrWrite",
          args: [read],
          type: BOOL,
          loc,
        })));
      }
    }
    const member = L.stdlibGlobalMember(access, "process");
    if (member === null) return null;
    const loc = locOf(call);
    // process.on/once/off: the CLI event slice — the SIGINT/SIGTERM
    // signal handlers and the 'exit' hook. Signal listeners run as
    // macrotasks at loop turns, replace the default disposition while
    // registered (removing the last restores Ctrl-C death), and never
    // keep the loop alive; 'exit' listeners run synchronously at
    // termination (normal exit, process.exit, the exit-1 paths) with the
    // exit code. `once` auto-removes; `off` removes by identity (bind
    // the listener to a const so both sites see the same value), and
    // `removeListener` IS `off` — Node aliases them.
    const isOff = member === "off" || member === "removeListener";
    if (member === "on" || member === "once" || isOff) {
      if (call.arguments.length !== 2) {
        L.noLowering(`process.${member} with ${call.arguments.length} arguments`, call);
      }
      const evT = L.typeOf(call.arguments[0]!);
      const event = evT.isStringLiteralType() ? evT.value : null;
      // own(), not a bare index: the key is a USER-written event name,
      // and `{ SIGINT: 2 }["__proto__"]` answers Object.prototype — an
      // object flowed into a numLit and emitted itself into the C
      // (test-event-emitter-special-event-names.js's process.on).
      const SIGNALS: Record<string, number | undefined> = { SIGINT: 2, SIGTERM: 15 };
      const signo = event !== null ? own(SIGNALS, event) : undefined;
      // 'unhandledRejection': the listener crosses as a dyn function and
      // the completed-checkpoint report dispatches it (reason, promise) per
      // never-observed rejection instead of printing and exiting 1.
      // `once` auto-removes after one delivery and
      // `off`/`removeListener` remove by closure identity — the warning
      // registry's story. 'rejectionHandled' is the sibling registry:
      // a handler attached after delivery fires it once, synchronously
      // with the promise.
      if (event === "unhandledRejection" || event === "rejectionHandled") {
        if (!ts.isExpressionStatement(call.parent)) {
          L.unsupported(
            "SC1090",
            call,
            "chaining process listener registration (the result is void here — register each listener as its own statement)",
          );
        }
        const named = builtinEventName(L, call.arguments[0]!, event, 0, "a process event name", isOff);
        const cb = dcSubscriberArg(L, call.arguments[1]!);
        const onceArg: IrExpr = { kind: "boolLit", value: member === "once", type: BOOL, loc };
        const fn: IrLibFn = event === "unhandledRejection"
          ? (isOff ? "process.offUnhandledRejection" : "process.onUnhandledRejection")
          : (isOff ? "process.offRejectionHandled" : "process.onRejectionHandled");
        return named({ kind: "libCall", fn, args: isOff ? [cb] : [cb, onceArg], type: VOID, loc });
      }
      // 'warning': the listener crosses as a dyn function; emitWarning
      // and the runtime deprecation sites dispatch synchronously
      // (SEMANTICS.md). off/removeListener remove by closure identity.
      if (event === "warning" && (member === "on" || isOff)) {
        if (!ts.isExpressionStatement(call.parent)) {
          L.unsupported(
            "SC1090",
            call,
            "chaining process listener registration (the result is void here — register each listener as its own statement)",
          );
        }
        const named = builtinEventName(L, call.arguments[0]!, event, 0, "a process event name", isOff);
        const cb = dcSubscriberArg(L, call.arguments[1]!);
        return named({
          kind: "libCall",
          fn: isOff ? "process.offWarning" : "process.onWarning",
          args: [cb],
          type: VOID,
          loc,
        });
      }
      if (signo === undefined && event !== "exit") {
        L.noLowering(
          `process.${member}(${event === null ? "non-literal event" : `"${event}"`}, ...)`,
          call.arguments[0]!,
          '"SIGINT", "SIGTERM", "exit", "warning", "unhandledRejection", and "rejectionHandled" are the supported process events (as literals)',
        );
      }
      if (!ts.isExpressionStatement(call.parent)) {
        L.unsupported(
          "SC1090",
          call,
          "chaining process listener registration (the result is void here — register each listener as its own statement)",
        );
      }
      const named = builtinEventName(L, call.arguments[0]!, event, 0, "a process event name", isOff);
      let cb = L.lowerExpr(call.arguments[1]!);
      // The checked-dynamic listener (test/common's `process.on('exit',
      // runCallChecks)` — an implicit-any JS function, func(dyn)=>dyn, or
      // a dyn VALUE that rode an untyped binding): adapt through the dyn
      // function boundary to the registry's exact shape — box (dynFrom)
      // when needed, then dynCheck into (number)=>void / ()=>void. The
      // adapter delivers the exit code as a dyn argument and releases the
      // result; a non-function dyn value throws the catchable TypeError
      // at REGISTRATION (Node's ERR_INVALID_ARG_TYPE moment).
      {
        const target = funcOf(signo !== undefined || event !== "exit" ? [] : [F64], VOID);
        const exact =
          cb.type.kind === "func" &&
          cb.type.ret.kind === "void" &&
          cb.type.params.length <= 1 &&
          (cb.type.params[0] === undefined || cb.type.params[0].kind === "f64");
        if (!exact) {
          if (cb.type.kind === "dyn") {
            cb = { kind: "dynCheck", value: cb, type: target, loc };
          } else if (
            cb.type.kind === "func" &&
            canBoxFuncIntoDyn(cb.type, (id) => L.shapes.get(id), (id) => L.unions.get(id))
          ) {
            cb = {
              kind: "dynCheck",
              value: { kind: "dynFrom", value: cb, type: DYN, loc },
              type: target,
              loc,
            };
          }
        }
      }
      if (cb.type.kind !== "func" || cb.type.ret.kind !== "void" || cb.type.params.length > 1) {
        L.unsupported(
          "SC1090",
          call.arguments[1]!,
          "process listeners with more than one parameter or a return value",
        );
      }
      const param = cb.type.params[0];
      const onceArg: IrExpr = { kind: "boolLit", value: member === "once", type: BOOL, loc };
      if (signo !== undefined) {
        if (param !== undefined) {
          L.unsupported(
            "SC1090",
            call.arguments[1]!,
            "signal listeners with parameters (the signal name argument has no lowering — use ())",
          );
        }
        const sig: IrExpr = { kind: "numLit", value: signo, type: F64, loc };
        if (isOff) {
          return named({ kind: "libCall", fn: "process.offSignal", args: [sig, cb], type: VOID, loc });
        }
        return named({ kind: "libCall", fn: "process.onSignal", args: [sig, cb, onceArg], type: VOID, loc });
      }
      if (param !== undefined && param.kind !== "f64") {
        L.unsupported(
          "SC1090",
          call.arguments[1]!,
          `exit listeners whose parameter is not 'number' (got '${L.fmt(param)}')`,
        );
      }
      if (isOff) {
        return named({ kind: "libCall", fn: "process.offExit", args: [cb], type: VOID, loc });
      }
      return named({ kind: "libCall", fn: "process.onExit", args: [cb, onceArg], type: VOID, loc });
    }
    // process.emitWarning(...): the argument vector crosses as ONE dyn
    // array and the runtime applies Node's full grammar (string or Error
    // warning; type/ctor/options second; code/ctor third — wrong kinds
    // throw ERR_INVALID_ARG_TYPE). A single SPREAD of a checked-dynamic
    // array passes that array directly (the suite's forEach-spread
    // shape: `.forEach((args) => process.emitWarning(...args))`).
    if (member === "emitWarning") {
      let argsArr: IrExpr | null = null;
      if (call.arguments.length === 1 && ts.isSpreadElement(call.arguments[0]!)) {
        const spread = L.lowerExpr(call.arguments[0]!.expression);
        if (spread.type.kind === "dyn") {
          argsArr = spread;
        } else {
          L.noLowering(
            "process.emitWarning with a typed spread argument",
            call.arguments[0]!,
            "spread an untyped (checked-dynamic) array, or write the arguments positionally",
          );
        }
      } else {
        argsArr = dcTraceArgsArr(L, call.arguments, loc);
      }
      return { kind: "libCall", fn: "process.emitWarning", args: [argsArr], type: VOID, loc };
    }
    if (member === "cwd") {
      return { kind: "libCall", fn: "process.cwd", args: [], type: STRING, loc };
    }
    // process.nextTick(cb, ...args): the user tick queue — callbacks
    // drain before promise jobs at every loop checkpoint (Node's tick-
    // then-microtask order; the station-time divergence for ticks
    // scheduled by station listeners is SEMANTICS.md territory). The
    // callback adapts exactly like setImmediate's: zero-param passes
    // through, boxable parameterized shapes ride the checked-dynamic
    // boundary, trailing call arguments ride the interned dyn thunk.
    if (member === "nextTick") {
      if (call.arguments.length === 0) {
        L.noLowering(
          "process.nextTick with 0 arguments",
          call,
          "the supported form is process.nextTick(callback, ...args)",
        );
      }
      const cb = timerStyleCallback(L, call.arguments, "process.nextTick", loc);
      return { kind: "libCall", fn: "process.nextTick", args: [cb], type: VOID, loc };
    }
    // The process introspection statics — plain reads of the process's
    // own clocks and counters, Node's shapes exactly.
    if (member === "uptime" || member === "availableMemory" || member === "constrainedMemory") {
      if (call.arguments.length !== 0) {
        L.noLowering(`process.${member} with ${call.arguments.length} arguments`, call);
      }
      const fn = member === "uptime" ? "process.uptime"
        : member === "availableMemory" ? "process.availableMemory" : "process.constrainedMemory";
      return { kind: "libCall", fn, args: [], type: F64, loc };
    }
    // process.cpuUsage(prev?) / process.threadCpuUsage(prev?) — the
    // {user, system} microsecond records (getrusage / the thread clock).
    // The prev form validates Node-style (prevValue.user then .system,
    // the ERR_INVALID_ARG_VALUE RangeError with the received number) and
    // answers the per-field diffs; the record evaluates ONCE through an
    // interned helper (the X509Certificate precedent). Typed non-record
    // prevs (Node's ERR_INVALID_ARG_TYPE shapes) keep a pointed fence.
    if (member === "cpuUsage" || member === "threadCpuUsage") {
      const prefix = member === "cpuUsage" ? "cpu" : "threadCpu";
      const t = L.mapTypeOf(L.typeOf(call));
      if (t?.kind !== "record") L.badType(call, L.typeOf(call));
      const shape = L.shapes.get(t.shapeId);
      if (!shape || shape.fields.length !== 2 || !shape.fields.every((f) => f.type.kind === "f64")) {
        L.badType(call, L.typeOf(call));
      }
      const sampleField = (name: string): IrExpr => ({
        kind: "libCall",
        fn: (name === "user" ? `process.${prefix}User` : `process.${prefix}System`) as IrLibFn,
        args: [],
        type: F64,
        loc,
      });
      if (call.arguments.length === 0) {
        return {
          kind: "recordLit",
          fields: shape.fields.map((f) => ({ name: f.name, value: sampleField(f.name) })),
          type: t,
          loc,
        };
      }
      if (call.arguments.length !== 1) {
        L.noLowering(`process.${member} with ${call.arguments.length} arguments`, call);
      }
      const prev = L.lowerExpr(call.arguments[0]!);
      const prevShape = prev.type.kind === "record" ? L.shapes.get(prev.type.shapeId) : undefined;
      const prevOk =
        prevShape !== undefined &&
        ["user", "system"].every((n) => prevShape.fields.some((f) => f.name === n && f.type.kind === "f64"));
      if (prev.type.kind !== "record" || !prevOk) {
        L.noLowering(
          `process.${member} of a '${L.fmt(prev.type)}' previous value`,
          call.arguments[0]!,
          "the previous value is the record a prior call answered ({ user, system } numbers) — Node's ERR_INVALID_ARG_TYPE shapes have no lowering",
        );
      }
      const prevT = prev.type;
      const key = `${prefix}usage.diff:${prevT.shapeId}:${t.shapeId}`;
      let helper = L.widthHelpers.get(key);
      if (!helper) {
        helper = `%${prefix}usage.diff.${L.widthHelpers.size}`;
        L.widthHelpers.set(key, helper);
        const pRef: IrExpr = { kind: "varRef", localId: "p.0", type: prevT, loc };
        const fieldOf = (name: string): IrExpr => ({
          kind: "recordGet", obj: pRef, shapeId: prevT.shapeId, field: name, type: F64, loc,
        });
        const diffField = (name: string): IrExpr => ({
          kind: "libCall",
          fn: (name === "user" ? `process.${prefix}UserDiff` : `process.${prefix}SystemDiff`) as IrLibFn,
          args: [fieldOf(name)],
          type: F64,
          loc,
        });
        L.liftedFns.push({
          name: helper,
          params: [{ localId: "p.0", name: "p", type: prevT }],
          returnType: t,
          locals: [{ id: "p.0", name: "p", type: prevT, mutable: false }],
          body: [
            // Node validates prevValue.user THEN prevValue.system, before
            // any sampling — the RangeError order the suite pins.
            {
              kind: "exprStmt",
              expr: {
                kind: "libCall", fn: "process.cpuPrevValidate",
                args: [fieldOf("user"), fieldOf("system")], type: VOID, loc,
              },
              loc,
            },
            {
              kind: "return",
              value: {
                kind: "recordLit",
                fields: shape.fields.map((f) => ({ name: f.name, value: diffField(f.name) })),
                type: t,
                loc,
              },
              loc,
            },
          ],
          loc,
        });
      }
      return { kind: "call", callee: helper, args: [prev], type: t, loc };
    }
    // process.resourceUsage() — getrusage's 16 fields in Node's names and
    // units (CPU times in microseconds, maxRSS in kilobytes).
    if (member === "resourceUsage") {
      if (call.arguments.length !== 0) {
        L.noLowering(`process.resourceUsage with ${call.arguments.length} arguments`, call);
      }
      const t = L.mapTypeOf(L.typeOf(call));
      if (t?.kind !== "record") L.badType(call, L.typeOf(call));
      const shape = L.shapes.get(t.shapeId);
      const RUSAGE_FIELDS = [
        "userCPUTime", "systemCPUTime", "maxRSS", "sharedMemorySize",
        "unsharedDataSize", "unsharedStackSize", "minorPageFault",
        "majorPageFault", "swappedOut", "fsRead", "fsWrite", "ipcSent",
        "ipcReceived", "signalsCount", "voluntaryContextSwitches",
        "involuntaryContextSwitches",
      ];
      if (!shape || !shape.fields.every((f) => RUSAGE_FIELDS.includes(f.name) && f.type.kind === "f64")) {
        L.badType(call, L.typeOf(call));
      }
      return {
        kind: "recordLit",
        fields: shape.fields.map((f) => ({
          name: f.name,
          value: {
            kind: "libCall", fn: "process.rusage",
            args: [{ kind: "numLit", value: RUSAGE_FIELDS.indexOf(f.name), type: F64, loc }],
            type: F64, loc,
          } as IrExpr,
        })),
        type: t,
        loc,
      };
    }
    // process.getActiveResourcesInfo() — the loop's own bookkeeping:
    // 'Timeout' per armed timer (a firing, uncleared one included —
    // Node's lifetime) and 'Immediate' per queued, unfired immediate.
    // DIVERGENCE (SEMANTICS.md): resources this runtime does not model
    // as loop handles (TCP wraps, FS requests) are absent from the answer.
    if (member === "getActiveResourcesInfo") {
      if (call.arguments.length !== 0) {
        L.noLowering(`process.getActiveResourcesInfo with ${call.arguments.length} arguments`, call);
      }
      return { kind: "libCall", fn: "process.activeResources", args: [], type: arrayOf(STRING), loc };
    }
    // umask(2): the no-argument form reads without setting — board #142,
    // a SEPARATE IrLibFn (process.umaskRead) rather than a -1 sentinel
    // that collided with a user-written `process.umask(-1)` (an explicit
    // out-of-range SET call Node itself rejects with ERR_OUT_OF_RANGE);
    // umask(mask) sets and answers the previous mask.
    if (member === "umask") {
      if (call.arguments.length > 1) {
        L.noLowering(`process.umask with ${call.arguments.length} arguments`, call);
      }
      if (call.arguments.length === 0) {
        return { kind: "libCall", fn: "process.umaskRead", args: [], type: F64, loc };
      }
      const mask = L.lowerExpr(call.arguments[0]!);
      if (mask.type.kind !== "f64") {
        L.noLowering("process.umask of non-number masks", call.arguments[0]!);
      }
      return { kind: "libCall", fn: "process.umask", args: [mask], type: F64, loc };
    }
    // chdir(2) — throws Node's fs-shaped error on failure.
    if (member === "chdir") {
      if (call.arguments.length !== 1) {
        L.noLowering(`process.chdir with ${call.arguments.length} arguments`, call);
      }
      const dir = L.lowerExpr(call.arguments[0]!);
      if (dir.type.kind !== "string") {
        L.noLowering("process.chdir of non-string paths", call.arguments[0]!);
      }
      return { kind: "libCall", fn: "process.chdir", args: [dir], type: VOID, loc };
    }
    // getuid(2): POSIX-only target, so the call always answers a number —
    // the plain-f64 result is honest here even though @types/node declares
    // the member optional (that optionality covers Windows). The `?.()`
    // spelling routes here through lowerProcessOptionalMethodCall.
    if (member === "getuid" || member === "getgid") {
      if (call.arguments.length !== 0) {
        L.noLowering(`process.${member} with ${call.arguments.length} arguments`, call);
      }
      return { kind: "libCall", fn: member === "getuid" ? "process.getuid" : "process.getgid", args: [], type: F64, loc };
    }
    // process.kill(pid, signal?) — Node's semantics exactly: the signal is
    // a name string (the runtime resolves Node's signal table; unknown
    // names throw the ERR_UNKNOWN_SIGNAL TypeError), a number (0 probes),
    // or omitted (SIGTERM); a non-int32 pid throws Node's
    // ERR_INVALID_ARG_TYPE TypeError text, and kill(2) failures throw
    // Node's `kill ESRCH`/`kill EPERM` Error. The result is Node's
    // constant true.
    if (member === "kill") {
      if (call.arguments.length < 1 || call.arguments.length > 2) {
        L.noLowering(`process.kill with ${call.arguments.length} arguments`, call);
      }
      const pid = L.lowerExprExpecting(call.arguments[0]!, F64);
      const sigNode = call.arguments[1];
      if (!sigNode) {
        const dflt: IrExpr = { kind: "strLit", value: "SIGTERM", type: STRING, loc };
        return { kind: "libCall", fn: "process.kill", args: [pid, dflt], type: BOOL, loc };
      }
      const sig = L.lowerExpr(sigNode);
      if (sig.type.kind === "f64") {
        return { kind: "libCall", fn: "process.killNum", args: [pid, sig], type: BOOL, loc };
      }
      if (sig.type.kind === "string") {
        return { kind: "libCall", fn: "process.kill", args: [pid, sig], type: BOOL, loc };
      }
      L.noLowering(
        `process.kill with a '${L.fmt(sig.type)}' signal`,
        sigNode,
        "pass a signal name string or number (narrow unions first)",
      );
    }
    if (member === "exit") {
      const arg = call.arguments[0];
      // A bare `process.exit()` exits with process.exitCode when the
      // program set one (the WasmGC lanes hold it), else 0.
      const code: IrExpr =
        arg !== undefined
          ? L.lowerExprExpecting(arg, F64)
          : { kind: "libCall", fn: "process.exitCodeOr0", args: [], type: F64, loc };
      return { kind: "libCall", fn: "process.exit", args: [code], type: VOID, loc };
    }
    return null; // process.argv(...) etc. are tsc errors before lowering
  }
