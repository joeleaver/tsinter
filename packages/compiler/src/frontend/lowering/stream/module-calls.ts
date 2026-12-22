/* The stream statics and module functions: Readable.from and the stream
 * class aliases (lowerStreamStaticCall, streamClassAliasDecl), and
 * finished/pipeline in their callback forms (lowerStreamModuleCall,
 * with its stage-argument ladders and completion callbacks). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { dynFallbackType } from "../binding-types.js";
import { nodeThrowExpr } from "../lower-errors.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { asDynOperand } from "../exprs/unary.js";
import { afterUnused, unusedOperand, unusedValue } from "../exprs/unused-operand.js";
import {
  DYN,
  F64,
  IrExpr,
  IrLibFn,
  IrType,
  RUNTIME_STREAM_CLASSES,
  STRING,
  SrcLoc,
  VOID,
  arrayOf,
  canBoxFuncIntoDyn,
  funcOf,
} from "../../../ir/nodes.js";
import { lowerStreamCallback, errorOrNull } from "./callbacks.js";
import { BYTES, streamSidesOf, boolLit, f64Lit } from "./shared.js";

/* ── the static surface (Readable.from) ───────────────────────────────── */

/** `Readable.from(iterable)` — the array-seeded object-entry form:
 * string[] / Buffer[] values (or literals) become a fully-seeded
 * readable delivering one WHOLE chunk per element (Node's objectMode
 * accounting; hwm 1), and a single string/Buffer argument is a
 * one-chunk stream (Node's special case). Called from the method-call
 * chain once the receiver resolved to a stream class value. */
export function lowerStreamStaticCall(L: Lowerer, call: ts.CallExpression,
  access: ts.PropertyAccessExpression): IrExpr | null {
  if (call.questionDotToken || access.questionDotToken) return null;
  let symbol: ts.Symbol | null | undefined = null;
  if (ts.isIdentifier(access.expression)) {
    symbol = L.resolveValueSymbol(access.expression);
  } else if (ts.isPropertyAccessExpression(access.expression) && ts.isIdentifier(access.expression.name)) {
    const memberSym = L.checker.getSymbolAtLocation(access.expression.name);
    symbol = memberSym && memberSym.flags & ts.SymbolFlags.Alias
      ? L.checker.getAliasedSymbol(memberSym)
      : memberSym;
  }
  if (!symbol) return null;
  const info = L.builtinStreamInfoOf(symbol);
  if (!info) return null;
  const member = access.name.text;
  const loc = locOf(call);
  const cls = info.def.name;
  // Readable.toWeb's type-option ladder (JS sources): a provably-invalid
  // `type` throws Node's ERR_INVALID_ARG_VALUE before any web stream
  // exists; valid shapes keep the fence — the web bridge has no lowering.
  if (member === "toWeb" && cls === "%Readable" && call.arguments.length === 2 &&
      isJsSourceFile(call.getSourceFile()) && ts.isObjectLiteralExpression(call.arguments[1]!)) {
    for (const p of call.arguments[1]!.properties) {
      if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === "type") {
        const t = L.typeOf(p.initializer);
        if (t.isStringLiteralType() && t.value !== "bytes") {
          const unused = call.arguments[1]!.properties.flatMap((o) => [
            ...(!ts.isSpreadAssignment(o) && ts.isComputedPropertyName(o.name) ? unusedOperand(L, o.name.expression) : []),
            ...(ts.isPropertyAssignment(o) ? unusedOperand(L, o.initializer) : ts.isSpreadAssignment(o) ? unusedOperand(L, o.expression) : []),
          ]);
          return afterUnused([...unusedValue(L.lowerExpr(call.arguments[0]!)), ...unused], nodeThrowExpr(
            1,
            "ERR_INVALID_ARG_VALUE",
            `The property 'options.type' must be one of: 'bytes', undefined. Received '${t.value}'`,
            L.mapTypeOf(L.typeOf(call)) ?? DYN,
            loc,
          ), loc);
        }
      }
    }
  }
  if (member !== "from") {
    L.noLowering(`${cls.slice(1)}.${member}`, call);
  }
  if (cls !== "%Readable") {
    L.noLowering(`${cls.slice(1)}.from`, call, "Readable.from is the lowered form");
  }
  const args = call.arguments;
  if (args.length !== 1) {
    L.noLowering(`Readable.from with ${args.length} arguments`, call, "the one-argument form (an array, string, or Buffer) is supported");
  }
  const srcT = L.mapTypeOf(L.typeOf(args[0]!));
  const type: IrType = { kind: "object", className: "%Readable" };
  if (srcT?.kind === "array" && (srcT.elem.kind === "string" || (srcT.elem.kind === "bytes" && srcT.elem.elem === "u8"))) {
    const arr = L.lowerExpr(args[0]!);
    const strings = srcT.elem.kind === "string";
    return { kind: "libCall", fn: "readable.fromArr", args: [arr, boolLit(strings, loc)], type, loc };
  }
  if (srcT?.kind === "string" || (srcT?.kind === "bytes" && srcT.elem === "u8")) {
    // Node special-cases a single string/Buffer: ONE whole chunk.
    const v = L.lowerExpr(args[0]!);
    const strings = srcT.kind === "string";
    const arr: IrExpr = { kind: "arrayLit", elems: [v], type: arrayOf(v.type), loc };
    return { kind: "libCall", fn: "readable.fromArr", args: [arr, boolLit(strings, loc)], type, loc };
  }
  L.noLowering(
    `Readable.from over a '${srcT ? L.fmt(srcT) : "?"}' source`,
    args[0]!,
    "string[] / Buffer[] arrays (and a single string or Buffer) are the supported sources — generators and async iterables have no lowering yet",
  );
}

/** `const Writable = stream.Writable` — a runtime stream CLASS bound
 * through a namespace member: alias plumbing with no storage (both
 * declaration walks skip it; uses resolve through builtinStreamInfoOf's
 * alias following). Only the five stream class names count — value
 * members (stream.getDefaultHighWaterMark as a value, ...) keep their
 * per-site fences. */
export function streamClassAliasDecl(L: Lowerer, nameNode: ts.Node, init: ts.Expression | undefined): boolean {
  if (!ts.isIdentifier(nameNode) || !init) return false;
  if (!ts.isPropertyAccessExpression(init) || init.questionDotToken) return false;
  let isStreamClass = false;
  for (const [, rec] of RUNTIME_STREAM_CLASSES) {
    if (rec.lib === init.name.text) isStreamClass = true;
  }
  if (!isStreamClass) return false;
  return L.builtinNamespaceModuleOf(init.expression) === "stream";
}

/* ── the module functions (finished / pipeline — the callback forms) ──── */

/** Node's pipeline stage ladder text (lib/internal/streams/pipeline.js's
 * makeAsyncIterable — every stage position renders the same "body"
 * clause). finished() keeps its narrower isNodeStream wording. */
const PIPELINE_STAGE_EXPECTED =
  "of type function or an instance of Blob, ReadableStream, WritableStream, Stream, Iterable, AsyncIterable, or Promise or { readable, writable } pair";

/** A stream-rooted argument, lowered — or the pointed fence (pipeline's
 * iterable/generator/function stages have no lowering yet). `what` picks
 * the validation ladder: finished() rejects EVERY non-stream through
 * isNodeStream, while pipeline() accepts iterables (strings, arrays) and
 * { readable, writable } pairs — those shapes fence instead of throwing
 * a ladder Node never throws. */
function lowerStreamArg(L: Lowerer, node: ts.Expression, what: "finished" | "pipeline"): IrExpr {
  const v = L.lowerExpr(node);
  const info = v.type.kind === "object" ? L.classes.get(v.type.className) : undefined;
  if (!streamSidesOf(L, info)) {
    // A provably-non-stream value in a JS source (the invalid-input
    // probes: finished({}, cb), pipeline(42, dst, cb)): Node's gate
    // throws ERR_INVALID_ARG_TYPE before any watcher exists.
    const argTypeThrow = (argName: string, expected: string): never => {
      throw new StreamArgTypeThrow({
        kind: "libCall",
        fn: "error.argTypeThrow",
        args: [
          { kind: "strLit", value: argName, type: STRING, loc: locOf(node) },
          { kind: "strLit", value: expected, type: STRING, loc: locOf(node) },
          { kind: "dynFrom", value: v, type: DYN, loc: locOf(node) },
        ],
        type: VOID,
        loc: locOf(node),
      });
    };
    if (isJsSourceFile(node.getSourceFile()) && L.dynConvertible(v.type)) {
      if (what === "pipeline") {
        // Strings and arrays are iterables — VALID pipeline stages in
        // Node — and a record carrying a readable/writable member may be
        // the duplex-pair form; none of those shapes has a lowering, so
        // they take the pointed fence below, never a throw.
        const pairish = v.type.kind === "record" &&
          (L.shapes.get(v.type.shapeId)?.fields ?? []).some((f) => f.name === "readable" || f.name === "writable");
        if ((v.type.kind === "record" && !pairish) || v.type.kind === "f64" ||
            v.type.kind === "bool" || v.type.kind === "nullT") {
          argTypeThrow("body", PIPELINE_STAGE_EXPECTED);
        }
      } else if (v.type.kind === "record" || v.type.kind === "string" || v.type.kind === "f64" ||
                 v.type.kind === "bool" || v.type.kind === "array" || v.type.kind === "nullT") {
        argTypeThrow("stream", "an instance of ReadableStream, WritableStream, or Stream");
      }
    }
    L.noLowering(
      `${what} over a '${L.fmt(v.type)}'`,
      node,
      what === "pipeline"
        ? "stream stages are the lowered surface — Node also accepts iterables (strings, arrays), generators, plain functions, and { readable, writable } pairs, but those have no lowering yet"
        : "stream arguments are the lowered surface (iterables, generators, and plain functions have no lowering yet)",
    );
  }
  return v;
}

/** The always-throw replacement lowerStreamArg surfaces when the stream
 * slot holds a provably-non-stream value — the CALL's lowering catches it
 * and answers the throw as the whole call's value (Node throws before
 * registering anything, so the other arguments never evaluate their
 * effects; listener arguments are effect-free in practice). */
class StreamArgTypeThrow {
  constructor(readonly expr: IrExpr) {}
}

/** The finished/pipeline completion callback: an inline function lowers
 * through the option-callback machinery (leading `this`, an `Error |
 * null` prefix — Node binds the stream and passes the error); any other
 * value adapts through the checked-dynamic boundary (mustCall wrappers —
 * the runtime inv calls it with NO arguments on success, Node's eos
 * convention). */
function lowerEosCallback(
  L: Lowerer,
  which: string,
  node: ts.Expression,
  thisType: IrType,
): { cb: IrExpr; dyn: boolean } {
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
    // The error parameter takes what the user declared when it is an
    // Error/null/undefined union (@types spells `ErrnoException | null |
    // undefined`); the emitted thunk picks the undefined arm on success.
    let tuple: IrType[] = [errorOrNull(L)];
    try {
      const { funcType } = L.lambdaSignature(node);
      const p0 = funcType.params[0];
      if (p0?.kind === "union") {
        const def = L.unions.get(p0.unionId);
        if (def && def.arms.some((a) => a.kind === "object" && a.className === "%Error") &&
            def.arms.every((a) => a.kind === "nullT" || a.kind === "undefinedT" ||
              (a.kind === "object" && a.className === "%Error"))) {
          tuple = [p0];
        }
      }
    } catch {
      /* the fixed tuple speaks */
    }
    return { cb: lowerStreamCallback(L, which, node, thisType, tuple), dyn: false };
  }
  const getRecord = (id: string) => L.shapes.get(id);
  const getUnion = (id: string) => L.unions.get(id);
  let t: IrType | null;
  try {
    const ct = L.typeOf(node);
    t = L.mapTypeOf(ct) ?? dynFallbackType(L, node, ct);
  } catch {
    t = null;
  }
  if (t?.kind === "dyn" || (L.sharedDynamic && t?.kind === "jsval")) {
    const v = asDynOperand(L.lowerExpr(node));
    if (v.type.kind === "dyn") return { cb: v, dyn: true };
  } else if (t?.kind === "func") {
    const cb0 = L.lowerExpr(node);
    // One world (U1b): a JS wrapper's result already held as a dynamic value.
    const cb = L.sharedDynamic ? asDynOperand(cb0) : cb0;
    if (cb.type.kind === "dyn") return { cb, dyn: true };
    if (cb.type.kind === "func" && canBoxFuncIntoDyn(cb.type, getRecord, getUnion)) {
      return { cb: { kind: "dynFrom", value: cb, type: DYN, loc: locOf(node) }, dyn: true };
    }
  }
  L.noLowering(
    `${which} with this callback value`,
    node,
    "write the callback inline, or pass a function value that crosses the checked-dynamic boundary",
  );
}

/** `finished(...)` / `pipeline(...)` / `getDefaultHighWaterMark(...)`
 * imported from node:stream (named imports, destructured requires, and
 * namespace-member calls all land here). Null for members this spoke
 * does not own — the caller's module-qualified fence speaks. */
export function lowerStreamModuleCall(L: Lowerer, call: ts.CallExpression,
  bi: { module: string; member: string }, loc: SrcLoc): IrExpr | null {
  if (bi.module === "stream/promises") {
    const args = call.arguments;
    // finished(stream) → a pending void promise the terminal watcher
    // settles (rejected with the stream's error, or
    // ERR_STREAM_PREMATURE_CLOSE — the callback form's status, boxed
    // through the promise instead). The options argument has no lowering.
    if (bi.member === "finished") {
      if (args.length !== 1) {
        L.noLowering(
          `stream/promises.finished with ${args.length} arguments`,
          call,
          args.length === 2 ? "the options argument has no lowering yet — the one-argument form is supported" : "the supported form is finished(stream)",
        );
      }
      let recv: IrExpr;
      try {
        recv = lowerStreamArg(L, args[0]!, "finished");
      } catch (e) {
        if (e instanceof StreamArgTypeThrow) return e.expr;
        throw e;
      }
      return { kind: "libCall", fn: "sp.finished", args: [recv], type: { kind: "promise", inner: VOID }, loc };
    }
    // pipeline(...streams) → the callback pipeline's chaining/destroyer
    // semantics with the settlement on a promise. Stream stages only
    // (lowerStreamArg's fence); Node's promise resolves undefined for
    // stream destinations, so the result is a void promise.
    if (bi.member === "pipeline") {
      if (args.length < 2) {
        L.noLowering(`stream/promises.pipeline with ${args.length} arguments`, call, "the supported form is pipeline(source, ...streams)");
      }
      let streams: IrExpr[];
      try {
        streams = args.map((a) => lowerStreamArg(L, a, "pipeline"));
      } catch (e) {
        if (e instanceof StreamArgTypeThrow) return e.expr;
        throw e;
      }
      return {
        kind: "libCall",
        fn: "sp.pipeline",
        args: [f64Lit(streams.length, loc), ...streams],
        type: { kind: "promise", inner: VOID },
        loc,
      };
    }
    return null;
  }
  if (bi.module === "stream/consumers") {
    const args = call.arguments;
    // text/json/buffer(stream) → a pending promise the accumulate-and-
    // settle machinery resolves at the terminal point (the utf8 decode / the parsed
    // JSON dyn tree / the concatenated bytes) or rejects — with the stream's
    // error, ERR_STREAM_PREMATURE_CLOSE on an early close, or json's
    // SyntaxError on malformed text, Node's own rejection set.
    // arrayBuffer/blob return null here: neither value has a
    // representation, so the module-qualified fence (with the pointed
    // hints in BUILTIN_MODULE_FENCE_HINTS) speaks.
    if (bi.member === "text" || bi.member === "json" || bi.member === "buffer") {
      if (args.length !== 1) {
        L.noLowering(
          `stream/consumers.${bi.member} with ${args.length} arguments`,
          call,
          `the supported form is ${bi.member}(stream)`,
        );
      }
      // A provably-non-stream argument: Node's consumers reject the
      // returned promise asynchronously with the plain "stream is not
      // async iterable" TypeError — no sync ladder exists to borrow
      // (finished/pipeline throw synchronously; consumers do not). A
      // sync throw here would be observably wrong timing, so the
      // provable case takes the named fence instead.
      const argV = L.lowerExpr(args[0]!);
      const argInfo = argV.type.kind === "object" ? L.classes.get(argV.type.className) : undefined;
      if (argV.type.kind !== "dyn" && argV.type.kind !== "jsval" && !streamSidesOf(L, argInfo)) {
        L.noLowering(
          `stream/consumers.${bi.member} over a value that is not a stream`,
          call,
          "Node rejects the promise with 'stream is not async iterable' — pass a readable stream",
        );
      }
      const recv: IrExpr = argV;
      const inner: IrType = bi.member === "text" ? STRING : bi.member === "json" ? DYN : BYTES;
      return {
        kind: "libCall",
        fn: `sc.${bi.member}` as IrLibFn,
        args: [recv],
        type: { kind: "promise", inner },
        loc,
      };
    }
    return null;
  }
  if (bi.module !== "stream") return null;
  const args = call.arguments;

  if (bi.member === "getDefaultHighWaterMark") {
    // Node 24: 65536 bytes / 16 objects. The byte default is
    // platform-split at Node's source (lib/internal/streams/state.js:
    // win32 keeps 16 KiB), so it is asked of the host at run time, like
    // the path-module binding (SEMANTICS.md S118).
    if (args.length === 1 && args[0]!.kind === ts.SyntaxKind.FalseKeyword) {
      return { kind: "libCall", fn: "stream.hostDefaultHwm", args: [], type: F64, loc };
    }
    if (args.length === 1 && args[0]!.kind === ts.SyntaxKind.TrueKeyword) return f64Lit(16, loc);
    L.noLowering("getDefaultHighWaterMark with a non-literal argument", call, "the objectMode flag must be a compile-time boolean");
  }

  if (bi.member === "finished") {
    if (args.length !== 2) {
      L.noLowering(
        `finished with ${args.length} arguments`,
        call,
        args.length === 3 ? "the options argument has no lowering yet — the two-argument form is supported" : "the supported form is finished(stream, callback)",
      );
    }
    let recv: IrExpr;
    try {
      recv = lowerStreamArg(L, args[0]!, "finished");
    } catch (e) {
      if (e instanceof StreamArgTypeThrow) return e.expr;
      throw e;
    }
    const { cb, dyn } = lowerEosCallback(L, "finished", args[1]!, recv.type);
    return {
      kind: "libCall",
      fn: dyn ? "stream.finishedDyn" : "stream.finished",
      args: [recv, cb],
      type: funcOf([], VOID),
      loc,
    };
  }

  if (bi.member === "pipeline") {
    if (args.length < 3) {
      L.noLowering(`pipeline with ${args.length} arguments`, call, "the supported form is pipeline(source, ...streams, callback)");
    }
    let streams: IrExpr[];
    try {
      streams = args.slice(0, -1).map((a) => lowerStreamArg(L, a, "pipeline"));
    } catch (e) {
      if (e instanceof StreamArgTypeThrow) return e.expr;
      throw e;
    }
    const last = streams[streams.length - 1]!;
    const { cb, dyn } = lowerEosCallback(L, "pipeline", args[args.length - 1]!, last.type);
    return {
      kind: "libCall",
      fn: dyn ? "stream.pipelineDyn" : "stream.pipeline",
      args: [f64Lit(streams.length, loc), ...streams, cb],
      type: last.type,
      loc,
    };
  }

  return null;
}
