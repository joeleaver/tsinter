/* The stream method surface on stream-rooted receivers
 * (push/read/pause/resume/pipe/write/end/destroy/...):
 * lowerStreamMethodCall and its utf8-encoding fence. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { nodeThrowExpr } from "../lower-errors.js";
import type { ClassInfo } from "../classes/class-info.js";
import { locOf } from "../../program.js";
import { bufEncoding, knownBufEncoding } from "../containers/buf-encoding.js";
import { guardedOperands } from "../exprs/literal-arg.js";
import { aroundUnused, afterUnused, unusedOperand, unusedValue } from "../exprs/unused-operand.js";
import { probeLower } from "../exprs/probes.js";
import { BOOL, DYN, F64, IrExpr, IrLibFn, IrStmt, IrType, STRING, VOID, funcOf } from "../../../ir/nodes.js";
import { unionOf } from "./callbacks.js";
import { BYTES, streamSidesOf, STREAM_API_MEMBERS, strLit, boolLit, f64Lit } from "./shared.js";

/* ── the method surface ───────────────────────────────────────────────── */

/** The one supported encoding argument: utf8 (Node's default), as a
 * compile-time literal or absent. The call does not take it: the answer is
 * what evaluating it still does. */
function utf8Encoding(L: Lowerer, member: string, arg: ts.Expression | undefined): IrStmt[] {
  if (arg === undefined) return [];
  const t = L.typeOf(arg);
  if (t.isStringLiteralType() && (t.value === "utf8" || t.value === "utf-8")) return unusedOperand(L, arg);
  return L.noLowering(
    `${member} with a ${t.isStringLiteralType() ? `'${t.value}'` : "non-literal"} encoding`,
    arg,
    "utf8 (as a compile-time literal) is the supported encoding",
  );
}

/** `recv.<member>(...)` over a stream-rooted receiver. Returns null only
 * for members this spoke does not own. */
export function lowerStreamMethodCall(L: Lowerer, call: ts.CallExpression,
  access: ts.PropertyAccessExpression, info: ClassInfo): IrExpr | null {
  const member = access.name.text;
  if (!STREAM_API_MEMBERS.has(member)) return null;
  const sides = streamSidesOf(L, info);
  if (!sides) return null;
  const loc = locOf(call);
  const args = call.arguments;
  const readableSide = sides === "r" || sides === "rw";
  const writableSide = sides === "w" || sides === "rw";
  const cls = info.def.name.slice(1);

  const requireSide = (need: boolean, what: string): void => {
    if (!need) {
      L.noLowering(`${what} on a ${cls} (the ${what.startsWith("write") || what === "end" || what === "cork" || what === "uncork" ? "writable" : "readable"} half is absent)`, call);
    }
  };

  // Chunk classification for push/unshift/write/end. Union-typed chunks
  // over {Buffer, string, null} dispatch by tag at runtime — the
  // `push(more ? next : null)` idiom.
  const chunkKind = (node: ts.Expression): "bytes" | "string" | "null" | "union" | "dyn" => {
    if (node.kind === ts.SyntaxKind.NullKeyword) return "null";
    const t = L.mapTypeOf(L.typeOf(node));
    if (t?.kind === "bytes" && t.elem === "u8") return "bytes";
    if (t?.kind === "string") return "string";
    if (t?.kind === "nullT") return "null";
    if (L.sharedDynamic && t?.kind === "jsval") {
      // One world (U1b): an island-typed chunk expression may still lower
      // to a static kind (`chunk.toString()` routes through the checked-
      // dynamic dispatch, a string) — probe first, as for untyped chunks.
      const probed = probeLower(L, node);
      if (probed?.type.kind === "string") return "string";
      if (probed?.type.kind === "bytes" && probed.type.elem === "u8") return "bytes";
      return "dyn";
    }
    if (t?.kind === "dyn") {
      // The JS lane's any-typed chunk: the runtime dispatches by dyn tag
      // (bytes / string / null; anything else is the write TypeError).
      return "dyn";
    }
    if (t?.kind === "union") {
      const def = L.unions.get(t.unionId);
      if (def && def.arms.every((a) =>
        (a.kind === "bytes" && a.elem === "u8") || a.kind === "string" || a.kind === "nullT")) {
        return "union";
      }
    }
    if (t === null) {
      // A checker-untyped chunk (the JS lane's `t.write(x.toString())`
      // shapes): the LOWERING may still land on a supported kind — probe
      // it (the probe's IR is discarded; the caller re-lowers the node).
      const probed = probeLower(L, node);
      if (probed?.type.kind === "string") return "string";
      if (probed?.type.kind === "bytes" && probed.type.elem === "u8") return "bytes";
      if (probed?.type.kind === "dyn" || (L.sharedDynamic && probed?.type.kind === "jsval")) return "dyn";
      if (probed?.type.kind === "nullT") return "null";
    }
    L.noLowering(
      `${member} with a '${t ? L.fmt(t) : "?"}' chunk`,
      node,
      "chunks are Buffers or utf8 strings — or unions of those with null (objectMode is not lowered)",
    );
  };

  if (member === "push" || member === "unshift") {
    requireSide(readableSide, member);
    if (args.length === 0 || args.length > 2) {
      L.noLowering(`${member} with ${args.length} arguments`, call, "the supported forms are (chunk) and (chunk, \"utf8\")");
    }
    // push(chunk, enc) with a LITERAL encoding: the per-call decode
    // (Buffer.from(chunk, enc)) — an explicit encoding (utf8 included)
    // overrides the stream's defaultEncoding; unknown literals throw
    // Node's ERR_UNKNOWN_ENCODING when the push evaluates. unshift keeps
    // the utf8-only fence below.
    if (member === "push" && args[1] !== undefined && chunkKind(args[0]!) === "string") {
      const t = L.typeOf(args[1]!);
      if (t.isStringLiteralType()) {
        const canonical = knownBufEncoding(t.value);
        if (canonical === undefined) {
          const unused = [access.expression, ...args].flatMap((a) => unusedOperand(L, a));
          return afterUnused(unused, nodeThrowExpr(1, "ERR_UNKNOWN_ENCODING", `Unknown encoding: ${t.value}`, BOOL, loc), loc);
        }
        const operands = [L.lowerExpr(access.expression), L.lowerExprExpecting(args[0]!, STRING)];
        return aroundUnused(L, operands, unusedOperand(L, args[1]), [], (held) =>
          ({ kind: "libCall", fn: "readable.pushStrEnc", args: [...held, strLit(canonical, loc)], type: BOOL, loc }), loc);
      }
    }
    const kind = chunkKind(args[0]!);
    if ((kind === "null" || kind === "union" || kind === "dyn") && member === "unshift") {
      L.noLowering(kind === "null" ? "unshift(null)" : "unshift with a nullable or dynamic chunk", call, "EOF signals through push(null)");
    }
    const receiver = L.lowerExpr(access.expression);
    /** The runtime entry over the receiver and what it takes of the chunk;
     * the encoding is never one of its operands. */
    const pushed = (fn: IrLibFn, chunk: IrExpr | null, type: IrType, unused: readonly IrStmt[] = []): IrExpr =>
      aroundUnused(L, chunk === null ? [receiver] : [receiver, chunk], [...unused, ...utf8Encoding(L, member, args[1])], [],
        (operands) => ({ kind: "libCall", fn, args: operands, type, loc }), loc);
    if (kind === "null") return pushed("readable.pushNull", null, BOOL, unusedOperand(L, args[0]));
    if (kind === "dyn") return pushed("readable.pushDyn", L.lowerExprExpecting(args[0]!, DYN), BOOL);
    if (kind === "union") {
      // The lowered value may have collapsed to one arm (checker
      // narrowing) — re-dispatch on its IR type.
      const chunk = L.lowerExpr(args[0]!);
      if (chunk.type.kind === "union") return pushed("readable.pushU", chunk, BOOL);
      if (chunk.type.kind === "bytes") return pushed("readable.push", chunk, BOOL);
      if (chunk.type.kind === "string") return pushed("readable.pushStr", chunk, BOOL);
      return pushed("readable.pushNull", null, BOOL, unusedValue(chunk));
    }
    const chunk = kind === "bytes" ? L.lowerExprExpecting(args[0]!, BYTES) : L.lowerExprExpecting(args[0]!, STRING);
    const fn = member === "push"
      ? (kind === "bytes" ? "readable.push" : "readable.pushStr")
      : (kind === "bytes" ? "readable.unshift" : "readable.unshiftStr");
    return pushed(fn, chunk, member === "push" ? BOOL : VOID);
  }

  if (member === "read") {
    requireSide(readableSide, "read");
    if (args.length > 1) L.noLowering(`read with ${args.length} arguments`, call);
    const receiver = L.lowerExpr(access.expression);
    // NaN, not -1 — Node's own absent-size convention (`n === undefined
    // → n = NaN`, `Readable.prototype.read`'s own coercion), and NaN
    // never collides with a real (even negative) size argument the way
    // -1 did (D1: read(-1) was answering the WHOLE buffer instead of
    // null — both compiled lanes shared this sentinel).
    const size = args[0] ? L.lowerExprExpecting(args[0], F64) : f64Lit(NaN, loc);
    const type: IrType = unionOf(L, [BYTES, { kind: "nullT" }]);
    const read: IrExpr = { kind: "libCall", fn: "readable.read", args: [receiver, size], type, loc };
    return L.maybeNarrow(read, call);
  }

  if (member === "pause" || member === "resume") {
    requireSide(readableSide, member);
    if (args.length !== 0) L.noLowering(`${member} with arguments`, call);
    const receiver = L.lowerExpr(access.expression);
    return { kind: "libCall", fn: member === "pause" ? "readable.pause" : "readable.resume", args: [receiver], type: receiver.type, loc };
  }

  if (member === "isPaused") {
    requireSide(readableSide, "isPaused");
    if (args.length !== 0) L.noLowering(`isPaused with arguments`, call);
    const receiver = L.lowerExpr(access.expression);
    return { kind: "libCall", fn: "readable.isPaused", args: [receiver], type: BOOL, loc };
  }

  if (member === "pipe") {
    requireSide(readableSide, "pipe");
    if (args.length === 0 || args.length > 2) {
      L.noLowering(`pipe with ${args.length} arguments`, call, "the supported forms are (destination) and (destination, { end })");
    }
    const dst = L.lowerExpr(args[0]!);
    const dstInfo = dst.type.kind === "object" ? L.classes.get(dst.type.className) : undefined;
    const dstSides = streamSidesOf(L, dstInfo);
    if (dstSides !== "w" && dstSides !== "rw") {
      L.noLowering(
        `pipe into a '${L.fmt(dst.type)}'`,
        args[0]!,
        "the destination must be a stream Writable/Duplex (process streams and sockets are not pipe destinations yet)",
      );
    }
    let end: IrExpr = boolLit(true, loc);
    if (args[1] !== undefined) {
      if (!ts.isObjectLiteralExpression(args[1])) {
        L.noLowering("pipe with a non-literal options argument", args[1], "{ end: <bool> } inline is the supported form");
      }
      for (const prop of args[1].properties) {
        if (!ts.isPropertyAssignment(prop) || !ts.isIdentifier(prop.name) || prop.name.text !== "end") {
          L.noLowering("a pipe option other than 'end'", prop);
        }
        end = L.lowerExprExpecting(prop.initializer, BOOL);
      }
    }
    const receiver = L.lowerExpr(access.expression);
    return { kind: "libCall", fn: "readable.pipe", args: [receiver, dst, end], type: dst.type, loc };
  }

  if (member === "unpipe") {
    requireSide(readableSide, "unpipe");
    if (args.length > 1) L.noLowering(`unpipe with ${args.length} arguments`, call);
    const receiver = L.lowerExpr(access.expression);
    if (args[0] !== undefined) {
      const dst = L.lowerExpr(args[0]);
      const dstInfo = dst.type.kind === "object" ? L.classes.get(dst.type.className) : undefined;
      const dstSides = streamSidesOf(L, dstInfo);
      if (dstSides !== "w" && dstSides !== "rw") {
        L.noLowering(`unpipe of a '${L.fmt(dst.type)}'`, args[0]);
      }
      return { kind: "libCall", fn: "readable.unpipe", args: [receiver, dst], type: receiver.type, loc };
    }
    return { kind: "libCall", fn: "readable.unpipe", args: [receiver], type: receiver.type, loc };
  }

  if (member === "destroy") {
    if (args.length > 1) L.noLowering(`destroy with ${args.length} arguments`, call);
    const receiver = L.lowerExpr(access.expression);
    if (args[0] !== undefined) {
      const err = L.lowerExpr(args[0]);
      const rootsAtError = (t: IrType): boolean => {
        if (t.kind !== "object") return false;
        for (let c: ClassInfo | null = L.classes.get(t.className) ?? null; c; c = c.base) {
          if (c.def.name === "%Error") return true;
        }
        return false;
      };
      if (!rootsAtError(err.type)) {
        L.noLowering(`destroy with a '${L.fmt(err.type)}' argument`, args[0], "the supported argument is an Error-hierarchy instance");
      }
      return { kind: "libCall", fn: "stream.destroyErr", args: [receiver, L.upcastTo(err, "%Error")], type: receiver.type, loc };
    }
    return { kind: "libCall", fn: "stream.destroy", args: [receiver], type: receiver.type, loc };
  }

  if (member === "write") {
    requireSide(writableSide, "write");
    if (args.length === 0 || args.length > 3) {
      L.noLowering(`write with ${args.length} arguments`, call);
    }
    const kind = chunkKind(args[0]!);
    if (kind === "null") L.noLowering("write(null)", call, "end() finishes a writable");
    if (kind === "dyn") {
      if (args.length > 1) L.noLowering("write with a dynamic chunk and more arguments", call);
      const receiver = L.lowerExpr(access.expression);
      const chunk = L.lowerExprExpecting(args[0]!, DYN);
      return { kind: "libCall", fn: "writable.writeDyn", args: [receiver, chunk], type: BOOL, loc };
    }
    if (kind === "union") {
      // Bytes/string arms dispatch at runtime; a null arm value throws
      // Node's ERR_STREAM_NULL_VALUES TypeError in the runtime. The
      // lowered value may have collapsed to one arm (checker narrowing) —
      // re-dispatch on its IR type.
      if (args.length > 1) L.noLowering("write with a union chunk and more arguments", call);
      const receiver = L.lowerExpr(access.expression);
      const chunk = L.lowerExpr(args[0]!);
      const fn = chunk.type.kind === "union" ? "writable.writeU"
        : chunk.type.kind === "string" ? "writable.writeStr" : "writable.write";
      if (chunk.type.kind === "nullT") L.noLowering("write(null)", call, "end() finishes a writable");
      return { kind: "libCall", fn, args: [receiver, chunk], type: BOOL, loc };
    }
    // Disambiguate (chunk, cb?) vs (chunk, encoding, cb?) by the second
    // argument's static type.
    let cbArg: ts.Expression | undefined;
    let encArg: ts.Expression | undefined;
    if (args.length === 2) {
      const t = L.mapTypeOf(L.typeOf(args[1]!));
      if (t?.kind === "string") encArg = args[1];
      else cbArg = args[1];
    } else if (args.length === 3) {
      encArg = args[1];
      cbArg = args[2];
    }
    const receiver = L.lowerExpr(access.expression);
    const chunk = kind === "bytes" ? L.lowerExprExpecting(args[0]!, BYTES) : L.lowerExprExpecting(args[0]!, STRING);
    const encoding = utf8Encoding(L, "write", encArg);
    const written = (after: IrExpr[]): IrExpr => aroundUnused(L, [receiver, chunk], encoding, after, (before, cb) =>
      ({ kind: "libCall", fn: kind === "bytes" ? "writable.write" : "writable.writeStr", args: [...before, ...cb], type: BOOL, loc }), loc);
    if (cbArg !== undefined) {
      const cb = L.lowerExprExpecting(cbArg, funcOf([], VOID));
      if (cb.type.kind !== "func" || cb.type.params.length > 0) {
        L.noLowering(
          "write completion callbacks taking the error argument",
          cbArg,
          "() => void callbacks are supported (listen for 'error' to observe failures)",
        );
      }
      return written([cb]);
    }
    return written([]);
  }

  if (member === "end") {
    requireSide(writableSide, "end");
    if (args.length > 3) L.noLowering(`end with ${args.length} arguments`, call);
    // Forms: (), (cb), (chunk), (chunk, cb), (chunk, encoding, cb).
    let chunkNode: ts.Expression | undefined;
    let encArg: ts.Expression | undefined;
    let cbArg: ts.Expression | undefined;
    if (args.length === 1) {
      const t = L.mapTypeOf(L.typeOf(args[0]!));
      if (t?.kind === "func") cbArg = args[0];
      else chunkNode = args[0];
    } else if (args.length === 2) {
      chunkNode = args[0];
      const t = L.mapTypeOf(L.typeOf(args[1]!));
      if (t?.kind === "string") encArg = args[1];
      else cbArg = args[1];
    } else if (args.length === 3) {
      chunkNode = args[0];
      encArg = args[1];
      cbArg = args[2];
    }
    const receiver = L.lowerExpr(access.expression);
    let flags = 0;
    const operands: IrExpr[] = [receiver];
    if (chunkNode !== undefined) {
      const kind = chunkKind(chunkNode);
      if (kind === "null" || kind === "union") L.noLowering("end(null)", call);
      flags |= kind === "bytes" ? 1 : kind === "dyn" ? 8 : 2;
      operands.push(
        kind === "bytes" ? L.lowerExprExpecting(chunkNode, BYTES)
        : kind === "dyn" ? L.lowerExprExpecting(chunkNode, DYN)
        : L.lowerExprExpecting(chunkNode, STRING),
      );
    }
    const encoding = utf8Encoding(L, "end", encArg);
    const after: IrExpr[] = [];
    if (cbArg !== undefined) {
      const cb = L.lowerExprExpecting(cbArg, funcOf([], VOID));
      if (cb.type.kind !== "func" || cb.type.params.length > 0) {
        L.noLowering("end callbacks with parameters", cbArg, "() => void callbacks are supported");
      }
      flags |= 4;
      after.push(cb);
    }
    return aroundUnused(L, operands, encoding, after, ([r, ...chunk], cb) =>
      ({ kind: "libCall", fn: "writable.end", args: [r!, f64Lit(flags, loc), ...chunk, ...cb], type: r!.type, loc }), loc);
  }

  if (member === "cork" || member === "uncork") {
    requireSide(writableSide, member);
    if (args.length !== 0) L.noLowering(`${member} with arguments`, call);
    const receiver = L.lowerExpr(access.expression);
    return { kind: "libCall", fn: member === "cork" ? "writable.cork" : "writable.uncork", args: [receiver], type: VOID, loc };
  }

  if (member === "setEncoding") {
    requireSide(readableSide, "setEncoding");
    if (args.length !== 1) {
      L.noLowering(`setEncoding with ${args.length} arguments`, call, "one literal encoding is the supported form");
    }
    const enc = bufEncoding(L, "setEncoding", args[0]!, true);
    const receiver = L.lowerExpr(access.expression);
    return guardedOperands(L, enc.guard, [receiver], [], ([r]) =>
      ({ kind: "libCall", fn: "readable.setEncoding", args: [r!, strLit(enc.canonical, loc)], type: r!.type, loc }), loc);
  }

  if (member === "setDefaultEncoding") {
    // The write-side default: utf8 IS the default — admit it; other
    // encodings would change what write(string) means.
    requireSide(writableSide, "setDefaultEncoding");
    const t = args[0] ? L.typeOf(args[0]) : null;
    if (t?.isStringLiteralType() && (t.value === "utf8" || t.value === "utf-8")) {
      return aroundUnused(L, [L.lowerExpr(access.expression)], unusedOperand(L, args[0]), [], ([r]) => r!, loc);
    }
    L.noLowering(
      "setDefaultEncoding",
      call,
      "utf8 (the default, as a compile-time literal) is the supported write-side string encoding",
    );
  }

  return null;
}
