/* IdnaBuilder part: ada's unicode_transcoding.cpp (utf8_to_utf32).
 *
 * Installed on IdnaBuilder.prototype by installPart (url-idna.ts). */
import type { X } from "../asm.js";
import { I32 } from "../module.js";
import type { IdnaBuilder } from "../url-idna.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const idnaTranscodingPart = {
  /* ── unicode_transcoding.cpp ──────────────────────────────────────── */

  /** utf8_to_utf32: the code points, or null (invalid UTF-8). */
  utf8ToUtf32Fn(): number {
    return this.fn("utf8ToUtf32", [this.bRef, I32, I32], [this.cbRef], (f, $) => {
      const [BY, F, T] = [0, 1, 2];
      const R = f.local(this.cbRef);
      const P = f.local(I32);
      const L = f.local(I32);
      const CP = f.local(I32);
      const at = (k: number): X => $.agetU(this.B8, $.l(BY), $.add($.l(P), $.i(k)));
      const cont = (k: number): X => $.eq($.and(at(k), $.i(0xc0)), $.i(0x80));
      const nul = (): void => $.ret($.nul(this.CB));
      $.put(R, this.cbNew($, $.add($.sub($.l(T), $.l(F)), $.i(1))));
      $.put(P, $.l(F));
      $.while($.lt($.l(P), $.l(T)), () => {
        $.put(L, at(0));
        $.if($.lt($.l(L), $.i(0x80)), () => {
          this.cpush($, $.l(R), $.l(L));
          $.put(P, $.add($.l(P), $.i(1)));
        }, () => $.if($.eq($.and($.l(L), $.i(0xe0)), $.i(0xc0)), () => {
          $.if($.ge($.add($.l(P), $.i(1)), $.l(T)), nul);
          $.if($.not(cont(1)), nul);
          $.put(CP, $.or($.shl($.and($.l(L), $.i(0x1f)), $.i(6)), $.and(at(1), $.i(0x3f))));
          $.if($.either($.lt($.l(CP), $.i(0x80)), $.gt($.l(CP), $.i(0x7ff))), nul);
          this.cpush($, $.l(R), $.l(CP));
          $.put(P, $.add($.l(P), $.i(2)));
        }, () => $.if($.eq($.and($.l(L), $.i(0xf0)), $.i(0xe0)), () => {
          $.if($.ge($.add($.l(P), $.i(2)), $.l(T)), nul);
          $.if($.not($.both(cont(1), cont(2))), nul);
          $.put(CP, $.or($.or($.shl($.and($.l(L), $.i(0xf)), $.i(12)), $.shl($.and(at(1), $.i(0x3f)), $.i(6))), $.and(at(2), $.i(0x3f))));
          $.if($.either($.either($.lt($.l(CP), $.i(0x800)), $.gt($.l(CP), $.i(0xffff))), $.both($.gt($.l(CP), $.i(0xd7ff)), $.lt($.l(CP), $.i(0xe000)))), nul);
          this.cpush($, $.l(R), $.l(CP));
          $.put(P, $.add($.l(P), $.i(3)));
        }, () => $.if($.eq($.and($.l(L), $.i(0xf8)), $.i(0xf0)), () => {
          $.if($.ge($.add($.l(P), $.i(3)), $.l(T)), nul);
          $.if($.not($.both(cont(1), $.both(cont(2), cont(3)))), nul);
          $.put(CP, $.or($.or($.shl($.and($.l(L), $.i(7)), $.i(18)), $.shl($.and(at(1), $.i(0x3f)), $.i(12))), $.or($.shl($.and(at(2), $.i(0x3f)), $.i(6)), $.and(at(3), $.i(0x3f)))));
          $.if($.either($.le($.l(CP), $.i(0xffff)), $.gt($.l(CP), $.i(0x10ffff))), nul);
          this.cpush($, $.l(R), $.l(CP));
          $.put(P, $.add($.l(P), $.i(4)));
        }, nul))));
      });
      $.if($.not(this.clen($, $.l(R))), nul);
      $.do($.l(R));
    });
  },
} satisfies ThisType<IdnaBuilder> & PartMethods;

declare module "../url-idna.js" {
  interface IdnaBuilder {
    utf8ToUtf32Fn: (typeof idnaTranscodingPart)["utf8ToUtf32Fn"];
  }
}
