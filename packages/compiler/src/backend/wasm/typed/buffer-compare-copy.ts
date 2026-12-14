/* BytesBuilder part: Buffer compare and copy, with their offset
 * arguments' floor-or-zero coercion.
 *
 * Installed on BytesBuilder.prototype by installPart (typedarrays.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import { STORAGE, OFF, BLEN } from "./bytes-fields.js";
import type { BytesBuilder } from "../typedarrays.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const bytesBufferCompareCopyPart = {
  /** %w.bytes.compareBuf — (src, target, i32 nargs, f64 ts, f64 te, f64
   * ss, f64 se) → f64 (-1/0/1); scr_bytes_compare, THROWS via
   * validateOffHelper. `nargs` counts the PRESENT index args (0-4),
   * skipping validation for omitted ones exactly like fillCoreHelper's
   * own convention — an omitted arg's default (0 or a length) is always
   * trivially valid, so skipping vs validating-the-default is
   * observationally identical; `nargs` exists to pick the right skip,
   * not because the defaults could ever fail. Push order for validateOff
   * calls below: (name, value, max) as always. Byte-compare is the same
   * hand-rolled loop shape as indexOfHelper's (no memcmp in WasmGC),
   * returning the sign of the first mismatch directly via `return_()`. */
  compareBufHelper(): number {
    return this.cached("compareBuf", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType(
          [this.bytesRef(), this.bytesRef(), I32, F64, F64, F64, F64],
          [F64],
        ),
        "%w.bytes.compareBuf",
      );
      const c = new Code();
      const SRC = 0, TARGET = 1, NARGS = 2, TS = 3, TE = 4, SS = 5, SE = 6;
      const TLEN = 7, SLEN = 8, T0 = 9, S0 = 10, TN = 11, SN = 12, M = 13, I = 14, BUFS = 15, BUFT = 16;
      c.localGet(TARGET);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(TLEN);
      c.localGet(SRC);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(SLEN);
      // ts: default 0, else validateOff("targetStart", ts, MAX_SAFE_INT)
      c.localGet(NARGS);
      c.i32Const(1);
      c.i32LtS();
      c.ifVoid();
      {
        c.f64Const(0);
        c.localSet(TS);
      }
      c.else_();
      {
        this.deps.lit(c, "targetStart");
        c.localGet(TS);
        c.f64Const(9007199254740991);
        c.call(this.validateOffHelper());
        c.i32Eqz();
        c.ifVoid();
        {
          c.f64Const(0);
          c.return_();
        }
        c.end();
      }
      c.end();
      // te: default target.len, else validateOff("targetEnd", te, target.len)
      c.localGet(NARGS);
      c.i32Const(2);
      c.i32LtS();
      c.ifVoid();
      {
        c.localGet(TLEN);
        c.f64ConvertI32S();
        c.localSet(TE);
      }
      c.else_();
      {
        this.deps.lit(c, "targetEnd");
        c.localGet(TE);
        c.localGet(TLEN);
        c.f64ConvertI32S();
        c.call(this.validateOffHelper());
        c.i32Eqz();
        c.ifVoid();
        {
          c.f64Const(0);
          c.return_();
        }
        c.end();
      }
      c.end();
      // ss: default 0, else validateOff("sourceStart", ss, MAX_SAFE_INT)
      c.localGet(NARGS);
      c.i32Const(3);
      c.i32LtS();
      c.ifVoid();
      {
        c.f64Const(0);
        c.localSet(SS);
      }
      c.else_();
      {
        this.deps.lit(c, "sourceStart");
        c.localGet(SS);
        c.f64Const(9007199254740991);
        c.call(this.validateOffHelper());
        c.i32Eqz();
        c.ifVoid();
        {
          c.f64Const(0);
          c.return_();
        }
        c.end();
      }
      c.end();
      // se: default src.len, else validateOff("sourceEnd", se, src.len)
      c.localGet(NARGS);
      c.i32Const(4);
      c.i32LtS();
      c.ifVoid();
      {
        c.localGet(SLEN);
        c.f64ConvertI32S();
        c.localSet(SE);
      }
      c.else_();
      {
        this.deps.lit(c, "sourceEnd");
        c.localGet(SE);
        c.localGet(SLEN);
        c.f64ConvertI32S();
        c.call(this.validateOffHelper());
        c.i32Eqz();
        c.ifVoid();
        {
          c.f64Const(0);
          c.return_();
        }
        c.end();
      }
      c.end();
      // if (ts >= te) return ss >= se ? 0 : 1
      c.localGet(TS);
      c.localGet(TE);
      c.f64Ge();
      c.ifVoid();
      {
        c.localGet(SS);
        c.localGet(SE);
        c.f64Ge();
        c.ifResult(F64);
        c.f64Const(0);
        c.else_();
        c.f64Const(1);
        c.end();
        c.return_();
      }
      c.end();
      // if (ss >= se) return -1
      c.localGet(SS);
      c.localGet(SE);
      c.f64Ge();
      c.ifVoid();
      {
        c.f64Const(-1);
        c.return_();
      }
      c.end();
      // t0 = min(ts, tlen); s0 = min(ss, slen); tn = te(i32) - t0; sn = se(i32) - s0
      c.localGet(TS);
      c.localGet(TLEN);
      c.f64ConvertI32S();
      c.f64Gt();
      c.ifResult(I32);
      c.localGet(TLEN);
      c.else_();
      c.localGet(TS);
      c.i32TruncF64S();
      c.end();
      c.localSet(T0);
      c.localGet(SS);
      c.localGet(SLEN);
      c.f64ConvertI32S();
      c.f64Gt();
      c.ifResult(I32);
      c.localGet(SLEN);
      c.else_();
      c.localGet(SS);
      c.i32TruncF64S();
      c.end();
      c.localSet(S0);
      c.localGet(TE);
      c.i32TruncF64S();
      c.localGet(T0);
      c.i32Sub();
      c.localSet(TN);
      c.localGet(SE);
      c.i32TruncF64S();
      c.localGet(S0);
      c.i32Sub();
      c.localSet(SN);
      c.localGet(SN);
      c.localGet(TN);
      c.i32LtS();
      c.ifResult(I32);
      c.localGet(SN);
      c.else_();
      c.localGet(TN);
      c.end();
      c.localSet(M);
      c.localGet(SRC);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFS);
      c.localGet(TARGET);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFT);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(M);
      c.i32GeS();
      c.brIf(1);
      c.localGet(BUFS);
      c.localGet(SRC);
      c.structGet(this.bytesType(), OFF);
      c.localGet(S0);
      c.i32Add();
      c.localGet(I);
      c.i32Add();
      c.arrayGetU(this.bufType());
      c.localGet(BUFT);
      c.localGet(TARGET);
      c.structGet(this.bytesType(), OFF);
      c.localGet(T0);
      c.i32Add();
      c.localGet(I);
      c.i32Add();
      c.arrayGetU(this.bufType());
      c.i32Ne();
      c.ifVoid();
      {
        // Return the SIGN of the mismatch (unsigned byte compare).
        c.localGet(BUFS);
        c.localGet(SRC);
        c.structGet(this.bytesType(), OFF);
        c.localGet(S0);
        c.i32Add();
        c.localGet(I);
        c.i32Add();
        c.arrayGetU(this.bufType());
        c.localGet(BUFT);
        c.localGet(TARGET);
        c.structGet(this.bytesType(), OFF);
        c.localGet(T0);
        c.i32Add();
        c.localGet(I);
        c.i32Add();
        c.arrayGetU(this.bufType());
        c.i32LtU();
        c.ifResult(F64);
        c.f64Const(-1);
        c.else_();
        c.f64Const(1);
        c.end();
        c.return_();
      }
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(SN);
      c.localGet(TN);
      c.i32Eq();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      c.localGet(SN);
      c.localGet(TN);
      c.i32LtS();
      c.ifResult(F64);
      c.f64Const(-1);
      c.else_();
      c.f64Const(1);
      c.end();
      c.end();
      this.mb.setBody(
        idx,
        [I32, I32, I32, I32, I32, I32, I32, I32, this.bufRefNN(), this.bufRefNN()],
        c.bytes(),
      );
      return idx;
    });
  },

  /** Floors VALUE and replaces a non-finite result with 0, leaving the
   * normalized f64 on the stack — copy's OWN coercion (measured directly
   * against Node, NOT the C reference's `trunc()`, which disagrees on
   * two axes: `src.copy(d, -1.5)` reports "Received -2" in the thrown
   * message, i.e. FLOOR not trunc-toward-zero; and `src.copy(d, Infinity
   * | -Infinity | NaN)` never throws at all and behaves as if the
   * argument were 0 — a full no-clamp copy from the start, not a
   * validateOffHelper-style "must be an integer" rejection the way fill/
   * compareBuf handle the exact same values). This is a REAL divergence
   * from scr_bytes_copy_into's own comment, filed for the board alongside
   * the utf16le alignment one. Once normalized, the result IS always a
   * finite integer, so feeding it into validateOffHelper afterward only
   * ever exercises that helper's range-check half, never its bad-integer
   * branch — safe to reuse as-is. */
  emitFloorOrZero(c: Code, VALUE: number, TMP: number): void {
    c.localGet(VALUE);
    c.f64Floor();
    c.localSet(TMP);
    c.localGet(TMP);
    c.localGet(TMP);
    c.f64Ne();
    c.localGet(TMP);
    c.f64Const(Infinity);
    c.f64Eq();
    c.i32Or();
    c.localGet(TMP);
    c.f64Const(-Infinity);
    c.f64Eq();
    c.i32Or();
    c.ifResult(F64);
    c.f64Const(0);
    c.else_();
    c.localGet(TMP);
    c.end();
  },

  /** %w.bytes.copy — (src, dst, i32 nargs, f64 ts, f64 ss, f64 se) → f64
   * (bytes copied); scr_bytes_copy_into, overlap-capable (array.copy is
   * memmove-safe in WasmGC, the same discipline setFromHelper already
   * uses — measured: `buf.copy(buf, 1, 0, 3)` on a self-overlapping
   * region matches Node exactly). THROWS via validateOffHelper for a
   * genuinely out-of-range (negative, or a too-large sourceStart)
   * argument; a `targetStart` at/past `dst.length`, or an empty/reversed
   * source window, silently no-ops and returns 0 (Node's own behavior,
   * not an error). Push order into validateOffHelper: (name, value, max)
   * as always; `max` < 0 is the "no upper bound" sentinel for
   * targetStart/sourceEnd, matching fill's own copy of this convention. */
  copyHelper(): number {
    return this.cached("copy", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), this.bytesRef(), I32, F64, F64, F64], [F64]),
        "%w.bytes.copy",
      );
      const c = new Code();
      const SRC = 0, DST = 1, NARGS = 2, TS = 3, SS = 4, SE = 5;
      const TMP = 6, SLEN = 7, DLEN = 8, T0 = 9, S0 = 10, E0 = 11, COUNT = 12;
      c.localGet(SRC);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(SLEN);
      c.localGet(DST);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(DLEN);
      // ts: default 0, else floorOrZero(ts) then validateOff("targetStart", ts, -1)
      c.localGet(NARGS);
      c.i32Const(1);
      c.i32LtS();
      c.ifVoid();
      {
        c.f64Const(0);
        c.localSet(TS);
      }
      c.else_();
      {
        this.emitFloorOrZero(c, TS, TMP);
        c.localSet(TS);
        this.deps.lit(c, "targetStart");
        c.localGet(TS);
        c.f64Const(-1);
        c.call(this.validateOffHelper());
        c.i32Eqz();
        c.ifVoid();
        {
          c.f64Const(0);
          c.return_();
        }
        c.end();
      }
      c.end();
      // ss: default 0, else floorOrZero(ss) then validateOff("sourceStart", ss, src.len)
      c.localGet(NARGS);
      c.i32Const(2);
      c.i32LtS();
      c.ifVoid();
      {
        c.f64Const(0);
        c.localSet(SS);
      }
      c.else_();
      {
        this.emitFloorOrZero(c, SS, TMP);
        c.localSet(SS);
        this.deps.lit(c, "sourceStart");
        c.localGet(SS);
        c.localGet(SLEN);
        c.f64ConvertI32S();
        c.call(this.validateOffHelper());
        c.i32Eqz();
        c.ifVoid();
        {
          c.f64Const(0);
          c.return_();
        }
        c.end();
      }
      c.end();
      // se: default src.len, else floorOrZero(se) then validateOff("sourceEnd", se, -1)
      c.localGet(NARGS);
      c.i32Const(3);
      c.i32LtS();
      c.ifVoid();
      {
        c.localGet(SLEN);
        c.f64ConvertI32S();
        c.localSet(SE);
      }
      c.else_();
      {
        this.emitFloorOrZero(c, SE, TMP);
        c.localSet(SE);
        this.deps.lit(c, "sourceEnd");
        c.localGet(SE);
        c.f64Const(-1);
        c.call(this.validateOffHelper());
        c.i32Eqz();
        c.ifVoid();
        {
          c.f64Const(0);
          c.return_();
        }
        c.end();
      }
      c.end();
      // if (ts >= dst.len) return 0
      c.localGet(TS);
      c.localGet(DLEN);
      c.f64ConvertI32S();
      c.f64Ge();
      c.ifVoid();
      {
        c.f64Const(0);
        c.return_();
      }
      c.end();
      c.localGet(TS);
      c.i32TruncF64S();
      c.localSet(T0);
      c.localGet(SS);
      c.i32TruncF64S();
      c.localSet(S0);
      // e0 = min(se, src.len)
      c.localGet(SE);
      c.localGet(SLEN);
      c.f64ConvertI32S();
      c.f64Gt();
      c.ifResult(I32);
      c.localGet(SLEN);
      c.else_();
      c.localGet(SE);
      c.i32TruncF64S();
      c.end();
      c.localSet(E0);
      // if (s0 >= e0) return 0
      c.localGet(S0);
      c.localGet(E0);
      c.i32GeS();
      c.ifVoid();
      {
        c.f64Const(0);
        c.return_();
      }
      c.end();
      // count = e0 - s0; if (count > dst.len - t0) count = dst.len - t0
      c.localGet(E0);
      c.localGet(S0);
      c.i32Sub();
      c.localSet(COUNT);
      c.localGet(COUNT);
      c.localGet(DLEN);
      c.localGet(T0);
      c.i32Sub();
      c.i32GtS();
      c.ifVoid();
      {
        c.localGet(DLEN);
        c.localGet(T0);
        c.i32Sub();
        c.localSet(COUNT);
      }
      c.end();
      c.localGet(DST);
      c.structGet(this.bytesType(), STORAGE);
      c.localGet(DST);
      c.structGet(this.bytesType(), OFF);
      c.localGet(T0);
      c.i32Add();
      c.localGet(SRC);
      c.structGet(this.bytesType(), STORAGE);
      c.localGet(SRC);
      c.structGet(this.bytesType(), OFF);
      c.localGet(S0);
      c.i32Add();
      c.localGet(COUNT);
      c.arrayCopy(this.bufType(), this.bufType());
      c.localGet(COUNT);
      c.f64ConvertI32S();
      this.mb.setBody(
        idx,
        [F64, I32, I32, I32, I32, I32, I32],
        c.bytes(),
      );
      return idx;
    });
  },
} satisfies ThisType<BytesBuilder> & PartMethods;

declare module "../typedarrays.js" {
  interface BytesBuilder {
    compareBufHelper: (typeof bytesBufferCompareCopyPart)["compareBufHelper"];
    emitFloorOrZero: (typeof bytesBufferCompareCopyPart)["emitFloorOrZero"];
    copyHelper: (typeof bytesBufferCompareCopyPart)["copyHelper"];
  }
}
