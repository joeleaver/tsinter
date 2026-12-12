/* RegexCompilerBuilder part: the non-group atoms: a literal character, a
 * class atom outside brackets, and the back references (\k<name>, \0,
 * \1-\9).
 *
 * Installed on RegexCompilerBuilder.prototype by installPart (regex-compiler.ts). */
import { I32, type X } from "../asm.js";
import { RX } from "../regex-compiler-tables.js";
import { REOP } from "../regex-opcodes.js";
import { C, K_ATOM } from "./constants.js";
import type { RegexCompilerBuilder } from "../regex-compiler.js";
import type { PartAccessors } from "../../../partial-class/install-part.js";

export const rxcAtomsPart = {
  /* ── terms ──────────────────────────────────────────────────────── */
  /** A literal character atom (canonicalized under /i). Status. */
  get fEmitLiteral(): number {
    return this.fn("emitLiteral", [I32, I32], [I32], ($) => {
      const CP = 0;
      const BACK = 1;
      this.prevIf($, BACK);
      $.if(this.gg($, "ic"), () => {
        $.if(this.gg($, "uni"), () => this.gs($, "uniIcMod", $.i(1)));
        $.put(CP, $.call(this.canonFn(), $.l(CP)));
      });
      $.if(
        $.le($.l(CP), $.i(0xffff)),
        () => {
          this.e8($, $.sel(I32, this.gg($, "ic"), $.i(REOP.char_i), $.i(REOP.char)));
          $.run(this.fEmit16, $.l(CP));
        },
        () => {
          this.e8($, $.sel(I32, this.gg($, "ic"), $.i(REOP.char32_i), $.i(REOP.char32)));
          $.run(this.fEmit32, $.l(CP));
        },
      );
      this.prevIf($, BACK);
      this.modIf($, $.ne(this.gg($, "ic"), this.gg($, "topIc")));
      this.gs($, "termKind", $.i(K_ATOM));
      $.ret($.i(0));
    });
  },

  /** parseClassAtomTerm: a class atom outside brackets. Status. */
  get fClassAtomTerm(): number {
    return this.fn("classAtomTerm", [I32, I32], [I32], ($) => {
      const P = 0;
      const BACK = 1;
      const ST = $.local(I32);
      const D = $.local(I32);
      const CR = $.local(this.crRef());
      this.chk($, ST, $.call(this.fClassAtom, $.l(P), $.i(0)));
      this.gs($, "pos", this.gg($, "aNext"));
      $.if($.not(this.gg($, "aKind")), () => $.ret($.call(this.fEmitLiteral, this.gg($, "aCp"), $.l(BACK))));
      this.prevIf($, BACK);
      $.put(D, this.gg($, "aDsw"));
      $.put(CR, this.gg($, "aCr"));
      $.if(
        $.eq($.l(D), $.i(C("s"))),
        () => this.e8($, $.i(REOP.space)),
        () =>
          $.if(
            $.eq($.l(D), $.i(C("S"))),
            () => this.e8($, $.i(REOP.not_space)),
            () => {
              $.if($.both($.not($.l(D)), this.gg($, "ic")), () => {
                $.if(this.gg($, "uni"), () => this.gs($, "uniIcMod", $.i(1)));
                $.put(CR, $.call(this.fCaseClose, $.l(CR)));
              });
              this.chk($, ST, $.call(this.fEmitRange, $.l(CR), this.gg($, "ic")));
            },
          ),
      );
      this.prevIf($, BACK);
      this.modIf($, $.ne(this.gg($, "ic"), this.gg($, "topIc")));
      this.gs($, "termKind", $.i(K_ATOM));
      $.ret($.i(0));
    });
  },

  /** \k<name> (libregexp.c re_parse_term's `k` arm and find_group_name :1769), `p` at the backslash. */
  get fNamedBackref(): number {
    return this.fn("namedBackref", [I32, I32], [I32], ($) => {
      const P = 0;
      const BACK = 1;
      const NAME = $.local(this.ref(this.strT));
      const NEXT = $.local(I32);
      const I = $.local(I32);
      const GN = $.local(I32);
      const strict = (): X => $.or(this.gg($, "uni"), this.hasNamed($));
      $.if($.ne(this.ch($, $.add($.l(P), $.i(2))), $.i(C("<"))), () => {
        $.if(strict(), () => $.ret($.i(RX.INVALID_NAMED_REF)));
        $.ret($.call(this.fClassAtomTerm, $.l(P), $.l(BACK)));
      });
      $.put(GN, $.call(this.fGroupName, $.add($.l(P), $.i(3))));
      $.if($.l(GN), () => {
        $.if(strict(), () => $.ret($.sel(I32, $.eq($.l(GN), $.i(2)), $.i(RX.INVALID_UNICODE_ESCAPE), $.i(RX.INVALID_CAP_NAME))));
        $.ret($.call(this.fClassAtomTerm, $.l(P), $.l(BACK)));
      });
      $.put(NAME, this.gg($, "nameStr"));
      $.put(NEXT, this.gg($, "nameNext"));
      $.drop($.call(this.fScanCaptures, $.l(NAME)));
      this.gs($, "termKind", $.i(K_ATOM));
      $.if($.not(this.gg($, "matchCount")), () => {
        $.if($.or(this.gg($, "uni"), this.gg($, "scanHasNamed")), () => {
          // V8 reports an undefined name after the whole pattern parsed.
          this.gs($, "deferredK", $.i(1));
          this.gs($, "pos", $.l(NEXT));
          this.emitBackrefOp($, BACK);
          this.e8($, $.i(0));
          $.ret($.i(0));
        });
        $.ret($.call(this.fClassAtomTerm, $.l(P), $.l(BACK)));
      });
      this.gs($, "pos", $.l(NEXT));
      this.emitBackrefOp($, BACK);
      this.e8($, this.gg($, "matchCount"));
      $.for(I, $.i(0), this.gg($, "matchCount"), () => this.e8($, $.aget(this.crT, this.gg($, "match"), $.l(I))));
      $.ret($.i(0));
    });
  },

  /** \0 (libregexp.c re_parse_term's `0` arm). */
  get fZeroEscape(): number {
    return this.fn("zeroEscape", [I32, I32], [I32], ($) => {
      const BS = 0;
      const BACK = 1;
      const P = $.local(I32);
      const CV = $.local(I32);
      const D = $.local(I32);
      $.put(P, $.add($.l(BS), $.i(2)));
      $.if(
        this.gg($, "uni"),
        () => $.if(this.isDigit($, this.ch($, $.l(P))), () => $.ret($.i(RX.INVALID_DECIMAL_ESCAPE))),
        () => {
          $.put(D, this.ch($, $.l(P)));
          $.if($.inR($.l(D), 0x30, 0x37), () => {
            $.put(CV, $.sub($.l(D), $.i(0x30)));
            $.bump(P);
            $.put(D, this.ch($, $.l(P)));
            $.if($.inR($.l(D), 0x30, 0x37), () => {
              $.put(CV, $.add($.shl($.l(CV), $.i(3)), $.sub($.l(D), $.i(0x30))));
              $.bump(P);
            });
          });
        },
      );
      this.gs($, "pos", $.l(P));
      $.ret($.call(this.fEmitLiteral, $.l(CV), $.l(BACK)));
    });
  },

  /** \1-\9 (libregexp.c re_parse_term's digit arm). */
  get fNumberedBackref(): number {
    return this.fn("numberedBackref", [I32, I32], [I32], ($) => {
      const BS = 0;
      const BACK = 1;
      const DS = $.local(I32);
      const V = $.local(I32);
      const P = $.local(I32);
      const CV = $.local(I32);
      const D = $.local(I32);
      $.put(DS, $.add($.l(BS), $.i(1)));
      $.put(V, $.call(this.fDigitsSigned, $.l(DS)));
      $.put(P, this.gg($, "digNext"));
      $.if($.both($.ge($.l(V), $.i(0)), $.lt($.l(V), this.totalCaptures($))), () => {
        this.gs($, "pos", $.l(P));
        this.emitBackrefOp($, BACK);
        this.e8($, $.i(1));
        this.e8($, $.l(V));
        this.gs($, "termKind", $.i(K_ATOM));
        $.ret($.i(0));
      });
      $.if(this.gg($, "uni"), () => $.ret($.i(RX.INVALID_ESCAPE)));
      $.put(P, $.l(DS));
      $.put(D, this.ch($, $.l(P)));
      $.if(
        $.le($.l(D), $.i(C("7"))),
        () => {
          $.if($.le($.l(D), $.i(C("3"))), () => {
            $.put(CV, $.sub($.l(D), $.i(0x30)));
            $.bump(P);
          });
          $.put(D, this.ch($, $.l(P)));
          $.if($.inR($.l(D), 0x30, 0x37), () => {
            $.put(CV, $.add($.shl($.l(CV), $.i(3)), $.sub($.l(D), $.i(0x30))));
            $.bump(P);
            $.put(D, this.ch($, $.l(P)));
            $.if($.inR($.l(D), 0x30, 0x37), () => {
              $.put(CV, $.add($.shl($.l(CV), $.i(3)), $.sub($.l(D), $.i(0x30))));
              $.bump(P);
            });
          });
        },
        () => {
          $.put(CV, $.l(D));
          $.bump(P);
        },
      );
      this.gs($, "pos", $.l(P));
      $.ret($.call(this.fEmitLiteral, $.l(CV), $.l(BACK)));
    });
  },
} satisfies ThisType<RegexCompilerBuilder> & PartAccessors;

declare module "../regex-compiler.js" {
  interface RegexCompilerBuilder {
    readonly fEmitLiteral: (typeof rxcAtomsPart)["fEmitLiteral"];
    readonly fClassAtomTerm: (typeof rxcAtomsPart)["fClassAtomTerm"];
    readonly fNamedBackref: (typeof rxcAtomsPart)["fNamedBackref"];
    readonly fZeroEscape: (typeof rxcAtomsPart)["fZeroEscape"];
    readonly fNumberedBackref: (typeof rxcAtomsPart)["fNumberedBackref"];
  }
}
