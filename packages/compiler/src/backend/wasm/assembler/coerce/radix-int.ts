/* Assembler part: string-to-number coercion, the integer cores. The
 * digit value of a code unit, and V8's correctly rounded power-of-two
 * radix and chunked generic radix integer conversions.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { Code } from "../../code.js";
import { F64, I32, I64 } from "../../module.js";
import { CANONICAL_NAN } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const radixIntPart = {
  /* ── increment 21 stage B: JS coercion arithmetic over jsOp/dyn payloads
   * (add/sub/mul/div/mod/pow/neg/plus/lt/le/gt/ge/eq/neq). NEW ground —
   * grep confirmed nothing on this backend previously converted a STRING
   * to a number (no `Number(str)`, no parseFloat/parseInt, no dyn
   * ToNumber): every grammar corner below is oracle-measured against Node
   * 24.18 (scratchpad/oracle/strtonum*.mjs, pow.mjs), not recalled. */

  /** %w.digitVal(cc: i32) → i32 — the value of an ASCII alnum digit in
   * base ≤36 ('0'-'9','a'-'z','A-'Z' → 0..35), or -1 for anything else.
   * The caller bounds the result against its own radix. */
  digitValHelper(): number {
    if (this.digitValFunc !== null) return this.digitValFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([I32], [I32]), "%w.digitVal");
    this.digitValFunc = idx;
    const c = new Code();
    const CC = 0;
    c.localGet(CC);
    c.i32Const(0x30);
    c.i32Sub();
    c.i32Const(9);
    c.i32LeU();
    c.ifResult(I32);
    c.localGet(CC);
    c.i32Const(0x30);
    c.i32Sub();
    c.else_();
    c.localGet(CC);
    c.i32Const(0x61);
    c.i32Sub();
    c.i32Const(25);
    c.i32LeU();
    c.ifResult(I32);
    c.localGet(CC);
    c.i32Const(0x61 - 10);
    c.i32Sub();
    c.else_();
    c.localGet(CC);
    c.i32Const(0x41);
    c.i32Sub();
    c.i32Const(25);
    c.i32LeU();
    c.ifResult(I32);
    c.localGet(CC);
    c.i32Const(0x41 - 10);
    c.i32Sub();
    c.else_();
    c.i32Const(-1);
    c.end();
    c.end();
    c.end();
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** %w.radixIntPow2(s, start, end, log2radix) -> (f64 value, i32 endPos) —
   * INC-25 P3 arm (b): `InternalStringToIntDouble<log2radix>`, transcribed
   * from V8's conversions.cc (nodejs/node tag v24.18.1, deps/v8/src/
   * numbers/conversions.cc, sha256 723ff7b60237b16d194cc66418cee6179435
   * c63ceb7f5ab923f4fd2406cb9114, lines 192-288 on the vendored copy at
   * impl-p3/vendor/conversions.cc): skip leading zeros; accumulate into an
   * i64 until bit 53 would be set; round HALF-TO-EVEN against the dropped
   * bits with a `zero_tail` STICKY flag over the remaining digits; handle
   * the carry a round-up can push back over 2^53; scale by 2^exponent (no
   * wasm ldexp instruction, so this builds the power of two directly from
   * its IEEE754 bit pattern, clamped to +Infinity once the true exponent
   * cannot fit any finite double). `log2radix` is a RUNTIME value (1..5)
   * here, not a C++ template parameter — every shift/mask below already
   * works with a runtime shift amount. SIGN is the CALLER's business
   * (parseIntHelper multiplies by SIGN afterward, exactly as it already
   * does for the old radixScanPrefixHelper's result): this function always
   * returns a NON-NEGATIVE magnitude, 0, or NaN. `endPos` (the second
   * result, reusing local I) is `start` when nothing was consumed;
   * radixScanWholeHelper (0x/0o/0b) checks it against `end` for the
   * "trailing garbage invalidates the WHOLE literal" rule — a PREFIX
   * caller (parseInt) simply drops it. */
  radixIntPow2Helper(): number {
    if (this.radixIntPow2Func !== null) return this.radixIntPow2Func;
    const idx = this.mb.declareFunc(
      this.mb.funcType([this.strRef, I32, I32, I32], [F64, I32]),
      "%w.radixIntPow2",
    );
    this.radixIntPow2Func = idx;
    const c = new Code();
    const S = 0,
      START = 1,
      END = 2,
      LOG2RADIX = 3;
    const RADIX = 4,
      I = 5,
      D = 6,
      NUMBER = 7,
      EXPONENT = 8,
      OVERFLOW = 9,
      OVERFLOW_BITS = 10,
      DROPPED = 11,
      ZEROTAIL = 12,
      MIDDLE = 13;

    c.i32Const(1);
    c.localGet(LOG2RADIX);
    c.i32Shl();
    c.localSet(RADIX);
    c.localGet(START);
    c.localSet(I);

    c.localGet(START);
    c.localGet(END);
    c.i32Eq();
    c.ifResult(F64);
    c.f64Const(CANONICAL_NAN);
    c.else_();
    {
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(this.strType);
      c.call(this.digitValHelper());
      c.localSet(D);
      c.localGet(D);
      c.i32Const(0);
      c.i32LtS();
      c.localGet(D);
      c.localGet(RADIX);
      c.i32GeS();
      c.i32Or();
      c.ifResult(F64);
      c.f64Const(CANONICAL_NAN);
      c.else_();
      {
        // Skip leading zeros.
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(END);
        c.i32GeS();
        c.brIf(1);
        c.localGet(S);
        c.localGet(I);
        c.arrayGetU(this.strType);
        c.i32Const(0x30);
        c.i32Ne();
        c.brIf(1);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();

        c.localGet(I);
        c.localGet(END);
        c.i32Eq();
        c.ifResult(F64);
        c.f64Const(0);
        c.else_();
        {
          c.i64Const(0n);
          c.localSet(NUMBER);
          c.i32Const(0);
          c.localSet(EXPONENT);
          // Main accumulation loop: consume digits into NUMBER until
          // overflow (bit 53) or a non-digit/end is reached.
          c.block(); // label 1: done accumulating
          c.loop(); // label 0: next digit
          c.localGet(I);
          c.localGet(END);
          c.i32GeS();
          c.brIf(1);
          c.localGet(S);
          c.localGet(I);
          c.arrayGetU(this.strType);
          c.call(this.digitValHelper());
          c.localSet(D);
          c.localGet(D);
          c.i32Const(0);
          c.i32LtS();
          c.localGet(D);
          c.localGet(RADIX);
          c.i32GeS();
          c.i32Or();
          c.brIf(1);
          // NUMBER = (NUMBER << log2radix) | D; I++.
          c.localGet(NUMBER);
          c.localGet(LOG2RADIX);
          c.i64ExtendI32S();
          c.i64Shl();
          c.localGet(D);
          c.i64ExtendI32S();
          c.i64Or();
          c.localSet(NUMBER);
          c.localGet(I);
          c.i32Const(1);
          c.i32Add();
          c.localSet(I);
          // Overflow check: NUMBER >> 53 (unsigned) != 0.
          c.localGet(NUMBER);
          c.i64Const(53n);
          c.i64ShrU();
          c.localTee(OVERFLOW);
          c.i64Eqz();
          c.brIf(0); // no overflow yet: keep accumulating
          // Overflow: compute the excess bit count V8's own way (a
          // shift-count loop, not a derived clz formula).
          c.i32Const(1);
          c.localSet(OVERFLOW_BITS);
          c.block();
          c.loop();
          c.localGet(OVERFLOW);
          c.i64Const(1n);
          c.i64GtU();
          c.i32Eqz();
          c.brIf(1);
          c.localGet(OVERFLOW_BITS);
          c.i32Const(1);
          c.i32Add();
          c.localSet(OVERFLOW_BITS);
          c.localGet(OVERFLOW);
          c.i64Const(1n);
          c.i64ShrU();
          c.localSet(OVERFLOW);
          c.br(0);
          c.end();
          c.end();
          // DROPPED = NUMBER & ((1<<OVERFLOW_BITS)-1); NUMBER >>=
          // OVERFLOW_BITS; EXPONENT = OVERFLOW_BITS.
          c.localGet(NUMBER);
          c.i64Const(1n);
          c.localGet(OVERFLOW_BITS);
          c.i64ExtendI32S();
          c.i64Shl();
          c.i64Const(1n);
          c.i64Sub();
          c.i64And();
          c.localSet(DROPPED);
          c.localGet(NUMBER);
          c.localGet(OVERFLOW_BITS);
          c.i64ExtendI32S();
          c.i64ShrU();
          c.localSet(NUMBER);
          c.localGet(OVERFLOW_BITS);
          c.localSet(EXPONENT);
          // Keep consuming digits WITHOUT touching NUMBER: track
          // zero_tail and grow EXPONENT by log2radix per digit.
          c.i32Const(1);
          c.localSet(ZEROTAIL);
          c.block();
          c.loop();
          c.localGet(I);
          c.localGet(END);
          c.i32GeS();
          c.brIf(1);
          c.localGet(S);
          c.localGet(I);
          c.arrayGetU(this.strType);
          c.call(this.digitValHelper());
          c.localSet(D);
          c.localGet(D);
          c.i32Const(0);
          c.i32LtS();
          c.localGet(D);
          c.localGet(RADIX);
          c.i32GeS();
          c.i32Or();
          c.brIf(1);
          c.localGet(D);
          c.i32Const(0);
          c.i32Ne();
          c.ifVoid();
          c.i32Const(0);
          c.localSet(ZEROTAIL);
          c.end();
          c.localGet(EXPONENT);
          c.localGet(LOG2RADIX);
          c.i32Add();
          c.localSet(EXPONENT);
          c.localGet(I);
          c.i32Const(1);
          c.i32Add();
          c.localSet(I);
          c.br(0);
          c.end();
          c.end();
          // Round half-to-even against MIDDLE = 1 << (OVERFLOW_BITS-1).
          c.i64Const(1n);
          c.localGet(OVERFLOW_BITS);
          c.i32Const(1);
          c.i32Sub();
          c.i64ExtendI32S();
          c.i64Shl();
          c.localSet(MIDDLE);
          c.localGet(DROPPED);
          c.localGet(MIDDLE);
          c.i64GtU();
          c.ifVoid();
          c.localGet(NUMBER);
          c.i64Const(1n);
          c.i64Add();
          c.localSet(NUMBER);
          c.else_();
          c.localGet(DROPPED);
          c.localGet(MIDDLE);
          c.i64Eq();
          c.ifVoid();
          c.localGet(NUMBER);
          c.i64Const(1n);
          c.i64And();
          c.i64Eqz();
          c.i32Eqz(); // (NUMBER & 1) != 0
          c.localGet(ZEROTAIL);
          c.i32Eqz(); // !zero_tail
          c.i32Or();
          c.ifVoid();
          c.localGet(NUMBER);
          c.i64Const(1n);
          c.i64Add();
          c.localSet(NUMBER);
          c.end();
          c.end();
          c.end();
          // Post-round carry into bit 53.
          c.localGet(NUMBER);
          c.i64Const(1n << 53n);
          c.i64And();
          c.i64Eqz();
          c.i32Eqz();
          c.ifVoid();
          c.localGet(EXPONENT);
          c.i32Const(1);
          c.i32Add();
          c.localSet(EXPONENT);
          c.localGet(NUMBER);
          c.i64Const(1n);
          c.i64ShrU();
          c.localSet(NUMBER);
          c.end();
          c.br(1); // done: overflow branch complete
          c.end(); // end loop
          c.end(); // end block (main accumulation)

          // Result: NUMBER is exact (< 2^53); scale by 2^EXPONENT if set.
          c.localGet(EXPONENT);
          c.i32Eqz();
          c.ifResult(F64);
          c.localGet(NUMBER);
          c.f64ConvertI64U();
          c.else_();
          c.localGet(NUMBER);
          c.f64ConvertI64U();
          c.localGet(EXPONENT);
          c.i32Const(1024);
          c.i32GeS();
          c.ifResult(F64);
          c.f64Const(Infinity);
          c.else_();
          c.i64Const(1023n);
          c.localGet(EXPONENT);
          c.i64ExtendI32S();
          c.i64Add();
          c.i64Const(52n);
          c.i64Shl();
          c.f64ReinterpretI64();
          c.end();
          c.f64Mul();
          c.end();
        }
        c.end();
      }
      c.end();
    }
    c.end();
    c.localGet(I);
    this.mb.setBody(
      idx,
      [I32, I32, I32, I64, I32, I64, I32, I64, I32, I64],
      c.bytes(),
    );
    return idx;
  },

  /** %w.radixIntGeneric(s, start, end, radix) -> (f64 value, i32 endPos) —
   * INC-25 P3 arm (c): `NumberParseIntHelper::HandleGenericCase`,
   * transcribed from V8's conversions.cc (nodejs/node tag v24.18.1,
   * deps/v8/src/numbers/conversions.cc, sha256 723ff7b6..., lines 596-655
   * on the vendored copy at impl-p3/vendor/conversions.cc): uint32 CHUNKS
   * — accumulate `part`/`multiplier` while `multiplier*radix <=
   * kMaximumMultiplier` (0xFFFFFFFF/36 = 119304647, an integer division
   * truncated once at compile time, matching V8's own C++ constant
   * exactly); the digit that would overflow the multiplier is NOT
   * consumed and starts the next chunk; then EXACTLY ONE f64 multiply-add
   * per chunk, `result = result*multiplier + part`. V8's own comment
   * calls the resulting rounding error past ~2^56 deliberate and spec-
   * sanctioned ("if R is not 2,4,8,10,16,32, mathInt may be an
   * implementation-dependent approximation") — this is transcribed AS
   * DRIFT, not "fixed". Leading zeros need NO special handling: a leading
   * '0' digit is `part*radix+0`/`result*1+0`, both no-ops arithmetically,
   * so it costs one wasted digit slot in whichever chunk it falls into
   * and never changes the result — DELIBERATELY DIFFERENT from arm (b)'s
   * explicit skip, because HandleGenericCase's own source has none. SIGN
   * is the caller's business, exactly as arm (b). A span with ZERO valid
   * digits (empty, or an immediate invalid character) returns NaN — V8's
   * own callers only ever reach this function after confirming at least
   * one digit exists; this transcription checks it itself instead, so it
   * is safe to call directly. */
  radixIntGenericHelper(): number {
    if (this.radixIntGenericFunc !== null) return this.radixIntGenericFunc;
    const idx = this.mb.declareFunc(
      this.mb.funcType([this.strRef, I32, I32, I32], [F64, I32]),
      "%w.radixIntGeneric",
    );
    this.radixIntGenericFunc = idx;
    const c = new Code();
    const S = 0,
      START = 1,
      END = 2,
      RADIX = 3;
    const I = 4,
      RESULT = 5,
      DONE = 6,
      PART = 7,
      MULTIPLIER = 8,
      D = 9,
      M = 10,
      CONSUMED_ANY = 11,
      COND = 12;

    c.localGet(START);
    c.localSet(I);
    c.f64Const(0);
    c.localSet(RESULT);
    c.i32Const(0);
    c.localSet(DONE);
    c.i32Const(0);
    c.localSet(CONSUMED_ANY);

    // Skip leading zeros — V8's OWN `DetectRadixInternal` does this BEFORE
    // ParseInternal/HandleGenericCase ever runs (conversions.cc's own
    // "Skip leading zeros" loop, shared by every radix, not just the
    // power-of-two path). MISSING THIS is a real bug this pass's own
    // build-side sweep caught (row "0010020011101020221120020011100001
    // 112221" radix 3: wasm gave …800, Node gives …700) — omitting it
    // changes which digits land in the FIRST 32-bit chunk (a leading zero
    // still costs one digit-slot toward the chunk's capacity even though
    // it contributes nothing to the value), which shifts every later
    // chunk boundary and therefore the accumulated f64 rounding pattern.
    // A leading zero found here ALSO counts as "at least one valid digit"
    // (CONSUMED_ANY), matching DetectRadixInternal's own kZero state for
    // an all-zero span.
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(END);
    c.i32GeS();
    c.brIf(1);
    c.localGet(S);
    c.localGet(I);
    c.arrayGetU(this.strType);
    c.i32Const(0x30);
    c.i32Ne();
    c.brIf(1);
    c.i32Const(1);
    c.localSet(CONSUMED_ANY);
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();

    c.block(); // A: outer break target (chunk loop done)
    c.loop(); // B: outer chunk loop
    c.i32Const(0);
    c.localSet(PART);
    c.i32Const(1);
    c.localSet(MULTIPLIER);
    c.block(); // C: inner break target (chunk boundary reached)
    c.loop(); // D: inner digit loop
    c.localGet(I);
    c.localGet(END);
    c.i32GeS();
    c.localTee(COND);
    c.ifVoid();
    c.i32Const(1);
    c.localSet(DONE);
    c.end();
    c.localGet(COND);
    c.brIf(1); // break to C: end of string
    c.localGet(S);
    c.localGet(I);
    c.arrayGetU(this.strType);
    c.call(this.digitValHelper());
    c.localSet(D);
    c.localGet(D);
    c.i32Const(0);
    c.i32LtS();
    c.localGet(D);
    c.localGet(RADIX);
    c.i32GeS();
    c.i32Or();
    c.localTee(COND);
    c.ifVoid();
    c.i32Const(1);
    c.localSet(DONE);
    c.end();
    c.localGet(COND);
    c.brIf(1); // break to C: invalid digit, not consumed
    c.localGet(MULTIPLIER);
    c.localGet(RADIX);
    c.i32Mul();
    c.localSet(M);
    c.localGet(M);
    c.i32Const(119304647); // kMaximumMultiplier = 0xFFFFFFFF / 36
    c.i32GtU();
    c.brIf(1); // break to C: this digit would overflow the multiplier
    c.i32Const(1);
    c.localSet(CONSUMED_ANY);
    c.localGet(PART);
    c.localGet(RADIX);
    c.i32Mul();
    c.localGet(D);
    c.i32Add();
    c.localSet(PART);
    c.localGet(M);
    c.localSet(MULTIPLIER);
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.localGet(I);
    c.localGet(END);
    c.i32Eq();
    c.localTee(COND);
    c.ifVoid();
    c.i32Const(1);
    c.localSet(DONE);
    c.end();
    c.localGet(COND);
    c.brIf(1); // break to C: end of string, digit consumed
    c.br(0); // continue D: same chunk, next digit
    c.end(); // end D
    c.end(); // end C
    // result = result*multiplier + part (multiplier/part read as UNSIGNED).
    c.localGet(RESULT);
    c.localGet(MULTIPLIER);
    c.f64ConvertI32U();
    c.f64Mul();
    c.localGet(PART);
    c.f64ConvertI32U();
    c.f64Add();
    c.localSet(RESULT);
    c.localGet(DONE);
    c.brIf(1); // break to A: no more chunks
    c.br(0); // continue B: next chunk
    c.end(); // end B
    c.end(); // end A

    c.localGet(CONSUMED_ANY);
    c.i32Eqz();
    c.ifResult(F64);
    c.f64Const(CANONICAL_NAN);
    c.else_();
    c.localGet(RESULT);
    c.end();
    c.localGet(I);
    this.mb.setBody(idx, [I32, F64, I32, I32, I32, I32, I32, I32, I32], c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    digitValHelper: (typeof radixIntPart)["digitValHelper"];
    radixIntPow2Helper: (typeof radixIntPart)["radixIntPow2Helper"];
    radixIntGenericHelper: (typeof radixIntPart)["radixIntGenericHelper"];
  }
}
