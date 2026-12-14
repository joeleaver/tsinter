/* IdnaBuilder part: ada's punycode.cpp (adapt, decode and encode).
 *
 * Installed on IdnaBuilder.prototype by installPart (url-idna.ts). */
import type { X } from "../asm.js";
import { I32 } from "../module.js";
import type { IdnaBuilder } from "../url-idna.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const idnaPunycodePart = {
  /* ── punycode.cpp ─────────────────────────────────────────────────── */

  adaptFn(): number {
    return this.fn("adapt", [I32, I32, I32], [I32], (f, $) => {
      const [D, N, FIRST] = [0, 1, 2];
      const K = f.local(I32);
      const sdiv = (a: X, b: X): X => () => {
        a();
        b();
        $.c.i32DivS();
      };
      $.put(D, $.sel(I32, $.l(FIRST), sdiv($.l(D), $.i(700)), sdiv($.l(D), $.i(2))));
      $.put(D, $.add($.l(D), sdiv($.l(D), $.l(N))));
      $.while($.gt($.l(D), $.i(455)), () => {
        $.put(D, sdiv($.l(D), $.i(35)));
        $.put(K, $.add($.l(K), $.i(36)));
      });
      $.do($.add($.l(K), sdiv($.mul($.i(36), $.l(D)), $.add($.l(D), $.i(38)))));
    });
  },

  /** punycode_to_utf32(bytes[from, to)): the code points, or null. */
  punyDecodeFn(): number {
    return this.fn("punyDecode", [this.bRef, I32, I32], [this.cbRef], (f, $) => {
      const [BY, F0, T] = [0, 1, 2];
      const F = f.local(I32);
      const OUT = f.local(this.cbRef);
      const WO = f.local(I32);
      const N = f.local(I32);
      const I = f.local(I32);
      const BIAS = f.local(I32);
      const EA = f.local(I32);
      const K = f.local(I32);
      const OLDI = f.local(I32);
      const W = f.local(I32);
      const DG = f.local(I32);
      const TT = f.local(I32);
      const C = f.local(I32);
      const J = f.local(I32);
      const GO = f.local(I32);
      const at = (i: X): X => $.agetU(this.B8, $.l(BY), i);
      const nul = (): void => $.ret($.nul(this.CB));
      const sdiv = (a: X, b: X): X => () => {
        a();
        b();
        $.c.i32DivS();
      };
      const srem = (a: X, b: X): X => () => {
        a();
        b();
        $.c.i32RemS();
      };
      $.put(F, $.l(F0));
      // "xn--" again is an error (whatwg/url#803)
      $.if($.andThen($.ge($.sub($.l(T), $.l(F)), $.i(4)), $.both($.both($.eq(at($.l(F)), $.i(120)), $.eq(at($.add($.l(F), $.i(1))), $.i(110))), $.both($.eq(at($.add($.l(F), $.i(2))), $.i(45)), $.eq(at($.add($.l(F), $.i(3))), $.i(45))))), nul);
      $.put(OUT, this.cbNew($, $.add($.sub($.l(T), $.l(F)), $.i(1))));
      $.put(N, $.i(128));
      $.put(BIAS, $.i(72));
      $.put(EA, $.i(-1));
      $.for(J, $.l(F), $.l(T), () => $.if($.eq(at($.l(J)), $.i(45)), () => $.put(EA, $.l(J))));
      $.if($.ge($.l(EA), $.i(0)), () => {
        $.for(J, $.l(F), $.l(EA), () => {
          $.if($.ge(at($.l(J)), $.i(0x80)), nul);
          this.cpush($, $.l(OUT), at($.l(J)));
          $.put(WO, $.add($.l(WO), $.i(1)));
        });
        $.put(F, $.add($.l(EA), $.i(1)));
      });
      $.while($.lt($.l(F), $.l(T)), () => {
        $.put(OLDI, $.l(I));
        $.put(W, $.i(1));
        $.put(K, $.i(36));
        $.put(GO, $.i(1));
        $.while($.l(GO), () => {
          $.if($.ge($.l(F), $.l(T)), nul);
          $.put(C, at($.l(F)));
          $.put(F, $.add($.l(F), $.i(1)));
          $.put(DG, $.sel(I32, $.both($.ge($.l(C), $.i(97)), $.le($.l(C), $.i(122))), $.sub($.l(C), $.i(97)), $.sel(I32, $.both($.ge($.l(C), $.i(48)), $.le($.l(C), $.i(57))), $.sub($.l(C), $.i(22)), $.i(-1))));
          $.if($.lt($.l(DG), $.i(0)), nul);
          $.if($.gt($.l(DG), sdiv($.sub($.i(0x7fffffff), $.l(I)), $.l(W))), nul);
          $.put(I, $.add($.l(I), $.mul($.l(DG), $.l(W))));
          $.put(TT, $.sel(I32, $.le($.l(K), $.l(BIAS)), $.i(1), $.sel(I32, $.ge($.l(K), $.add($.l(BIAS), $.i(26))), $.i(26), $.sub($.l(K), $.l(BIAS)))));
          $.if($.lt($.l(DG), $.l(TT)), () => $.put(GO, $.i(0)), () => {
            $.if($.gt($.l(W), sdiv($.i(0x7fffffff), $.sub($.i(36), $.l(TT)))), nul);
            $.put(W, $.mul($.l(W), $.sub($.i(36), $.l(TT))));
            $.put(K, $.add($.l(K), $.i(36)));
          });
        });
        $.put(BIAS, $.call(this.adaptFn(), $.sub($.l(I), $.l(OLDI)), $.add($.l(WO), $.i(1)), $.not($.l(OLDI))));
        $.if($.gt(sdiv($.l(I), $.add($.l(WO), $.i(1))), $.sub($.i(0x7fffffff), $.l(N))), nul);
        $.put(N, $.add($.l(N), sdiv($.l(I), $.add($.l(WO), $.i(1)))));
        $.put(I, srem($.l(I), $.add($.l(WO), $.i(1))));
        $.if($.ltU($.l(N), $.i(0x80)), nul);
        // out.insert(out.begin() + i, n)
        this.cpush($, $.l(OUT), $.i(0));
        $.put(J, $.sub(this.clen($, $.l(OUT)), $.i(1)));
        $.while($.gt($.l(J), $.l(I)), () => {
          this.cset($, $.l(OUT), $.l(J), this.cat($, $.l(OUT), $.sub($.l(J), $.i(1))));
          $.put(J, $.sub($.l(J), $.i(1)));
        });
        this.cset($, $.l(OUT), $.l(I), $.l(N));
        $.put(WO, $.add($.l(WO), $.i(1)));
        $.put(I, $.add($.l(I), $.i(1)));
      });
      $.do($.l(OUT));
    });
  },

  /** utf32_to_punycode(label) appended to out (bytes as code points);
   * false on failure. */
  punyEncodeFn(): number {
    return this.fn("punyEncode", [this.cbRef, this.cbRef], [I32], (f, $) => {
      const [IN, OUT] = [0, 1];
      const N = f.local(I32);
      const D = f.local(I32);
      const BIAS = f.local(I32);
      const H = f.local(I32);
      const B = f.local(I32);
      const I = f.local(I32);
      const C = f.local(I32);
      const M = f.local(I32);
      const Q = f.local(I32);
      const K = f.local(I32);
      const TT = f.local(I32);
      const GO = f.local(I32);
      const LEN = f.local(I32);
      const sdiv = (a: X, b: X): X => () => {
        a();
        b();
        $.c.i32DivS();
      };
      const srem = (a: X, b: X): X => () => {
        a();
        b();
        $.c.i32RemS();
      };
      const dch = (d: X): X => $.sel(I32, $.lt(d, $.i(26)), $.add(d, $.i(97)), $.add(d, $.i(22)));
      $.put(N, $.i(128));
      $.put(BIAS, $.i(72));
      $.put(LEN, this.clen($, $.l(IN)));
      $.for(I, $.i(0), $.l(LEN), () => {
        $.put(C, this.cat($, $.l(IN), $.l(I)));
        $.if($.ltU($.l(C), $.i(0x80)), () => {
          $.put(H, $.add($.l(H), $.i(1)));
          this.cpush($, $.l(OUT), $.l(C));
        });
        $.if($.either($.gtU($.l(C), $.i(0x10ffff)), $.both($.geU($.l(C), $.i(0xd800)), $.ltU($.l(C), $.i(0xe000)))), () => $.ret($.i(0)));
      });
      $.put(B, $.l(H));
      $.if($.gt($.l(B), $.i(0)), () => this.cpush($, $.l(OUT), $.i(45)));
      $.while($.lt($.l(H), $.l(LEN)), () => {
        $.put(M, $.i(0x10ffff));
        $.for(I, $.i(0), $.l(LEN), () => {
          $.put(C, this.cat($, $.l(IN), $.l(I)));
          $.if($.both($.geU($.l(C), $.l(N)), $.ltU($.l(C), $.l(M))), () => $.put(M, $.l(C)));
        });
        $.if($.gtU($.sub($.l(M), $.l(N)), sdiv($.sub($.i(0x7fffffff), $.l(D)), $.add($.l(H), $.i(1)))), () => $.ret($.i(0)));
        $.put(D, $.add($.l(D), $.mul($.sub($.l(M), $.l(N)), $.add($.l(H), $.i(1)))));
        $.put(N, $.l(M));
        $.for(I, $.i(0), $.l(LEN), () => {
          $.put(C, this.cat($, $.l(IN), $.l(I)));
          $.if($.ltU($.l(C), $.l(N)), () => {
            $.if($.eq($.l(D), $.i(0x7fffffff)), () => $.ret($.i(0)));
            $.put(D, $.add($.l(D), $.i(1)));
          });
          $.if($.eq($.l(C), $.l(N)), () => {
            $.put(Q, $.l(D));
            $.put(K, $.i(36));
            $.put(GO, $.i(1));
            $.while($.l(GO), () => {
              $.put(TT, $.sel(I32, $.le($.l(K), $.l(BIAS)), $.i(1), $.sel(I32, $.ge($.l(K), $.add($.l(BIAS), $.i(26))), $.i(26), $.sub($.l(K), $.l(BIAS)))));
              $.if($.lt($.l(Q), $.l(TT)), () => $.put(GO, $.i(0)), () => {
                this.cpush($, $.l(OUT), dch($.add($.l(TT), srem($.sub($.l(Q), $.l(TT)), $.sub($.i(36), $.l(TT))))));
                $.put(Q, sdiv($.sub($.l(Q), $.l(TT)), $.sub($.i(36), $.l(TT))));
                $.put(K, $.add($.l(K), $.i(36)));
              });
            });
            this.cpush($, $.l(OUT), dch($.l(Q)));
            $.put(BIAS, $.call(this.adaptFn(), $.l(D), $.add($.l(H), $.i(1)), $.eq($.l(H), $.l(B))));
            $.put(D, $.i(0));
            $.put(H, $.add($.l(H), $.i(1)));
          });
        });
        $.put(D, $.add($.l(D), $.i(1)));
        $.put(N, $.add($.l(N), $.i(1)));
      });
      $.do($.i(1));
    });
  },
} satisfies ThisType<IdnaBuilder> & PartMethods;

declare module "../url-idna.js" {
  interface IdnaBuilder {
    adaptFn: (typeof idnaPunycodePart)["adaptFn"];
    punyDecodeFn: (typeof idnaPunycodePart)["punyDecodeFn"];
    punyEncodeFn: (typeof idnaPunycodePart)["punyEncodeFn"];
  }
}
