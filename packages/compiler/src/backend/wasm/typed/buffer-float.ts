/* BytesBuilder part: Buffer's float and double reads and writes
 * (readFloatLE … writeDoubleBE; SEMANTICS.md S036's passthrough).
 *
 * Installed on BytesBuilder.prototype by installPart (typedarrays.ts). */
import { Code } from "../code.js";
import { F64, I32, I64 } from "../module.js";
import { STORAGE, OFF, BLEN, emitNotUndefBits } from "./bytes-fields.js";
import { emitArgDefault } from "./optional-args.js";
import type { BytesBuilder } from "../typedarrays.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const bytesBufferFloatPart = {
  /* ── round B4: the float numeric kinds (f32be/f32le/f64be/f64le) and
   * readNumVar/writeNumVar. Measured directly against Node before
   * porting anything (this increment's C-reference prose has been wrong
   * three times already): floats have NO [min,max] gate on write —
   * `writeFloatBE(Infinity)` and `writeFloatBE(1e300)` (too large to
   * represent in f32) both succeed, storing the natural IEEE754 result
   * (Infinity's bit pattern either way — narrowing an out-of-range f64
   * to f32 rounds to ±Infinity, the same rule `Float32Array` element
   * coercion already uses). `writeDoubleBE` is a pure bit-exact
   * passthrough — no NaN canonicalization at all: a hand-built NaN with
   * a custom payload, or even a SIGNALING NaN (quiet bit clear), comes
   * back out with the identical byte pattern (measured via
   * `writeDoubleBE`/readback of a NaN built through `Buffer.
   * readDoubleBE` on a hand-assembled byte string). `writeFloatBE`
   * narrows an f64 input to f32 first (JS numbers are always f64), which
   * DOES quiet a signaling NaN — but that happens during the SAME
   * f64->f32 narrowing conversion `Float32Array` element writes already
   * perform, so f32DemoteF64/f64PromoteF32 (stage A, codeb/numeric.ts) are reused
   * as-is here rather than re-derived. */
  parseFloatNumKind(kind: string): { width: number; le: boolean } {
    if (kind === "f32be") return { width: 4, le: false };
    if (kind === "f32le") return { width: 4, le: true };
    if (kind === "f64be") return { width: 8, le: false };
    if (kind === "f64le") return { width: 8, le: true };
    throw new Error(`typedarrays.ts bug: readNum/writeNum kind '${kind}' reached parseFloatNumKind unguarded`);
  },

  /** LE/BE-aware 8-byte assembly into an i64 — the f64 twin of
   * emitAssembleI32, same byte-position formula, i64 arithmetic. */
  emitAssembleI64(c: Code, BUFL: number, ADDR: number, width: number, le: boolean, BITS: number): void {
    c.i64Const(0n);
    c.localSet(BITS);
    for (let i = 0; i < width; i++) {
      const bytePos = le ? i : width - 1 - i;
      c.localGet(BITS);
      c.localGet(BUFL);
      c.localGet(ADDR);
      if (bytePos > 0) {
        c.i32Const(bytePos);
        c.i32Add();
      }
      c.arrayGetU(this.bufType());
      c.i64ExtendI32U();
      if (i > 0) {
        c.i64Const(BigInt(8 * i));
        c.i64Shl();
      }
      c.i64Or();
      c.localSet(BITS);
    }
  },

  /** The scatter twin of emitAssembleI64 — mirrors emitScatterI32, i64
   * arithmetic, `i32.wrap_i64` before each `array.set` (packed i8
   * storage takes the low byte, same as the i32 family — no explicit
   * `& 0xFF` needed there either). */
  emitScatterI64(c: Code, BUFL: number, ADDR: number, width: number, le: boolean, BITS: number): void {
    for (let i = 0; i < width; i++) {
      const bytePos = le ? i : width - 1 - i;
      c.localGet(BUFL);
      c.localGet(ADDR);
      if (bytePos > 0) {
        c.i32Const(bytePos);
        c.i32Add();
      }
      c.localGet(BITS);
      if (i > 0) {
        c.i64Const(BigInt(8 * i));
        c.i64ShrU();
      }
      c.i32WrapI64();
      c.arraySet(this.bufType());
    }
  },

  /** %w.bytes.readNum:<f32be|f32le|f64be|f64le> — (bytes<u8>, f64 offset)
   * → f64; the SAME offset-bounds ladder as the integer family
   * (boundsErrorHelper), width-aware. f32: assemble 4 bytes (unsigned —
   * bits, not a value), `f32.reinterpret_i32` then `f64.promote_f32`
   * (stage A's element-read primitives, reused). f64: assemble 8 bytes
   * into an i64, `f64.reinterpret_i64` — no widening step needed, the
   * bytes ARE an f64 already. */
  readNumFloatHelper(kind: string, bits = false): number {
    const { width, le } = this.parseFloatNumKind(kind);
    // `bits`: the 8 bytes as a raw i64 (BigInt's readBig(U)Int64 —
    // every pattern, the undefined one included, is a value there)
    const tag = bits ? "readBits" : "readNum";
    return this.cached(`${tag}:${kind}`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.bytesRef(), F64], [bits ? I64 : F64]), `%w.bytes.${tag}:${kind}`);
      const c = new Code();
      const V = 0, OFFSET = 1;
      const LENI = 2, CAP = 3, ADDR = 4, BUFL = 5, BITS32 = 6, BITS64 = 7;
      emitArgDefault(c, OFFSET, () => c.f64Const(0));
      c.localGet(V);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      c.localGet(LENI);
      c.f64ConvertI32S();
      c.f64Const(width);
      c.f64Sub();
      c.localSet(CAP);
      c.localGet(OFFSET);
      c.f64Trunc();
      c.localGet(OFFSET);
      c.f64Ne();
      c.localGet(CAP);
      c.f64Const(0);
      c.f64Lt();
      c.i32Or();
      c.localGet(OFFSET);
      c.f64Const(0);
      c.f64Lt();
      c.i32Or();
      c.localGet(OFFSET);
      c.localGet(CAP);
      c.f64Gt();
      c.i32Or();
      c.ifVoid();
      {
        c.localGet(OFFSET);
        c.localGet(CAP);
        c.call(this.boundsErrorHelper());
        if (bits) c.i64Const(0n);
        else c.f64Const(0);
        c.return_();
      }
      c.end();
      c.localGet(V);
      c.structGet(this.bytesType(), OFF);
      c.localGet(OFFSET);
      c.i32TruncF64S();
      c.i32Add();
      c.localSet(ADDR);
      c.localGet(V);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFL);
      if (width === 4) {
        this.emitAssembleI32(c, BUFL, ADDR, 4, le, BITS32);
        c.localGet(BITS32);
        c.f32ReinterpretI32();
        c.f64PromoteF32();
      } else if (bits) {
        this.emitAssembleI64(c, BUFL, ADDR, 8, le, BITS64);
        c.localGet(BITS64);
      } else {
        this.emitAssembleI64(c, BUFL, ADDR, 8, le, BITS64);
        emitNotUndefBits(c, BITS64);
        c.localGet(BITS64);
        c.f64ReinterpretI64();
      }
      this.mb.setBody(idx, [I32, F64, I32, this.bufRefNN(), I32, I64], c.bytes());
      return idx;
    });
  },

  /** %w.bytes.writeNum:<f32be|f32le|f64be|f64le> — (bytes<u8>, f64 value,
   * f64 offset) → f64 (offset + width); the SAME offset-bounds ladder as
   * the integer family, but NO value-range check — floats accept every
   * f64 input, including +/-Infinity and NaN (measured, see the section
   * header). f32: `f64.demote_f32`... `f32.demote_f64` (narrows,
   * Float32Array's own coercion) then `i32.reinterpret_f32`, scatter 4
   * bytes. f64: `i64.reinterpret_f64` directly (bit-exact, no narrowing
   * possible or needed), scatter 8 bytes. Bit-exact passthrough, NaN
   * included — no write-side canonicalization here (SEMANTICS.md S036:
   * NaN provenance is handled at the FOLDING boundary in the emitter,
   * not here — a runtime-computed NaN's bit pattern is whatever the
   * toolchain produces, on this tier exactly as on Node's own runtime,
   * so passing it through unchanged is the Node-exact answer). */
  writeNumFloatHelper(kind: string, bits = false): number {
    const { width, le } = this.parseFloatNumKind(kind);
    // `bits`: the value is a raw i64 (BigInt's writeBig(U)Int64)
    const tag = bits ? "writeBits" : "writeNum";
    return this.cached(`${tag}:${kind}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), bits ? I64 : F64, F64], [F64]),
        `%w.bytes.${tag}:${kind}`,
      );
      const c = new Code();
      const V = 0, VALUE = 1, OFFSET = 2;
      const LENI = 3, CAP = 4, ADDR = 5, BUFL = 6, BITS32 = 7, BITS64 = 8;
      emitArgDefault(c, OFFSET, () => c.f64Const(0));
      c.localGet(V);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      c.localGet(LENI);
      c.f64ConvertI32S();
      c.f64Const(width);
      c.f64Sub();
      c.localSet(CAP);
      c.localGet(OFFSET);
      c.f64Trunc();
      c.localGet(OFFSET);
      c.f64Ne();
      c.localGet(CAP);
      c.f64Const(0);
      c.f64Lt();
      c.i32Or();
      c.localGet(OFFSET);
      c.f64Const(0);
      c.f64Lt();
      c.i32Or();
      c.localGet(OFFSET);
      c.localGet(CAP);
      c.f64Gt();
      c.i32Or();
      c.ifVoid();
      {
        c.localGet(OFFSET);
        c.localGet(CAP);
        c.call(this.boundsErrorHelper());
        c.f64Const(0);
        c.return_();
      }
      c.end();
      c.localGet(V);
      c.structGet(this.bytesType(), OFF);
      c.localGet(OFFSET);
      c.i32TruncF64S();
      c.i32Add();
      c.localSet(ADDR);
      c.localGet(V);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFL);
      if (width === 4) {
        c.localGet(VALUE);
        if (!bits) c.canonNaN();
        c.f32DemoteF64();
        c.i32ReinterpretF32();
        c.localSet(BITS32);
        this.emitScatterI32(c, BUFL, ADDR, 4, le, BITS32);
      } else {
        c.localGet(VALUE);
        if (!bits) {
          c.canonNaN();
          c.i64ReinterpretF64();
        }
        c.localSet(BITS64);
        this.emitScatterI64(c, BUFL, ADDR, 8, le, BITS64);
      }
      c.localGet(OFFSET);
      c.f64Const(width);
      c.f64Add();
      this.mb.setBody(idx, [I32, F64, I32, this.bufRefNN(), I32, I64], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<BytesBuilder> & PartMethods;

declare module "../typedarrays.js" {
  interface BytesBuilder {
    parseFloatNumKind: (typeof bytesBufferFloatPart)["parseFloatNumKind"];
    emitAssembleI64: (typeof bytesBufferFloatPart)["emitAssembleI64"];
    emitScatterI64: (typeof bytesBufferFloatPart)["emitScatterI64"];
    readNumFloatHelper: (typeof bytesBufferFloatPart)["readNumFloatHelper"];
    writeNumFloatHelper: (typeof bytesBufferFloatPart)["writeNumFloatHelper"];
  }
}
