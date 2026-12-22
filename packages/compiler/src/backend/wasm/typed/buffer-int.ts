/* BytesBuilder part: Buffer's fixed-width integer reads and writes
 * (readUInt8 … writeInt32BE), and swap16/32/64.
 *
 * Installed on BytesBuilder.prototype by installPart (typedarrays.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import { STORAGE, OFF, BLEN } from "./bytes-fields.js";
import { emitArgDefault } from "./optional-args.js";
import type { BytesBuilder } from "../typedarrays.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const bytesBufferIntPart = {
  /** LE/BE-aware byte assembly (widths 1/2/4 — the integer readNum/
   * writeNum family; f32/f64 are follow-up work, see readNumHelper's own
   * note). Mirrors scr_bytes_read_num's loop exactly: output bit-position
   * `i` reads from byte `le ? i : width-1-i`, shifted left by `8*i`. */
  emitAssembleI32(c: Code, BUFL: number, ADDR: number, width: number, le: boolean, BITS: number): void {
    c.i32Const(0);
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
      if (i > 0) {
        c.i32Const(8 * i);
        c.i32Shl();
      }
      c.i32Or();
      c.localSet(BITS);
    }
  },

  /** The scatter twin of emitAssembleI32 — mirrors scr_bytes_write_num's
   * loop: byte `le ? i : width-1-i` gets `(bits >> 8*i)` (array.set on
   * packed i8 storage auto-truncates to the low byte, so no explicit
   * `& 0xFF` is needed, exactly the element-write precedent from stage A). */
  emitScatterI32(c: Code, BUFL: number, ADDR: number, width: number, le: boolean, BITS: number): void {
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
        c.i32Const(8 * i);
        c.i32ShrU();
      }
      c.arraySet(this.bufType());
    }
  },

  /** The fixed-width INTEGER readNum/writeNum kind tokens → (width,
   * signed, littleEndian). f32/f64 kinds throw here deliberately —
   * readNumHelper/writeNumHelper never reach this for them (the emitter
   * gates those kinds to a named refusal before calling in, since they
   * need i64/f32-reinterpret machinery this stage doesn't build yet). */
  parseIntNumKind(kind: string): { width: number; signed: boolean; le: boolean } {
    if (kind === "u8") return { width: 1, signed: false, le: true };
    if (kind === "i8") return { width: 1, signed: true, le: true };
    const le = kind.endsWith("le");
    const rest = kind.slice(0, kind.length - 2);
    if (rest === "u16") return { width: 2, signed: false, le };
    if (rest === "i16") return { width: 2, signed: true, le };
    if (rest === "u32") return { width: 4, signed: false, le };
    if (rest === "i32") return { width: 4, signed: true, le };
    throw new Error(`typedarrays.ts bug: readNum/writeNum kind '${kind}' reached parseIntNumKind unguarded`);
  },

  /** %w.bytes.readNum:<kind> — (bytes<u8>, f64 offset) → f64; the fixed-
   * width integer read family (scr_bytes_read_num, scr_bytes_rw_check).
   * f32/f64 kinds are NOT built by this method — see parseIntNumKind. */
  readNumHelper(kind: string): number {
    const { width, signed, le } = this.parseIntNumKind(kind);
    return this.cached(`readNum:${kind}`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.bytesRef(), F64], [F64]), `%w.bytes.readNum:${kind}`);
      const c = new Code();
      const V = 0, OFFSET = 1, LENI = 2, CAP = 3, ADDR = 4, BUFL = 5, BITS = 6;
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
      this.emitAssembleI32(c, BUFL, ADDR, width, le, BITS);
      if (signed && width < 4) {
        // emitAssembleI32 zero-extends (arrayGetU) — correct for unsigned
        // reads, but a signed narrow read needs the sign bit propagated
        // across the full i32 before f64ConvertI32S: shift the value bit
        // up to bit 31, then arithmetic-shift back down (sign-extending).
        c.localGet(BITS);
        c.i32Const(32 - 8 * width);
        c.i32Shl();
        c.i32Const(32 - 8 * width);
        c.i32ShrS();
        c.localSet(BITS);
      }
      c.localGet(BITS);
      if (signed) c.f64ConvertI32S();
      else c.f64ConvertI32U();
      this.mb.setBody(idx, [I32, F64, I32, this.bufRefNN(), I32], c.bytes());
      return idx;
    });
  },

  /** writeNum's value check: throws and returns 0 from the enclosing
   * function when the f64 in local `VALUE` is out of `kind`'s range. */
  emitIntRange(c: Code, VALUE: number, kind: string): void {
    const { width, signed } = this.parseIntNumKind(kind);
    const max = signed ? 2 ** (8 * width - 1) - 1 : 2 ** (8 * width) - 1;
    const min = signed ? -(2 ** (8 * width - 1)) : 0;
    c.localGet(VALUE);
    c.f64Const(max);
    c.f64Gt();
    c.localGet(VALUE);
    c.f64Const(min);
    c.f64Lt();
    c.i32Or();
    c.ifVoid();
    {
      this.deps.throwError(
        c,
        "%RangeError",
        "RangeError",
        (x) => {
          this.deps.lit(
            x,
            `The value of "value" is out of range. It must be >= ${String(min)} and <= ${String(max)}. Received `,
          );
          x.localGet(VALUE);
          x.call(this.numReceivedHelper());
          x.call(this.deps.concat());
        },
        "ERR_OUT_OF_RANGE",
      );
      c.f64Const(0);
      c.return_();
    }
    c.end();
  },

  /** %w.bytes.writeNumRange:<kind> — (f64 value) → f64: writeNum's value
   * check alone, for a caller whose offset is no number (Node checks a wide
   * write's value before the offset's type). */
  writeNumRangeHelper(kind: string): number {
    return this.cached(`writeNumRange:${kind}`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([F64], [F64]), `%w.bytes.writeNumRange:${kind}`);
      const c = new Code();
      this.emitIntRange(c, 0, kind);
      c.localGet(0);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** %w.bytes.writeNum:<kind> — (bytes<u8>, f64 value, f64 offset) → f64
   * (offset + width); the fixed-width integer write family
   * (scr_bytes_write_num, scr_bytes_check_int + scr_bytes_rw_check).
   * Value-range validates FIRST, against the RAW (untruncated) value —
   * Node's actual check order, confirmed by direct measurement across all
   * 10 kinds (see wasm-emitter.test.ts's "writeNum — fractional/NaN/
   * Infinity" test): `writeUInt8(-0.5)` THROWS even though truncating
   * toward zero would land in range at 0, and `writeUInt8(255.5)` THROWS
   * for the same reason on the high side — this is a magnitude check on
   * the value as received, not an integer-ness check, and not a
   * check-after-truncate. A value that passes but is fractional or NaN
   * truncates/zeros silently (NaN passes the range gate since every NaN
   * comparison is false, then writes zero) — which `%w.toInt32` already
   * implements (ECMA ToInt32/ToUint32's shared NaN→0/trunc/mod-2^32), so
   * the value→bits step is exactly ONE call, reused from stage A. */
  writeNumHelper(kind: string): number {
    const { width, le } = this.parseIntNumKind(kind);
    return this.cached(`writeNum:${kind}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), F64, F64], [F64]),
        `%w.bytes.writeNum:${kind}`,
      );
      const c = new Code();
      const V = 0, VALUE = 1, OFFSET = 2, LENI = 3, CAP = 4, ADDR = 5, BUFL = 6, BITS = 7;
      this.emitIntRange(c, VALUE, kind);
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
      c.localGet(VALUE);
      c.call(this.deps.toInt32());
      c.localSet(BITS);
      this.emitScatterI32(c, BUFL, ADDR, width, le, BITS);
      c.localGet(OFFSET);
      c.f64Const(width);
      c.f64Add();
      this.mb.setBody(idx, [I32, F64, I32, this.bufRefNN(), I32], c.bytes());
      return idx;
    });
  },

  /* ── round B2, slice 1: swap16/32/64 and the indexOf/lastIndexOf/
   * includes(+Num) search family. Neither group
   * needs validateOffHelper (search never throws; swap's only failure is
   * a constant-message length check) — the substrate-sharing methods
   * (compareBuf/fill/fillNum/fillStr/copy/writeStr) are ALL BUILT, further
   * below in this file (board #149, INC-26 B1), sharing validateOff's
   * ladder. ─────────────────────────────────────────────────────────── */

  /** %w.bytes.swap:<width> — (bytes<u8>) → bytes<u8>; in-place group
   * reversal, chains (returns the SAME ref — no struct.new; the backing
   * array is mutated directly, unlike the copying helpers above). Node's
   * CONSTANT ERR_INVALID_BUFFER_SIZE RangeError when len isn't a multiple
   * of width (measured: "Buffer size must be a multiple of N-bits", N =
   * width*8). */
  swapHelper(width: number): number {
    return this.cached(`swap:${width}`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.bytesRef()], [this.bytesRef()]), `%w.bytes.swap:${width}`);
      const c = new Code();
      const B = 0;
      const LENI = 1, BUFL = 2, G = 3, I = 4, T = 5, IDXA = 6, IDXB = 7;
      c.localGet(B);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      c.localGet(LENI);
      c.i32Const(width);
      c.i32RemS();
      c.ifVoid();
      {
        this.deps.throwError(
          c,
          "%RangeError",
          "RangeError",
          (x) => this.deps.lit(x, `Buffer size must be a multiple of ${width * 8}-bits`),
          "ERR_INVALID_BUFFER_SIZE",
        );
        c.refNull(this.bytesType());
        c.return_();
      }
      c.end();
      c.localGet(B);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFL);
      c.i32Const(0);
      c.localSet(G);
      c.block();
      c.loop();
      c.localGet(G);
      c.localGet(LENI);
      c.i32GeS();
      c.brIf(1);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.i32Const(Math.floor(width / 2));
      c.i32GeS();
      c.brIf(1);
      c.localGet(B);
      c.structGet(this.bytesType(), OFF);
      c.localGet(G);
      c.i32Add();
      c.localGet(I);
      c.i32Add();
      c.localSet(IDXA);
      c.localGet(B);
      c.structGet(this.bytesType(), OFF);
      c.localGet(G);
      c.i32Add();
      c.i32Const(width - 1);
      c.i32Add();
      c.localGet(I);
      c.i32Sub();
      c.localSet(IDXB);
      c.localGet(BUFL);
      c.localGet(IDXA);
      c.arrayGetU(this.bufType());
      c.localSet(T);
      c.localGet(BUFL);
      c.localGet(IDXA);
      c.localGet(BUFL);
      c.localGet(IDXB);
      c.arrayGetU(this.bufType());
      c.arraySet(this.bufType());
      c.localGet(BUFL);
      c.localGet(IDXB);
      c.localGet(T);
      c.arraySet(this.bufType());
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(G);
      c.i32Const(width);
      c.i32Add();
      c.localSet(G);
      c.br(0);
      c.end();
      c.end();
      c.localGet(B);
      this.mb.setBody(idx, [I32, this.bufRefNN(), I32, I32, I32, I32, I32], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<BytesBuilder> & PartMethods;

declare module "../typedarrays.js" {
  interface BytesBuilder {
    emitAssembleI32: (typeof bytesBufferIntPart)["emitAssembleI32"];
    emitScatterI32: (typeof bytesBufferIntPart)["emitScatterI32"];
    parseIntNumKind: (typeof bytesBufferIntPart)["parseIntNumKind"];
    readNumHelper: (typeof bytesBufferIntPart)["readNumHelper"];
    writeNumHelper: (typeof bytesBufferIntPart)["writeNumHelper"];
    emitIntRange: (typeof bytesBufferIntPart)["emitIntRange"];
    writeNumRangeHelper: (typeof bytesBufferIntPart)["writeNumRangeHelper"];
    swapHelper: (typeof bytesBufferIntPart)["swapHelper"];
  }
}
