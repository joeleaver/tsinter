/* JsonBuilder part: the Simple Decimal Conversion's rounding: the
 * round-up decision, the rounded integer part, ASSIGN from a double
 * (sdcAssignF64) and the carry-propagating round in the buffer.
 *
 * Installed on JsonBuilder.prototype by installPart (json.ts). */
import { Code } from "../code.js";
import { F64, I32, I64 } from "../module.js";
import type { JsonBuilder } from "../json.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const jbSdcRoundPart = {
  /** Round-up decision at digit position `n`, under a RUNTIME mode
   * (INC-25 P4, CP1 §2 / CACHED hazard, v6 §2.5/§11.2): mode 0 is
   * round-half-EVEN with the sticky consultation — json.ts's original,
   * unchanged rule, the one JSON.parse needs (sdcRoundedInt's own call
   * passes 0, below); mode 1 is round-half-UP ON THE MAGNITUDE — ties
   * AWAY FROM ZERO, ECMA-262's "pick the larger n" — the rule M-20
   * measured the formatters need (100312 rows, 0 mismatches at mode 1;
   * 31 mismatches at mode 0). The digit there decides UNLESS it is an
   * EXACT tie (digit == 5 and nothing stored after it): a sticky bit from
   * digits shifted out past the buffer means the true value is strictly
   * above the tie regardless of mode (round up, unconditionally); a
   * genuine exact tie is where the two modes diverge — mode 0 goes to
   * the even neighbour, mode 1 always rounds up. THREADED, NEVER a
   * second registration: this is still the ONE `cached("sdcRoundUp", ...)`
   * builder (json.ts's own hazard, §11.2 CACHED — a same-named second
   * builder with a different signature would silently return the FIRST
   * function index), now `[I32, I32] -> [I32]`. */
  sdcRoundUp(): number {
    return this.cached("sdcRoundUp", [I32, I32], [I32], (idx) => {
      const ND = this.i32Global("nd");
      const c = new Code();
      const MODE = 1;
      c.localGet(0);
      c.i32Const(0);
      c.i32LtS();
      c.localGet(0);
      c.globalGet(ND);
      c.i32GeS();
      c.i32Or();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      this.pushDigit(c, (x) => x.localGet(0));
      c.i32Const(5);
      c.i32Eq();
      c.localGet(0);
      c.i32Const(1);
      c.i32Add();
      c.globalGet(ND);
      c.i32Eq();
      c.i32And();
      c.ifVoid();
      c.globalGet(this.i32Global("trunc"));
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      // GENUINE exact tie (trunc == 0): the two modes diverge HERE, and
      // only here.
      c.localGet(MODE);
      c.i32Const(1);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(1); // mode 1: ties away from zero, always round up
      c.return_();
      c.end();
      // mode 0: `n > 0 && d[n-1] is odd`, GUARDED. The reference spells
      // this with a short-circuiting &&; i32.and evaluates both sides, so
      // the literal transcription reads d[-1] at n == 0. That is
      // reachable on real input — exactly 2^-1075, the midpoint between
      // zero and the smallest subnormal, arrives here with n == 0 — and
      // the read is an UNCATCHABLE abort at the one place a program hands
      // us untrusted bytes. Fourth instance of this class in this file;
      // see pushCurOr0.
      c.localGet(0);
      c.i32Const(0);
      c.i32GtS();
      c.ifResult(I32);
      this.pushDigit(c, (x) => {
        x.localGet(0);
        x.i32Const(1);
        x.i32Sub();
      });
      c.i32Const(1);
      c.i32And();
      c.else_();
      c.i32Const(0); // no preceding digit: zero is even, so round down
      c.end();
      c.return_();
      c.end();
      this.pushDigit(c, (x) => x.localGet(0));
      c.i32Const(5);
      c.i32GeS();
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** The integer part as a u64, rounded per sdcRoundUp. */
  sdcRoundedInt(): number {
    return this.cached("sdcRoundedInt", [], [I64], (idx) => {
      const ND = this.i32Global("nd");
      const DP = this.i32Global("dp");
      const c = new Code();
      const I = 0;
      const N = 1; // i64
      c.globalGet(DP);
      c.i32Const(20);
      c.i32GtS();
      c.ifVoid();
      c.i64Const(-1n); // 0xFFFF_FFFF_FFFF_FFFF
      c.return_();
      c.end();
      c.i64Const(0n);
      c.localSet(N);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.globalGet(DP);
      c.i32GeS();
      c.localGet(I);
      c.globalGet(ND);
      c.i32GeS();
      c.i32Or();
      c.brIf(1);
      c.localGet(N);
      c.i64Const(10n);
      c.i64Mul();
      this.pushDigit(c, (x) => x.localGet(I));
      c.i64ExtendI32U();
      c.i64Add();
      c.localSet(N);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.block();
      c.loop();
      c.localGet(I);
      c.globalGet(DP);
      c.i32GeS();
      c.brIf(1);
      c.localGet(N);
      c.i64Const(10n);
      c.i64Mul();
      c.localSet(N);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(N);
      c.globalGet(DP);
      c.i32Const(0); // mode 0: JSON.parse's own rule, half-even + sticky — UNCHANGED
      c.call(this.sdcRoundUp());
      c.i64ExtendI32U();
      c.i64Add();
      this.mb.setBody(idx, [I32, I64], c.bytes());
    });
  },

  /** `%w.json.sdcAssignF64(x)` — the ASSIGN operation (INC-25 P4, CP1 §2 /
   * v6 §2.5): the formatters' own writer, decomposing an already-decoded
   * f64 mantissa into the exact decimal buffer, where `sdcInit` only ever
   * decomposes a decimal STRING (a different operation entirely — this is
   * NOT a second registration of that name, `cached()`'s NAME hazard
   * discharged by a genuinely new name). PRECONDITION, enforced by every
   * caller, not by this function: `x` is POSITIVE, FINITE and NONZERO —
   * NaN/Infinity/±0/sign are the CALLER's job (mirroring numfmt.ts's own
   * f64ToStr convention of checking those before ever decoding bits).
   * Sets nd = dp = the mantissa's own decimal digit count (<=16), trunc =
   * 0, neg = 0 UNCONDITIONALLY (the formatter's sign comes from `x < 0`
   * alone, never from this buffer's `neg`), then `sdcShift(exp2)` — the
   * ALREADY-EXISTING general binary shift — applies the binary exponent
   * exactly. The result is the double's EXACT decimal expansion: at most
   * 767 significant digits (json.ts's own governing bound, CP1 ack R4),
   * so `trunc` can never be set by a formatter input through this path —
   * asserted by a pin reading the two 767/751/309-digit witnesses. */
  sdcAssignF64(): number {
    return this.cached("sdcAssignF64", [F64], [], (idx) => {
      const ND = this.i32Global("nd");
      const DP = this.i32Global("dp");
      const c = new Code();
      const X = 0;
      const BITS = 1, MANTF = 2, EXPF = 3, M = 4, K = 5, T = 6, EXP2 = 7, I = 8;
      c.i32Const(0);
      c.globalSet(this.i32Global("trunc"));
      c.i32Const(0);
      c.globalSet(this.i32Global("neg"));

      c.localGet(X);
      c.i64ReinterpretF64();
      c.localSet(BITS);
      c.localGet(BITS);
      c.i64Const(0xf_ffff_ffff_ffffn);
      c.i64And();
      c.localSet(MANTF);
      c.localGet(BITS);
      c.i64Const(52n);
      c.i64ShrU();
      c.i32WrapI64();
      c.localSet(EXPF);

      // M = subnormal ? mantissaField : mantissaField | 2^52; exp2 =
      // subnormal ? -1074 : expField - 1075 (standard IEEE754 double
      // decomposition, the SAME formula numfmt.ts's own d2d_small_int
      // fast path uses — E2S there, exp2 here).
      c.localGet(EXPF);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(MANTF);
      c.localSet(M);
      c.i32Const(-1074);
      c.localSet(EXP2);
      c.else_();
      c.localGet(MANTF);
      c.i64Const(1n << 52n);
      c.i64Or();
      c.localSet(M);
      c.localGet(EXPF);
      c.i32Const(1075);
      c.i32Sub();
      c.localSet(EXP2);
      c.end();

      // k = decimal digit count of M (M is a positive integer < 2^53,
      // so k <= 16, well within the buffer).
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

      c.localGet(K);
      c.globalSet(ND);
      c.localGet(K);
      c.globalSet(DP); // M is an integer: the point sits after all its digits.

      // buffer[k-1..0] <- M's digits, RAW VALUES (0-9, this buffer's own
      // convention — NOT ASCII, unlike numfmt.ts's ASCII gDig).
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
      this.setDigit(c, (x) => x.localGet(I), (x) => {
        x.localGet(M);
        x.i64Const(10n);
        x.i64RemU();
        x.i32WrapI64();
      });
      c.localGet(M);
      c.i64Const(10n);
      c.i64DivU();
      c.localSet(M);
      c.br(0);
      c.end();
      c.end();

      c.localGet(EXP2);
      c.call(this.sdcShift());
      this.mb.setBody(idx, [I64, I64, I32, I64, I32, I64, I32, I32], c.bytes());
    });
  },

  /** `%w.json.sdcRoundInBuffer(position, mode)` — the CARRY-PROPAGATING
   * in-buffer round (INC-25 P4, CP1 §2 / v6 §2.5): the genuinely absent
   * operation `sdcRoundedInt` did NOT need, because it rounds into an
   * external u64 accumulator rather than the buffer itself. A toFixed
   * result can run to ~121 digits, past any accumulator, so the round
   * must happen IN the buffer, propagating a carry through the digit
   * array (Go decimal.go's `RoundUp(nd)` shape). `sdcRoundUp(position,
   * mode)` ALREADY answers "round up or not" correctly for every
   * position, including position < 0 (PROVABLY always round-down there:
   * position = dp+f < 0 implies dp < -f <= 0, so |x| < 10^dp <=
   * 10^(-f-1) < 0.5 * 10^-f, strictly below the tie at the kept
   * precision) and position >= nd (nothing stored past nd, reads as a
   * conceptual 0, never a tie) — sdcRoundUp's own early guard returns 0
   * for both, so this function never special-cases those itself.
   * ROUND DOWN: truncate `nd` to `position` (clamped into [0, nd], since
   * `position` can be negative) and `sdcTrim()` (truncating mid-buffer
   * can expose a NEW trailing zero the original sdcTrim pass never saw).
   * ROUND UP: walk LEFTWARD from `position - 1`; the first digit < 9
   * increments in place and truncates `nd` there; if EVERY digit down to
   * 0 is 9, they collapse to a single '1' with `dp` incremented (999.995
   * -> the buffer becomes "1" with dp bumped, matching "1000.00"'s own
   * shape once placed). */
  sdcRoundInBuffer(): number {
    return this.cached("sdcRoundInBuffer", [I32, I32], [], (idx) => {
      const ND = this.i32Global("nd");
      const DP = this.i32Global("dp");
      const c = new Code();
      const POS = 0, MODE = 1, DECIDE = 2, KEEPPOS = 3, I = 4, D = 5, FOUND = 6;
      c.localGet(POS);
      c.localGet(MODE);
      c.call(this.sdcRoundUp());
      c.localSet(DECIDE);

      c.localGet(DECIDE);
      c.ifVoid();
      // ROUND UP.
      c.i32Const(0);
      c.localSet(FOUND);
      c.localGet(POS);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.i32Const(0);
      c.i32LtS();
      c.localGet(FOUND);
      c.i32Or();
      c.brIf(1);
      this.pushDigit(c, (x) => x.localGet(I));
      c.localSet(D);
      c.localGet(D);
      c.i32Const(9);
      c.i32Ne();
      c.ifVoid();
      this.setDigit(c, (x) => x.localGet(I), (x) => {
        x.localGet(D);
        x.i32Const(1);
        x.i32Add();
      });
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.globalSet(ND);
      c.i32Const(1);
      c.localSet(FOUND);
      c.else_();
      c.localGet(I);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I);
      c.end();
      c.br(0);
      c.end();
      c.end();
      c.localGet(FOUND);
      c.i32Eqz();
      c.ifVoid();
      // All nines collapsed.
      this.setDigit(c, (x) => x.i32Const(0), (x) => x.i32Const(1));
      c.i32Const(1);
      c.globalSet(ND);
      c.globalGet(DP);
      c.i32Const(1);
      c.i32Add();
      c.globalSet(DP);
      c.end();
      c.else_();
      // ROUND DOWN: clamp position into [0, nd] (POS can be negative or
      // past nd; a value stored outside that range would make ND
      // negative or grow it, both wrong) and truncate.
      c.localGet(POS);
      c.i32Const(0);
      c.i32GtS();
      c.ifResult(I32);
      c.localGet(POS);
      c.else_();
      c.i32Const(0);
      c.end();
      c.localSet(KEEPPOS);
      c.localGet(KEEPPOS);
      c.globalGet(ND);
      c.i32LtS();
      c.ifVoid();
      c.localGet(KEEPPOS);
      c.globalSet(ND);
      c.end();
      c.call(this.sdcTrim());
      c.end();
      this.mb.setBody(idx, [I32, I32, I32, I32, I32], c.bytes());
    });
  },
} satisfies ThisType<JsonBuilder> & PartMethods;

declare module "../json.js" {
  interface JsonBuilder {
    sdcRoundUp: (typeof jbSdcRoundPart)["sdcRoundUp"];
    sdcRoundedInt: (typeof jbSdcRoundPart)["sdcRoundedInt"];
    sdcAssignF64: (typeof jbSdcRoundPart)["sdcAssignF64"];
    sdcRoundInBuffer: (typeof jbSdcRoundPart)["sdcRoundInBuffer"];
  }
}
