/* StrBuilder part: reading code units and code points: the shared
 * one-unit string table (%w.str.unit), charCodeAt, charAt, and the
 * string iterator: one step (cpAt) and the whole run (chars).
 *
 * Installed on StrBuilder.prototype by installPart (strings.ts). */
import { Code } from "../code.js";
import { F64, I32, type ValType } from "../module.js";
import type { StrBuilder } from "../strings.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const strUnitsPart = {
  /** %w.str.unit — (i32 u) → str: THE one-code-unit string for u (u in
   * [0, 0xFFFF]), from a module-level table filled on first use — V8's
   * single-character string cache (board #299). Every producer whose
   * result is a single code unit (charAt, `s[i]`, the string iterator's
   * BMP step under for-of/spread, `split("")`, a one-unit fromCharCode,
   * a one-unit slice/substring/trim/split piece) answers from here, so a
   * per-character walk over a big string allocates nothing per step
   * instead of one array each (millions of small arrays were what made
   * `[...s]`/`split("")` super-linear on wasm above 1 MB).
   *
   * Sharing is safe because strings are immutable on this tier: every
   * helper writes only into an array it allocated itself, before the
   * array escapes — the same invariant that already lets one string be
   * held by many variables, array slots and map keys. Identity is not
   * observable for JS primitives (=== compares contents; strings are
   * never WeakMap keys or memo identities here), so no behaviour moves.
   *
   * Shape: a 256-entry directory of lazily made 256-entry pages, each
   * slot filled on its first request — the whole BMP is cached, but only
   * the pages a program touches exist (V8 caches Latin-1 only; caching
   * more is unobservable and spares CJK text the same churn). */
  unit(): number {
    return this.cached("unit", () => {
      const pageT = this.mb.arrayType(this.strRef(), true);
      const pageRef: ValType = { kind: "ref", nullable: true, typeIndex: pageT };
      const dirT = this.mb.arrayType(pageRef, true);
      const dirRef: ValType = { kind: "ref", nullable: true, typeIndex: dirT };
      const g = this.mb.addGlobal(dirRef, true, (w) => {
        w.u8(0xd0); // ref.null $dir
        w.sleb(dirT);
      });
      const idx = this.mb.declareFunc(this.mb.funcType([I32], [this.strRef()]), "%w.str.unit");
      const c = new Code();
      const U = 0, D = 1, P = 2, R = 3;
      c.globalGet(g);
      c.localTee(D);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(256);
      c.arrayNewDefault(dirT);
      c.localTee(D);
      c.globalSet(g);
      c.end();
      c.localGet(D);
      c.localGet(U);
      c.i32Const(8);
      c.i32ShrU();
      c.arrayGet(dirT);
      c.localTee(P);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(256);
      c.arrayNewDefault(pageT);
      c.localSet(P);
      c.localGet(D);
      c.localGet(U);
      c.i32Const(8);
      c.i32ShrU();
      c.localGet(P);
      c.arraySet(dirT);
      c.end();
      c.localGet(P);
      c.localGet(U);
      c.i32Const(0xff);
      c.i32And();
      c.arrayGet(pageT);
      c.localTee(R);
      c.refIsNull();
      c.ifVoid();
      c.localGet(U);
      c.arrayNewFixed(this.strType, 1);
      c.localSet(R);
      c.localGet(P);
      c.localGet(U);
      c.i32Const(0xff);
      c.i32And();
      c.localGet(R);
      c.arraySet(pageT);
      c.end();
      c.localGet(R);
      this.mb.setBody(idx, [dirRef, pageRef, this.strRef()], c.bytes());
      return idx;
    });
  },

  /** %w.str.charCodeAt — (s, f64) → f64: the unit as a number, NaN out of
   * [0, len). Faithful storage: a surrogate half answers its own code. */
  charCodeAt(): number {
    return this.cached("charCodeAt", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef(), F64], [F64]),
        "%w.str.charCodeAt",
      );
      const c = new Code();
      const S = 0, X = 1, L = 2;
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      this.emitToIntInf(c, X);
      c.localGet(X);
      c.f64Const(0);
      c.f64Lt();
      c.ifVoid();
      c.f64Const(Number.NaN);
      c.return_();
      c.end();
      c.localGet(X);
      c.localGet(L);
      c.f64ConvertI32S();
      c.f64Ge();
      c.ifVoid();
      c.f64Const(Number.NaN);
      c.return_();
      c.end();
      c.localGet(S);
      c.localGet(X);
      c.i32TruncF64S();
      c.arrayGetU(this.strType);
      c.f64ConvertI32U();
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  },

  /** %w.str.charAt — (s, f64) → str: the single unit as a 1-length
   * string, "" out of range. JS-exact on astral middles: the lone
   * surrogate half comes back AS ITSELF (upstream's U+FFFD divergence
   * does not exist on this storage). */
  charAt(): number {
    return this.cached("charAt", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef(), F64], [this.strRef()]),
        "%w.str.charAt",
      );
      const c = new Code();
      const S = 0, X = 1, L = 2;
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      this.emitToIntInf(c, X);
      c.localGet(X);
      c.f64Const(0);
      c.f64Lt();
      c.ifVoid();
      c.i32Const(0);
      c.arrayNewDefault(this.strType);
      c.return_();
      c.end();
      c.localGet(X);
      c.localGet(L);
      c.f64ConvertI32S();
      c.f64Ge();
      c.ifVoid();
      c.i32Const(0);
      c.arrayNewDefault(this.strType);
      c.return_();
      c.end();
      c.localGet(S);
      c.localGet(X);
      c.i32TruncF64S();
      c.arrayGetU(this.strType);
      c.call(this.unit());
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  },

  /** %w.str.cpAt — (s, f64) → str: the string iterator's step, the full
   * code POINT at a unit index (a paired high surrogate brings its low
   * half along; an unpaired half comes back alone, JS's iterator contract
   * on ill-formed strings). "" out of range. */
  cpAt(): number {
    return this.cached("cpAt", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef(), F64], [this.strRef()]),
        "%w.str.cpAt",
      );
      const c = new Code();
      const S = 0, X = 1, L = 2, I = 3, U = 4, U2 = 5;
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      this.emitToIntInf(c, X);
      c.localGet(X);
      c.f64Const(0);
      c.f64Lt();
      c.ifVoid();
      c.i32Const(0);
      c.arrayNewDefault(this.strType);
      c.return_();
      c.end();
      c.localGet(X);
      c.localGet(L);
      c.f64ConvertI32S();
      c.f64Ge();
      c.ifVoid();
      c.i32Const(0);
      c.arrayNewDefault(this.strType);
      c.return_();
      c.end();
      c.localGet(X);
      c.i32TruncF64S();
      c.localSet(I);
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(this.strType);
      c.localSet(U);
      // A high surrogate with a following low half → the two-unit char.
      c.localGet(U);
      c.i32Const(0xd800);
      c.i32GeS();
      c.localGet(U);
      c.i32Const(0xdbff);
      c.i32LeS();
      c.i32And();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localGet(L);
      c.i32LtS();
      c.i32And();
      c.ifVoid();
      c.localGet(S);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.arrayGetU(this.strType);
      c.localSet(U2);
      c.localGet(U2);
      c.i32Const(0xdc00);
      c.i32GeS();
      c.localGet(U2);
      c.i32Const(0xdfff);
      c.i32LeS();
      c.i32And();
      c.ifVoid();
      c.localGet(U);
      c.localGet(U2);
      c.arrayNewFixed(this.strType, 2);
      c.return_();
      c.end();
      c.end();
      c.localGet(U);
      c.call(this.unit());
      this.mb.setBody(idx, [I32, I32, I32, I32], c.bytes());
      return idx;
    });
  },

  /** %w.str.chars — (s) → vec(str): the string iterator run to the end
   * in one pass, `[...s]` / `Array.from(s)` (the frontend's lifted
   * `%str.chars` helper gets this as its body — emitter.ts
   * emitStrCharsBody). Exactly cpAt's stepping: a high surrogate followed
   * by a low half is one two-unit piece, anything else (a lone half
   * included) one unit, from the shared table (#299). The buffer is sized
   * to the unit count up front — an upper bound on the piece count, the
   * slack staying vec capacity — so no growth step runs per piece. */
  chars(): number {
    return this.cached("chars", () => {
      const { info } = this.deps.vecStr();
      const vecRef: ValType = { kind: "ref", nullable: true, typeIndex: info.struct };
      const bufRef: ValType = { kind: "ref", nullable: true, typeIndex: info.bufType };
      const idx = this.mb.declareFunc(this.mb.funcType([this.strRef()], [vecRef]), "%w.str.chars");
      const c = new Code();
      const S = 0, L = 1, B = 2, I = 3, N = 4, U = 5, U2 = 6;
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      c.localGet(L);
      c.arrayNewDefault(info.bufType);
      c.localSet(B);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(L);
      c.i32GeS();
      c.brIf(1);
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(this.strType);
      c.localSet(U);
      c.localGet(B);
      c.localGet(N);
      // A high surrogate with a following low half → the two-unit char.
      c.localGet(U);
      c.i32Const(0xfc00);
      c.i32And();
      c.i32Const(0xd800);
      c.i32Eq();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localGet(L);
      c.i32LtS();
      c.i32And();
      {
        c.ifResult(I32);
        c.localGet(S);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.arrayGetU(this.strType);
        c.localTee(U2);
        c.i32Const(0xfc00);
        c.i32And();
        c.i32Const(0xdc00);
        c.i32Eq();
        c.else_();
        c.i32Const(0);
        c.end();
      }
      c.ifResult(this.strRef());
      c.localGet(U);
      c.localGet(U2);
      c.arrayNewFixed(this.strType, 2);
      c.localGet(I);
      c.i32Const(2);
      c.i32Add();
      c.localSet(I);
      c.else_();
      c.localGet(U);
      c.call(this.unit());
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.end();
      c.arraySet(info.bufType);
      c.localGet(N);
      c.i32Const(1);
      c.i32Add();
      c.localSet(N);
      c.br(0);
      c.end();
      c.end();
      c.localGet(N);
      c.localGet(B);
      c.refAsNonNull();
      c.structNew(info.struct);
      this.mb.setBody(idx, [I32, bufRef, I32, I32, I32, I32], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<StrBuilder> & PartMethods;

declare module "../strings.js" {
  interface StrBuilder {
    unit: (typeof strUnitsPart)["unit"];
    charCodeAt: (typeof strUnitsPart)["charCodeAt"];
    charAt: (typeof strUnitsPart)["charAt"];
    cpAt: (typeof strUnitsPart)["cpAt"];
    chars: (typeof strUnitsPart)["chars"];
  }
}
