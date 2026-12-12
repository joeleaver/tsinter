/* IdnaBuilder part: ada's to_ascii.cpp (an "xn--" label's checks,
 * ada::idna::to_ascii and the "xn--" prefix tests).
 *
 * Installed on IdnaBuilder.prototype by installPart (url-idna.ts). */
import type { X } from "../asm.js";
import { I32 } from "../module.js";
import type { IdnaBuilder } from "../url-idna.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const idnaToAsciiPart = {
  /* ── to_ascii.cpp ─────────────────────────────────────────────────── */

  /** The checks of an "xn--" label's punycode part bytes[from, to):
   * decodes, must be non-ASCII, map-stable, NFC-stable, non-empty and
   * valid. */
  xnLabelOkFn(): number {
    return this.fn("xnLabelOk", [this.bRef, I32, I32], [I32], (f, $) => {
      const [BY, F, T] = [0, 1, 2];
      const TMP = f.local(this.cbRef);
      const POST = f.local(this.cbRef);
      const NORM = f.local(this.cbRef);
      $.put(TMP, $.call(this.punyDecodeFn(), $.l(BY), $.l(F), $.l(T)));
      $.if($.isNull($.l(TMP)), () => $.ret($.i(0)));
      $.if($.call(this.cbAsciiFn(), $.l(TMP)), () => $.ret($.i(0)));
      $.put(POST, $.call(this.mapFn(), $.l(TMP)));
      $.if($.isNull($.l(POST)), () => $.ret($.i(0)));
      $.if($.not($.call(this.cbEqFn(), $.l(TMP), $.l(POST))), () => $.ret($.i(0)));
      $.put(NORM, $.call(this.normalizeFn(), $.l(POST)));
      $.if($.not($.call(this.cbEqFn(), $.l(NORM), $.l(POST))), () => $.ret($.i(0)));
      $.if($.not(this.clen($, $.l(NORM))), () => $.ret($.i(0)));
      $.do($.call(this.labelValidFn(), $.l(NORM)));
    });
  },

  /** ada::idna::to_ascii(bytes[from, to)): the ASCII domain, or null
   * (ada's "" — an error). */
  toAsciiFn(): number {
    return this.fn("toAscii", [this.bRef, I32, I32], [this.bRef], (f, $) => {
      const [BY, F, T] = [0, 1, 2];
      const I = f.local(I32);
      const ASCII = f.local(I32);
      const U = f.local(this.cbRef);
      const OUT = f.local(this.cbRef);
      const LS = f.local(I32);
      const LE = f.local(I32);
      const N = f.local(I32);
      const LAB = f.local(this.cbRef);
      const OB = f.local(this.bRef);
      const MB = f.local(this.bRef);
      const B = f.local(I32);
      const OS = f.local(I32);
      const nul = (): void => $.ret($.nul(this.B8));
      $.run(this.initFn());
      $.put(ASCII, $.i(1));
      $.for(I, $.l(F), $.l(T), () => $.if($.ge($.agetU(this.B8, $.l(BY), $.l(I)), $.i(0x80)), () => $.put(ASCII, $.i(0))));
      $.put(OUT, this.cbNew($, $.add($.sub($.l(T), $.l(F)), $.i(8))));
      $.if($.l(ASCII), () => {
        // from_ascii_to_ascii: lowercase, then each "xn--" label checked
        $.put(N, $.sub($.l(T), $.l(F)));
        $.put(MB, $.anew(this.B8, $.l(N)));
        $.for(I, $.i(0), $.l(N), () => {
          $.put(B, $.agetU(this.B8, $.l(BY), $.add($.l(F), $.l(I))));
          $.if($.both($.ge($.l(B), $.i(65)), $.le($.l(B), $.i(90))), () => $.put(B, $.add($.l(B), $.i(32))));
          $.aset(this.B8, $.l(MB), $.l(I), $.l(B));
        });
        $.put(LS, $.i(0));
        $.while($.ne($.l(LS), $.l(N)), () => {
          $.put(LE, $.l(LS));
          $.while($.andThen($.lt($.l(LE), $.l(N)), $.ne($.agetU(this.B8, $.l(MB), $.l(LE)), $.i(46))), () => $.put(LE, $.add($.l(LE), $.i(1))));
          $.for(I, $.l(LS), $.l(LE), () => this.cpush($, $.l(OUT), $.agetU(this.B8, $.l(MB), $.l(I))));
          $.if($.call(this.startsXnFn(), $.l(MB), $.l(LS), $.l(LE)), () => {
            $.if($.not($.call(this.xnLabelOkFn(), $.l(MB), $.add($.l(LS), $.i(4)), $.l(LE))), nul);
          });
          $.if($.lt($.l(LE), $.l(N)), () => {
            this.cpush($, $.l(OUT), $.i(46));
            $.put(LS, $.add($.l(LE), $.i(1)));
          }, () => $.put(LS, $.l(LE)));
        });
        $.ret($.call(this.cbToBytesFn(), $.l(OUT)));
      });
      $.put(U, $.call(this.utf8ToUtf32Fn(), $.l(BY), $.l(F), $.l(T)));
      $.if($.isNull($.l(U)), nul);
      $.put(U, $.call(this.mapFn(), $.l(U)));
      $.if($.isNull($.l(U)), nul);
      $.put(U, $.call(this.normalizeFn(), $.l(U)));
      $.put(N, this.clen($, $.l(U)));
      $.put(LS, $.i(0));
      $.while($.ne($.l(LS), $.l(N)), () => {
        $.put(LE, $.l(LS));
        $.while($.andThen($.lt($.l(LE), $.l(N)), $.ne(this.cat($, $.l(U), $.l(LE)), $.i(46))), () => $.put(LE, $.add($.l(LE), $.i(1))));
        $.if($.ne($.l(LE), $.l(LS)), () => {
          $.put(LAB, $.call(this.cbSliceFn(), $.l(U), $.l(LS), $.l(LE)));
          $.if($.call(this.cbStartsXnFn(), $.l(LAB)), () => {
            $.put(OS, this.clen($, $.l(OUT)));
            $.for(I, $.i(0), this.clen($, $.l(LAB)), () => {
              $.if($.geU(this.cat($, $.l(LAB), $.l(I)), $.i(0x80)), nul);
              this.cpush($, $.l(OUT), this.cat($, $.l(LAB), $.l(I)));
            });
            $.put(OB, $.call(this.cbToBytesFn(), $.l(OUT)));
            $.if($.not($.call(this.xnLabelOkFn(), $.l(OB), $.add($.l(OS), $.i(4)), $.alen($.l(OB)))), nul);
          }, () => {
            $.if($.call(this.cbAsciiFn(), $.l(LAB)), () => {
              $.for(I, $.i(0), this.clen($, $.l(LAB)), () => this.cpush($, $.l(OUT), this.cat($, $.l(LAB), $.l(I))));
            }, () => {
              $.if($.not($.call(this.labelValidFn(), $.l(LAB))), nul);
              for (const ch of "xn--") this.cpush($, $.l(OUT), $.i(ch.charCodeAt(0)));
              $.if($.not($.call(this.punyEncodeFn(), $.l(LAB), $.l(OUT))), nul);
            });
          });
        });
        $.if($.lt($.l(LE), $.l(N)), () => {
          this.cpush($, $.l(OUT), $.i(46));
          $.put(LS, $.add($.l(LE), $.i(1)));
        }, () => $.put(LS, $.l(LE)));
      });
      $.do($.call(this.cbToBytesFn(), $.l(OUT)));
    });
  },

  startsXnFn(): number {
    return this.fn("startsXn", [this.bRef, I32, I32], [I32], (_f, $) => {
      const [BY, F, T] = [0, 1, 2];
      const at = (k: number): X => $.agetU(this.B8, $.l(BY), $.add($.l(F), $.i(k)));
      $.if($.lt($.sub($.l(T), $.l(F)), $.i(4)), () => $.ret($.i(0)));
      $.do($.both($.both($.eq(at(0), $.i(120)), $.eq(at(1), $.i(110))), $.both($.eq(at(2), $.i(45)), $.eq(at(3), $.i(45)))));
    });
  },

  cbStartsXnFn(): number {
    return this.fn("cbStartsXn", [this.cbRef], [I32], (_f, $) => {
      const at = (k: number): X => this.cat($, $.l(0), $.i(k));
      $.if($.lt(this.clen($, $.l(0)), $.i(4)), () => $.ret($.i(0)));
      $.do($.both($.both($.eq(at(0), $.i(120)), $.eq(at(1), $.i(110))), $.both($.eq(at(2), $.i(45)), $.eq(at(3), $.i(45)))));
    });
  },
} satisfies ThisType<IdnaBuilder> & PartMethods;

declare module "../url-idna.js" {
  interface IdnaBuilder {
    xnLabelOkFn: (typeof idnaToAsciiPart)["xnLabelOkFn"];
    toAsciiFn: (typeof idnaToAsciiPart)["toAsciiFn"];
    startsXnFn: (typeof idnaToAsciiPart)["startsXnFn"];
    cbStartsXnFn: (typeof idnaToAsciiPart)["cbStartsXnFn"];
  }
}
