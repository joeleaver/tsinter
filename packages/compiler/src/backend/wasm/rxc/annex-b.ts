/* RegexCompilerBuilder part: Annex-B family classification after the
 * strict parse failed (brace leniency, legacy numerics, lenient
 * controls, class-range escapes; a tier policy, no libregexp
 * counterpart).
 *
 * Installed on RegexCompilerBuilder.prototype by installPart (regex-compiler.ts). */
import { I32 } from "../asm.js";
import { fenceId } from "../regex-compiler-tables.js";
import { C } from "./constants.js";
import type { RegexCompilerBuilder } from "../regex-compiler.js";
import type { PartAccessors } from "../../../partial-class/install-part.js";

export const rxcAnnexBPart = {
  /* ── Annex-B family classification (a tier policy, no libregexp counterpart) ───────── */

  get fBraceLeniency(): number {
    return this.fn("braceLeniency", [], [I32], ($) => {
      const I = $.local(I32);
      const J = $.local(I32);
      const INC = $.local(I32);
      const CC = $.local(I32);
      $.whileL($.lt($.l(I), this.gg($, "len")), (_brk, cont) => {
        $.put(CC, this.ch($, $.l(I)));
        $.if($.eq($.l(CC), $.i(0x5c)), () => {
          $.bump(I, 2);
          $.br(cont);
        });
        $.if($.l(INC), () => {
          $.if($.eq($.l(CC), $.i(C("]"))), () => $.put(INC, $.i(0)));
          $.bump(I);
          $.br(cont);
        });
        $.if($.eq($.l(CC), $.i(C("["))), () => {
          $.put(INC, $.i(1));
          $.bump(I);
          $.br(cont);
        });
        $.if($.anyEq($.l(CC), [C("]"), C("}")]), () => $.ret($.i(1)));
        $.if($.eq($.l(CC), $.i(C("{"))), () => {
          $.put(J, $.add($.l(I), $.i(1)));
          $.if($.not(this.isDigit($, this.ch($, $.l(J)))), () => $.ret($.i(2)));
          $.while(this.isDigit($, this.ch($, $.l(J))), () => $.bump(J));
          $.if($.eq(this.ch($, $.l(J)), $.i(C(","))), () => {
            $.bump(J);
            $.while(this.isDigit($, this.ch($, $.l(J))), () => $.bump(J));
          });
          $.if($.ne(this.ch($, $.l(J)), $.i(C("}"))), () => $.ret($.i(2)));
          $.put(I, $.add($.l(J), $.i(1)));
          $.br(cont);
        });
        $.bump(I);
      });
      $.ret($.i(0));
    });
  },

  get fLegacyNumeric(): number {
    return this.fn("legacyNumeric", [I32], [I32], ($) => {
      const TOTAL = 0;
      const I = $.local(I32);
      const INC = $.local(I32);
      const CC = $.local(I32);
      const D0 = $.local(I32);
      $.whileL($.lt($.l(I), this.gg($, "len")), (_brk, cont) => {
        $.put(CC, this.ch($, $.l(I)));
        $.if($.eq($.l(CC), $.i(0x5c)), () => {
          $.put(D0, this.ch($, $.add($.l(I), $.i(1))));
          $.if($.both($.not($.l(INC)), this.isDigit($, $.l(D0))), () => {
            $.if(
              $.eq($.l(D0), $.i(C("0"))),
              () => $.if(this.isDigit($, this.ch($, $.add($.l(I), $.i(2)))), () => $.ret($.i(1))),
              () => $.if($.not($.lt($.sub($.l(D0), $.i(0x30)), $.l(TOTAL))), () => $.ret($.sel(I32, $.le($.l(D0), $.i(C("7"))), $.i(1), $.i(2)))),
            );
          });
          $.bump(I, 2);
          $.br(cont);
        });
        $.if($.eq($.l(CC), $.i(C("["))), () => $.put(INC, $.i(1)));
        $.if($.eq($.l(CC), $.i(C("]"))), () => $.put(INC, $.i(0)));
        $.bump(I);
      });
      $.ret($.i(0));
    });
  },

  get fLenientControl(): number {
    return this.fn("lenientControl", [], [I32], ($) => {
      const I = $.local(I32);
      const K = $.local(I32);
      $.whileL($.lt($.l(I), this.gg($, "len")), (_brk, cont) => {
        $.if($.ne(this.ch($, $.l(I)), $.i(0x5c)), () => {
          $.bump(I);
          $.br(cont);
        });
        $.if($.eq(this.ch($, $.add($.l(I), $.i(1))), $.i(C("c"))), () => {
          $.put(K, this.ch($, $.add($.l(I), $.i(2))));
          $.if($.not($.or($.inR($.l(K), 0x41, 0x5a), $.inR($.l(K), 0x61, 0x7a))), () => $.ret($.i(1)));
        });
        $.bump(I, 2);
      });
      $.ret($.i(0));
    });
  },

  get fClassRangeEscape(): number {
    return this.fn("classRangeEscape", [], [I32], ($) => {
      const I = $.local(I32);
      const J = $.local(I32);
      const PREV = $.local(I32);
      const ISCE = $.local(I32);
      $.whileL($.lt($.l(I), this.gg($, "len")), (_brk, cont) => {
        $.if($.eq(this.ch($, $.l(I)), $.i(0x5c)), () => {
          $.bump(I, 2);
          $.br(cont);
        });
        $.if($.ne(this.ch($, $.l(I)), $.i(C("["))), () => {
          $.bump(I);
          $.br(cont);
        });
        $.put(J, $.add($.l(I), $.i(1)));
        $.put(PREV, $.i(0));
        $.whileL($.andThen($.lt($.l(J), this.gg($, "len")), $.ne(this.ch($, $.l(J)), $.i(C("]")))), (_b2, c2) => {
          $.if($.eq(this.ch($, $.l(J)), $.i(0x5c)), () => {
            $.put(ISCE, $.anyEq(this.ch($, $.add($.l(J), $.i(1))), [C("d"), C("D"), C("s"), C("S"), C("w"), C("W")]));
            $.if($.both($.l(ISCE), $.eq(this.ch($, $.sub($.l(J), $.i(1))), $.i(C("-")))), () => $.ret($.i(1)));
            $.put(PREV, $.l(ISCE));
            $.bump(J, 2);
            $.br(c2);
          });
          $.if($.both($.eq(this.ch($, $.l(J)), $.i(C("-"))), $.l(PREV)), () => $.ret($.i(1)));
          $.put(PREV, $.i(0));
          $.bump(J);
        });
        $.put(I, $.add($.l(J), $.i(1)));
      });
      $.ret($.i(0));
    });
  },

  /** classifyAnnexBFamily after the strict re-parse failed: the fence id,
   * or 0 for family 6 (lenient identity escape — implemented). */
  get fAnnexBFamily(): number {
    return this.fn("annexbFamily", [I32], [I32], ($) => {
      const QLOOK = 0;
      const B = $.local(I32);
      const TOTAL = $.local(I32);
      const I = $.local(I32);
      $.if($.l(QLOOK), () => $.ret($.i(fenceId("annexb-quantified-assertion"))));
      $.put(B, $.call(this.fBraceLeniency));
      $.if($.eq($.l(B), $.i(1)), () => $.ret($.i(fenceId("annexb-extended-pattern-char"))));
      $.if($.eq($.l(B), $.i(2)), () => $.ret($.i(fenceId("annexb-brace-literal"))));
      $.put(TOTAL, $.call(this.fScanCaptures, $.nul(this.strT)));
      $.put(B, $.call(this.fLegacyNumeric, $.l(TOTAL)));
      $.if($.eq($.l(B), $.i(1)), () => $.ret($.i(fenceId("annexb-legacy-octal"))));
      $.if($.eq($.l(B), $.i(2)), () => $.ret($.i(fenceId("annexb-nonoctal-decimal"))));
      $.if($.call(this.fLenientControl), () => $.ret($.i(fenceId("annexb-control-escape"))));
      $.if($.call(this.fClassRangeEscape), () => $.ret($.i(fenceId("annexb-class-range-escape"))));
      $.if($.not(this.gg($, "scanHasNamed")), () => {
        $.for(I, $.i(0), this.gg($, "len"), () => {
          $.if($.both($.eq(this.ch($, $.l(I)), $.i(0x5c)), $.eq(this.ch($, $.add($.l(I), $.i(1))), $.i(C("k")))), () =>
            $.ret($.i(fenceId("annexb-named-backref-leniency"))),
          );
        });
      });
      $.ret($.i(0));
    });
  },
} satisfies ThisType<RegexCompilerBuilder> & PartAccessors;

declare module "../regex-compiler.js" {
  interface RegexCompilerBuilder {
    readonly fBraceLeniency: (typeof rxcAnnexBPart)["fBraceLeniency"];
    readonly fLegacyNumeric: (typeof rxcAnnexBPart)["fLegacyNumeric"];
    readonly fLenientControl: (typeof rxcAnnexBPart)["fLenientControl"];
    readonly fClassRangeEscape: (typeof rxcAnnexBPart)["fClassRangeEscape"];
    readonly fAnnexBFamily: (typeof rxcAnnexBPart)["fAnnexBFamily"];
  }
}
