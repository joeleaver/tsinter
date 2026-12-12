/* InspectBuilder part: the measures: getStringWidth's full-width and
 * zero-width tables and the display width that grid grouping reads
 * (SEMANTICS.md S028).
 *
 * Installed on InspectBuilder.prototype by installPart (inspect.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import type { InspectBuilder } from "../inspect.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const inspWidthPart = {
  /* ── measures ───────────────────────────────────────────────────────── */

  /* JS `.length` needs no helper at all: it IS `array.len` over the i16
   * storage (S002). C's `insp_utf16_len` exists only because its storage
   * is WTF-8; every use of it in the reference is an `array.len` here. */

  /** `%w.insp.fullWidth(cp)` → i32 — Node's non-ICU isFullWidthCodePoint,
   * verbatim (SEMANTICS.md S028 for what that costs against an ICU Node).
   * Every operand is a compare on the parameter, so the
   * non-short-circuiting i32.and/i32.or are safe: nothing indexes memory. */
  fullWidth(): number {
    return this.cached("fullWidth", [I32], [I32], (idx) => {
      const c = new Code();
      const CP = 0;
      const range = (lo: number, hi: number): void => {
        c.localGet(CP);
        c.i32Const(lo);
        c.i32GeS();
        c.localGet(CP);
        c.i32Const(hi);
        c.i32LeS();
        c.i32And();
      };
      const eq = (v: number): void => {
        c.localGet(CP);
        c.i32Const(v);
        c.i32Eq();
      };
      c.localGet(CP);
      c.i32Const(0x1100);
      c.i32GeS();
      // ( code <= 0x115f || 0x2329 || 0x232a || ... )
      c.localGet(CP);
      c.i32Const(0x115f);
      c.i32LeS();
      eq(0x2329);
      c.i32Or();
      eq(0x232a);
      c.i32Or();
      // (code >= 0x2e80 && code <= 0x3247 && code != 0x303f)
      range(0x2e80, 0x3247);
      c.localGet(CP);
      c.i32Const(0x303f);
      c.i32Ne();
      c.i32And();
      c.i32Or();
      for (const [lo, hi] of [
        [0x3250, 0x4dbf],
        [0x4e00, 0xa4c6],
        [0xa960, 0xa97c],
        [0xac00, 0xd7a3],
        [0xf900, 0xfaff],
        [0xfe10, 0xfe19],
        [0xfe30, 0xfe6b],
        [0xff01, 0xff60],
        [0xffe0, 0xffe6],
        [0x1b000, 0x1b001],
        [0x1f200, 0x1f251],
        [0x1f300, 0x1f64f],
        [0x20000, 0x3fffd],
      ] as const) {
        range(lo, hi);
        c.i32Or();
      }
      c.i32And();
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** `%w.insp.zeroWidth(cp)` → i32 — Node's non-ICU isZeroWidthCodePoint,
   * verbatim. Pure compares again. */
  zeroWidth(): number {
    return this.cached("zeroWidth", [I32], [I32], (idx) => {
      const c = new Code();
      const CP = 0;
      c.localGet(CP);
      c.i32Const(0x1f);
      c.i32LeS();
      for (const [lo, hi] of [
        [0x7f, 0x9f],
        [0x300, 0x36f],
        [0x200b, 0x200f],
        [0x20d0, 0x20ff],
        [0xfe00, 0xfe0f],
        [0xfe20, 0xfe2f],
        [0xe0100, 0xe01ef],
      ] as const) {
        c.localGet(CP);
        c.i32Const(lo);
        c.i32GeS();
        c.localGet(CP);
        c.i32Const(hi);
        c.i32LeS();
        c.i32And();
        c.i32Or();
      }
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** `%w.insp.width(s)` → i32 — display width, the grid-grouping measure
   * (C's `insp_width`; Node's non-ICU getStringWidth). Code points, so
   * surrogate pairs combine; an UNPAIRED half measures as itself, which is
   * width 1 under both tables. */
  width(): number {
    return this.cached("width", [this.deps.strRef()], [I32], (idx) => {
      const strT = this.deps.strType();
      const c = new Code();
      const S = 0;
      const N = 1;
      const I = 2;
      const W = 3;
      const U = 4;
      const CP = 5;
      c.localGet(S);
      c.arrayLen();
      c.localSet(N);
      c.i32Const(0);
      c.localSet(W);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(strT);
      c.localSet(U);
      c.localGet(U);
      c.localSet(CP);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      // A high surrogate followed by a low one is ONE code point. The
      // bounds test is part of the condition and the READ is inside the
      // if — i32.and never evaluates an indexing operand here.
      c.localGet(U);
      c.i32Const(0xd800);
      c.i32GeS();
      c.localGet(U);
      c.i32Const(0xdbff);
      c.i32LeS();
      c.i32And();
      c.localGet(I);
      c.localGet(N);
      c.i32LtS();
      c.i32And();
      c.ifVoid();
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(strT);
      c.localSet(CP);
      c.localGet(CP);
      c.i32Const(0xdc00);
      c.i32GeS();
      c.localGet(CP);
      c.i32Const(0xdfff);
      c.i32LeS();
      c.i32And();
      c.ifVoid();
      // 0x10000 + ((hi - 0xd800) << 10) + (lo - 0xdc00)
      c.i32Const(0x10000);
      c.localGet(U);
      c.i32Const(0xd800);
      c.i32Sub();
      c.i32Const(10);
      c.i32Shl();
      c.i32Add();
      c.localGet(CP);
      c.i32Const(0xdc00);
      c.i32Sub();
      c.i32Add();
      c.localSet(CP);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.else_();
      // Not a pair after all: the high half stands alone.
      c.localGet(U);
      c.localSet(CP);
      c.end();
      c.end();
      c.localGet(CP);
      c.call(this.fullWidth());
      c.ifVoid();
      c.localGet(W);
      c.i32Const(2);
      c.i32Add();
      c.localSet(W);
      c.else_();
      c.localGet(CP);
      c.call(this.zeroWidth());
      c.i32Eqz();
      c.ifVoid();
      c.localGet(W);
      c.i32Const(1);
      c.i32Add();
      c.localSet(W);
      c.end();
      c.end();
      c.br(0);
      c.end();
      c.end();
      c.localGet(W);
      this.mb.setBody(idx, [I32, I32, I32, I32, I32], c.bytes());
    });
  },
} satisfies ThisType<InspectBuilder> & PartMethods;

declare module "../inspect.js" {
  interface InspectBuilder {
    fullWidth: (typeof inspWidthPart)["fullWidth"];
    zeroWidth: (typeof inspWidthPart)["zeroWidth"];
    width: (typeof inspWidthPart)["width"];
  }
}
