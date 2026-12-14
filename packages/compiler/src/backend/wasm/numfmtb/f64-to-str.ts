/* numfmt part: %w.f64ToStr, ECMA-262 Number::toString placement. */
import { UNDEF_F64_BITS } from "../undef.js";
import { Code } from "../code.js";
import { I32, I64, type ValType } from "../module.js";
import type { NumfmtCtx } from "./ctx.js";

/** A literal's UTF-16LE code units, for interning as passive data. */
function litUnits(s: string): Uint8Array {
  const units = new Uint8Array(s.length * 2);
  for (let i = 0; i < s.length; i++) {
    const u = s.charCodeAt(i);
    units[i * 2] = u & 0xff;
    units[i * 2 + 1] = u >> 8;
  }
  return units;
}

/** ── %w.f64ToStr(x) → (ref null str) ─────────────────────────────────
 * ECMA-262 Number::toString placement over the Ryū digits, exactly
 * as the deleted C runtime's f64-to-string did.
 *
 * Emits the body of the already-declared `fns.f64ToStr`, calling
 * `fns.ensureTables` first and `fns.d2d` for the digits. */
export function emitF64ToStr(
  cx: NumfmtCtx,
  fns: { readonly f64ToStr: number; readonly ensureTables: number; readonly d2d: number },
): void {
  const { mb, strType, strRef, gDig, gOut } = cx;
  const { f64ToStr, ensureTables, d2d } = fns;
  const c = new Code();
  const X = 0; // f64 param (mutated to |x|)
  const BITS = 1; // i64
  const M = 2; // i64 (digits mantissa)
  const E = 3; // i32 (decimal exponent)
  const NEG = 4; // i32
  const SMALL = 5; // i32
  const E2S = 6; // i32
  const K = 7; // i32
  const N = 8; // i32
  const IDX = 9; // i32
  const I = 10; // i32
  const T = 11; // i64
  const EXPO = 12; // i32 (printed exponent)
  const RES = 13; // strRef
  const locals: ValType[] = [I64, I64, I32, I32, I32, I32, I32, I32, I32, I32, I64, I32, strRef];

  const lit = (s: string): void => {
    const off = mb.internData(litUnits(s));
    c.i32Const(off);
    c.i32Const(s.length);
    c.arrayNewData(strType, 0);
  };
  /** out[idx++] = <push unit> */
  const put = (push: () => void): void => {
    c.globalGet(gOut);
    c.localGet(IDX);
    push();
    c.arraySet(strType);
    c.localGet(IDX);
    c.i32Const(1);
    c.i32Add();
    c.localSet(IDX);
  };
  const putChar = (ch: string): void => put(() => c.i32Const(ch.charCodeAt(0)));
  /** out[idx++] = dig[<push index>] */
  const putDigitAt = (pushIndex: () => void): void =>
    put(() => {
      c.globalGet(gDig);
      pushIndex();
      c.arrayGetU(strType);
    });

  // Lazy one-time materialization of tables and scratch.
  c.call(ensureTables);

  // Specials, in the deleted C runtime's order.
  c.localGet(X);
  c.localGet(X);
  c.f64Ne();
  c.ifVoid();
  // Unit U (SEMANTICS.md S119): the f64 slot's undefined is one NaN
  // pattern, and its ToString is "undefined" (a module without undef
  // slots never holds the pattern — arithmetic cannot make it).
  c.localGet(X);
  c.i64ReinterpretF64();
  c.i64Const(UNDEF_F64_BITS);
  c.i64Eq();
  c.ifVoid();
  lit("undefined");
  c.return_();
  c.end();
  lit("NaN");
  c.return_();
  c.end();
  c.localGet(X);
  c.f64Const(0);
  c.f64Eq();
  c.ifVoid();
  lit("0"); // covers -0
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
  lit("-Infinity");
  c.else_();
  lit("Infinity");
  c.end();
  c.return_();
  c.end();

  // Decode (x is positive and finite here, so no sign bit).
  c.localGet(X);
  c.i64ReinterpretF64();
  c.localSet(BITS);

  // d2d_small_int: integers in [1, 2^53) read their digits directly.
  c.i32Const(0);
  c.localSet(SMALL);
  c.localGet(BITS);
  c.i64Const(52n);
  c.i64ShrU();
  c.i32WrapI64();
  c.i32Const(1075);
  c.i32Sub();
  c.localSet(E2S);
  c.localGet(E2S);
  c.i32Const(0);
  c.i32LeS();
  c.localGet(E2S);
  c.i32Const(-52);
  c.i32GeS();
  c.i32And();
  c.ifVoid();
  {
    // m2 = (1<<52) | mantissa; fraction = m2 & ((1 << -e2s) - 1)
    c.localGet(BITS);
    c.i64Const(0xf_ffff_ffff_ffffn);
    c.i64And();
    c.i64Const(1n << 52n);
    c.i64Or();
    c.localSet(T);
    c.localGet(T);
    c.i64Const(1n);
    c.i32Const(0);
    c.localGet(E2S);
    c.i32Sub();
    c.i64ExtendI32S();
    c.i64Shl();
    c.i64Const(1n);
    c.i64Sub();
    c.i64And();
    c.i64Eqz();
    c.ifVoid();
    c.i32Const(1);
    c.localSet(SMALL);
    c.localGet(T);
    c.i32Const(0);
    c.localGet(E2S);
    c.i32Sub();
    c.i64ExtendI32S();
    c.i64ShrU();
    c.localSet(M);
    c.i32Const(0);
    c.localSet(E);
    c.end();
  }
  c.end();

  c.localGet(SMALL);
  c.ifVoid();
  {
    // Fold trailing decimal zeros into the exponent.
    c.block();
    c.loop();
    c.localGet(M);
    c.i64Const(10n);
    c.i64RemU();
    c.i64Eqz();
    c.i32Eqz();
    c.brIf(1);
    c.localGet(M);
    c.i64Const(10n);
    c.i64DivU();
    c.localSet(M);
    c.localGet(E);
    c.i32Const(1);
    c.i32Add();
    c.localSet(E);
    c.br(0);
    c.end();
    c.end();
  }
  c.else_();
  {
    c.localGet(BITS);
    c.i64Const(0xf_ffff_ffff_ffffn);
    c.i64And();
    c.localGet(BITS);
    c.i64Const(52n);
    c.i64ShrU();
    c.i32WrapI64();
    c.call(d2d);
    c.localSet(E);
    c.localSet(M);
  }
  c.end();

  // k = digit count; n = E + k (value = 0.digits × 10^n).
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
  c.localGet(E);
  c.localGet(K);
  c.i32Add();
  c.localSet(N);

  // dig[k-1..0] ← M's digits, low to high.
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
  c.globalGet(gDig);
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

  // ECMA placement.
  c.i32Const(0);
  c.localSet(IDX);
  c.localGet(NEG);
  c.ifVoid();
  putChar("-");
  c.end();

  /** for (i = <from>; i < <toLocal>; i++) out[idx++] = dig[i] */
  const copyDigits = (from: () => void, until: () => void): void => {
    from();
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    until();
    c.i32GeS();
    c.brIf(1);
    putDigitAt(() => c.localGet(I));
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
  };

  c.localGet(K);
  c.localGet(N);
  c.i32LeS();
  c.localGet(N);
  c.i32Const(21);
  c.i32LeS();
  c.i32And();
  c.ifVoid();
  {
    // Integer: digits then n-k zeros.
    copyDigits(() => c.i32Const(0), () => c.localGet(K));
    c.localGet(N);
    c.localGet(K);
    c.i32Sub();
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.i32Eqz();
    c.brIf(1);
    putChar("0");
    c.localGet(I);
    c.i32Const(1);
    c.i32Sub();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
  }
  c.else_();
  {
    c.i32Const(0);
    c.localGet(N);
    c.i32LtS();
    c.localGet(N);
    c.i32Const(21);
    c.i32LeS();
    c.i32And();
    c.ifVoid();
    {
      // ddd.ddd
      copyDigits(() => c.i32Const(0), () => c.localGet(N));
      putChar(".");
      copyDigits(() => c.localGet(N), () => c.localGet(K));
    }
    c.else_();
    {
      c.i32Const(-6);
      c.localGet(N);
      c.i32LtS();
      c.localGet(N);
      c.i32Const(0);
      c.i32LeS();
      c.i32And();
      c.ifVoid();
      {
        // 0.000ddd
        putChar("0");
        putChar(".");
        c.i32Const(0);
        c.localGet(N);
        c.i32Sub();
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.i32Eqz();
        c.brIf(1);
        putChar("0");
        c.localGet(I);
        c.i32Const(1);
        c.i32Sub();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        copyDigits(() => c.i32Const(0), () => c.localGet(K));
      }
      c.else_();
      {
        // d.ddde±e
        putDigitAt(() => c.i32Const(0));
        c.localGet(K);
        c.i32Const(1);
        c.i32GtS();
        c.ifVoid();
        putChar(".");
        copyDigits(() => c.i32Const(1), () => c.localGet(K));
        c.end();
        putChar("e");
        c.localGet(N);
        c.i32Const(1);
        c.i32Sub();
        c.localSet(EXPO);
        c.localGet(EXPO);
        c.i32Const(0);
        c.i32LtS();
        c.ifVoid();
        putChar("-");
        c.i32Const(0);
        c.localGet(EXPO);
        c.i32Sub();
        c.localSet(EXPO);
        c.else_();
        putChar("+");
        c.end();
        // ≤ 3 exponent digits (|e| ≤ 308).
        c.localGet(EXPO);
        c.i32Const(100);
        c.i32GeS();
        c.ifVoid();
        put(() => {
          c.i32Const(0x30);
          c.localGet(EXPO);
          c.i32Const(100);
          c.i32DivS();
          c.i32Add();
        });
        c.end();
        c.localGet(EXPO);
        c.i32Const(10);
        c.i32GeS();
        c.ifVoid();
        put(() => {
          c.i32Const(0x30);
          c.localGet(EXPO);
          c.i32Const(10);
          c.i32DivS();
          c.i32Const(10);
          c.i32RemS();
          c.i32Add();
        });
        c.end();
        put(() => {
          c.i32Const(0x30);
          c.localGet(EXPO);
          c.i32Const(10);
          c.i32RemS();
          c.i32Add();
        });
      }
      c.end();
    }
    c.end();
  }
  c.end();

  // result = out[0, idx)
  c.localGet(IDX);
  c.arrayNewDefault(strType);
  c.localSet(RES);
  c.localGet(RES);
  c.i32Const(0);
  c.globalGet(gOut);
  c.i32Const(0);
  c.localGet(IDX);
  c.arrayCopy(strType, strType);
  c.localGet(RES);
  mb.setBody(f64ToStr, locals, c.bytes());
}
