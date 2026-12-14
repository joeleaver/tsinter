/* StrBuilder part: the results built to a new length: repeat, trim
 * (both ends, start, end) and padStart/padEnd.
 *
 * Installed on StrBuilder.prototype by installPart (strings.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import { MAX_STRING_LENGTH } from "../ropesb/layout.js";
import type { StrBuilder } from "../strings.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const strResizePart = {
  /** %w.str.repeat — (s, f64 count) → str. A negative or infinite count
   * throws Node's RangeError ("Invalid count value: <count>"); a result
   * longer than V8's String::kMaxLength (ropesb/layout.ts
   * MAX_STRING_LENGTH) throws "Invalid string length" (GH #93). Both
   * leave the exception pending and answer "": the caller checks. */
  repeat(): number {
    return this.cached("repeat", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef(), F64], [this.strRef()]),
        "%w.str.repeat",
      );
      const c = new Code();
      const S = 0, X = 1, L = 2, N = 3, TOT = 4, K = 5, R = 6, ORIG = 7;
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      c.localGet(X);
      c.localSet(ORIG);
      this.emitToIntInf(c, X);
      const bad = (): void => {
        this.deps.repeatRange(c, ORIG);
        c.i32Const(0);
        c.arrayNewDefault(this.strType);
        c.return_();
      };
      c.localGet(X);
      c.f64Const(0);
      c.f64Lt();
      c.ifVoid();
      bad();
      c.end();
      c.localGet(X);
      c.f64Const(Number.POSITIVE_INFINITY);
      c.f64Eq();
      c.ifVoid();
      bad();
      c.end();
      // count 0 or the empty receiver → "" (BEFORE the size cap: a huge
      // finite count over "" is legal JS and returns "").
      c.localGet(X);
      c.f64Const(0);
      c.f64Eq();
      c.ifVoid();
      c.i32Const(0);
      c.arrayNewDefault(this.strType);
      c.return_();
      c.end();
      c.localGet(L);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.arrayNewDefault(this.strType);
      c.return_();
      c.end();
      c.localGet(X);
      c.localGet(L);
      c.f64ConvertI32S();
      c.f64Mul();
      c.f64Const(MAX_STRING_LENGTH);
      c.f64Gt();
      c.ifVoid();
      this.deps.repeatTooLong(c);
      c.i32Const(0);
      c.arrayNewDefault(this.strType);
      c.return_();
      c.end();
      c.localGet(X);
      c.i32TruncF64S();
      c.localSet(N);
      c.localGet(N);
      c.localGet(L);
      c.i32Mul();
      c.localSet(TOT);
      c.localGet(TOT);
      c.arrayNewDefault(this.strType);
      c.localSet(R);
      c.i32Const(0);
      c.localSet(K);
      c.block();
      c.loop();
      c.localGet(K);
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      c.localGet(R);
      c.localGet(K);
      c.localGet(L);
      c.i32Mul();
      c.localGet(S);
      c.i32Const(0);
      c.localGet(L);
      c.arrayCopy(this.strType, this.strType);
      c.localGet(K);
      c.i32Const(1);
      c.i32Add();
      c.localSet(K);
      c.br(0);
      c.end();
      c.end();
      c.localGet(R);
      this.mb.setBody(idx, [I32, I32, I32, I32, this.strRef(), F64], c.bytes());
      return idx;
    });
  },

  /** %w.str.trim:<mode> — (s) → str: the ECMA whitespace scans, one-sided
   * for the trimStart/trimEnd halves. Always a fresh copy. */
  trim(mode: "both" | "start" | "end"): number {
    return this.cached(`trim:${mode}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef()], [this.strRef()]),
        `%w.str.trim:${mode}`,
      );
      const c = new Code();
      const S = 0, L = 1, B = 2, E = 3, R = 4;
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      c.i32Const(0);
      c.localSet(B);
      c.localGet(L);
      c.localSet(E);
      if (mode !== "end") {
        c.block();
        c.loop();
        c.localGet(B);
        c.localGet(E);
        c.i32GeS();
        c.brIf(1);
        c.localGet(S);
        c.localGet(B);
        c.arrayGetU(this.strType);
        c.call(this.isWs());
        c.i32Eqz();
        c.brIf(1);
        c.localGet(B);
        c.i32Const(1);
        c.i32Add();
        c.localSet(B);
        c.br(0);
        c.end();
        c.end();
      }
      if (mode !== "start") {
        c.block();
        c.loop();
        c.localGet(E);
        c.localGet(B);
        c.i32LeS();
        c.brIf(1);
        c.localGet(S);
        c.localGet(E);
        c.i32Const(1);
        c.i32Sub();
        c.arrayGetU(this.strType);
        c.call(this.isWs());
        c.i32Eqz();
        c.brIf(1);
        c.localGet(E);
        c.i32Const(1);
        c.i32Sub();
        c.localSet(E);
        c.br(0);
        c.end();
        c.end();
      }
      c.localGet(E);
      c.localGet(B);
      c.i32Sub();
      c.localSet(E); // count
      this.emitCopySpan(c, S, B, E, R);
      this.mb.setBody(idx, [I32, I32, I32, this.strRef()], c.bytes());
      return idx;
    });
  },

  /** %w.str.pad — (s, f64 target, fill, i32 atStart) → str: StringPad,
   * target in UTF-16 units. At-or-below-target and empty-fill answer the
   * RECEIVER (identity — unobservable for primitives); the truncated
   * final fill keeps its first rem units EXACTLY (a split astral pair
   * keeps the lone high half, JS's answer — no U+FFFD here). Targets
   * past MAX_STRING_LENGTH trap (the repeat() policy, S008). */
  pad(): number {
    return this.cached("pad", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef(), F64, this.strRef(), I32], [this.strRef()]),
        "%w.str.pad",
      );
      const c = new Code();
      const S = 0, X = 1, FILL = 2, AT = 3, L = 4, FL = 5, T = 6, PAD = 7, REPS = 8, REM = 9, K = 10, R = 11, OFF = 12;
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      c.localGet(FILL);
      c.arrayLen();
      c.localSet(FL);
      this.emitToIntInf(c, X);
      // !(target > len) → identity (NaN → 0 rode ToIntegerOrInfinity).
      c.localGet(X);
      c.localGet(L);
      c.f64ConvertI32S();
      c.f64Gt();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(S);
      c.return_();
      c.end();
      c.localGet(FL);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(S);
      c.return_();
      c.end();
      c.localGet(X);
      c.f64Const(MAX_STRING_LENGTH);
      c.f64Gt();
      c.ifVoid();
      c.unreachable(); // past V8's String::kMaxLength — RangeError's trap (S008)
      c.end();
      c.localGet(X);
      c.i32TruncF64S();
      c.localSet(T);
      c.localGet(T);
      c.localGet(L);
      c.i32Sub();
      c.localSet(PAD);
      c.localGet(PAD);
      c.localGet(FL);
      c.i32DivS();
      c.localSet(REPS);
      c.localGet(PAD);
      c.localGet(FL);
      c.i32RemS();
      c.localSet(REM);
      c.localGet(T);
      c.arrayNewDefault(this.strType);
      c.localSet(R);
      // The filler's start: 0 padding the front, len padding the back.
      c.localGet(AT);
      c.ifResult(I32);
      c.i32Const(0);
      c.else_();
      c.localGet(L);
      c.end();
      c.localSet(OFF);
      c.i32Const(0);
      c.localSet(K);
      c.block();
      c.loop();
      c.localGet(K);
      c.localGet(REPS);
      c.i32GeS();
      c.brIf(1);
      c.localGet(R);
      c.localGet(OFF);
      c.localGet(K);
      c.localGet(FL);
      c.i32Mul();
      c.i32Add();
      c.localGet(FILL);
      c.i32Const(0);
      c.localGet(FL);
      c.arrayCopy(this.strType, this.strType);
      c.localGet(K);
      c.i32Const(1);
      c.i32Add();
      c.localSet(K);
      c.br(0);
      c.end();
      c.end();
      c.localGet(R);
      c.localGet(OFF);
      c.localGet(REPS);
      c.localGet(FL);
      c.i32Mul();
      c.i32Add();
      c.localGet(FILL);
      c.i32Const(0);
      c.localGet(REM);
      c.arrayCopy(this.strType, this.strType);
      // The receiver lands after front padding, or at 0 padding the back.
      c.localGet(R);
      c.localGet(AT);
      c.ifResult(I32);
      c.localGet(PAD);
      c.else_();
      c.i32Const(0);
      c.end();
      c.localGet(S);
      c.i32Const(0);
      c.localGet(L);
      c.arrayCopy(this.strType, this.strType);
      c.localGet(R);
      this.mb.setBody(
        idx,
        [I32, I32, I32, I32, I32, I32, I32, this.strRef(), I32],
        c.bytes(),
      );
      return idx;
    });
  },
} satisfies ThisType<StrBuilder> & PartMethods;

declare module "../strings.js" {
  interface StrBuilder {
    repeat: (typeof strResizePart)["repeat"];
    trim: (typeof strResizePart)["trim"];
    pad: (typeof strResizePart)["pad"];
  }
}
