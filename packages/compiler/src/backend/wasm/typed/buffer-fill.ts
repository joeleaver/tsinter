/* BytesBuilder part: Node's validateOffset ladder (ERR_OUT_OF_RANGE),
 * and Buffer fill with a Buffer, number or string.
 *
 * Installed on BytesBuilder.prototype by installPart (typedarrays.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { STORAGE, OFF, BLEN } from "./bytes-fields.js";
import type { BytesBuilder } from "../typedarrays.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

/** The encodings in which a string that is not empty can hold no bytes. */
const DECODES_TO_NOTHING: ReadonlySet<string> = new Set(["hex", "base64", "base64url"]);

export const bytesBufferFillPart = {
  /* ── round B2, slice 2: the validateOffHelper substrate and its first
   * consumer, the fill family. ──────── */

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

  /** %w.bytes.fillCore — (b, pattern, i32 nargs, f64 offset, f64 end, str
   * empty) → b (chains, in-place — no struct.new, same as swapHelper), or
   * null with an exception pending: lib/buffer.js `_fill` past the value's
   * own checks, and node_buffer.cc's Fill. `nargs` counts the PRESENT
   * offset/end args (0-2), mirroring compareBuf's own omitted-arg
   * convention.
   *
   * The order is Node's: the offsets are validated first, an empty range
   * returns `b` untouched, and only then does a pattern with no bytes
   * matter. `empty` is what such a pattern does: null zero-fills (an empty
   * string), a text is the "Received ..." of Node's ERR_INVALID_ARG_VALUE.
   *
   * The pattern may be a view over the bytes being filled: it is copied to
   * the front of the range once (`array.copy` is a memmove) and the rest
   * repeats what the range already holds, so a write never feeds back into
   * the pattern. */
  fillCoreHelper(): number {
    return this.cached("fillCore", () => {
      const strRef = this.deps.strRef();
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), this.bytesRef(), I32, F64, F64, strRef], [this.bytesRef()]),
        "%w.bytes.fillCore",
      );
      const c = new Code();
      const B = 0, PATTERN = 1, NARGS = 2, OFFSET = 3, END = 4, EMPTY = 5;
      const PATN = 6, LENI = 7, BUFL = 8, BASE = 9, FILL = 10, DONE = 11, N = 12;
      const bailUnlessValid = (): void => {
        c.call(this.validateOffHelper());
        c.i32Eqz();
        c.ifVoid();
        c.refNull(this.bytesType());
        c.return_();
        c.end();
      };
      c.localGet(B);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      c.localGet(NARGS);
      c.i32Const(1);
      c.i32LtS();
      c.ifVoid();
      c.f64Const(0);
      c.localSet(OFFSET);
      c.else_();
      this.deps.lit(c, "offset");
      c.localGet(OFFSET);
      c.f64Const(9007199254740991);
      bailUnlessValid();
      c.end();
      c.localGet(NARGS);
      c.i32Const(2);
      c.i32LtS();
      c.ifVoid();
      c.localGet(LENI);
      c.f64ConvertI32S();
      c.localSet(END);
      c.else_();
      this.deps.lit(c, "end");
      c.localGet(END);
      c.localGet(LENI);
      c.f64ConvertI32S();
      bailUnlessValid();
      c.end();
      c.localGet(OFFSET);
      c.localGet(END);
      c.f64Lt();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(B);
      c.return_();
      c.end();
      // 0 <= offset < end <= length from here on.
      c.localGet(B);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFL);
      c.localGet(B);
      c.structGet(this.bytesType(), OFF);
      c.localGet(OFFSET);
      c.i32TruncF64S();
      c.i32Add();
      c.localSet(BASE);
      c.localGet(END);
      c.localGet(OFFSET);
      c.f64Sub();
      c.i32TruncF64S();
      c.localSet(FILL);
      c.localGet(PATTERN);
      c.structGet(this.bytesType(), BLEN);
      c.localTee(PATN);
      c.i32Eqz();
      c.ifVoid();
      {
        c.localGet(EMPTY);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        this.deps.throwError(
          c,
          "%TypeError",
          "TypeError",
          (x) => {
            this.deps.lit(x, "The argument 'value' is invalid. Received ");
            x.localGet(EMPTY);
            x.call(this.deps.concat());
          },
          "ERR_INVALID_ARG_VALUE",
        );
        c.refNull(this.bytesType());
        c.return_();
        c.end();
        // One zero byte, repeated below.
        c.localGet(BUFL);
        c.localGet(BASE);
        c.i32Const(0);
        c.arraySet(this.bufType());
        c.i32Const(1);
        c.localSet(DONE);
      }
      c.else_();
      {
        // DONE = min(pattern length, range length)
        c.localGet(PATN);
        c.localGet(FILL);
        c.localGet(PATN);
        c.localGet(FILL);
        c.i32LtS();
        c.select();
        c.localSet(DONE);
        c.localGet(BUFL);
        c.localGet(BASE);
        c.localGet(PATTERN);
        c.structGet(this.bytesType(), STORAGE);
        c.localGet(PATTERN);
        c.structGet(this.bytesType(), OFF);
        c.localGet(DONE);
        c.arrayCopy(this.bufType(), this.bufType());
      }
      c.end();
      // Double what is there: DONE is a whole number of patterns.
      c.block();
      c.loop();
      c.localGet(DONE);
      c.localGet(FILL);
      c.i32GeS();
      c.brIf(1);
      c.localGet(DONE);
      c.localGet(FILL);
      c.localGet(DONE);
      c.i32Sub();
      c.localGet(DONE);
      c.localGet(FILL);
      c.localGet(DONE);
      c.i32Sub();
      c.i32LtS();
      c.select();
      c.localSet(N);
      c.localGet(BUFL);
      c.localGet(BASE);
      c.localGet(DONE);
      c.i32Add();
      c.localGet(BUFL);
      c.localGet(BASE);
      c.localGet(N);
      c.arrayCopy(this.bufType(), this.bufType());
      c.localGet(DONE);
      c.localGet(N);
      c.i32Add();
      c.localSet(DONE);
      c.br(0);
      c.end();
      c.end();
      c.localGet(B);
      this.mb.setBody(idx, [I32, I32, this.bufRefNN(), I32, I32, I32, I32], c.bytes());
      return idx;
    });
  },

  /** %w.bytes.fill — (b, pattern, i32 nargs, f64 offset, f64 end) → b, for a
   * statically typed Buffer pattern. */
  fillHelper(): number {
    return this.cached("fill", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), this.bytesRef(), I32, F64, F64], [this.bytesRef()]),
        "%w.bytes.fill",
      );
      const c = new Code();
      for (let i = 0; i < 5; i++) c.localGet(i);
      this.deps.lit(c, "<Buffer >");
      c.call(this.fillCoreHelper());
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** %w.bytes.fillNum — (b, f64 value, i32 nargs, f64 offset, f64 end) →
   * b; builds a fresh 1-byte pattern (value masked & 0xFF, same
   * coercion as an element write and indexOfNumHelper's needle) and
   * defers to fillCoreHelper — the pattern is never empty, so its `empty`
   * is moot here. */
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
      c.refNull(this.deps.strType());
      c.call(this.fillCoreHelper());
      this.mb.setBody(idx, [I32, this.bufRefNN(), this.bytesRef()], c.bytes());
      return idx;
    });
  },

  /** %w.bytes.fillStr:<enc> — (b, str s, i32 nargs, f64 offset, f64 end) →
   * b; builds the pattern via fromStrHelper(enc) (the SAME encode path
   * `Buffer.from(str, enc)` uses) and defers to fillCoreHelper: an empty
   * string zero-fills, but a string that DECODES to no bytes ("zz" as hex)
   * is Node's ERR_INVALID_ARG_VALUE. */
  fillStrHelper(enc: string): number {
    return this.cached(`fillStr:${enc}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), this.strRefN(), I32, F64, F64], [this.bytesRef()]),
        `%w.bytes.fillStr:${enc}`,
      );
      const c = new Code();
      const B = 0, S = 1, NARGS = 2, OFFSET = 3, END = 4;
      const PATTERN = 5, EMPTY = 6;
      c.localGet(S);
      c.call(this.fromStrHelper(enc));
      c.localSet(PATTERN);
      if (DECODES_TO_NOTHING.has(enc)) {
        c.localGet(PATTERN);
        c.structGet(this.bytesType(), BLEN);
        c.i32Eqz();
        c.localGet(S);
        c.arrayLen();
        c.i32Const(0);
        c.i32Ne();
        c.i32And();
        c.ifVoid();
        // internal/errors.js cuts the inspected value to 128 characters.
        c.localGet(S);
        c.call(this.deps.inspectStr());
        emitFlatCast(c, this.deps.strType());
        c.localTee(EMPTY);
        c.arrayLen();
        c.i32Const(128);
        c.i32GtU();
        c.ifVoid();
        c.localGet(EMPTY);
        c.f64Const(0);
        c.f64Const(128);
        c.call(this.deps.strSlice());
        this.deps.lit(c, "...");
        c.call(this.deps.concat());
        c.localSet(EMPTY);
        c.end();
        c.end();
      }
      c.localGet(B);
      c.localGet(PATTERN);
      c.localGet(NARGS);
      c.localGet(OFFSET);
      c.localGet(END);
      c.localGet(EMPTY);
      c.call(this.fillCoreHelper());
      this.mb.setBody(idx, [this.bytesRef(), this.deps.strRef()], c.bytes());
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
