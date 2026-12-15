/* Assembler part: the scalar runtime, the en-US number format
 * (`intl.numFormatEnUs`), and its append-one-unit helper.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { Code } from "../../code.js";
import { F64, I32, I64, type ValType } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const intlNumberFormatPart = {
  /** `out[idx] = <pushValue()>; idx++` — the shared "append one code
   * unit, computed or literal" shape `%w.intlNumFormatEnUs` uses
   * throughout its own assembly (this file's local convention; date.ts's
   * `writeChar`/`writeFixedDigits` are the same shape, scoped there). */
  emitArrPush(c: Code, strType: number, arrLocal: number, idxLocal: number, pushValue: () => void): void {
    c.localGet(arrLocal);
    c.localGet(idxLocal);
    pushValue();
    c.arraySet(strType);
    c.localGet(idxLocal);
    c.i32Const(1);
    c.i32Add();
    c.localSet(idxLocal);
  },

  /** `%w.intlNumFormatEnUs(x) -> str` — `intl.numFormatEnUs`
   * (validate.ts's `[F64]->STRING`, INC-25 P6 D-4; the deleted C
   * runtime's en-US formatter + its decimal increment + its shortest-
   * digits helper, this file's own CP1 §(h)). NEVER
   * throws. Shortest digits via `%w.d2d` UNCONDITIONALLY (toExponential's
   * own precedent — never the small-int fast path), half-up rounding at
   * decimal position `n+3` with carry, ±0/NaN/±∞ special-cased first
   * (U+221E, ONE UTF-16 unit — S002 storage, not UTF-8 bytes). The
   * EXACTNESS ARGUMENT (labelled as an argument, not a measurement): the
   * shortest digits are Ryu's = V8's (S001's fuzz gate certifies
   * `%w.f64ToStr` == Node's Number->String; d2d is its digit core),
   * chained through ICU's DecimalQuantity, which itself takes
   * double-conversion's shortest digits as ITS input. The MEASUREMENT
   * (this pass's own CP1 impl-p6/node-table-4-intl.txt, 3,828 samples, 0
   * mismatches, 0 refutations against toFixed(3); rev-25's independently
   * corroborating 200,069-row sweep against the verbatim C, 0
   * disagreements, 4,197 shortest-vs-exact discriminator rows all siding
   * with the shortest string) is the SEPARATE, labelled-as-such evidence
   * — PIN THE ICU VERSION (78.3, `process.versions.icu` this session) in
   * the pin file's own comment, S068's precedent: reproducing the C's
   * algorithm discharges the algorithm, not ICU's contract, because the
   * C was itself verified against the SAME Node/ICU pair. */
  intlNumFormatEnUsHelper(): number {
    if (this.intlNumFormatEnUsFunc !== null) return this.intlNumFormatEnUsFunc;
    const strRef = this.strRef;
    const strType = this.strType;
    const idx = this.mb.declareFunc(this.mb.funcType([F64], [strRef]), "%w.intlNumFormatEnUs");
    this.intlNumFormatEnUsFunc = idx;
    const c = new Code();
        const X = 0;
        const NEG = 1, BITS = 2, MANTF = 3, M = 4, E = 5, K = 6, T = 7, N = 8, DIGSTR = 9, I = 10, KEEP = 11, UP = 12, CH = 13, OVERFLOWED = 14, FRAC = 15, FLEN = 16, IDXV = 17, OUT = 18, O = 19, RES = 20;
        const A = 21; // f64
        const locals: ValType[] = [
            I32, I64, I64, I64, I32, I32, I64, I32, strRef, I32, I32, I32, I32, I32, strRef, I32, I32, strRef, I32, strRef, F64,
        ];
        // NaN.
        c.localGet(X);
        c.localGet(X);
        c.f64Ne();
        c.ifVoid();
        this.pushStrLitInto(c, "NaN");
        c.return_();
        c.end();
        // sign bit, BEFORE the zero check (the C runtime's order: signbit(x)
        // then the x==0 arm read it — -0 must print "-0", so this cannot
        // reuse toExponential's own zero-drops-the-sign convention).
        c.localGet(X);
        c.i64ReinterpretF64();
        c.i64Const(0n);
        c.i64LtS();
        c.localSet(NEG);
        // ±Infinity.
        c.localGet(X);
        c.f64Const(Infinity);
        c.f64Eq();
        c.ifVoid();
        this.pushStrLitInto(c, "∞");
        c.return_();
        c.end();
        c.localGet(X);
        c.f64Const(-Infinity);
        c.f64Eq();
        c.ifVoid();
        this.pushStrLitInto(c, "-∞");
        c.return_();
        c.end();
        // ±0.
        c.localGet(X);
        c.f64Const(0);
        c.f64Eq();
        c.ifVoid();
        c.localGet(NEG);
        c.ifResult(strRef);
        this.pushStrLitInto(c, "-0");
        c.else_();
        this.pushStrLitInto(c, "0");
        c.end();
        c.return_();
        c.end();
        // a = |x|.
        c.localGet(NEG);
        c.ifResult(F64);
        c.localGet(X);
        c.f64Neg();
        c.else_();
        c.localGet(X);
        c.end();
        c.localSet(A);
        // shortest digits, UNCONDITIONALLY via d2d (toExponential's own
        // precedent — never the small-int fast path).
        c.call(this.ensureRyuTablesHelper());
        c.localGet(A);
        c.i64ReinterpretF64();
        c.localSet(BITS);
        c.localGet(BITS);
        c.i64Const(0xfffffffffffffn);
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
        // n = e + k (value = 0.digits * 10^n).
        c.localGet(E);
        c.localGet(K);
        c.i32Add();
        c.localSet(N);
        // DIGSTR[k-1..0] <- M's digits, low to high (numfmt.ts's own shape,
        // toExponential's own precedent — M is consumed here, K/E/N above
        // already came from the untouched copy T).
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
        // round half-up at decimal position n+3 (the first DROPPED digit).
        c.localGet(N);
        c.i32Const(3);
        c.i32Add();
        c.localSet(KEEP);
        c.localGet(KEEP);
        c.localGet(K);
        c.i32LtS();
        c.ifVoid();
        {
            c.localGet(KEEP);
            c.i32Const(0);
            c.i32GeS();
            c.ifResult(I32);
            c.localGet(DIGSTR);
            c.localGet(KEEP);
            c.arrayGetU(strType);
            c.i32Const(0x35);
            c.i32GeS();
            c.else_();
            c.i32Const(0);
            c.end();
            c.localSet(UP);
            c.localGet(KEEP);
            c.i32Const(0);
            c.i32LtS();
            c.ifResult(I32);
            c.i32Const(0);
            c.else_();
            c.localGet(KEEP);
            c.end();
            c.localSet(K);
            c.localGet(UP);
            c.ifVoid();
            {
                // scr_dec_inc(DIGSTR, K): increment the LAST kept digit, with
                // carry propagating left; an all-nines run overflows to "1"
                // with K reset to 1 and n bumped (the carry folding into scale).
                c.i32Const(1);
                c.localSet(OVERFLOWED);
                c.localGet(K);
                c.i32Const(1);
                c.i32Sub();
                c.localSet(I);
                c.block();
                c.loop();
                c.localGet(I);
                c.i32Const(0);
                c.i32LtS();
                c.brIf(1);
                c.localGet(DIGSTR);
                c.localGet(I);
                c.arrayGetU(strType);
                c.localSet(CH);
                c.localGet(CH);
                c.i32Const(0x39);
                c.i32Ne();
                c.ifVoid();
                c.localGet(DIGSTR);
                c.localGet(I);
                c.localGet(CH);
                c.i32Const(1);
                c.i32Add();
                c.arraySet(strType);
                c.i32Const(0);
                c.localSet(OVERFLOWED);
                c.br(2);
                c.end();
                c.localGet(DIGSTR);
                c.localGet(I);
                c.i32Const(0x30);
                c.arraySet(strType);
                c.localGet(I);
                c.i32Const(1);
                c.i32Sub();
                c.localSet(I);
                c.br(0);
                c.end();
                c.end();
                c.localGet(OVERFLOWED);
                c.ifVoid();
                c.localGet(DIGSTR);
                c.i32Const(0);
                c.i32Const(0x31);
                c.arraySet(strType);
                c.i32Const(1);
                c.localSet(K);
                c.localGet(N);
                c.i32Const(1);
                c.i32Add();
                c.localSet(N);
                c.end();
            }
            c.else_();
            {
                c.localGet(K);
                c.i32Eqz();
                c.ifVoid();
                c.localGet(NEG);
                c.ifResult(strRef);
                this.pushStrLitInto(c, "-0");
                c.else_();
                this.pushStrLitInto(c, "0");
                c.end();
                c.return_();
                c.end();
            }
            c.end();
        }
        c.end();
        // fraction digits: positions n..n+2 (index n+p-1 for p=1,2,3),
        // '0' outside [0,k); trim trailing zeros.
        c.i32Const(3);
        c.arrayNewDefault(strType);
        c.localSet(FRAC);
        c.i32Const(0);
        c.localSet(FLEN);
        for (let p = 1; p <= 3; p++) {
            c.localGet(N);
            c.i32Const(p - 1);
            c.i32Add();
            c.localSet(IDXV);
            this.emitArrPush(c, strType, FRAC, FLEN, () => {
                c.localGet(IDXV);
                c.i32Const(0);
                c.i32GeS();
                c.localGet(IDXV);
                c.localGet(K);
                c.i32LtS();
                c.i32And();
                c.ifResult(I32);
                c.localGet(DIGSTR);
                c.localGet(IDXV);
                c.arrayGetU(strType);
                c.else_();
                c.i32Const(0x30);
                c.end();
            });
        }
        c.block();
        c.loop();
        c.localGet(FLEN);
        c.i32Const(0);
        c.i32GtS();
        c.ifResult(I32);
        c.localGet(FRAC);
        c.localGet(FLEN);
        c.i32Const(1);
        c.i32Sub();
        c.arrayGetU(strType);
        c.i32Const(0x30);
        c.i32Eq();
        c.else_();
        c.i32Const(0);
        c.end();
        c.i32Eqz();
        c.brIf(1);
        c.localGet(FLEN);
        c.i32Const(1);
        c.i32Sub();
        c.localSet(FLEN);
        c.br(0);
        c.end();
        c.end();
        // assemble: sign, integer digits (zero-padded past k, comma every
        // three), then the trimmed fraction. 512 covers the 309-digit
        // DBL_MAX row plus its ~103 commas, sign and decimal point
        // (the deleted C runtime's own `out[512]` bound).
        c.i32Const(512);
        c.arrayNewDefault(strType);
        c.localSet(OUT);
        c.i32Const(0);
        c.localSet(O);
        c.localGet(NEG);
        c.ifVoid();
        this.emitArrPush(c, strType, OUT, O, () => c.i32Const(0x2d));
        c.end();
        c.localGet(N);
        c.i32Const(0);
        c.i32LeS();
        c.ifVoid();
        this.emitArrPush(c, strType, OUT, O, () => c.i32Const(0x30));
        c.else_();
        {
            c.i32Const(0);
            c.localSet(I);
            c.block();
            c.loop();
            c.localGet(I);
            c.localGet(N);
            c.i32GeS();
            c.brIf(1);
            c.localGet(I);
            c.i32Const(0);
            c.i32GtS();
            c.ifVoid();
            c.localGet(N);
            c.localGet(I);
            c.i32Sub();
            c.i32Const(3);
            c.i32RemS();
            c.i32Eqz();
            c.ifVoid();
            this.emitArrPush(c, strType, OUT, O, () => c.i32Const(0x2c));
            c.end();
            c.end();
            this.emitArrPush(c, strType, OUT, O, () => {
                c.localGet(I);
                c.localGet(K);
                c.i32LtS();
                c.ifResult(I32);
                c.localGet(DIGSTR);
                c.localGet(I);
                c.arrayGetU(strType);
                c.else_();
                c.i32Const(0x30);
                c.end();
            });
            c.localGet(I);
            c.i32Const(1);
            c.i32Add();
            c.localSet(I);
            c.br(0);
            c.end();
            c.end();
        }
        c.end();
        c.localGet(FLEN);
        c.i32Const(0);
        c.i32GtS();
        c.ifVoid();
        this.emitArrPush(c, strType, OUT, O, () => c.i32Const(0x2e));
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(FLEN);
        c.i32GeS();
        c.brIf(1);
        this.emitArrPush(c, strType, OUT, O, () => {
            c.localGet(FRAC);
            c.localGet(I);
            c.arrayGetU(strType);
        });
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.end();
        // trim to the exact length O.
        c.localGet(O);
        c.arrayNewDefault(strType);
        c.localSet(RES);
        c.localGet(RES);
        c.i32Const(0);
        c.localGet(OUT);
        c.i32Const(0);
        c.localGet(O);
        c.arrayCopy(strType, strType);
        c.localGet(RES);
        this.mb.setBody(idx, locals, c.bytes());
        return idx;
    },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitArrPush: (typeof intlNumberFormatPart)["emitArrPush"];
    intlNumFormatEnUsHelper: (typeof intlNumberFormatPart)["intlNumFormatEnUsHelper"];
  }
}
