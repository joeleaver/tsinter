/* Assembler part: the scalar runtime, numbers to strings. Ryū's
 * shortest digits (numfmt.ts), toExponential, toString(radix), and
 * util.inspect's number form.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { Code } from "../../code.js";
import { buildF64ToStr } from "../../numfmt.js";
import { F64, I32, I64, type ValType } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const numberToStringPart = {
  /** %w.f64ToStr — the Ryū digit core + ECMA placement, built in
   * numfmt.ts (its own module: ~the largest single helper family). */
  f64ToStrHelper(): number {
    if (this.f64ToStrFunc === null) {
      const extras = { d2d: -1, ensureTables: -1 };
      this.f64ToStrFunc = buildF64ToStr(this.mb, this.strType, this.strRef, extras);
      this.d2dFunc = extras.d2d;
      this.ensureRyuTablesFunc = extras.ensureTables;
    }
    return this.f64ToStrFunc;
  },

  /** %w.d2d(ieeeMantissa, ieeeExponent) → [mantissa digits as I64,
   * decimal exponent as I32] — Ryū's shortest/closest/ties-even digit
   * generator alone, exposed for toExponential() (INC-25 P4, v6 §2.5):
   * the shortest round-trip digits f64ToStr's OWN placement logic
   * already produces are exactly what DTOA_SHORTEST asks for; this
   * calls the SAME instance f64ToStrHelper interns (declareFunc twice
   * under the same name would be the P6/CACHED hazard), never a second
   * copy of the digit algorithm. CALLERS MUST ALSO CALL
   * `ensureRyuTablesHelper()` at runtime before their first call here
   * (measured: d2d reads the gInv/gPow power-of-five tables directly,
   * assuming them already materialized — f64ToStr's OWN body used to be
   * the only thing that ran that lazy init, which toExponential() never
   * triggers by merely referencing this function's index; a real, live
   * "null reference" trap on the first non-small-int input, caught by
   * this pass's own smoke test before it ever reached a pin file). */
  d2dHelper(): number {
    this.f64ToStrHelper(); // interns both functions together, first call
    return this.d2dFunc!;
  },

  /** %w.ensureRyuTables() — see d2dHelper's own note: call this ONCE at
   * runtime, at the top of any function that calls d2dHelper() WITHOUT
   * also calling f64ToStrHelper()'s function body first. Idempotent
   * (numfmt.ts's own null-check), so calling it redundantly is free. */
  ensureRyuTablesHelper(): number {
    this.f64ToStrHelper();
    return this.ensureRyuTablesFunc!;
  },

  /** %w.toExponential(x) → str — `num.toExponential` [F64]->STRING
   * (ir/validate.ts:218; INC-25 P4, v6 §2.5/§7.5). The KEY carries only
   * the digit-FREE form (`toExponential(d)` is a real JS form the key
   * cannot express — v6 §7.8, not built). Order from the CALLER
   * (builtins-number.cc NumberPrototypeToExponential): NaN -> "NaN"
   * first; then sign extracted and value negated to |x|; ±0 -> "0e+0"
   * UNCONDITIONALLY (matching numfmt.ts's own f64ToStr convention of
   * checking zero before ever decoding bits — the sign is dropped here,
   * -0 is not < 0 so it never sets NEG in the first place); Infinity ->
   * "Infinity"/"-Infinity". Finite nonzero: DoubleToExponentialStringView
   * with f=-1 (DTOA_SHORTEST) is Ryū's own shortest digits, so this
   * calls %w.d2d DIRECTLY (never a second digit algorithm) rather than
   * going through the sdc exact-decimal expansion — d2d's (M, E) pair
   * gives value == M * 10^E with M an EXACT-decimal-digit integer that
   * can need up to 17 significant digits and so must be rendered from
   * the I64 directly (never round-tripped through f64 — a 17-digit
   * integer can exceed 2^53 and would silently lose a digit). The printed
   * exponent (EXPO = E + digitCount(M) - 1) is always small (|EXPO| well
   * under 2^11), so THAT one safely renders via %w.f64ToStr on a
   * converted i32 — only M itself needs the direct-from-I64 digit loop
   * (numfmt.ts's own "dig[k-1..0] <- M's digits" shape, copied here
   * because it is glue around the digit algorithm, not the algorithm). */
  toExponentialHelper(): number {
    if (this.toExponentialFunc !== null) return this.toExponentialFunc;
    const strRef = this.strRef;
    const strType = this.strType;
    const idx = this.mb.declareFunc(this.mb.funcType([F64], [strRef]), "%w.toExponential");
    this.toExponentialFunc = idx;
    const c = new Code();
    const X = 0;
    const NEG = 1, BITS = 2, MANTF = 3, M = 4, E = 5, K = 6, T = 7, N = 8, EXPO = 9, I = 10, EXPMAG = 11;
    const DIGSTR = 12;
    const locals: ValType[] = [I32, I64, I64, I64, I32, I32, I64, I32, I32, I32, I32, strRef];

    c.localGet(X);
    c.localGet(X);
    c.f64Ne();
    c.ifVoid();
    this.pushStrLitInto(c, "NaN");
    c.return_();
    c.end();
    c.localGet(X);
    c.f64Const(0);
    c.f64Eq();
    c.ifVoid();
    this.pushStrLitInto(c, "0e+0");
    c.return_();
    c.end();
    c.localGet(X);
    c.f64Const(0);
    c.f64Lt();
    c.localSet(NEG);
    c.localGet(NEG);
    c.ifVoid();
    c.localGet(X);
    c.f64Neg();
    c.localSet(X);
    c.end();
    c.localGet(X);
    c.f64Const(Infinity);
    c.f64Eq();
    c.ifVoid();
    c.localGet(NEG);
    c.ifResult(strRef);
    this.pushStrLitInto(c, "-Infinity");
    c.else_();
    this.pushStrLitInto(c, "Infinity");
    c.end();
    c.return_();
    c.end();

    // Finite, nonzero, positive here.
    c.call(this.ensureRyuTablesHelper()); // d2d's own precondition — see d2dHelper's note.
    c.localGet(X);
    c.i64ReinterpretF64();
    c.localSet(BITS);
    c.localGet(BITS);
    c.i64Const(0xf_ffff_ffff_ffffn);
    c.i64And();
    c.localSet(MANTF);
    c.localGet(MANTF);
    c.localGet(BITS);
    c.i64Const(52n);
    c.i64ShrU();
    c.i32WrapI64();
    c.call(this.d2dHelper());
    c.localSet(E);
    c.localSet(M);

    // k = decimal digit count of M.
    c.i32Const(1);
    c.localSet(K);
    c.localGet(M);
    c.localSet(T);
    c.block();
    c.loop();
    c.localGet(T);
    c.i64Const(10n);
    c.i64LtU();
    c.brIf(1);
    c.localGet(T);
    c.i64Const(10n);
    c.i64DivU();
    c.localSet(T);
    c.localGet(K);
    c.i32Const(1);
    c.i32Add();
    c.localSet(K);
    c.br(0);
    c.end();
    c.end();
    // decimal_point = E + k; exponent = decimal_point - 1 (CreateExponentialRepresentation's own formula).
    c.localGet(E);
    c.localGet(K);
    c.i32Add();
    c.localSet(N);
    c.localGet(N);
    c.i32Const(1);
    c.i32Sub();
    c.localSet(EXPO);

    // DIGSTR[k-1..0] <- M's digits, ASCII, low to high (numfmt.ts's own shape).
    c.localGet(K);
    c.arrayNewDefault(strType);
    c.localSet(DIGSTR);
    c.localGet(K);
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.i32Eqz();
    c.brIf(1);
    c.localGet(I);
    c.i32Const(1);
    c.i32Sub();
    c.localSet(I);
    c.localGet(DIGSTR);
    c.localGet(I);
    c.i32Const(0x30);
    c.localGet(M);
    c.i64Const(10n);
    c.i64RemU();
    c.i32WrapI64();
    c.i32Add();
    c.arraySet(strType);
    c.localGet(M);
    c.i64Const(10n);
    c.i64DivU();
    c.localSet(M);
    c.br(0);
    c.end();
    c.end();

    // sign
    c.localGet(NEG);
    c.ifResult(strRef);
    this.pushStrLitInto(c, "-");
    c.else_();
    this.pushStrLitInto(c, "");
    c.end();
    // + mantissa: significant_digits == 1 ? DIGSTR : DIGSTR[0:1] + "." + DIGSTR[1:k]
    c.localGet(K);
    c.i32Const(1);
    c.i32Eq();
    c.ifResult(strRef);
    c.localGet(DIGSTR);
    c.f64Const(0);
    c.f64Const(1);
    c.call(this.strs.slice());
    c.else_();
    c.localGet(DIGSTR);
    c.f64Const(0);
    c.f64Const(1);
    c.call(this.strs.slice());
    this.pushStrLitInto(c, ".");
    c.call(this.concatHelper());
    c.localGet(DIGSTR);
    c.f64Const(1);
    c.localGet(K);
    c.f64ConvertI32S();
    c.call(this.strs.slice());
    c.call(this.concatHelper());
    c.end();
    c.call(this.concatHelper());
    // + "e"
    this.pushStrLitInto(c, "e");
    c.call(this.concatHelper());
    // + exponent sign
    c.localGet(EXPO);
    c.i32Const(0);
    c.i32LtS();
    c.ifResult(strRef);
    this.pushStrLitInto(c, "-");
    c.else_();
    this.pushStrLitInto(c, "+");
    c.end();
    c.call(this.concatHelper());
    // + exponent magnitude — always small, safe through f64ToStr.
    c.localGet(EXPO);
    c.i32Const(0);
    c.i32LtS();
    c.ifResult(I32);
    c.i32Const(0);
    c.localGet(EXPO);
    c.i32Sub();
    c.else_();
    c.localGet(EXPO);
    c.end();
    c.localSet(EXPMAG);
    c.localGet(EXPMAG);
    c.f64ConvertI32S();
    c.call(this.f64ToStrHelper());
    c.call(this.concatHelper());

    this.mb.setBody(idx, locals, c.bytes());
    return idx;
  },

  /** `%w.toRadix(x, radix)` → str — `Number.prototype.toString(radix)`
   * for radix != 10 (D4-iii, INC-25 P4): a TRANSCRIPTION of
   * DoubleToRadixStringView (conversions.cc 723ff7b6:1230-1319, def as
   * measured on the vendored bytes — the design's "DoubleToRadixCString"
   * is this routine's pre-rename name). PRECONDITION, enforced by the
   * CALLER (dyn.ts's toString arm): x is finite and nonzero (NaN/
   * Infinity/±0 are the caller's own special cases), radix is an
   * integer in [2, 36] (the caller's own RangeError). Sign, unlike this
   * pass's OTHER formatters, is computed INSIDE this function — matching
   * the vendored routine's own shape exactly, for fidelity to the bytes.
   * delta = half the ULP at |x|; the `delta <= 0` arm is the loop's
   * TERMINATION GUARANTEE (CP1 ack R13, not a subnormal nicety): live for
   * every subnormal AND the whole smallest-normal binade [2^-1022,
   * 2^-1021) — without it, delta stays 0 and `fraction >= delta` is true
   * even at fraction == 0, so the fraction loop never ends. The
   * FPU-flush branch is dead here (wasm has no flush-to-zero mode); only
   * the else arm (delta = the smallest denormal, `5e-324`) is ever live.
   * Round-to-even in the fraction loop can BACK-TRACE through
   * already-written digits (carrying past radix-1 digits) or carry into
   * the integer part — the integer-carry sub-arm is UNCOVERED by any
   * pin (rev-25's 1.87M-pair search could not reach it), not proven
   * unreachable, and is transcribed faithfully anyway (V8 CHECKs there).
   * The integer loop's remainder is `%w.fmod` (CP1 ack R2: `x -
   * trunc(x/r)*r` in f64 is NOT the same operation as C's `Modulo`/
   * `std::fmod` — 21444 of 102544 model rows differed). Buffer sized
   * from `kDoubleToRadixMaxChars` = 2200 (conversions.h 4dd79f7c:86),
   * cursors starting at the middle exactly as the vendored routine's
   * own `buffer.size() / 2`. */
  toRadixHelper(): number {
    if (this.toRadixFunc !== null) return this.toRadixFunc;
    const strRef = this.strRef;
    const strType = this.strType;
    const idx = this.mb.declareFunc(this.mb.funcType([F64, I32], [strRef]), "%w.toRadix");
    this.toRadixFunc = idx;
    const c = new Code();
    const X = 0, RADIX = 1;
    const NEG = 2, INTEGER = 3, FRACTION = 4, DELTA = 5, BUF = 6, ICUR = 7, FCUR = 8;
    const DIGIT = 9, RADIXF = 10, REM = 11, CH = 12, T = 13;
    const locals: ValType[] = [I32, F64, F64, F64, strRef, I32, I32, I32, F64, F64, I32, I32];

    /** Consumes a digit VALUE (0..35) already on the stack, pushes its
     * ASCII char — V8's `chars[digit]` table, as a branch instead of a
     * lookup array (avoids a second interned table for 36 bytes). */
    const digitToChar = (): void => {
      c.localSet(T);
      c.localGet(T);
      c.i32Const(10);
      c.i32LtS();
      c.ifResult(I32);
      c.i32Const(0x30);
      c.localGet(T);
      c.i32Add();
      c.else_();
      c.i32Const(0x61);
      c.localGet(T);
      c.i32Const(10);
      c.i32Sub();
      c.i32Add();
      c.end();
    };

    c.localGet(X);
    c.f64Const(0);
    c.f64Lt();
    c.localSet(NEG);
    c.localGet(NEG);
    c.ifVoid();
    c.localGet(X);
    c.f64Neg();
    c.localSet(X);
    c.end();

    c.localGet(X);
    c.f64Floor();
    c.localSet(INTEGER);
    c.localGet(X);
    c.localGet(INTEGER);
    c.f64Sub();
    c.localSet(FRACTION);

    // delta = 0.5 * (NextDouble(x) - x); x is positive and finite here,
    // so NextDouble is a plain bit-increment.
    c.localGet(X);
    c.i64ReinterpretF64();
    c.i64Const(1n);
    c.i64Add();
    c.f64ReinterpretI64();
    c.localGet(X);
    c.f64Sub();
    c.f64Const(0.5);
    c.f64Mul();
    c.localSet(DELTA);
    c.localGet(DELTA);
    c.f64Const(0);
    c.f64Le();
    c.ifVoid();
    c.f64Const(5e-324); // smallest denormal — the FPU-flush arm is dead in wasm.
    c.localSet(DELTA);
    c.end();

    c.localGet(RADIX);
    c.f64ConvertI32S();
    c.localSet(RADIXF);

    c.i32Const(2200);
    c.arrayNewDefault(strType);
    c.localSet(BUF);
    c.i32Const(1100);
    c.localSet(ICUR);
    c.localGet(ICUR);
    c.localSet(FCUR);

    // Fraction loop.
    c.localGet(FRACTION);
    c.localGet(DELTA);
    c.f64Ge();
    c.ifVoid();
    c.localGet(BUF);
    c.localGet(FCUR);
    c.i32Const(0x2e);
    c.arraySet(strType);
    c.localGet(FCUR);
    c.i32Const(1);
    c.i32Add();
    c.localSet(FCUR);
    c.block(); // OUTER — the do-while's exit target (depth 1 inside DOWHILE)
    c.loop(); // DOWHILE
    c.localGet(FRACTION);
    c.localGet(RADIXF);
    c.f64Mul();
    c.localSet(FRACTION);
    c.localGet(DELTA);
    c.localGet(RADIXF);
    c.f64Mul();
    c.localSet(DELTA);
    c.localGet(FRACTION);
    c.i32TruncF64S();
    c.localSet(DIGIT);
    c.localGet(BUF);
    c.localGet(FCUR);
    c.localGet(DIGIT);
    digitToChar();
    c.arraySet(strType);
    c.localGet(FCUR);
    c.i32Const(1);
    c.i32Add();
    c.localSet(FCUR);
    c.localGet(FRACTION);
    c.localGet(DIGIT);
    c.f64ConvertI32S();
    c.f64Sub();
    c.localSet(FRACTION);
    // round-to-even: fraction>0.5 || (fraction==0.5 && digit odd)
    c.localGet(FRACTION);
    c.f64Const(0.5);
    c.f64Gt();
    c.localGet(FRACTION);
    c.f64Const(0.5);
    c.f64Eq();
    c.localGet(DIGIT);
    c.i32Const(1);
    c.i32And();
    c.i32And();
    c.i32Or();
    c.ifVoid();
    c.localGet(FRACTION);
    c.localGet(DELTA);
    c.f64Add();
    c.f64Const(1);
    c.f64Gt();
    c.ifVoid();
    c.block(); // BACKTRACE — the inner `while (true)`'s break target
    c.loop();
    c.localGet(FCUR);
    c.i32Const(1);
    c.i32Sub();
    c.localSet(FCUR);
    c.localGet(FCUR);
    c.i32Const(1100);
    c.i32Eq();
    c.ifVoid();
    c.localGet(INTEGER);
    c.f64Const(1);
    c.f64Add();
    c.localSet(INTEGER);
    c.br(2); // break BACKTRACE (if=0, loop=1, block=2)
    c.end();
    c.localGet(BUF);
    c.localGet(FCUR);
    c.arrayGetU(strType);
    c.localSet(CH);
    c.localGet(CH);
    c.i32Const(0x39);
    c.i32GtS();
    c.ifResult(I32);
    c.localGet(CH);
    c.i32Const(0x61);
    c.i32Sub();
    c.i32Const(10);
    c.i32Add();
    c.else_();
    c.localGet(CH);
    c.i32Const(0x30);
    c.i32Sub();
    c.end();
    c.localSet(DIGIT);
    c.localGet(DIGIT);
    c.i32Const(1);
    c.i32Add();
    c.localGet(RADIX);
    c.i32LtS();
    c.ifVoid();
    c.localGet(BUF);
    c.localGet(FCUR);
    c.localGet(DIGIT);
    c.i32Const(1);
    c.i32Add();
    digitToChar();
    c.arraySet(strType);
    c.localGet(FCUR);
    c.i32Const(1);
    c.i32Add();
    c.localSet(FCUR);
    c.br(2); // break BACKTRACE (if=0, loop=1, block=2)
    c.end();
    c.br(0); // continue BACKTRACE
    c.end();
    c.end(); // end BACKTRACE loop/block
    c.br(3); // break OUTER do-while entirely (if=0, roundUp-if=1, DOWHILE=2, OUTER=3)
    c.end(); // end "fraction+delta>1" if
    c.end(); // end round-to-even if
    c.localGet(FRACTION);
    c.localGet(DELTA);
    c.f64Ge();
    c.brIf(0); // continue DOWHILE
    c.end(); // end DOWHILE
    c.end(); // end OUTER
    c.end(); // end "fraction>=delta" if

    // Integer part: zero-fill (R5: `integer/radix >= 2^53` is the same
    // test as `Double(integer/radix).Exponent() > 0`), then digits.
    c.block();
    c.loop();
    c.localGet(INTEGER);
    c.localGet(RADIXF);
    c.f64Div();
    c.f64Const(9007199254740992);
    c.f64Lt();
    c.brIf(1);
    c.localGet(INTEGER);
    c.localGet(RADIXF);
    c.f64Div();
    c.localSet(INTEGER);
    c.localGet(ICUR);
    c.i32Const(1);
    c.i32Sub();
    c.localSet(ICUR);
    c.localGet(BUF);
    c.localGet(ICUR);
    c.i32Const(0x30);
    c.arraySet(strType);
    c.br(0);
    c.end();
    c.end();

    c.block();
    c.loop();
    c.localGet(INTEGER);
    c.localGet(RADIXF);
    c.call(this.fmodHelper());
    c.localSet(REM);
    c.localGet(ICUR);
    c.i32Const(1);
    c.i32Sub();
    c.localSet(ICUR);
    c.localGet(BUF);
    c.localGet(ICUR);
    c.localGet(REM);
    c.i32TruncF64S();
    digitToChar();
    c.arraySet(strType);
    c.localGet(INTEGER);
    c.localGet(REM);
    c.f64Sub();
    c.localGet(RADIXF);
    c.f64Div();
    c.localSet(INTEGER);
    c.localGet(INTEGER);
    c.f64Const(0);
    c.f64Gt();
    c.brIf(0);
    c.end();
    c.end();

    c.localGet(NEG);
    c.ifVoid();
    c.localGet(ICUR);
    c.i32Const(1);
    c.i32Sub();
    c.localSet(ICUR);
    c.localGet(BUF);
    c.localGet(ICUR);
    c.i32Const(0x2d);
    c.arraySet(strType);
    c.end();

    c.localGet(BUF);
    c.localGet(ICUR);
    c.f64ConvertI32S();
    c.localGet(FCUR);
    c.f64ConvertI32S();
    c.call(this.strs.slice());
    this.mb.setBody(idx, locals, c.bytes());
    return idx;
  },

  /** %w.inspF64(f64) → str — util.inspect's one number-ism (scr_insp_f64):
   * JS ToString except -0 prints "-0". Console number formatting, both
   * for direct f64 args and through the per-union format helpers. */
  inspF64Helper(): number {
    if (this.inspF64Func !== null) return this.inspF64Func;
    const idx = this.mb.declareFunc(this.mb.funcType([F64], [this.strRef]), "%w.inspF64");
    this.inspF64Func = idx;
    const c = new Code();
    c.localGet(0);
    c.i64ReinterpretF64();
    c.i64Const(BigInt.asIntN(64, 1n << 63n));
    c.i64Eq();
    c.ifResult(this.strRef);
    this.pushStrLitInto(c, "-0");
    c.else_();
    c.localGet(0);
    c.call(this.f64ToStrHelper());
    c.end();
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    f64ToStrHelper: (typeof numberToStringPart)["f64ToStrHelper"];
    d2dHelper: (typeof numberToStringPart)["d2dHelper"];
    ensureRyuTablesHelper: (typeof numberToStringPart)["ensureRyuTablesHelper"];
    toExponentialHelper: (typeof numberToStringPart)["toExponentialHelper"];
    toRadixHelper: (typeof numberToStringPart)["toRadixHelper"];
    inspF64Helper: (typeof numberToStringPart)["inspF64Helper"];
  }
}
