/* Typed-array, Buffer and DataView methods: lowerBytesMethodCall and the
 * Buffer number and DataView accessor tables. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  ARRAYBUFFER_T,
  BIGINT_T,
  BOOL,
  F64,
  IrBytesIntrinsicMethod,
  IrExpr,
  STRING,
  VOID,
  typeEquals,
} from "../../../ir/nodes.js";
import { optionalNumber } from "../stdlib-members/shared.js";
import { lowerMemberRecv } from "../exprs/undef-guards.js";
import { typedSetSource } from "../typed-set-source.js";
import { locOf } from "../../program.js";
import { own } from "../own.js";
import { lowerBufferInstanceMethod } from "./buffer-instance.js";
import { bufEncoding } from "./buf-encoding.js";
import { guardedOperands } from "../exprs/literal-arg.js";
import { lowerWasmBytesSortCall, lowerBytesToSortedCall } from "./bytes-sort.js";
import { lowerOptionalDefaultArg } from "./default-args.js";
import { type LibArgument, withArguments } from "../thenables/void-argument.js";

/** Method calls on typed-array/Buffer receivers: slice and subarray (BOTH
   * copy — subarray's sharing is the documented divergence), set(src,
   * offset?), and the u8-only Buffer surface: toString(enc?) plus the
   * whole numeric read/write family (fixed widths BE/LE and the
   * variable-width read/writeUIntLE quartet — BUF_NUM_METHODS). Everything
   * else the lib declares (fill, indexOf, reverse, ...) falls through to
   * the SC2020 member fence. Null when this isn't a bytes method call. */
  export function lowerBytesMethodCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (L.chainBlocked(access, call)) return null;
    const name = access.name.text;
    const receiverIr = L.mapTypeOf(L.typeOf(access.expression));
    if (receiverIr?.kind === "arraybuffer" && L.isStdlibMember(access)) {
      // ArrayBuffer.prototype.slice(start?, end?): a fresh copy over
      // relative/clamped indices (omitted start 0, omitted end the length).
      if (name !== "slice") return null;
      const loc = locOf(call);
      if (call.arguments.length > 2 || call.arguments.some(ts.isSpreadElement)) {
        L.noLowering(`ArrayBuffer.slice with ${call.arguments.length} arguments`, call);
      }
      const receiver = lowerMemberRecv(L, access);
      // An undefined argument (compile-time or at run time: a `number |
      // undefined` value) is an omitted one.
      const idx = (i: number, dflt: number): LibArgument => {
        const absent: IrExpr = { kind: "numLit", value: dflt, type: F64, loc };
        const node = call.arguments[i];
        if (node === undefined) return { value: absent };
        return optionalNumber(L, node, absent) ?? lowerOptionalDefaultArg(L, node, F64, absent);
      };
      return withArguments(L, [{ value: receiver }, idx(0, 0), idx(1, Infinity)], loc, (args) => ({ kind: "libCall", fn: "ab.slice", args, type: ARRAYBUFFER_T, loc }));
    }
    if (receiverIr?.kind !== "bytes") return null;
    if (!L.isStdlibMember(access)) return null;
    const loc = locOf(call);
    const nArgs = call.arguments.length;
    if (name === "sort" || name === "toSorted") {
      return lowerWasmBytesSortCall(L, call, access, receiverIr, name);
    }
    if (receiverIr.elem === "u8" && name === "toSorted") {
      return lowerBytesToSortedCall(L, call, access, receiverIr);
    }
    if (receiverIr.elem === "u8" && name === "toReversed") {
      if (nArgs !== 0) {
        L.noLowering(`.toReversed with ${nArgs} arguments on Uint8Array`, call);
      }
      return {
        kind: "bytesIntrinsic",
        method: "toReversed",
        receiver: lowerMemberRecv(L, access),
        args: [],
        type: receiverIr,
        loc,
      };
    }
    if (receiverIr.elem === "u8" && name === "with") {
      if (nArgs !== 2 || call.arguments.some(ts.isSpreadElement)) {
        L.noLowering(`.with with ${nArgs} arguments on Uint8Array`, call);
      }
      return {
        kind: "bytesIntrinsic",
        method: "with",
        receiver: lowerMemberRecv(L, access),
        args: [
          L.lowerExprExpecting(call.arguments[0]!, F64),
          L.lowerExprExpecting(call.arguments[1]!, F64),
        ],
        type: receiverIr,
        loc,
      };
    }
    if (receiverIr.elem === "u8" && name === "join") {
      if (nArgs > 1 || call.arguments.some(ts.isSpreadElement)) {
        L.noLowering(`.join with ${nArgs} arguments on Uint8Array`, call);
      }
      const separatorDefault: IrExpr = {
        kind: "strLit",
        value: ",",
        type: STRING,
        loc,
      };
      const separator = call.arguments[0]
        ? lowerOptionalDefaultArg(
            L,
            call.arguments[0],
            STRING,
            separatorDefault,
          )
        : { value: separatorDefault };
      return withArguments(L, [{ value: lowerMemberRecv(L, access) }, separator], loc, ([receiver, sep]) => (
        { kind: "bytesIntrinsic", method: "join", receiver: receiver!, args: [sep!], type: STRING, loc }));
    }
    if (name === "slice" || name === "subarray") {
      if (nArgs > 2) {
        L.noLowering(`.${name} with ${nArgs} arguments on typed arrays`, call);
      }
      const receiver = lowerMemberRecv(L, access);
      const args = call.arguments.map((a) => L.lowerExprExpecting(a, F64));
      // subarray is a VIEW (TypedArray.prototype.subarray aliases), and
      // Buffer's slice() is subarray's deprecated Node alias — resolved by
      // where the member is declared, the toString discipline below. Only
      // the plain typed arrays' slice() copies (JS-exact).
      const declaredOnBuffer =
        name === "slice" &&
        (() => {
          const nameSym = L.checker.getSymbolAtLocation(access.name);
          return nameSym !== undefined && L.checker.declarationsOf(nameSym).some(
            (d) => ts.isInterfaceDeclaration(d.parent) && d.parent.name.text === "Buffer",
          );
        })();
      const method = name === "subarray" || declaredOnBuffer ? "subarray" : "slice";
      return { kind: "bytesIntrinsic", method, receiver, args, type: receiverIr, loc };
    }
    if (name === "fill" && receiverIr.elem !== "u8") {
      // TypedArray.prototype.fill on the non-u8 kinds: per-element value
      // coercion, slice-clamped relative indices, never throws. u8
      // receivers keep the Buffer fill family (string patterns, throwing
      // offset validation) — lowerBufferInstanceMethod's surface.
      if (nArgs < 1 || nArgs > 3) {
        L.noLowering(`.fill with ${nArgs} arguments on typed arrays`, call);
      }
      const receiver = lowerMemberRecv(L, access);
      const v = L.lowerExprExpecting(call.arguments[0]!, F64);
      const idx = call.arguments.slice(1).map((a) => L.lowerExprExpecting(a, F64));
      return { kind: "bytesIntrinsic", method: "fillElem", receiver, args: [v, ...idx], type: receiverIr, loc };
    }
    if (name === "set") {
      if (nArgs < 1 || nArgs > 2) {
        L.noLowering(`.set with ${nArgs} arguments on typed arrays`, call);
      }
      const receiver = lowerMemberRecv(L, access);
      const src = typedSetSource(L, call.arguments[0]!);
      const fromNumbers = src.type.kind === "array" && src.type.elem.kind === "f64";
      if (!fromNumbers && !typeEquals(src.type, receiverIr)) {
        L.noLowering(
          `.set from '${L.fmt(src.type)}' values`,
          call.arguments[0]!,
          "a same-kind typed array, a number[] or a tuple of numbers copies in (narrow unions first)",
        );
      }
      const args = [src];
      if (nArgs === 2) args.push(L.lowerExprExpecting(call.arguments[1]!, F64));
      return { kind: "bytesIntrinsic", method: fromNumbers ? "setFromArray" : "setFrom", receiver, args, type: VOID, loc };
    }
    if (name === "toString") {
      // Buffer's toString(encoding?) — utf8 by default. A 0-arg toString
      // resolved against the plain Uint8Array interface is JS's
      // Array-toString (comma join), a different operation: fenced.
      const declaredOnBuffer = (() => {
        const nameSym = L.checker.getSymbolAtLocation(access.name);
        return nameSym !== undefined && L.checker.declarationsOf(nameSym).some(
          (d) => ts.isInterfaceDeclaration(d.parent) && d.parent.name.text === "Buffer",
        );
      })();
      if (receiverIr.elem !== "u8" || !declaredOnBuffer) {
        L.noLowering(
          "typed-array toString",
          call,
          'Buffer.from(x).toString("utf8" | "hex" | "base64") is the lowered string conversion',
        );
      }
      if (nArgs > 3) L.noLowering(`.toString with ${nArgs} arguments on Buffers`, call);
      const encNode = call.arguments[0];
      const enc = encNode ? bufEncoding(L, "Buffer.toString", encNode) : { canonical: "utf8", guard: null };
      const receiver = lowerMemberRecv(L, access);
      const encLit: IrExpr = { kind: "strLit", value: enc.canonical, type: STRING, loc };
      // The range form toString(enc, start[, end]) decodes the clamped
      // [start, end) byte window (Node's slice-then-decode). An omitted
      // end stays omitted (2 intrinsic args) — the emitter supplies the
      // receiver's length, because EXPLICIT negative ends clamp to empty
      // in Node and no in-band sentinel can represent "omitted" safely.
      const range = call.arguments.slice(1).map((a) => L.lowerExprExpecting(a, F64));
      return guardedOperands(L, enc.guard, [receiver], range, ([r], rng) =>
        ({ kind: "bytesIntrinsic", method: "toString", receiver: r!, args: [encLit, ...rng], type: STRING, loc }), loc);
    }
    // The Buffer-declared comparison/search/mutation surface. All of
    // these resolve against the Buffer interface (the checker keeps most
    // off plain typed arrays; where the lib DOES declare a same-named
    // TypedArray member — indexOf, includes, fill — the semantics differ,
    // so only Buffer-declared resolutions lower and u8 receivers gate the
    // rest).
    const declOnBuffer = (() => {
      const nameSym = L.checker.getSymbolAtLocation(access.name);
      return nameSym !== undefined && L.checker.declarationsOf(nameSym).some(
        (d) => ts.isInterfaceDeclaration(d.parent) && d.parent.name.text === "Buffer",
      );
    })();
    if (declOnBuffer && receiverIr.elem === "u8") {
      const bufMethod = lowerBufferInstanceMethod(L, call, access, name, loc);
      if (bufMethod) return bufMethod;
    }
    // The Buffer numeric read/write families — every fixed-width kind in
    // both endiannesses ("Uint" and "UInt" alike: Node aliases both), plus
    // the variable-width read/writeUIntLE quartet. The kind token rides as
    // a strLit args[0]; omitted offsets complete to Node's default 0.
    // The BigInt families (lower-bigint.ts's big.bufRead / big.bufWrite):
    // readBig(U)Int64(LE|BE)(offset = 0), writeBig(U)Int64(LE|BE)(value,
    // offset = 0) — readDouble/writeDouble's 8-byte bounds ladder over the
    // raw bits, plus Node's value-range check on the write.
    const bigKind = own(BUF_BIG_METHODS, name);
    if (bigKind !== undefined && receiverIr.elem === "u8") {
      const write = name.startsWith("write");
      const required = write ? 1 : 0;
      if (nArgs < required || nArgs > required + 1) {
        L.noLowering(`.${name} with ${nArgs} arguments`, call);
      }
      const receiver = lowerMemberRecv(L, access);
      const kindLit: IrExpr = { kind: "strLit", value: bigKind, type: STRING, loc };
      const offNode = call.arguments[required];
      const off = (): IrExpr => (offNode === undefined ? { kind: "numLit", value: 0, type: F64, loc } : L.lowerExprExpecting(offNode, F64));
      if (!write) {
        return { kind: "libCall", fn: "big.bufRead", args: [receiver, off(), kindLit], type: BIGINT_T, loc };
      }
      const value = L.lowerExprExpecting(call.arguments[0]!, BIGINT_T);
      if (value.type.kind !== "bigint") L.noLowering(`.${name} of a '${L.fmt(value.type)}' value`, call.arguments[0]!);
      return { kind: "libCall", fn: "big.bufWrite", args: [receiver, value, off(), kindLit], type: F64, loc };
    }
    const numKind = own(BUF_NUM_METHODS, name);
    if (numKind !== undefined) {
      if (receiverIr.elem !== "u8") {
        L.noLowering(`.${name} on a '${L.fmt(receiverIr)}'`, call, "the numeric families read/write Buffer bytes");
      }
      const write = name.startsWith("write");
      const required = write ? 1 : 0; // value; offset defaults to 0
      if (nArgs < required || nArgs > required + 1) {
        L.noLowering(`.${name} with ${nArgs} arguments`, call);
      }
      const receiver = lowerMemberRecv(L, access);
      const kind: IrExpr = { kind: "strLit", value: numKind, type: STRING, loc };
      const args = [kind, ...call.arguments.map((a) => L.lowerExprExpecting(a, F64))];
      if (nArgs === required) {
        args.push({ kind: "numLit", value: 0, type: F64, loc }); // Node's offset default
      }
      return { kind: "bytesIntrinsic", method: write ? "writeNum" : "readNum", receiver, args, type: F64, loc };
    }
    const varKind = own(BUF_NUM_VAR_METHODS, name);
    if (varKind !== undefined) {
      if (receiverIr.elem !== "u8") {
        L.noLowering(`.${name} on a '${L.fmt(receiverIr)}'`, call, "the numeric families read/write Buffer bytes");
      }
      const write = name.startsWith("write");
      const required = write ? 3 : 2; // Node declares offset AND byteLength required
      if (nArgs !== required) {
        L.noLowering(`.${name} with ${nArgs} arguments`, call);
      }
      const receiver = lowerMemberRecv(L, access);
      const kind: IrExpr = { kind: "strLit", value: varKind, type: STRING, loc };
      const args = [kind, ...call.arguments.map((a) => L.lowerExprExpecting(a, F64))];
      return { kind: "bytesIntrinsic", method: write ? "writeNumVar" : "readNumVar", receiver, args, type: F64, loc };
    }
    // DataView getters (DataView maps to bytes<u8>, so the receiver kind
    // and stdlib provenance land here; the checker keeps these names off
    // typed arrays and Buffers). The multi-byte kinds take the optional
    // littleEndian bool (omitted = big-endian, the JS default). All THROW
    // Node's RangeError on a bad offset (may-throw seeds).
    const dvGetter = own(DV_GETTERS, name);
    if (dvGetter !== undefined && receiverIr.elem === "u8") {
      if (dvGetter.method === "dvGetBigUint64Number" || dvGetter.method === "dvGetBigInt64Number") {
        // A bigint value (big.dvGet) — except inside Number(...), whose
        // composed f64 form is the same number without the bigint.
        // bigint values have no representation — only the COMPOSED
        // `Number(view.getBigUint64/getBigInt64(...))` compiles (the
        // randomBytesToString pattern): the 8-byte integer converts to
        // double exactly as Number(bigint) would, and the bigint never
        // exists as a value (the f64-typed intrinsic result IS what the
        // identity Number(f64) lowering hands back).
        const p = call.parent;
        const composed =
          ts.isCallExpression(p) &&
          p.arguments.length === 1 &&
          p.arguments[0] === call &&
          ts.isIdentifier(p.expression) &&
          p.expression.text === "Number" &&
          L.isStdlibSymbol(L.resolveValueSymbol(p.expression) ?? undefined);
        if (!composed) {
          if (nArgs < 1 || nArgs > 2) L.noLowering(`.${name} with ${nArgs} arguments`, call);
          const receiver = lowerMemberRecv(L, access);
          const off = L.lowerExprExpecting(call.arguments[0]!, F64);
          const le: IrExpr = nArgs === 2 ? L.lowerExprExpecting(call.arguments[1]!, BOOL) : { kind: "boolLit", value: false, type: BOOL, loc };
          const signed: IrExpr = { kind: "strLit", value: dvGetter.method === "dvGetBigInt64Number" ? "i" : "u", type: STRING, loc };
          return { kind: "libCall", fn: "big.dvGet", args: [receiver, off, le, signed], type: BIGINT_T, loc };
        }
      }
      const maxArgs = dvGetter.le ? 2 : 1;
      if (nArgs < 1 || nArgs > maxArgs) {
        L.noLowering(`.${name} with ${nArgs} arguments`, call);
      }
      const receiver = lowerMemberRecv(L, access);
      const args = [L.lowerExprExpecting(call.arguments[0]!, F64)];
      if (nArgs === 2) args.push(L.lowerExprExpecting(call.arguments[1]!, BOOL));
      return { kind: "bytesIntrinsic", method: dvGetter.method, receiver, args, type: F64, loc };
    }
    // DataView setters — the getters' mirror: (byteOffset, value) plus the
    // optional littleEndian bool on the multi-byte kinds. Void results;
    // the same constant Node RangeError on a bad offset (may-throw seeds).
    // setBigUint64/setBigInt64 never lower (bigint ARGUMENTS have no
    // representation and no composed form exists) — they keep the member
    // fence, as does setFloat16.
    // setBigUint64 / setBigInt64 (big.dvSet): the value wraps to 64 bits
    // (ToBigUint64 and ToBigInt64 write the same bits).
    if ((name === "setBigUint64" || name === "setBigInt64") && receiverIr.elem === "u8" && L.isStdlibMember(access)) {
      if (nArgs < 2 || nArgs > 3) L.noLowering(`.${name} with ${nArgs} arguments`, call);
      const receiver = lowerMemberRecv(L, access);
      const off = L.lowerExprExpecting(call.arguments[0]!, F64);
      const value = L.lowerExprExpecting(call.arguments[1]!, BIGINT_T);
      if (value.type.kind !== "bigint") L.noLowering(`.${name} of a '${L.fmt(value.type)}' value`, call.arguments[1]!);
      const le: IrExpr = nArgs === 3 ? L.lowerExprExpecting(call.arguments[2]!, BOOL) : { kind: "boolLit", value: false, type: BOOL, loc };
      return { kind: "libCall", fn: "big.dvSet", args: [receiver, off, value, le], type: VOID, loc };
    }
    const dvSetter = own(DV_SETTERS, name);
    if (dvSetter !== undefined && receiverIr.elem === "u8") {
      const maxArgs = dvSetter.le ? 3 : 2;
      if (nArgs < 2 || nArgs > maxArgs) {
        L.noLowering(`.${name} with ${nArgs} arguments`, call);
      }
      const receiver = lowerMemberRecv(L, access);
      const args = [
        L.lowerExprExpecting(call.arguments[0]!, F64),
        L.lowerExprExpecting(call.arguments[1]!, F64),
      ];
      if (nArgs === 3) args.push(L.lowerExprExpecting(call.arguments[2]!, BOOL));
      return { kind: "bytesIntrinsic", method: dvSetter.method, receiver, args, type: VOID, loc };
    }
    return null;
  }

/** The fixed-width Buffer numeric methods by source name → the readNum/
 * writeNum kind token. Node declares BOTH capitalizations ("UInt" is the
 * original, "Uint" the aliased spelling) — the tables carry both. */
const BUF_NUM_METHODS: Record<string, string | undefined> = (() => {
  const out: Record<string, string> = {};
  for (const rw of ["read", "write"]) {
    for (const u of ["UInt", "Uint"]) {
      out[`${rw}${u}8`] = "u8";
      out[`${rw}${u}16BE`] = "u16be";
      out[`${rw}${u}16LE`] = "u16le";
      out[`${rw}${u}32BE`] = "u32be";
      out[`${rw}${u}32LE`] = "u32le";
    }
    out[`${rw}Int8`] = "i8";
    out[`${rw}Int16BE`] = "i16be";
    out[`${rw}Int16LE`] = "i16le";
    out[`${rw}Int32BE`] = "i32be";
    out[`${rw}Int32LE`] = "i32le";
    out[`${rw}FloatBE`] = "f32be";
    out[`${rw}FloatLE`] = "f32le";
    out[`${rw}DoubleBE`] = "f64be";
    out[`${rw}DoubleLE`] = "f64le";
  }
  return out;
})();

/** The BigInt pairs → big.bufRead/bufWrite's kind token (both "UInt" and
 * "Uint" spellings, as Node aliases them). */
const BUF_BIG_METHODS: Record<string, string | undefined> = {
  readBigUInt64LE: "u64le",
  readBigUint64LE: "u64le",
  readBigUInt64BE: "u64be",
  readBigUint64BE: "u64be",
  readBigInt64LE: "i64le",
  readBigInt64BE: "i64be",
  writeBigUInt64LE: "u64le",
  writeBigUint64LE: "u64le",
  writeBigUInt64BE: "u64be",
  writeBigUint64BE: "u64be",
  writeBigInt64LE: "i64le",
  writeBigInt64BE: "i64be",
};

/** The variable-width quartet (offset + byteLength) → sign/endian token. */
const BUF_NUM_VAR_METHODS: Record<string, string | undefined> = {
  readUIntBE: "ube",
  readUintBE: "ube",
  readUIntLE: "ule",
  readUintLE: "ule",
  readIntBE: "ibe",
  readIntLE: "ile",
  writeUIntBE: "ube",
  writeUintBE: "ube",
  writeUIntLE: "ule",
  writeUintLE: "ule",
  writeIntBE: "ibe",
  writeIntLE: "ile",
};

/** The DataView getter surface by source name. `le` marks the multi-byte
 * kinds whose lib signature declares the optional littleEndian parameter
 * (the 8-bit getters take none). The Big pair only compiles composed
 * inside Number(...) — see the use site. */
const DV_GETTERS: Record<string, { method: IrBytesIntrinsicMethod; le: boolean } | undefined> = {
  getUint8: { method: "dvGetUint8", le: false },
  getInt8: { method: "dvGetInt8", le: false },
  getUint16: { method: "dvGetUint16", le: true },
  getInt16: { method: "dvGetInt16", le: true },
  getUint32: { method: "dvGetUint32", le: true },
  getInt32: { method: "dvGetInt32", le: true },
  getFloat32: { method: "dvGetFloat32", le: true },
  getFloat64: { method: "dvGetFloat64", le: true },
  getBigUint64: { method: "dvGetBigUint64Number", le: true },
  getBigInt64: { method: "dvGetBigInt64Number", le: true },
};

const DV_SETTERS: Record<string, { method: IrBytesIntrinsicMethod; le: boolean } | undefined> = {
  setUint8: { method: "dvSetUint8", le: false },
  setInt8: { method: "dvSetInt8", le: false },
  setUint16: { method: "dvSetUint16", le: true },
  setInt16: { method: "dvSetInt16", le: true },
  setUint32: { method: "dvSetUint32", le: true },
  setInt32: { method: "dvSetInt32", le: true },
  setFloat32: { method: "dvSetFloat32", le: true },
  setFloat64: { method: "dvSetFloat64", le: true },
};
