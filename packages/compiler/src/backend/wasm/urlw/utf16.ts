/* UrlEngine part: the UTF-16 buffer (code units into a string), the
 * well-formed check, UTF-8 decoding, the strict decodeURIComponent and
 * querystring's unescape (qsUnescape).
 *
 * Installed on UrlEngine.prototype by installPart (url-whatwg.ts). */
import { A, type X } from "../asm.js";
import { I32 } from "../module.js";
import { OB_A, OB_N } from "./layout.js";
import type { UrlEngine } from "../url-whatwg.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const urlwUtf16Part = {
  ubNew($: A): X {
    return $.new_(this.UB, $.anew(this.S, $.i(16)), $.i(0));
  },

  /** The buffer's length in code units (querystring.ts reads it). */
  ubLen($: A, ub: X): X {
    return $.get(this.UB, OB_N, ub);
  },

  ubPushFn(): number {
    return this.fn("ubPush", [this.ubRef, I32], [], (f, $) => {
      const [O, V] = [0, 1];
      const N = f.local(I32);
      const NA = f.local(this.sRef);
      $.put(N, $.get(this.UB, OB_N, $.l(O)));
      $.if($.ge($.l(N), $.alen($.get(this.UB, OB_A, $.l(O)))), () => {
        $.put(NA, $.anew(this.S, $.add($.mul($.l(N), $.i(2)), $.i(8))));
        $.do($.l(NA), $.i(0), $.get(this.UB, OB_A, $.l(O)), $.i(0), $.l(N));
        $.c.arrayCopy(this.S, this.S);
        $.set(this.UB, OB_A, $.l(O), $.l(NA));
      });
      $.aset(this.S, $.get(this.UB, OB_A, $.l(O)), $.l(N), $.l(V));
      $.set(this.UB, OB_N, $.l(O), $.add($.l(N), $.i(1)));
    });
  },

  upush($: A, ub: X, v: X): void {
    $.run(this.ubPushFn(), ub, v);
  },

  /** ub += str[from, to) */
  ubAppendFn(): number {
    return this.fn("ubAppend", [this.ubRef, this.sRef, I32, I32], [], (f, $) => {
      const [O, STR, FROM, TO] = [0, 1, 2, 3];
      const I = f.local(I32);
      $.for(I, $.l(FROM), $.l(TO), () => this.upush($, $.l(O), $.agetU(this.S, $.l(STR), $.l(I))));
    });
  },

  ubToStrFn(): number {
    return this.fn("ubToStr", [this.ubRef], [this.sRef], (f, $) => {
      const O = 0;
      const R = f.local(this.sRef);
      $.put(R, $.anew(this.S, $.get(this.UB, OB_N, $.l(O))));
      $.do($.l(R), $.i(0), $.get(this.UB, OB_A, $.l(O)), $.i(0), $.get(this.UB, OB_N, $.l(O)));
      $.c.arrayCopy(this.S, this.S);
      $.do($.l(R));
    });
  },

  /** ub += code point (a pair above U+FFFF) */
  ubPushCpFn(): number {
    return this.fn("ubPushCp", [this.ubRef, I32], [], (_f, $) => {
      const [O, C] = [0, 1];
      $.if($.lt($.l(C), $.i(0x10000)), () => this.upush($, $.l(O), $.l(C)), () => {
        this.upush($, $.l(O), $.add($.i(0xd800), $.shrU($.sub($.l(C), $.i(0x10000)), $.i(10))));
        this.upush($, $.l(O), $.add($.i(0xdc00), $.and($.sub($.l(C), $.i(0x10000)), $.i(0x3ff))));
      });
    });
  },

  /** String.prototype.toWellFormed */
  wellFormedFn(): number {
    return this.fn("wellFormed", [this.sRef], [this.sRef], (f, $) => {
      const STR = 0;
      const R = f.local(this.sRef);
      const I = f.local(I32);
      const N = f.local(I32);
      const C = f.local(I32);
      const cu = (i: X): X => $.agetU(this.S, $.l(STR), i);
      $.put(N, $.alen($.l(STR)));
      $.put(R, $.l(STR));
      $.put(I, $.i(0));
      $.while($.lt($.l(I), $.l(N)), () => {
        $.put(C, cu($.l(I)));
        $.if($.eq($.and($.l(C), $.i(0xfc00)), $.i(0xd800)), () => {
          $.if($.andThen($.lt($.add($.l(I), $.i(1)), $.l(N)), $.eq($.and(cu($.add($.l(I), $.i(1))), $.i(0xfc00)), $.i(0xdc00))), () => {
            $.put(I, $.add($.l(I), $.i(1)));
          }, () => this.wfFix($, R, STR, I, N));
        }, () => {
          $.if($.eq($.and($.l(C), $.i(0xfc00)), $.i(0xdc00)), () => this.wfFix($, R, STR, I, N));
        });
        $.put(I, $.add($.l(I), $.i(1)));
      });
      $.do($.l(R));
    });
  },

  /** Copy-on-first-write, then U+FFFD at R[I]. */
  wfFix($: A, R: number, STR: number, I: number, N: number): void {
    $.if($.refEq($.l(R), $.l(STR)), () => {
      $.put(R, $.anew(this.S, $.l(N)));
      $.do($.l(R), $.i(0), $.l(STR), $.i(0), $.l(N));
      $.c.arrayCopy(this.S, this.S);
    });
    $.aset(this.S, $.l(R), $.l(I), $.i(0xfffd));
  },

  /** WHATWG UTF-8 decode (replacement per maximal subpart) of
   * bytes[0, n) — Buffer#toString('utf8'). */
  utf8DecodeFn(): number {
    return this.fn("utf8Decode", [this.bRef, I32], [this.sRef], (f, $) => {
      const [BY, N] = [0, 1];
      const O = f.local(this.ubRef);
      const I = f.local(I32);
      const B = f.local(I32);
      const NEED = f.local(I32);
      const SEEN = f.local(I32);
      const CP = f.local(I32);
      const LO = f.local(I32);
      const HI = f.local(I32);
      $.put(O, this.ubNew($));
      $.put(LO, $.i(0x80));
      $.put(HI, $.i(0xbf));
      $.put(I, $.i(0));
      $.while($.lt($.l(I), $.l(N)), () => {
        $.put(B, this.u8($, $.l(BY), $.l(I)));
        $.if($.not($.l(NEED)), () => {
          $.if($.le($.l(B), $.i(0x7f)), () => this.upush($, $.l(O), $.l(B)), () => {
            $.if($.both($.ge($.l(B), $.i(0xc2)), $.le($.l(B), $.i(0xdf))), () => {
              $.put(NEED, $.i(1));
              $.put(CP, $.and($.l(B), $.i(0x1f)));
            }, () => {
              $.if($.both($.ge($.l(B), $.i(0xe0)), $.le($.l(B), $.i(0xef))), () => {
                $.if($.eq($.l(B), $.i(0xe0)), () => $.put(LO, $.i(0xa0)));
                $.if($.eq($.l(B), $.i(0xed)), () => $.put(HI, $.i(0x9f)));
                $.put(NEED, $.i(2));
                $.put(CP, $.and($.l(B), $.i(0xf)));
              }, () => {
                $.if($.both($.ge($.l(B), $.i(0xf0)), $.le($.l(B), $.i(0xf4))), () => {
                  $.if($.eq($.l(B), $.i(0xf0)), () => $.put(LO, $.i(0x90)));
                  $.if($.eq($.l(B), $.i(0xf4)), () => $.put(HI, $.i(0x8f)));
                  $.put(NEED, $.i(3));
                  $.put(CP, $.and($.l(B), $.i(7)));
                }, () => this.upush($, $.l(O), $.i(0xfffd)));
              });
            });
          });
          $.put(I, $.add($.l(I), $.i(1)));
        }, () => {
          $.if($.not($.both($.ge($.l(B), $.l(LO)), $.le($.l(B), $.l(HI)))), () => {
            $.put(CP, $.i(0));
            $.put(NEED, $.i(0));
            $.put(SEEN, $.i(0));
            $.put(LO, $.i(0x80));
            $.put(HI, $.i(0xbf));
            this.upush($, $.l(O), $.i(0xfffd));
            // the byte is processed again
          }, () => {
            $.put(LO, $.i(0x80));
            $.put(HI, $.i(0xbf));
            $.put(CP, $.or($.shl($.l(CP), $.i(6)), $.and($.l(B), $.i(0x3f))));
            $.put(SEEN, $.add($.l(SEEN), $.i(1)));
            $.if($.eq($.l(SEEN), $.l(NEED)), () => {
              $.run(this.ubPushCpFn(), $.l(O), $.l(CP));
              $.put(CP, $.i(0));
              $.put(NEED, $.i(0));
              $.put(SEEN, $.i(0));
            });
            $.put(I, $.add($.l(I), $.i(1)));
          });
        });
      });
      $.if($.l(NEED), () => this.upush($, $.l(O), $.i(0xfffd)));
      $.do($.call(this.ubToStrFn(), $.l(O)));
    });
  },

  isHex16($: A, c: X): X {
    return $.both($.lt(c, $.i(128)), this.isHexDigit($, c));
  },

  /** decodeURIComponent without the throw: the decoded string, or null
   * where it would throw URIError. */
  strictDecodeFn(): number {
    return this.fn("strictDecode", [this.sRef], [this.sRef], (f, $) => {
      const STR = 0;
      const O = f.local(this.ubRef);
      const I = f.local(I32);
      const N = f.local(I32);
      const C = f.local(I32);
      const B = f.local(I32);
      const K = f.local(I32);
      const CNT = f.local(I32);
      const CP = f.local(I32);
      const cu = (i: X): X => $.agetU(this.S, $.l(STR), i);
      // one %XX at I, or -1
      const esc = (): X => $.sel(I32,
        $.andThen($.le($.add($.l(I), $.i(3)), $.l(N)), $.both($.eq(cu($.l(I)), $.i(37)), $.both(this.isHex16($, cu($.add($.l(I), $.i(1)))), this.isHex16($, cu($.add($.l(I), $.i(2))))))),
        $.add($.mul(this.hexVal($, cu($.add($.l(I), $.i(1)))), $.i(16)), this.hexVal($, cu($.add($.l(I), $.i(2))))),
        $.i(-1));
      const nul = (): void => $.ret($.nul(this.S));
      $.put(O, this.ubNew($));
      $.put(N, $.alen($.l(STR)));
      $.while($.lt($.l(I), $.l(N)), () => {
        $.put(C, cu($.l(I)));
        $.if($.ne($.l(C), $.i(37)), () => {
          this.upush($, $.l(O), $.l(C));
          $.put(I, $.add($.l(I), $.i(1)));
        }, () => {
          $.put(B, esc());
          $.if($.lt($.l(B), $.i(0)), nul);
          $.put(I, $.add($.l(I), $.i(3)));
          $.if($.lt($.l(B), $.i(0x80)), () => this.upush($, $.l(O), $.l(B)), () => {
            $.put(CNT, $.sel(I32, $.eq($.and($.l(B), $.i(0xe0)), $.i(0xc0)), $.i(2), $.sel(I32, $.eq($.and($.l(B), $.i(0xf0)), $.i(0xe0)), $.i(3), $.sel(I32, $.eq($.and($.l(B), $.i(0xf8)), $.i(0xf0)), $.i(4), $.i(0)))));
            $.if($.not($.l(CNT)), nul);
            $.put(CP, $.and($.l(B), $.shrU($.i(0xff), $.add($.l(CNT), $.i(1)))));
            $.for(K, $.i(1), $.l(CNT), () => {
              $.put(B, esc());
              $.if($.orElse($.lt($.l(B), $.i(0)), $.ne($.and($.l(B), $.i(0xc0)), $.i(0x80))), nul);
              $.put(I, $.add($.l(I), $.i(3)));
              $.put(CP, $.or($.shl($.l(CP), $.i(6)), $.and($.l(B), $.i(0x3f))));
            });
            // overlong, surrogate, out of range
            $.if($.lt($.l(CP), $.sel(I32, $.eq($.l(CNT), $.i(2)), $.i(0x80), $.sel(I32, $.eq($.l(CNT), $.i(3)), $.i(0x800), $.i(0x10000)))), nul);
            $.if($.both($.ge($.l(CP), $.i(0xd800)), $.le($.l(CP), $.i(0xdfff))), nul);
            $.if($.gt($.l(CP), $.i(0x10ffff)), nul);
            $.run(this.ubPushCpFn(), $.l(O), $.l(CP));
          });
        });
      });
      $.do($.call(this.ubToStrFn(), $.l(O)));
    });
  },

  /** querystring.unescape (qsUnescape): decodeURIComponent, else
   * unescapeBuffer(s).toString(). */
  qsUnescapeFn(): number {
    return this.fn("qsUnescape", [this.sRef], [this.sRef], (f, $) => {
      const STR = 0;
      const R = f.local(this.sRef);
      const OUT = f.local(this.bRef);
      const I = f.local(I32);
      const OI = f.local(I32);
      const N = f.local(I32);
      const C = f.local(I32);
      const HH = f.local(I32);
      const HL = f.local(I32);
      const cu = (i: X): X => $.agetU(this.S, $.l(STR), i);
      const unhex = (c: X): X => $.sel(I32, this.isHex16($, c), this.hexVal($, c), $.i(-1));
      $.put(R, $.call(this.strictDecodeFn(), $.l(STR)));
      $.if($.notNull($.l(R)), () => $.ret($.l(R)));
      $.put(N, $.alen($.l(STR)));
      $.put(OUT, $.anew(this.B8, $.l(N)));
      $.while($.lt($.l(I), $.l(N)), () => {
        $.put(C, cu($.l(I)));
        $.if($.both($.eq($.l(C), $.i(37)), $.lt($.l(I), $.sub($.l(N), $.i(2)))), () => {
          $.put(I, $.add($.l(I), $.i(1)));
          $.put(C, cu($.l(I)));
          $.put(HH, unhex($.l(C)));
          $.if($.lt($.l(HH), $.i(0)), () => {
            $.put(C, $.i(37)); // '%', then this character is read again
            $.put(I, $.sub($.l(I), $.i(1)));
          }, () => {
            $.put(I, $.add($.l(I), $.i(1)));
            $.put(HL, unhex(cu($.l(I))));
            $.if($.lt($.l(HL), $.i(0)), () => {
              $.put(C, $.i(37));
              $.put(I, $.sub($.l(I), $.i(2)));
            }, () => $.put(C, $.add($.mul($.l(HH), $.i(16)), $.l(HL))));
          });
        });
        $.aset(this.B8, $.l(OUT), $.l(OI), $.l(C));
        $.put(OI, $.add($.l(OI), $.i(1)));
        $.put(I, $.add($.l(I), $.i(1)));
      });
      $.do($.call(this.utf8DecodeFn(), $.l(OUT), $.l(OI)));
    });
  },
} satisfies ThisType<UrlEngine> & PartMethods;

declare module "../url-whatwg.js" {
  interface UrlEngine {
    ubNew: (typeof urlwUtf16Part)["ubNew"];
    ubLen: (typeof urlwUtf16Part)["ubLen"];
    ubPushFn: (typeof urlwUtf16Part)["ubPushFn"];
    upush: (typeof urlwUtf16Part)["upush"];
    ubAppendFn: (typeof urlwUtf16Part)["ubAppendFn"];
    ubToStrFn: (typeof urlwUtf16Part)["ubToStrFn"];
    ubPushCpFn: (typeof urlwUtf16Part)["ubPushCpFn"];
    wellFormedFn: (typeof urlwUtf16Part)["wellFormedFn"];
    wfFix: (typeof urlwUtf16Part)["wfFix"];
    utf8DecodeFn: (typeof urlwUtf16Part)["utf8DecodeFn"];
    isHex16: (typeof urlwUtf16Part)["isHex16"];
    strictDecodeFn: (typeof urlwUtf16Part)["strictDecodeFn"];
    qsUnescapeFn: (typeof urlwUtf16Part)["qsUnescapeFn"];
  }
}
