/* RegexCompilerBuilder part: group names (identifier tables, the name
 * buffer, re_parse_group_name, name equality) and the capture scan
 * (re_parse_captures, the total capture count).
 *
 * Installed on RegexCompilerBuilder.prototype by installPart (regex-compiler.ts). */
import { I32 } from "../asm.js";
import { CAPTURE_COUNT_MAX } from "../regex-opcodes.js";
import { C } from "./constants.js";
import type { RegexCompilerBuilder } from "../regex-compiler.js";
import type { PartAccessors } from "../../../partial-class/install-part.js";

export const rxcCapturesPart = {
  /* ── group names ────────────────────────────────────────────────── */

  get fIdentFirst(): number {
    return this.fn("identFirst", [I32], [I32], ($) => {
      $.if($.anyEq($.l(0), [0x24, 0x5f]), () => $.ret($.i(1)));
      $.ret($.call(this.fCrHas, this.gg($, "tIdFirst"), $.l(0)));
    });
  },

  get fIdentNext(): number {
    return this.fn("identNext", [I32], [I32], ($) => {
      $.if($.anyEq($.l(0), [0x24, 0x5f, 0x200c, 0x200d]), () => $.ret($.i(1)));
      $.ret($.call(this.fCrHas, this.gg($, "tIdNext"), $.l(0)));
    });
  },

  /** nbuf[q] = u, growing nbuf. */
  get fNbufPut(): number {
    return this.fn("nbufPut", [I32, I32], [], ($) => {
      const Q = 0;
      const U = 1;
      const NB = $.local(this.ref(this.strT));
      $.if($.ge($.l(Q), $.alen(this.gg($, "nbuf"))), () => {
        $.put(NB, $.anew(this.strT, $.mul($.add($.l(Q), $.i(1)), $.i(2))));
        $.do($.l(NB), $.i(0), this.gg($, "nbuf"), $.i(0), $.l(Q));
        $.c.arrayCopy(this.strT, this.strT);
        this.gs($, "nbuf", $.l(NB));
      });
      $.aset(this.strT, this.gg($, "nbuf"), $.l(Q), $.l(U));
    });
  },

  /** re_parse_group_name (libregexp.c:1641), `p` after `<`.
   * 0 with nameStr/nameNext set, 2 for a malformed \u escape (V8's
   * "Invalid Unicode escape"), 1 for any other failure. */
  get fGroupName(): number {
    return this.fn("groupName", [I32], [I32], ($) => {
      const P = 0;
      const Q = $.local(I32);
      const C0 = $.local(I32);
      const CP = $.local(I32);
      const S = $.local(this.ref(this.strT));
      $.loop((brk) => {
        $.put(C0, this.ch($, $.l(P)));
        $.if($.lt($.l(C0), $.i(0)), () => $.ret($.i(1)));
        $.if(
          $.eq($.l(C0), $.i(0x5c)),
          () => {
            $.if($.ne(this.ch($, $.add($.l(P), $.i(1))), $.i(C("u"))), () => $.ret($.i(1)));
            $.put(CP, $.call(this.fParseEscape, $.add($.l(P), $.i(1)), $.i(2)));
            $.if($.lt($.l(CP), $.i(0)), () => $.ret($.i(2)));
            $.put(P, this.gg($, "escNext"));
          },
          () => {
            $.if($.eq($.l(C0), $.i(C(">"))), () => $.br(brk));
            $.put(CP, $.call(this.fCpAt, $.l(P)));
            $.put(P, $.add($.l(P), $.sel(I32, $.ge($.l(CP), $.i(0x10000)), $.i(2), $.i(1))));
          },
        );
        $.if($.gt($.l(CP), $.i(0x10ffff)), () => $.ret($.i(1)));
        $.if(
          $.not($.l(Q)),
          () => $.if($.not($.call(this.fIdentFirst, $.l(CP))), () => $.ret($.i(1))),
          () => $.if($.not($.call(this.fIdentNext, $.l(CP))), () => $.ret($.i(1))),
        );
        $.if(
          $.ge($.l(CP), $.i(0x10000)),
          () => {
            $.run(this.fNbufPut, $.l(Q), $.add($.i(0xd800), $.shrU($.sub($.l(CP), $.i(0x10000)), $.i(10))));
            $.bump(Q);
            $.run(this.fNbufPut, $.l(Q), $.add($.i(0xdc00), $.and($.sub($.l(CP), $.i(0x10000)), $.i(0x3ff))));
            $.bump(Q);
          },
          () => {
            $.run(this.fNbufPut, $.l(Q), $.l(CP));
            $.bump(Q);
          },
        );
      });
      $.if($.not($.l(Q)), () => $.ret($.i(1)));
      $.put(S, $.anew(this.strT, $.l(Q)));
      $.do($.l(S), $.i(0), this.gg($, "nbuf"), $.i(0), $.l(Q));
      $.c.arrayCopy(this.strT, this.strT);
      this.gs($, "nameStr", $.l(S));
      this.gs($, "nameNext", $.add($.l(P), $.i(1)));
      $.ret($.i(0));
    });
  },

  get fStrEq(): number {
    return this.fn("strEq", [this.ref(this.strT), this.ref(this.strT)], [I32], ($) => {
      const A_ = 0;
      const B_ = 1;
      const I = $.local(I32);
      $.if($.ne($.alen($.l(A_)), $.alen($.l(B_))), () => $.ret($.i(0)));
      $.for(I, $.i(0), $.alen($.l(A_)), () => {
        $.if($.ne($.agetU(this.strT, $.l(A_), $.l(I)), $.agetU(this.strT, $.l(B_), $.l(I))), () => $.ret($.i(0)));
      });
      $.ret($.i(1));
    });
  },

  /** re_parse_captures (libregexp.c:1697). The total capture
   * count; scanHasNamed; with a target, its matching indices into match. */
  get fScanCaptures(): number {
    return this.fn("scanCaptures", [this.ref(this.strT)], [I32], ($) => {
      const TARGET = 0;
      const CI = $.local(I32);
      const P = $.local(I32);
      const CC = $.local(I32);
      const P3 = $.local(I32);
      $.put(CI, $.i(1));
      this.gs($, "scanHasNamed", $.i(0));
      this.gs($, "matchCount", $.i(0));
      $.loop((brk, cont) => {
        $.if($.ge($.l(P), this.gg($, "len")), () => $.br(brk));
        $.put(CC, this.ch($, $.l(P)));
        $.if($.eq($.l(CC), $.i(C("("))), () => {
          $.if(
            $.eq(this.ch($, $.add($.l(P), $.i(1))), $.i(C("?"))),
            () => {
              $.put(P3, this.ch($, $.add($.l(P), $.i(3))));
              $.if($.both($.eq(this.ch($, $.add($.l(P), $.i(2))), $.i(C("<"))), $.both($.ne($.l(P3), $.i(C("="))), $.ne($.l(P3), $.i(C("!"))))), () => {
                this.gs($, "scanHasNamed", $.i(1));
                $.if($.notNull($.l(TARGET)), () => {
                  $.if($.not($.call(this.fGroupName, $.add($.l(P), $.i(3)))), () => {
                    $.if($.call(this.fStrEq, this.gg($, "nameStr"), $.l(TARGET)), () => {
                      this.gs($, "match", $.call(this.fI32Push2, this.gg($, "match"), this.gg($, "matchCount"), $.l(CI), $.i(0)));
                      this.gs($, "matchCount", $.add(this.gg($, "matchCount"), $.i(1)));
                    });
                  });
                });
                $.bump(CI);
                $.if($.ge($.l(CI), $.i(CAPTURE_COUNT_MAX)), () => $.br(brk));
              });
            },
            () => {
              $.bump(CI);
              $.if($.ge($.l(CI), $.i(CAPTURE_COUNT_MAX)), () => $.br(brk));
            },
          );
          $.bump(P);
          $.br(cont);
        });
        $.if($.eq($.l(CC), $.i(0x5c)), () => {
          $.bump(P, 2);
          $.br(cont);
        });
        $.if($.eq($.l(CC), $.i(C("["))), () => {
          $.bump(P);
          $.while($.andThen($.lt($.l(P), this.gg($, "len")), $.ne(this.ch($, $.l(P)), $.i(C("]")))), () => {
            $.if($.eq(this.ch($, $.l(P)), $.i(0x5c)), () => $.bump(P));
            $.bump(P);
          });
          $.bump(P);
          $.br(cont);
        });
        $.bump(P);
      });
      $.ret($.l(CI));
    });
  },

  get fTotalCaptures(): number {
    return this.fn("totalCaptures", [], [I32], ($) => {
      $.if($.lt(this.gg($, "totalCap"), $.i(0)), () => {
        this.gs($, "totalCap", $.call(this.fScanCaptures, $.nul(this.strT)));
        this.gs($, "hasNamed", this.gg($, "scanHasNamed"));
      });
      $.ret(this.gg($, "totalCap"));
    });
  },
} satisfies ThisType<RegexCompilerBuilder> & PartAccessors;

declare module "../regex-compiler.js" {
  interface RegexCompilerBuilder {
    readonly fIdentFirst: (typeof rxcCapturesPart)["fIdentFirst"];
    readonly fIdentNext: (typeof rxcCapturesPart)["fIdentNext"];
    readonly fNbufPut: (typeof rxcCapturesPart)["fNbufPut"];
    readonly fGroupName: (typeof rxcCapturesPart)["fGroupName"];
    readonly fStrEq: (typeof rxcCapturesPart)["fStrEq"];
    readonly fScanCaptures: (typeof rxcCapturesPart)["fScanCaptures"];
    readonly fTotalCaptures: (typeof rxcCapturesPart)["fTotalCaptures"];
  }
}
