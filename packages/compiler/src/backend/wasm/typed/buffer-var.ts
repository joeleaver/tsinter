/* BytesBuilder part: Buffer's variable-width integer reads and writes
 * (readUIntLE/BE, readIntLE/BE, writeUIntLE/BE, writeIntLE/BE) and
 * their byteLength error.
 *
 * Installed on BytesBuilder.prototype by installPart (typedarrays.ts). */
import { Code } from "../code.js";
import { F64, I32, I64 } from "../module.js";
import { STORAGE, OFF, BLEN } from "./bytes-fields.js";
import type { BytesBuilder } from "../typedarrays.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const bytesBufferVarPart = {
  parseVarNumKind(kind: string): { signed: boolean; le: boolean } {
    if (kind === "ube") return { signed: false, le: false };
    if (kind === "ule") return { signed: false, le: true };
    if (kind === "ibe") return { signed: true, le: false };
    if (kind === "ile") return { signed: true, le: true };
    throw new Error(`typedarrays.ts bug: readNumVar/writeNumVar kind '${kind}' reached parseVarNumKind unguarded`);
  },

  /** %w.bytes.byteLengthError — (f64 byteLength) → (); readUIntLE/BE's
   * `byteLength` argument ladder (scr_bytes_read_var/write_var explicitly
   * reuse scr_bytes_bounds_error for this, per the C reference — the
   * SAME "and"-spelled message family as boundsErrorHelper, confirmed by
   * measurement: `b.readUIntLE(0, 0)` answers "It must be >= 1 and <= 6"
   * (not "&&"). Fixed name ("byteLength") and bounds (min 1, max 6) —
   * unlike boundsErrorHelper's offset (min 0, cap varies), this ladder's
   * numbers never vary, so no parameters beyond the value itself.
   * "Bad integer" here means `trunc(v) != v` with NO separate isFinite
   * check (matching boundsErrorHelper, NOT validateOffHelper) — measured:
   * `readUIntLE(0, Infinity)` and `readUIntLE(0, -Infinity)` BOTH answer
   * the RANGE message ("must be >= 1 and <= 6"), not "must be an
   * integer" — Infinity trivially satisfies `trunc(v)==v` and falls
   * through to the range check instead, same as boundsErrorHelper's
   * offset case. Voids and returns on failure — caller must check the
   * SAME "already invalid" condition itself before calling in (this
   * helper does not re-derive it), matching boundsErrorHelper's own
   * calling convention exactly (not validateOffHelper's i32-return one —
   * the fixed-bounds case never needs a reusable "skip if omitted"
   * caller pattern, so there is nothing to gain from that contract). */
  byteLengthErrorHelper(): number {
    return this.cached("byteLengthError", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([F64], []), "%w.bytes.byteLengthError");
      const c = new Code();
      const VALUE = 0;
      c.localGet(VALUE);
      c.f64Trunc();
      c.localGet(VALUE);
      c.f64Ne();
      c.ifVoid();
      {
        this.deps.throwError(
          c,
          "%RangeError",
          "RangeError",
          (x) => {
            this.deps.lit(x, 'The value of "byteLength" is out of range. It must be an integer. Received ');
            x.localGet(VALUE);
            x.call(this.numReceivedHelper());
            x.call(this.deps.concat());
          },
          "ERR_OUT_OF_RANGE",
        );
        c.return_();
      }
      c.end();
      this.deps.throwError(
        c,
        "%RangeError",
        "RangeError",
        (x) => {
          this.deps.lit(x, 'The value of "byteLength" is out of range. It must be >= 1 and <= 6. Received ');
          x.localGet(VALUE);
          x.call(this.numReceivedHelper());
          x.call(this.deps.concat());
        },
        "ERR_OUT_OF_RANGE",
      );
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** LE/BE-aware byte assembly into an i64 for a RUNTIME width (1-6) —
   * the var-width twin of emitAssembleI64, which unrolls a COMPILE-TIME
   * width; here `WIDTH` is a local holding a runtime i32, so this emits
   * an actual wasm loop instead. `I` is a scratch i32 local. */
  emitAssembleI64Runtime(
    c: Code,
    BUFL: number,
    ADDR: number,
    WIDTH: number,
    le: boolean,
    BITS: number,
    I: number,
  ): void {
    c.i64Const(0n);
    c.localSet(BITS);
    c.i32Const(0);
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(WIDTH);
    c.i32GeS();
    c.brIf(1);
    c.localGet(BITS);
    c.localGet(BUFL);
    c.localGet(ADDR);
    if (le) {
      c.localGet(I);
      c.i32Add();
    } else {
      c.localGet(WIDTH);
      c.i32Const(1);
      c.i32Sub();
      c.localGet(I);
      c.i32Sub();
      c.i32Add();
    }
    c.arrayGetU(this.bufType());
    c.i64ExtendI32U();
    c.localGet(I);
    c.i32Const(8);
    c.i32Mul();
    c.i64ExtendI32U();
    c.i64Shl();
    c.i64Or();
    c.localSet(BITS);
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
  },

  /** The scatter twin of emitAssembleI64Runtime. */
  emitScatterI64Runtime(
    c: Code,
    BUFL: number,
    ADDR: number,
    WIDTH: number,
    le: boolean,
    BITS: number,
    I: number,
  ): void {
    c.i32Const(0);
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(WIDTH);
    c.i32GeS();
    c.brIf(1);
    c.localGet(BUFL);
    c.localGet(ADDR);
    if (le) {
      c.localGet(I);
      c.i32Add();
    } else {
      c.localGet(WIDTH);
      c.i32Const(1);
      c.i32Sub();
      c.localGet(I);
      c.i32Sub();
      c.i32Add();
    }
    c.localGet(BITS);
    c.localGet(I);
    c.i32Const(8);
    c.i32Mul();
    c.i64ExtendI32U();
    c.i64ShrU();
    c.i32WrapI64();
    c.arraySet(this.bufType());
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
  },

  /** %w.bytes.readNumVar:<ube|ule|ibe|ile> — (bytes<u8>, f64 offset, f64
   * byteLength) → f64; readUIntLE/BE, readIntLE/BE (scr_bytes_read_var).
   * `byteLength` validates FIRST (Node's own order, measured: an
   * out-of-range byteLength AND an out-of-range offset together always
   * report the byteLength error), via byteLengthErrorHelper, THEN the
   * normal offset ladder (boundsErrorHelper, same as the fixed-width
   * family, cap = `len - byteLength`). Assembly is always i64 (byteLength
   * maxes at 6, comfortably inside 8) via the runtime-loop variant. */
  readNumVarHelper(kind: string): number {
    const { signed, le } = this.parseVarNumKind(kind);
    return this.cached(`readNumVar:${kind}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), F64, F64], [F64]),
        `%w.bytes.readNumVar:${kind}`,
      );
      const c = new Code();
      const V = 0, OFFSET = 1, BLRAW = 2;
      const WIDTH = 3, LENI = 4, CAP = 5, ADDR = 6, BUFL = 7, BITS = 8, I = 9, SHIFT = 10;
      // byteLength: bad_integer, then range [1,6].
      c.localGet(BLRAW);
      c.f64Trunc();
      c.localGet(BLRAW);
      c.f64Ne();
      c.ifVoid();
      {
        c.localGet(BLRAW);
        c.call(this.byteLengthErrorHelper());
        c.f64Const(0);
        c.return_();
      }
      c.end();
      c.localGet(BLRAW);
      c.f64Const(1);
      c.f64Lt();
      c.localGet(BLRAW);
      c.f64Const(6);
      c.f64Gt();
      c.i32Or();
      c.ifVoid();
      {
        c.localGet(BLRAW);
        c.call(this.byteLengthErrorHelper());
        c.f64Const(0);
        c.return_();
      }
      c.end();
      c.localGet(BLRAW);
      c.i32TruncF64S();
      c.localSet(WIDTH);
      // offset ladder — same shape as readNumHelper, width is now runtime.
      c.localGet(V);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      c.localGet(LENI);
      c.f64ConvertI32S();
      c.localGet(WIDTH);
      c.f64ConvertI32S();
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
      this.emitAssembleI64Runtime(c, BUFL, ADDR, WIDTH, le, BITS, I);
      if (signed) {
        // Sign-extend across the full i64 from a RUNTIME bit width:
        // shift up to bit 63, then arithmetic-shift back down.
        c.i32Const(64);
        c.localGet(WIDTH);
        c.i32Const(8);
        c.i32Mul();
        c.i32Sub();
        c.localSet(SHIFT);
        c.localGet(BITS);
        c.localGet(SHIFT);
        c.i64ExtendI32U();
        c.i64Shl();
        c.localGet(SHIFT);
        c.i64ExtendI32U();
        c.i64ShrS();
        c.localSet(BITS);
        c.localGet(BITS);
        c.f64ConvertI64S();
      } else {
        c.localGet(BITS);
        c.f64ConvertI64U();
      }
      this.mb.setBody(
        idx,
        [I32, I32, F64, I32, this.bufRefNN(), I64, I32, I32],
        c.bytes(),
      );
      return idx;
    });
  },

  /** writeNumVar's value check, over the byte length in i32 local `WIDTH`:
   * throws and returns 0 from the enclosing function when the f64 in
   * `VALUE` is out of range. The other locals are scratch. */
  emitVarRange(
    c: Code,
    at: { VALUE: number; WIDTH: number; POW: number; MAXV: number; MINV: number; I: number },
    signed: boolean,
  ): void {
    const { VALUE, WIDTH, POW, MAXV, MINV, I } = at;
    // pow = 256 ** width, via a runtime loop (no ** in this tier).
    c.f64Const(1);
    c.localSet(POW);
    c.i32Const(0);
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(WIDTH);
    c.i32GeS();
    c.brIf(1);
    c.localGet(POW);
    c.f64Const(256);
    c.f64Mul();
    c.localSet(POW);
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    if (signed) {
      c.localGet(POW);
      c.f64Const(2);
      c.f64Div();
      c.f64Const(1);
      c.f64Sub();
      c.localSet(MAXV);
      c.localGet(POW);
      c.f64Const(2);
      c.f64Div();
      c.f64Const(-1);
      c.f64Mul();
      c.localSet(MINV);
    } else {
      c.localGet(POW);
      c.f64Const(1);
      c.f64Sub();
      c.localSet(MAXV);
      c.f64Const(0);
      c.localSet(MINV);
    }
    c.localGet(VALUE);
    c.localGet(MAXV);
    c.f64Gt();
    c.localGet(VALUE);
    c.localGet(MINV);
    c.f64Lt();
    c.i32Or();
    c.ifVoid();
    {
      // Node's value-range message SWITCHES FORMAT at width > 4 —
      // measured directly, not assumed from the C reference (which
      // doesn't mention this at all): byteLength 1-4 renders the usual
      // decimal "must be >= MIN and <= MAX"; byteLength 5-6 renders a
      // SYMBOLIC "must be >= -(2 ** N) and < 2 ** N" (note also: "<",
      // not "<=", and the literal text "2 ** N", not a computed
      // decimal). `width` is only known at RUNTIME here (unlike the
      // fixed-width family, where each kind is its own compile-time-
      // known width), so this branches in the emitted bytecode itself,
      // not at TS build time. `signed` IS compile-time-known (kind is
      // fixed per interned function), so only the width>4 split needs
      // a real wasm `if`.
      this.deps.throwError(
        c,
        "%RangeError",
        "RangeError",
        (x) => {
          x.localGet(WIDTH);
          x.i32Const(4);
          x.i32GtS();
          x.ifResult(this.strRefN());
          {
            if (signed) {
              this.deps.lit(x, 'The value of "value" is out of range. It must be >= -(2 ** ');
              x.localGet(WIDTH);
              x.i32Const(8);
              x.i32Mul();
              x.i32Const(1);
              x.i32Sub();
              x.f64ConvertI32S();
              x.call(this.deps.f64ToStr());
              x.call(this.deps.concat());
              this.deps.lit(x, ") and < 2 ** ");
              x.call(this.deps.concat());
              x.localGet(WIDTH);
              x.i32Const(8);
              x.i32Mul();
              x.i32Const(1);
              x.i32Sub();
              x.f64ConvertI32S();
              x.call(this.deps.f64ToStr());
              x.call(this.deps.concat());
            } else {
              this.deps.lit(x, 'The value of "value" is out of range. It must be >= 0 and < 2 ** ');
              x.localGet(WIDTH);
              x.i32Const(8);
              x.i32Mul();
              x.f64ConvertI32S();
              x.call(this.deps.f64ToStr());
              x.call(this.deps.concat());
            }
            this.deps.lit(x, ". Received ");
            x.call(this.deps.concat());
          }
          x.else_();
          {
            this.deps.lit(x, 'The value of "value" is out of range. It must be >= ');
            x.localGet(MINV);
            x.call(this.deps.f64ToStr());
            x.call(this.deps.concat());
            this.deps.lit(x, " and <= ");
            x.call(this.deps.concat());
            x.localGet(MAXV);
            x.call(this.deps.f64ToStr());
            x.call(this.deps.concat());
            this.deps.lit(x, ". Received ");
            x.call(this.deps.concat());
          }
          x.end();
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

  /** %w.bytes.writeNumVarRange:<ube|ule|ibe|ile> — (f64 value, f64
   * byteLength 1..6) → f64: the value check alone (writeNumRangeHelper's
   * reason). */
  writeNumVarRangeHelper(kind: string): number {
    const { signed } = this.parseVarNumKind(kind);
    return this.cached(`writeNumVarRange:${signed ? "i" : "u"}`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([F64, F64], [F64]), `%w.bytes.writeNumVarRange:${signed ? "i" : "u"}`);
      const c = new Code();
      const WIDTH = 2;
      c.localGet(1);
      c.i32TruncF64S();
      c.localSet(WIDTH);
      this.emitVarRange(c, { VALUE: 0, WIDTH, POW: 3, MAXV: 4, MINV: 5, I: 6 }, signed);
      c.localGet(0);
      this.mb.setBody(idx, [I32, F64, F64, F64, I32], c.bytes());
      return idx;
    });
  },

  /** %w.bytes.writeNumVar:<ube|ule|ibe|ile> — (bytes<u8>, f64 value, f64
   * offset, f64 byteLength) → f64 (offset + byteLength); writeUIntLE/BE,
   * writeIntLE/BE (scr_bytes_write_var). Node's own check order,
   * measured: byteLength, THEN value, THEN offset. Value range is
   * `[0, 256^byteLength - 1]` (unsigned) or the signed twos-complement
   * split of the same span — computed at RUNTIME via repeated
   * multiplication by 256 (no `**` in this tier), rendered into the
   * RangeError with `f64ToStr` (min/max are no longer compile-time
   * constants the way the fixed-width family's are). NaN passes the
   * range gate (every NaN comparison is false) and must be explicitly
   * zeroed before `i64.trunc_f64_s` — that instruction TRAPS on a NaN
   * operand, which would turn Node's "writes 0, succeeds" case into an
   * uncatchable abort if left unguarded (measured: `writeUIntLE(NaN, 0,
   * 3)` succeeds and writes zero bytes on Node). */
  writeNumVarHelper(kind: string): number {
    const { signed, le } = this.parseVarNumKind(kind);
    return this.cached(`writeNumVar:${kind}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), F64, F64, F64], [F64]),
        `%w.bytes.writeNumVar:${kind}`,
      );
      const c = new Code();
      const V = 0, VALUE = 1, OFFSET = 2, BLRAW = 3;
      const WIDTH = 4, POW = 5, MAXV = 6, MINV = 7, LENI = 8, CAP = 9, ADDR = 10, BUFL = 11, BITS = 12, I = 13, T = 14;
      c.localGet(BLRAW);
      c.f64Trunc();
      c.localGet(BLRAW);
      c.f64Ne();
      c.ifVoid();
      {
        c.localGet(BLRAW);
        c.call(this.byteLengthErrorHelper());
        c.f64Const(0);
        c.return_();
      }
      c.end();
      c.localGet(BLRAW);
      c.f64Const(1);
      c.f64Lt();
      c.localGet(BLRAW);
      c.f64Const(6);
      c.f64Gt();
      c.i32Or();
      c.ifVoid();
      {
        c.localGet(BLRAW);
        c.call(this.byteLengthErrorHelper());
        c.f64Const(0);
        c.return_();
      }
      c.end();
      c.localGet(BLRAW);
      c.i32TruncF64S();
      c.localSet(WIDTH);
      this.emitVarRange(c, { VALUE, WIDTH, POW, MAXV, MINV, I }, signed);
      c.localGet(V);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      c.localGet(LENI);
      c.f64ConvertI32S();
      c.localGet(WIDTH);
      c.f64ConvertI32S();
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
      // value -> bits: NaN -> 0 explicitly (i64.trunc_f64_s TRAPS on NaN,
      // which would turn Node's "succeeds, writes 0" case into an abort).
      c.localGet(VALUE);
      c.localGet(VALUE);
      c.f64Ne();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      c.localGet(VALUE);
      c.f64Trunc();
      c.end();
      c.localSet(T);
      c.localGet(T);
      c.i64TruncF64S();
      c.localSet(BITS);
      if (signed) {
        // Node takes the bytes past the fourth from floor(value * 2 ** -32),
        // the fraction included: -0.5 has a high part of -1 and a low of 0.
        c.localGet(VALUE);
        c.localGet(T);
        c.f64Lt();
        c.ifVoid();
        c.localGet(BITS);
        c.i64Const(0xffffffffn);
        c.i64And();
        c.localGet(VALUE);
        c.f64Const(2 ** -32);
        c.f64Mul();
        c.f64Floor();
        c.i64TruncF64S();
        c.i64Const(32n);
        c.i64Shl();
        c.i64Or();
        c.localSet(BITS);
        c.end();
      }
      this.emitScatterI64Runtime(c, BUFL, ADDR, WIDTH, le, BITS, I);
      c.localGet(OFFSET);
      c.localGet(WIDTH);
      c.f64ConvertI32S();
      c.f64Add();
      this.mb.setBody(
        idx,
        [I32, F64, F64, F64, I32, F64, I32, this.bufRefNN(), I64, I32, F64],
        c.bytes(),
      );
      return idx;
    });
  },
} satisfies ThisType<BytesBuilder> & PartMethods;

declare module "../typedarrays.js" {
  interface BytesBuilder {
    parseVarNumKind: (typeof bytesBufferVarPart)["parseVarNumKind"];
    byteLengthErrorHelper: (typeof bytesBufferVarPart)["byteLengthErrorHelper"];
    emitAssembleI64Runtime: (typeof bytesBufferVarPart)["emitAssembleI64Runtime"];
    emitScatterI64Runtime: (typeof bytesBufferVarPart)["emitScatterI64Runtime"];
    readNumVarHelper: (typeof bytesBufferVarPart)["readNumVarHelper"];
    writeNumVarHelper: (typeof bytesBufferVarPart)["writeNumVarHelper"];
    emitVarRange: (typeof bytesBufferVarPart)["emitVarRange"];
    writeNumVarRangeHelper: (typeof bytesBufferVarPart)["writeNumVarRangeHelper"];
  }
}
