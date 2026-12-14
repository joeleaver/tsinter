/* BytesBuilder part: Node's validateOffset ladder (ERR_OUT_OF_RANGE),
 * and Buffer fill with a Buffer, number or string.
 *
 * Installed on BytesBuilder.prototype by installPart (typedarrays.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import { STORAGE, OFF, BLEN } from "./bytes-fields.js";
import type { BytesBuilder } from "../typedarrays.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const bytesBufferFillPart = {
  /* ── round B2, slice 2: the validateOffHelper substrate and its first
   * consumer, the fill family (scr_bytes.c:969-997, 1072-1117). ──────── */

  /** %w.bytes.validateOff — (str name, f64 value, f64 max) → i32 (1 =
   * valid, continue; 0 = already threw, the caller MUST bail); Node's
   * validateOffset ladder (scr_bytes_validate_off) — a SECOND, distinctly
   * spelled error family from readNum/writeNum's boundsErrorHelper, kept
   * SEPARATE per measurement (not unified): this ladder renders "&&"
   * between the two bound clauses where boundsErrorHelper renders "and",
   * and classifies +/-Infinity as "not an integer" FIRST — measured
   * directly against Node 24.18: `w.writeUInt8(1, Infinity)` (the
   * boundsErrorHelper family) answers "It must be >= 0 and <= 7. Received
   * Infinity" (Infinity falls through to the range check, since that
   * ladder's own bad-integer test is only `trunc(v) != v`, which Infinity
   * passes), but `b.fill(1, Infinity)` (this ladder) answers "It must be
   * an integer. Received Infinity" — the SAME kind of value, two
   * genuinely different Node error shapes depending on which method
   * family reads it. Both are pinned by a dedicated test showing this
   * exact contrast so a future refactor doesn't unify them by mistake.
   *
   * PUSH ORDER for every caller below: (name, value, max) — a strRef then
   * two f64s, matching this function's own param order 0,1,2 exactly.
   *
   * `max` < 0 is copy's own "no upper bound" sentinel (renders only
   * ">= 0", no upper-bound clause). Returns an EXPLICIT i32 rather than
   * being void-and-rely-on-the-exception-cell (boundsErrorHelper's own
   * pattern) because boundsErrorHelper's callers inline their OWN
   * validity check first and only call in once ALREADY known invalid
   * (readNumHelper/writeNumHelper's pattern) — this helper's whole point
   * is to let callers skip duplicating the "&&"-ladder's validity logic,
   * so it must report success/failure itself. EVERY caller below MUST
   * check the returned i32 and bail (push its own dummy return value,
   * `return_()`) when it is 0 — the exception cell is already set by
   * then; continuing past a 0 with the (still invalid) value is exactly
   * the bug this comment exists to prevent a repeat of (caught in this
   * slice's own testing: an unchecked call let a negative offset reach
   * the fill loop and trap on an out-of-bounds array access instead of
   * throwing the catchable RangeError). */
  validateOffHelper(): number {
    return this.cached("validateOff", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.strRefN(), F64, F64], [I32]), "%w.bytes.validateOff");
      const c = new Code();
      const NAME = 0, VALUE = 1, MAX = 2;
      // bad_integer = floor(value) != value || value == +Infinity || value == -Infinity
      c.localGet(VALUE);
      c.f64Floor();
      c.localGet(VALUE);
      c.f64Ne();
      c.localGet(VALUE);
      c.f64Const(Infinity);
      c.f64Eq();
      c.i32Or();
      c.localGet(VALUE);
      c.f64Const(-Infinity);
      c.f64Eq();
      c.i32Or();
      c.ifVoid();
      {
        this.deps.throwError(
          c,
          "%RangeError",
          "RangeError",
          (x) => {
            this.deps.lit(x, 'The value of "');
            x.localGet(NAME);
            x.call(this.deps.concat());
            this.deps.lit(x, '" is out of range. It must be an integer. Received ');
            x.call(this.deps.concat());
            x.localGet(VALUE);
            x.call(this.numReceivedHelper());
            x.call(this.deps.concat());
          },
          "ERR_OUT_OF_RANGE",
        );
        c.i32Const(0);
        c.return_();
      }
      c.end();
      // Past here VALUE is a finite integer. Range-check against
      // [0, max], or [0, ∞) when max < 0 (copy's sentinel).
      c.localGet(VALUE);
      c.f64Const(0);
      c.f64Lt();
      c.localGet(MAX);
      c.f64Const(0);
      c.f64Ge();
      c.localGet(VALUE);
      c.localGet(MAX);
      c.f64Gt();
      c.i32And();
      c.i32Or();
      c.ifVoid();
      {
        c.localGet(MAX);
        c.f64Const(0);
        c.f64Lt();
        c.ifVoid();
        {
          this.deps.throwError(
            c,
            "%RangeError",
            "RangeError",
            (x) => {
              this.deps.lit(x, 'The value of "');
              x.localGet(NAME);
              x.call(this.deps.concat());
              this.deps.lit(x, '" is out of range. It must be >= 0. Received ');
              x.call(this.deps.concat());
              x.localGet(VALUE);
              x.call(this.numReceivedHelper());
              x.call(this.deps.concat());
            },
            "ERR_OUT_OF_RANGE",
          );
          c.i32Const(0);
          c.return_();
        }
        c.end();
        this.deps.throwError(
          c,
          "%RangeError",
          "RangeError",
          (x) => {
            this.deps.lit(x, 'The value of "');
            x.localGet(NAME);
            x.call(this.deps.concat());
            this.deps.lit(x, '" is out of range. It must be >= 0 && <= ');
            x.call(this.deps.concat());
            x.localGet(MAX);
            x.call(this.deps.f64ToStr());
            x.call(this.deps.concat());
            this.deps.lit(x, ". Received ");
            x.call(this.deps.concat());
            x.localGet(VALUE);
            x.call(this.numReceivedHelper());
            x.call(this.deps.concat());
          },
          "ERR_OUT_OF_RANGE",
        );
        c.i32Const(0);
        c.return_();
      }
      c.end();
      c.i32Const(1);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** %w.bytes.fillCore:<strict|lenient> — (b, pattern, i32 nargs, f64
   * offset, f64 end) → b (chains, in-place — no struct.new, same as
   * swapHelper); the shared body of scr_bytes_fill_core. "lenient" is
   * fillStr's zero_ok (an EMPTY string pattern zero-fills); "strict" is
   * fill/fillNum's (an empty Buffer pattern is the constant TypeError,
   * measured: "The argument 'value' is invalid. Received <Buffer >",
   * ERR_INVALID_ARG_VALUE) — fillNum's own 1-byte pattern is never empty,
   * so it always takes "strict" without ever exercising that branch.
   * `nargs` counts the PRESENT offset/end args (0-2), mirroring
   * compareBuf's own omitted-arg convention. Push order for both callers
   * below: (b, pattern, nargs, offset, end) — matches this function's own
   * param order 0-4 exactly. */
  fillCoreHelper(zeroOk: boolean): number {
    return this.cached(`fillCore:${zeroOk ? "lenient" : "strict"}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), this.bytesRef(), I32, F64, F64], [this.bytesRef()]),
        `%w.bytes.fillCore:${zeroOk ? "lenient" : "strict"}`,
      );
      const c = new Code();
      const B = 0, PATTERN = 1, NARGS = 2, OFFSET = 3, END = 4;
      const PATN = 5, LENI = 6, BUFL = 7, PATBUF = 8, O = 9, E = 10, I = 11;
      c.localGet(PATTERN);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(PATN);
      if (!zeroOk) {
        c.localGet(PATN);
        c.i32Eqz();
        c.ifVoid();
        {
          this.deps.throwError(
            c,
            "%TypeError",
            "TypeError",
            (x) => this.deps.lit(x, "The argument 'value' is invalid. Received <Buffer >"),
            "ERR_INVALID_ARG_VALUE",
          );
          c.refNull(this.bytesType());
          c.return_();
        }
        c.end();
      }
      c.localGet(B);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      c.localGet(NARGS);
      c.i32Const(1);
      c.i32LtS();
      c.ifVoid();
      {
        c.f64Const(0);
        c.localSet(OFFSET);
      }
      c.else_();
      {
        this.deps.lit(c, "offset");
        c.localGet(OFFSET);
        c.f64Const(9007199254740991);
        c.call(this.validateOffHelper());
        c.i32Eqz();
        c.ifVoid();
        {
          c.refNull(this.bytesType());
          c.return_();
        }
        c.end();
      }
      c.end();
      c.localGet(NARGS);
      c.i32Const(2);
      c.i32LtS();
      c.ifVoid();
      {
        c.localGet(LENI);
        c.f64ConvertI32S();
        c.localSet(END);
      }
      c.else_();
      {
        this.deps.lit(c, "end");
        c.localGet(END);
        c.localGet(LENI);
        c.f64ConvertI32S();
        c.call(this.validateOffHelper());
        c.i32Eqz();
        c.ifVoid();
        {
          c.refNull(this.bytesType());
          c.return_();
        }
        c.end();
      }
      c.end();
      c.localGet(OFFSET);
      c.localGet(END);
      c.f64Lt();
      c.ifVoid();
      {
        c.localGet(OFFSET);
        c.localGet(LENI);
        c.f64ConvertI32S();
        c.f64Gt();
        c.ifResult(I32);
        c.localGet(LENI);
        c.else_();
        c.localGet(OFFSET);
        c.i32TruncF64S();
        c.end();
        c.localSet(O);
        c.localGet(END);
        c.i32TruncF64S();
        c.localSet(E);
        c.localGet(B);
        c.structGet(this.bytesType(), STORAGE);
        c.localSet(BUFL);
        c.localGet(PATTERN);
        c.structGet(this.bytesType(), STORAGE);
        c.localSet(PATBUF);
        c.localGet(O);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(E);
        c.i32GeS();
        c.brIf(1);
        c.localGet(BUFL);
        c.localGet(B);
        c.structGet(this.bytesType(), OFF);
        c.localGet(I);
        c.i32Add();
        c.localGet(PATN);
        c.i32Eqz();
        c.ifResult(I32);
        c.i32Const(0);
        c.else_();
        {
          c.localGet(PATBUF);
          c.localGet(PATTERN);
          c.structGet(this.bytesType(), OFF);
          c.localGet(I);
          c.localGet(O);
          c.i32Sub();
          c.localGet(PATN);
          c.i32RemS();
          c.i32Add();
          c.arrayGetU(this.bufType());
        }
        c.end();
        c.arraySet(this.bufType());
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
      }
      c.end();
      c.localGet(B);
      this.mb.setBody(
        idx,
        [I32, I32, this.bufRefNN(), this.bufRefNN(), I32, I32, I32],
        c.bytes(),
      );
      return idx;
    });
  },

  /** %w.bytes.fill — (b, pattern, i32 nargs, f64 offset, f64 end) → b; a
   * thin public alias for fillCoreHelper("strict") — `fill`'s pattern
   * arg IS already a bytesRef, no construction step needed (unlike
   * fillNum/fillStr), so this exists only to give the plain-Buffer-
   * pattern case its own named entry point matching the other two. */
  fillHelper(): number {
    return this.fillCoreHelper(false);
  },

  /** %w.bytes.fillNum — (b, f64 value, i32 nargs, f64 offset, f64 end) →
   * b; builds a fresh 1-byte pattern (value masked & 0xFF, same
   * coercion as an element write and indexOfNumHelper's needle) and
   * defers to fillCoreHelper("strict") — the pattern is never empty, so
   * "strict" vs "lenient" is moot here. Push order into fillCoreHelper:
   * (b, pattern, nargs, offset, end), matching ITS param order. */
  fillNumHelper(): number {
    return this.cached("fillNum", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), F64, I32, F64, F64], [this.bytesRef()]),
        "%w.bytes.fillNum",
      );
      const c = new Code();
      const B = 0, V = 1, NARGS = 2, OFFSET = 3, END = 4;
      const BYTE = 5, ARR = 6, PATTERN = 7;
      c.localGet(V);
      c.call(this.deps.toInt32());
      c.i32Const(0xff);
      c.i32And();
      c.localSet(BYTE);
      c.i32Const(1);
      c.arrayNewDefault(this.bufType());
      c.localSet(ARR);
      c.localGet(ARR);
      c.i32Const(0);
      c.localGet(BYTE);
      c.arraySet(this.bufType());
      c.localGet(ARR);
      c.i32Const(0);
      c.i32Const(1);
      c.structNew(this.bytesType());
      c.localSet(PATTERN);
      c.localGet(B);
      c.localGet(PATTERN);
      c.localGet(NARGS);
      c.localGet(OFFSET);
      c.localGet(END);
      c.call(this.fillCoreHelper(false));
      this.mb.setBody(idx, [I32, this.bufRefNN(), this.bytesRef()], c.bytes());
      return idx;
    });
  },

  /** %w.bytes.fillStr:<enc> — (b, str s, i32 nargs, f64 offset, f64 end) →
   * b; builds the pattern via fromStrHelper(enc) (the SAME encode path
   * `Buffer.from(str, enc)` uses) and defers to fillCoreHelper("lenient")
   * — an empty string pattern zero-fills, measured (`Buffer.alloc(4).
   * fill("")` succeeds and zero-fills, unlike `fill(Buffer.alloc(0))`,
   * which throws). Push order into fillCoreHelper: (b, pattern, nargs,
   * offset, end). */
  fillStrHelper(enc: string): number {
    return this.cached(`fillStr:${enc}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), this.strRefN(), I32, F64, F64], [this.bytesRef()]),
        `%w.bytes.fillStr:${enc}`,
      );
      const c = new Code();
      const B = 0, S = 1, NARGS = 2, OFFSET = 3, END = 4;
      const PATTERN = 5;
      c.localGet(S);
      c.call(this.fromStrHelper(enc));
      c.localSet(PATTERN);
      c.localGet(B);
      c.localGet(PATTERN);
      c.localGet(NARGS);
      c.localGet(OFFSET);
      c.localGet(END);
      c.call(this.fillCoreHelper(true));
      this.mb.setBody(idx, [this.bytesRef()], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<BytesBuilder> & PartMethods;

declare module "../typedarrays.js" {
  interface BytesBuilder {
    validateOffHelper: (typeof bytesBufferFillPart)["validateOffHelper"];
    fillCoreHelper: (typeof bytesBufferFillPart)["fillCoreHelper"];
    fillHelper: (typeof bytesBufferFillPart)["fillHelper"];
    fillNumHelper: (typeof bytesBufferFillPart)["fillNumHelper"];
    fillStrHelper: (typeof bytesBufferFillPart)["fillStrHelper"];
  }
}
