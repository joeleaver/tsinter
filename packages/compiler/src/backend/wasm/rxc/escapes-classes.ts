/* RegexCompilerBuilder part: escapes and character classes:
 * lre_parse_escape, get_class_atom, the bracketed class and
 * re_emit_range.
 *
 * Installed on RegexCompilerBuilder.prototype by installPart (regex-compiler.ts). */
import { I32, type X } from "../asm.js";
import { fenceId, RX } from "../regex-compiler-tables.js";
import { REOP } from "../regex-opcodes.js";
import { C, CR_UNION } from "./constants.js";
import type { RegexCompilerBuilder } from "../regex-compiler.js";
import type { PartAccessors } from "../../../partial-class/install-part.js";

export const rxcEscapesClassesPart = {
  /* ── escapes, atoms, classes ────────────────────────────────────── */
  /** lre_parse_escape (libregexp.c:749): `p` just after the
   * backslash. The value, or -1; sets escNext. */
  get fParseEscape(): number {
    return this.fn("parseEscape", [I32, I32], [I32], ($) => {
      const P = 0;
      const ALLOW = 1;
      const C0 = $.local(I32);
      const CV = $.local(I32);
      const H = $.local(I32);
      const K = $.local(I32);
      const C1 = $.local(I32);
      const V = $.local(I32);
      const done = (): void => {
        this.gs($, "escNext", $.l(P));
        $.ret($.l(CV));
      };
      $.put(C0, this.ch($, $.l(P)));
      $.bump(P);
      for (const [ch, v] of [["b", 8], ["f", 0x0c], ["n", 0x0a], ["r", 0x0d], ["t", 9], ["v", 0x0b]] as const) {
        $.if($.eq($.l(C0), $.i(C(ch))), () => {
          $.put(CV, $.i(v));
          done();
        });
      }
      $.if($.eq($.l(C0), $.i(C("x"))), () => {
        $.put(H, this.hexVal($, this.ch($, $.l(P))));
        $.bump(P);
        $.if($.lt($.l(H), $.i(0)), () => $.ret($.i(-1)));
        $.put(CV, $.shl($.l(H), $.i(4)));
        $.put(H, this.hexVal($, this.ch($, $.l(P))));
        $.bump(P);
        $.if($.lt($.l(H), $.i(0)), () => $.ret($.i(-1)));
        $.put(CV, $.or($.l(CV), $.l(H)));
        done();
      });
      $.if($.eq($.l(C0), $.i(C("u"))), () => {
        $.if(
          $.both($.eq(this.ch($, $.l(P)), $.i(C("{"))), $.ne($.l(ALLOW), $.i(0))),
          () => {
            $.bump(P);
            $.put(CV, $.i(0));
            $.loop((brk) => {
              $.put(H, this.hexVal($, this.ch($, $.l(P))));
              $.bump(P);
              $.if($.lt($.l(H), $.i(0)), () => $.ret($.i(-1)));
              $.put(CV, $.or($.shl($.l(CV), $.i(4)), $.l(H)));
              $.if($.gt($.l(CV), $.i(0x10ffff)), () => $.ret($.i(-1)));
              $.if($.eq(this.ch($, $.l(P)), $.i(C("}"))), () => $.br(brk));
            });
            $.bump(P);
          },
          () => {
            $.put(CV, $.i(0));
            for (let k = 0; k < 4; k++) {
              $.put(H, this.hexVal($, this.ch($, $.l(P))));
              $.bump(P);
              $.if($.lt($.l(H), $.i(0)), () => $.ret($.i(-1)));
              $.put(CV, $.or($.shl($.l(CV), $.i(4)), $.l(H)));
            }
            $.if(
              $.andThen(
                $.both($.inR($.l(CV), 0xd800, 0xdbff), $.eq($.l(ALLOW), $.i(2))),
                $.both($.eq(this.ch($, $.l(P)), $.i(0x5c)), $.eq(this.ch($, $.add($.l(P), $.i(1))), $.i(C("u")))),
              ),
              () => {
                $.put(C1, $.i(0));
                $.put(K, $.i(0));
                $.loop((brk) => {
                  $.if($.ge($.l(K), $.i(4)), () => $.br(brk));
                  $.put(H, this.hexVal($, this.ch($, $.add($.add($.l(P), $.i(2)), $.l(K)))));
                  $.if($.lt($.l(H), $.i(0)), () => $.br(brk));
                  $.put(C1, $.or($.shl($.l(C1), $.i(4)), $.l(H)));
                  $.bump(K);
                });
                $.if($.both($.eq($.l(K), $.i(4)), $.inR($.l(C1), 0xdc00, 0xdfff)), () => {
                  $.bump(P, 6);
                  $.put(CV, $.add($.i(0x10000), $.add($.shl($.sub($.l(CV), $.i(0xd800)), $.i(10)), $.sub($.l(C1), $.i(0xdc00)))));
                });
              },
            );
          },
        );
        done();
      });
      $.if($.inR($.l(C0), 0x30, 0x37), () => {
        $.put(CV, $.sub($.l(C0), $.i(0x30)));
        $.if(
          $.eq($.l(ALLOW), $.i(2)),
          () => {
            $.if($.or($.ne($.l(CV), $.i(0)), this.isDigit($, this.ch($, $.l(P)))), () => $.ret($.i(-1)));
          },
          () => {
            $.loop((brk) => {
              $.put(V, this.ch($, $.l(P)));
              $.if($.not($.inR($.l(V), 0x30, 0x37)), () => $.br(brk));
              $.put(CV, $.or($.shl($.l(CV), $.i(3)), $.sub($.l(V), $.i(0x30))));
              $.bump(P);
              $.if($.ge($.l(CV), $.i(32)), () => $.br(brk));
              $.put(V, this.ch($, $.l(P)));
              $.if($.not($.inR($.l(V), 0x30, 0x37)), () => $.br(brk));
              $.put(CV, $.or($.shl($.l(CV), $.i(3)), $.sub($.l(V), $.i(0x30))));
              $.bump(P);
              $.br(brk);
            });
          },
        );
        done();
      });
      $.ret($.i(-1));
    });
  },

  /** get_class_atom (libregexp.c:1056). Status; on success
   * aKind 0 (aCp) or 1 (aCr, aDsw = the letter of a \d\D\s\S\w\W). */
  get fClassAtom(): number {
    return this.fn("classAtom", [I32, I32], [I32], ($) => {
      const P = 0;
      const INCLASS = 1;
      const C0 = $.local(I32);
      const ESC = $.local(I32);
      const CC = $.local(I32);
      const BS = $.local(I32);
      const V = $.local(I32);
      const ST = $.local(I32);
      this.gs($, "aDsw", $.i(0));
      $.if($.ge($.l(P), this.gg($, "len")), () => $.ret($.i(RX.UNTERMINATED_CLASS)));
      $.put(C0, this.ch($, $.l(P)));
      $.if($.ne($.l(C0), $.i(0x5c)), () => {
        this.normalChar($, $.l(P));
        $.ret($.i(0));
      });
      $.put(BS, $.l(P));
      $.bump(P);
      $.if($.ge($.l(P), this.gg($, "len")), () => $.ret($.i(RX.BACKSLASH_END)));
      $.put(ESC, this.ch($, $.l(P)));
      $.bump(P);
      $.if($.anyEq($.l(ESC), [C("d"), C("D"), C("s"), C("S"), C("w"), C("W")]), () => {
        this.gs($, "aKind", $.i(1));
        this.gs($, "aCr", $.call(this.fDsw, $.l(ESC)));
        this.gs($, "aDsw", $.l(ESC));
        this.gs($, "aNext", $.l(P));
        $.ret($.i(0));
      });
      $.if($.eq($.l(ESC), $.i(C("c"))), () => {
        $.put(CC, this.ch($, $.l(P)));
        $.if(
          $.or(
            $.or($.inR($.l(CC), 0x61, 0x7a), $.inR($.l(CC), 0x41, 0x5a)),
            $.and($.and($.or(this.isDigit($, $.l(CC)), $.eq($.l(CC), $.i(0x5f))), $.l(INCLASS)), $.not(this.gg($, "uni"))),
          ),
          () => {
            this.setChar($, $.and($.l(CC), $.i(0x1f)), $.add($.l(P), $.i(1)));
            $.ret($.i(0));
          },
        );
        $.if(this.gg($, "uni"), () => $.ret($.i(RX.INVALID_UNICODE_ESCAPE)));
        this.setChar($, $.i(0x5c), $.sub($.l(P), $.i(1)));
        $.ret($.i(0));
      });
      $.if($.eq($.l(ESC), $.i(C("-"))), () => {
        $.if($.both($.not($.l(INCLASS)), this.gg($, "uni")), () => $.ret($.i(RX.INVALID_ESCAPE)));
        this.setChar($, $.i(C("-")), $.l(P));
        $.ret($.i(0));
      });
      $.if($.anyEq($.l(ESC), [..."^$\\.*+?()[]{}|/"].map(C)), () => {
        this.setChar($, $.l(ESC), $.l(P));
        $.ret($.i(0));
      });
      $.if($.both($.anyEq($.l(ESC), [C("p"), C("P")]), this.gg($, "uni")), () => {
        $.put(ST, $.call(this.fUnicodeProperty, $.l(P), $.eq($.l(ESC), $.i(C("P")))));
        $.if($.both($.eq($.l(ST), $.i(RX.INVALID_PROP_NAME)), $.l(INCLASS)), () => $.ret($.i(RX.INVALID_PROP_NAME_CLASS)));
        $.if($.l(ST), () => $.ret($.l(ST)));
        this.gs($, "aKind", $.i(1));
        $.ret($.i(0));
      });
      // With named groups (or /u) `\k` is no identity escape, in a class
      // too: V8's "Invalid escape" (libregexp takes it as `k`).
      $.if($.both($.both($.l(INCLASS), $.eq($.l(ESC), $.i(C("k")))), $.or(this.gg($, "uni"), this.hasNamed($))), () => $.ret($.i(RX.INVALID_ESCAPE)));
      // default_escape
      $.put(V, $.call(this.fParseEscape, $.add($.l(BS), $.i(1)), $.sel(I32, this.gg($, "uni"), $.i(2), $.i(0))));
      $.if($.ge($.l(V), $.i(0)), () => {
        this.setChar($, $.l(V), this.gg($, "escNext"));
        $.ret($.i(0));
      });
      $.if(this.gg($, "uni"), () => {
        $.if($.eq($.l(ESC), $.i(C("u"))), () => $.ret($.i(RX.INVALID_UNICODE_ESCAPE)));
        // a legacy octal escape in a class: "Invalid decimal escape"
        $.if($.inR($.l(ESC), 0x30, 0x37), () => $.ret($.i(RX.INVALID_DECIMAL_ESCAPE)));
        $.ret($.i(RX.INVALID_ESCAPE));
      });
      this.normalChar($, $.add($.l(BS), $.i(1)));
      $.ret($.i(0));
    });
  },

  /** parseCharClass, `pos` at `[`; emits the class (with the
   * backward-direction prev wrap left to the caller). Status. */
  get fCharClass(): number {
    return this.fn("charClass", [I32], [I32], ($) => {
      const P = 0;
      const INV = $.local(I32);
      const CLOS = $.local(this.crRef());
      const RAW = $.local(this.crRef());
      const ANY_CLOS = $.local(I32);
      const ST = $.local(I32);
      const K1 = $.local(I32);
      const CP1 = $.local(I32);
      const CR1 = $.local(this.crRef());
      const D1 = $.local(I32);
      const CR = $.local(this.crRef());
      const addClos = (cr: X): void => {
        $.put(CLOS, this.crOp($, $.l(CLOS), cr, CR_UNION));
        $.put(ANY_CLOS, $.i(1));
      };
      const addA1 = (): void => {
        $.if(
          $.eq($.l(K1), $.i(1)),
          () =>
            $.if(
              $.l(D1),
              () => $.put(RAW, this.crOp($, $.l(RAW), $.l(CR1), CR_UNION)),
              () => addClos($.l(CR1)),
            ),
          () => addClos(this.crPair($, $.l(CP1), $.add($.l(CP1), $.i(1)))),
        );
      };
      $.bump(P);
      $.if($.eq(this.ch($, $.l(P)), $.i(C("^"))), () => {
        $.bump(P);
        $.put(INV, $.i(1));
      });
      $.put(CLOS, $.anew(this.crT, $.i(0)));
      $.put(RAW, $.anew(this.crT, $.i(0)));
      $.loop((brk, cont) => {
        $.if($.ge($.l(P), this.gg($, "len")), () => $.ret($.i(RX.UNTERMINATED_CLASS)));
        $.if($.eq(this.ch($, $.l(P)), $.i(C("]"))), () => $.br(brk));
        this.chk($, ST, $.call(this.fClassAtom, $.l(P), $.i(1)));
        $.put(K1, this.gg($, "aKind"));
        $.put(CP1, this.gg($, "aCp"));
        $.put(CR1, this.gg($, "aCr"));
        $.put(D1, this.gg($, "aDsw"));
        $.put(P, this.gg($, "aNext"));
        $.if($.both($.eq(this.ch($, $.l(P)), $.i(C("-"))), $.ne(this.ch($, $.add($.l(P), $.i(1))), $.i(C("]")))), () => {
          // Under /u V8 parses the range's end before rejecting a class
          // escape at either end ("Invalid character class").
          $.if($.both($.eq($.l(K1), $.i(1)), this.gg($, "uni")), () => {
            this.chk($, ST, $.call(this.fClassAtom, $.add($.l(P), $.i(1)), $.i(1)));
            $.ret($.i(RX.INVALID_CLASS));
          });
          // Without /u a class escape at either end of a range is Annex B
          // (family 8, class-range-escape): V8 reads the far end as one
          // more class atom and the `-` as a literal (ParseCharacterClass,
          // "treat the '-' verbatim"), where libregexp starts a new range
          // at the far end (`[\d-d-a]` parses in V8, not in libregexp).
          // The family is fenced, but only once the whole pattern has
          // parsed: a later syntax error is V8's verdict (`[\w-a][a` is
          // "Unterminated character class"), so the parse goes on V8's way
          // and compile() fences on creSeen. The class built meanwhile is
          // never used.
          $.if($.eq($.l(K1), $.i(1)), () => {
            this.chk($, ST, $.call(this.fClassAtom, $.add($.l(P), $.i(1)), $.i(1)));
            this.gs($, "creSeen", $.i(1));
            $.put(P, this.gg($, "aNext"));
            $.br(cont);
          });
          this.chk($, ST, $.call(this.fClassAtom, $.add($.l(P), $.i(1)), $.i(1)));
          $.if($.eq(this.gg($, "aKind"), $.i(1)), () => {
            $.if(this.gg($, "uni"), () => $.ret($.i(RX.INVALID_CLASS)));
            this.gs($, "creSeen", $.i(1));
            $.put(P, this.gg($, "aNext"));
            $.br(cont);
          });
          $.if($.lt(this.gg($, "aCp"), $.l(CP1)), () => $.ret($.i(RX.RANGE_ORDER)));
          addClos(this.crPair($, $.l(CP1), $.add(this.gg($, "aCp"), $.i(1))));
          $.put(P, this.gg($, "aNext"));
          $.br(cont);
        });
        addA1();
      });
      $.bump(P);
      $.put(CR, $.l(CLOS));
      $.if($.both(this.gg($, "ic"), $.l(ANY_CLOS)), () => {
        $.if(this.gg($, "uni"), () => this.gs($, "uniIcMod", $.i(1)));
        $.put(CR, $.call(this.fCaseClose, $.l(CR)));
      });
      $.put(CR, this.crOp($, $.l(CR), $.l(RAW), CR_UNION));
      $.if($.l(INV), () => $.put(CR, $.call(this.fCrInvert, $.l(CR))));
      this.gs($, "pos", $.l(P));
      $.ret($.call(this.fEmitRange, $.l(CR), this.gg($, "ic")));
    });
  },

  /** re_emit_range (libregexp.c:1235). Status. */
  get fEmitRange(): number {
    return this.fn("emitRange", [this.crRef(), I32], [I32], ($) => {
      const CR = 0;
      const IC = 1;
      const L = $.local(I32);
      const N = $.local(I32);
      const HIGH = $.local(I32);
      const I = $.local(I32);
      const HI = $.local(I32);
      const at = (x: X): X => $.aget(this.crT, $.l(CR), x);
      $.put(L, $.alen($.l(CR)));
      $.put(N, $.shrU($.l(L), $.i(1)));
      $.if($.ge($.l(N), $.i(65535)), () => $.ret($.i(fenceId("too-many-ranges"))));
      $.if($.not($.l(N)), () => {
        this.e8($, $.i(REOP.char32));
        $.run(this.fEmit32, $.i(-1));
        $.ret($.i(0));
      });
      $.put(HIGH, at($.sub($.l(L), $.i(1))));
      $.if($.eq($.l(HIGH), $.i(-1)), () => $.put(HIGH, at($.sub($.l(L), $.i(2)))));
      $.if(
        $.leU($.l(HIGH), $.i(0xffff)),
        () => {
          this.e8($, $.sel(I32, $.l(IC), $.i(REOP.range_i), $.i(REOP.range)));
          $.run(this.fEmit16, $.l(N));
          $.put(I, $.i(0));
          $.while($.lt($.l(I), $.l(L)), () => {
            $.run(this.fEmit16, at($.l(I)));
            $.put(HI, $.sub(at($.add($.l(I), $.i(1))), $.i(1)));
            $.if($.eq($.l(HI), $.i(-2)), () => $.put(HI, $.i(0xffff)));
            $.run(this.fEmit16, $.l(HI));
            $.bump(I, 2);
          });
        },
        () => {
          this.e8($, $.sel(I32, $.l(IC), $.i(REOP.range32_i), $.i(REOP.range32)));
          $.run(this.fEmit16, $.l(N));
          $.put(I, $.i(0));
          $.while($.lt($.l(I), $.l(L)), () => {
            $.run(this.fEmit32, at($.l(I)));
            $.run(this.fEmit32, $.sub(at($.add($.l(I), $.i(1))), $.i(1)));
            $.bump(I, 2);
          });
        },
      );
      $.ret($.i(0));
    });
  },
} satisfies ThisType<RegexCompilerBuilder> & PartAccessors;

declare module "../regex-compiler.js" {
  interface RegexCompilerBuilder {
    readonly fParseEscape: (typeof rxcEscapesClassesPart)["fParseEscape"];
    readonly fClassAtom: (typeof rxcEscapesClassesPart)["fClassAtom"];
    readonly fCharClass: (typeof rxcEscapesClassesPart)["fCharClass"];
    readonly fEmitRange: (typeof rxcEscapesClassesPart)["fEmitRange"];
  }
}
