/* CollationBuilder part: a string's collation elements, one level of
 * the comparison, the ASCII fast path, and %w.coll.compare.
 *
 * Installed on CollationBuilder.prototype by installPart (collation.ts). */
import { I32, type X } from "../asm.js";
import { COLL_HANGUL_CTR } from "../collation-tables.js";
import type { CollationBuilder } from "../collation.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const collComparePart = {
  /** A string's collation elements: [next free slot, (primary, s<<5|t)...]. */
  ces(): number {
    return this.fn("ces", [this.ref(this.strType), I32], [this.ref(this.I32A)], (f, $) => {
      const T = this.I32A;
      const S = 0;
      const SLOT = 1; // which output buffer: 0 or 1
      const L = f.local(I32);
      const C = f.local(this.ref(T)); // code points (NFD)
      const CC = f.local(this.ref(T)); // their ccc; -1 once consumed by a contraction
      const N = f.local(I32);
      const I = f.local(I32);
      const J = f.local(I32);
      const K = f.local(I32);
      const C0 = f.local(I32);
      const D0 = f.local(I32);
      const V = f.local(I32);
      const X = f.local(I32);
      const O = f.local(this.ref(T));
      const E = f.local(I32);
      const AT = f.local(I32);
      const NP = f.local(I32);
      const NC = f.local(I32);
      const CB = f.local(I32);
      const BEST = f.local(I32);
      const MLEN = f.local(I32);
      const M2 = f.local(I32);
      const END = f.local(I32);
      const GO = f.local(I32);
      const LAST = f.local(I32);
      const HIT = f.local(I32);
      const RAW = f.local(this.ref(T)); // the raw code points ...
      const RAWAT = f.local(this.ref(T)); // ... and where each one's decomposition starts in C
      const NR = f.local(I32);
      const SUPP = f.local(I32);
      const c = (i: X): X => $.aget(T, $.l(C), i);
      const cc = (i: X): X => $.aget(T, $.l(CC), i);
      const ctr = (i: X): X => $.aget(T, $.g(this.g.ctr), i);
      const add = (local: number, v: X): void => $.put(local, $.add($.l(local), v));
      const append = (cp: X, ccc: X): void => {
        $.aset(T, $.l(C), $.l(N), cp);
        $.aset(T, $.l(CC), $.l(N), ccc);
        add(N, $.i(1));
      };
      // decode UTF-16 and decompose
      $.put(L, $.alen($.l(S)));
      // scratch reused across calls (nothing here re-enters): 4 code
      // points per UTF-16 unit at most (a decomposition)
      $.put(X, $.add($.shl($.l(L), $.i(2)), $.i(4)));
      $.if($.orElse($.isNull($.g(this.g.bufC)), $.lt($.alen($.g(this.g.bufC)), $.l(X))), () => {
        $.gput(this.g.bufC, $.anew(T, $.l(X)));
        $.gput(this.g.bufCC, $.anew(T, $.l(X)));
      });
      $.put(C, $.g(this.g.bufC));
      $.put(CC, $.g(this.g.bufCC));
      // the raw code points are kept only for a string with a surrogate
      // (markQuirks needs a supplementary mark)
      $.for(I, $.i(0), $.l(L), () => {
        $.if($.eq($.and($.agetU(this.strType, $.l(S), $.l(I)), $.i(0xf800)), $.i(0xd800)), () => $.put(SUPP, $.i(1)));
      });
      $.if($.l(SUPP), () => {
        $.if($.orElse($.isNull($.g(this.g.bufR)), $.lt($.alen($.g(this.g.bufR)), $.add($.l(L), $.i(2)))), () => {
          $.gput(this.g.bufR, $.anew(T, $.add($.l(L), $.i(2))));
          $.gput(this.g.bufRA, $.anew(T, $.add($.l(L), $.i(2))));
        });
        $.put(RAW, $.g(this.g.bufR));
        $.put(RAWAT, $.g(this.g.bufRA));
      });
      $.put(I, $.i(0));
      $.while($.lt($.l(I), $.l(L)), () => {
        $.put(C0, $.agetU(this.strType, $.l(S), $.l(I)));
        add(I, $.i(1));
        $.if($.both($.eq($.and($.l(C0), $.i(0xfc00)), $.i(0xd800)), $.lt($.l(I), $.l(L))), () => {
          $.put(D0, $.agetU(this.strType, $.l(S), $.l(I)));
          $.if($.eq($.and($.l(D0), $.i(0xfc00)), $.i(0xdc00)), () => {
            $.put(C0, $.add($.i(0x10000 - 0xdc00), $.add($.shl($.sub($.l(C0), $.i(0xd800)), $.i(10)), $.l(D0))));
            add(I, $.i(1));
          });
        });
        $.if($.l(SUPP), () => {
          $.aset(T, $.l(RAW), $.l(NR), $.l(C0));
          $.aset(T, $.l(RAWAT), $.l(NR), $.l(N));
          add(NR, $.i(1));
        });
        // the contraction U+FDD1 U+AC00 matches the syllable itself
        // (COLL_HANGUL_CTR): such a U+AC00 stays whole
        $.put(GO, $.i(0));
        $.if($.both($.eq($.l(C0), $.i(COLL_HANGUL_CTR[1])), $.gt($.l(N), $.i(0))), () => {
          $.if($.eq(c($.sub($.l(N), $.i(1))), $.i(COLL_HANGUL_CTR[0])), () => $.put(GO, $.i(1)));
        });
        $.if($.l(GO), () => append($.l(C0), $.i(0)), () => $.if($.ltU($.sub($.l(C0), $.i(0xac00)), $.i(11172)), () => {
          $.put(X, $.sub($.l(C0), $.i(0xac00)));
          append($.add($.i(0x1100), this.div($, $.l(X), $.i(588))), $.i(0));
          append($.add($.i(0x1161), this.div($, this.rem($, $.l(X), $.i(588)), $.i(28))), $.i(0));
          $.if(this.rem($, $.l(X), $.i(28)), () => append($.add($.i(0x11a7), this.rem($, $.l(X), $.i(28))), $.i(0)));
        }, () => {
          $.put(V, $.call(this.nfdOf(), $.l(C0)));
          $.if($.and($.shrU($.l(V), $.i(8)), $.i(7)), () => {
            $.put(X, $.shrU($.l(V), $.i(11)));
            $.for(K, $.i(0), $.and($.shrU($.l(V), $.i(8)), $.i(7)), () => {
              $.put(D0, $.aget(T, $.g(this.g.dec), $.add($.l(X), $.l(K))));
              append($.l(D0), $.and($.call(this.nfdOf(), $.l(D0)), $.i(255)));
            });
          }, () => append($.l(C0), $.and($.l(V), $.i(255))));
        }));
      });
      // canonical ordering: a stable insertion sort of each run of
      // non-starters by ccc
      $.for(I, $.i(1), $.l(N), () => {
        $.put(X, cc($.l(I)));
        $.if($.l(X), () => {
          $.put(C0, c($.l(I)));
          $.put(J, $.l(I));
          $.put(GO, $.i(1));
          $.while($.l(GO), () => {
            $.put(GO, $.i(0));
            $.if($.gt($.l(J), $.i(0)), () => {
              $.if($.gt(cc($.sub($.l(J), $.i(1))), $.l(X)), () => {
                $.aset(T, $.l(C), $.l(J), c($.sub($.l(J), $.i(1))));
                $.aset(T, $.l(CC), $.l(J), cc($.sub($.l(J), $.i(1))));
                $.put(J, $.sub($.l(J), $.i(1)));
                $.put(GO, $.i(1));
              });
            });
          });
          $.aset(T, $.l(C), $.l(J), $.l(C0));
          $.aset(T, $.l(CC), $.l(J), $.l(X));
        });
      });
      // ICU's supplementary-mark quirk (markQuirks) needs a supplementary mark
      $.if($.l(SUPP), () => {
        $.aset(T, $.l(RAWAT), $.l(NR), $.l(N));
        $.run(this.markQuirks(), $.l(RAW), $.l(RAWAT), $.l(NR), $.l(C), $.l(CC));
      });
      // collation elements
      $.put(O, $.sel(this.ref(T), $.l(SLOT), $.g(this.g.bufO1), $.g(this.g.bufO0)));
      $.if($.isNull($.l(O)), () => $.put(O, $.anew(T, $.add($.shl($.l(N), $.i(1)), $.i(3)))));
      $.aset(T, $.l(O), $.i(0), $.i(1));
      $.for(I, $.i(0), $.l(N), () => {
        $.if($.ne(cc($.l(I)), $.i(-1)), () => {
          $.put(C0, c($.l(I)));
          $.put(E, $.call(this.ceOf(), $.l(C0)));
          $.if($.ne($.and($.l(E), $.i(3)), $.i(3)), () => {
            $.put(O, $.call(this.pushEntry(), $.l(O), $.l(E), $.l(C0)));
          }, () => {
            // a CTR record: [own entry, np, nc, np x (prev, entry), nc x (cp2, cp3|0, entry)]
            $.put(AT, $.shrU($.l(E), $.i(2)));
            $.put(BEST, ctr($.l(AT)));
            $.put(NP, ctr($.add($.l(AT), $.i(1))));
            $.put(NC, ctr($.add($.l(AT), $.i(2))));
            // prefix: the preceding code point
            $.if($.gt($.l(I), $.i(0)), () => {
              $.put(GO, $.i(1));
              $.for(K, $.i(0), $.l(NP), () => {
                $.if($.both($.l(GO), $.eq(ctr($.add($.l(AT), $.add($.i(3), $.shl($.l(K), $.i(1))))), c($.sub($.l(I), $.i(1))))), () => {
                  $.put(BEST, ctr($.add($.l(AT), $.add($.i(4), $.shl($.l(K), $.i(1))))));
                  $.put(GO, $.i(0));
                });
              });
            });
            $.put(CB, $.add($.l(AT), $.add($.i(3), $.shl($.l(NP), $.i(1)))));
            $.put(MLEN, $.i(1));
            $.put(M2, $.i(-1));
            $.put(END, $.l(I));
            // contiguous, longest first
            $.put(J, $.add($.l(I), $.i(1)));
            $.if($.lt($.l(J), $.l(N)), () => {
              $.if($.ne(cc($.l(J)), $.i(-1)), () => {
                $.put(GO, $.i(1));
                $.for(K, $.i(0), $.l(NC), () => {
                  $.put(X, $.add($.l(CB), $.mul($.l(K), $.i(3))));
                  $.if($.both($.l(GO), $.eq(ctr($.l(X)), c($.l(J)))), () => {
                    $.if(ctr($.add($.l(X), $.i(1))), () => {
                      $.if($.lt($.add($.l(J), $.i(1)), $.l(N)), () => {
                        $.if($.both($.ne(cc($.add($.l(J), $.i(1))), $.i(-1)), $.eq(c($.add($.l(J), $.i(1))), ctr($.add($.l(X), $.i(1))))), () => {
                          $.put(BEST, ctr($.add($.l(X), $.i(2))));
                          $.put(MLEN, $.i(3));
                          $.put(END, $.add($.l(J), $.i(1)));
                          $.put(GO, $.i(0));
                        });
                      });
                    }, () => {
                      $.put(BEST, ctr($.add($.l(X), $.i(2))));
                      $.put(MLEN, $.i(2));
                      $.put(M2, c($.l(J)));
                      $.put(END, $.l(J));
                      $.put(GO, $.i(0));
                    });
                  });
                });
              });
            });
            $.for(J, $.add($.l(I), $.i(1)), $.add($.l(END), $.i(1)), () => $.aset(T, $.l(CC), $.l(J), $.i(-1)));
            // discontiguous: unblocked non-starters after the match
            $.if($.both($.lt($.l(MLEN), $.i(3)), $.ne($.l(NC), $.i(0))), () => {
              $.put(LAST, $.i(-1));
              $.put(J, $.add($.l(END), $.i(1)));
              $.put(GO, $.i(1));
              $.while($.both($.l(GO), $.both($.lt($.l(J), $.l(N)), $.lt($.l(MLEN), $.i(3)))), () => {
                $.put(X, cc($.l(J)));
                $.if($.eq($.l(X), $.i(-1)), () => add(J, $.i(1)), () => {
                  $.if($.not($.l(X)), () => $.put(GO, $.i(0)), () => {
                    $.put(HIT, $.i(-1));
                    $.if($.either($.eq($.l(LAST), $.i(-1)), $.lt($.l(LAST), $.l(X))), () => {
                      $.for(K, $.i(0), $.l(NC), () => {
                        $.put(D0, $.add($.l(CB), $.mul($.l(K), $.i(3))));
                        $.if(
                          $.both(
                            $.eq($.l(HIT), $.i(-1)),
                            $.sel(
                              I32,
                              $.eq($.l(MLEN), $.i(1)),
                              $.both($.eq(ctr($.l(D0)), c($.l(J))), $.eq(ctr($.add($.l(D0), $.i(1))), $.i(0))),
                              $.both($.eq(ctr($.l(D0)), $.l(M2)), $.eq(ctr($.add($.l(D0), $.i(1))), c($.l(J)))),
                            ),
                          ),
                          () => $.put(HIT, ctr($.add($.l(D0), $.i(2)))),
                        );
                      });
                    });
                    $.if($.ne($.l(HIT), $.i(-1)), () => {
                      $.put(BEST, $.l(HIT));
                      $.if($.eq($.l(MLEN), $.i(1)), () => $.put(M2, c($.l(J))));
                      add(MLEN, $.i(1));
                      $.aset(T, $.l(CC), $.l(J), $.i(-1));
                    }, () => $.put(LAST, $.l(X)));
                    add(J, $.i(1));
                  });
                });
              });
            });
            $.if($.both($.gt($.l(MLEN), $.i(1)), $.lt(cc($.l(I)), $.i(-1))), () => this.stop($));
            $.if($.both($.eq($.l(MLEN), $.i(1)), $.lt(cc($.l(I)), $.i(-1))), () =>
              $.run(this.applyQuirk(), $.l(C), $.l(CC), $.l(I), $.l(N), $.aget(T, $.l(RAW), $.sub($.i(-2), cc($.l(I))))),
            );
            $.put(O, $.call(this.pushEntry(), $.l(O), $.l(BEST), $.l(C0)));
          });
        });
      });
      $.if($.l(SLOT), () => $.gput(this.g.bufO1, $.l(O)), () => $.gput(this.g.bufO0, $.l(O)));
      $.do($.l(O));
    });
  },

  /** one level of the comparison: -1, 0 or 1 */
  level(): number {
    return this.fn("level", [this.ref(this.I32A), this.ref(this.I32A), I32], [I32], (f, $) => {
      const T = this.I32A;
      const [XA, YA, LV] = [0, 1, 2];
      const I = f.local(I32);
      const J = f.local(I32);
      const NX = f.local(I32);
      const NY = f.local(I32);
      const P = f.local(I32);
      const Q = f.local(I32);
      const key = (a: number, i: X): X =>
        $.sel(
          I32,
          $.not($.l(LV)),
          $.aget(T, $.l(a), i),
          $.sel(I32, $.eq($.l(LV), $.i(1)), $.shrU($.aget(T, $.l(a), $.add(i, $.i(1))), $.i(5)), $.and($.aget(T, $.l(a), $.add(i, $.i(1))), $.i(31))),
        );
      $.put(NX, $.aget(T, $.l(XA), $.i(0)));
      $.put(NY, $.aget(T, $.l(YA), $.i(0)));
      $.put(I, $.i(1));
      $.put(J, $.i(1));
      // `while (true)`: every exit is a return
      $.while($.i(1), () => {
        $.while($.andThen($.lt($.l(I), $.l(NX)), $.not(key(XA, $.l(I)))), () => $.put(I, $.add($.l(I), $.i(2))));
        $.while($.andThen($.lt($.l(J), $.l(NY)), $.not(key(YA, $.l(J)))), () => $.put(J, $.add($.l(J), $.i(2))));
        $.if($.ge($.l(I), $.l(NX)), () => $.ret($.sel(I32, $.lt($.l(J), $.l(NY)), $.i(-1), $.i(0))));
        $.if($.ge($.l(J), $.l(NY)), () => $.ret($.i(1)));
        $.put(P, key(XA, $.l(I)));
        $.put(Q, key(YA, $.l(J)));
        $.if($.ne($.l(P), $.l(Q)), () => $.ret($.sel(I32, $.lt($.l(P), $.l(Q)), $.i(-1), $.i(1))));
        $.put(I, $.add($.l(I), $.i(2)));
        $.put(J, $.add($.l(J), $.i(2)));
      });
      $.trap();
    });
  },

  /** Two ASCII strings compare by one CE per character (no ASCII character
   * decomposes, combines, expands or takes part in a contraction or prefix
   * rule — the generator checks), straight off the UTF-16: -1, 0 or 1, or 2
   * when either string holds anything else. */
  asciiCompare(levels = 3): number {
    return this.fn(levels === 3 ? "asciiCompare" : `asciiCompare${levels}`, [this.ref(this.strType), this.ref(this.strType)], [I32], (f, $) => {
      const T = this.I32A;
      const S = this.strType;
      const [A0, B0] = [0, 1];
      const LA = f.local(I32);
      const LB = f.local(I32);
      const I = f.local(I32);
      const J = f.local(I32);
      const LV = f.local(I32);
      const P = f.local(I32);
      const Q = f.local(I32);
      const OR = f.local(I32);
      $.put(LA, $.alen($.l(A0)));
      $.put(LB, $.alen($.l(B0)));
      $.for(I, $.i(0), $.l(LA), () => $.put(OR, $.or($.l(OR), $.agetU(S, $.l(A0), $.l(I)))));
      $.for(I, $.i(0), $.l(LB), () => $.put(OR, $.or($.l(OR), $.agetU(S, $.l(B0), $.l(I)))));
      $.if($.geU($.l(OR), $.i(0x80)), () => $.ret($.i(2)));
      const w = (str: number, i: X): X => {
        const ch = $.agetU(S, $.l(str), i);
        return $.sel(
          I32,
          $.not($.l(LV)),
          $.aget(T, $.g(this.g.asciiP), ch),
          $.sel(I32, $.eq($.l(LV), $.i(1)), $.shrU($.aget(T, $.g(this.g.asciiST), ch), $.i(5)), $.and($.aget(T, $.g(this.g.asciiST), ch), $.i(31))),
        );
      };
      $.for(LV, $.i(0), $.i(levels), () => {
        $.put(I, $.i(0));
        $.put(J, $.i(0));
        $.put(OR, $.i(1)); // the level is still undecided
        $.while($.l(OR), () => {
          $.while($.andThen($.lt($.l(I), $.l(LA)), $.not(w(A0, $.l(I)))), () => $.put(I, $.add($.l(I), $.i(1))));
          $.while($.andThen($.lt($.l(J), $.l(LB)), $.not(w(B0, $.l(J)))), () => $.put(J, $.add($.l(J), $.i(1))));
          $.if($.ge($.l(I), $.l(LA)), () => {
            $.if($.lt($.l(J), $.l(LB)), () => $.ret($.i(-1)));
            $.put(OR, $.i(0));
          }, () => {
            $.if($.ge($.l(J), $.l(LB)), () => $.ret($.i(1)));
            $.put(P, w(A0, $.l(I)));
            $.put(Q, w(B0, $.l(J)));
            $.if($.ne($.l(P), $.l(Q)), () => $.ret($.sel(I32, $.lt($.l(P), $.l(Q)), $.i(-1), $.i(1))));
            $.put(I, $.add($.l(I), $.i(1)));
            $.put(J, $.add($.l(J), $.i(1)));
          });
        });
      });
      $.do($.i(0));
    });
  },

  /** %w.coll.compare — (a, b) → -1 | 0 | 1, flat strings. `primary`: the
   * comparison at primary strength only (`{ sensitivity: "base" }`, ICU's
   * UCOL_PRIMARY: case and accents ignored, punctuation still counted). */
  compare(primary = false): number {
    return this.fn(primary ? "comparePrimary" : "compare", [this.ref(this.strType), this.ref(this.strType)], [I32], (f, $) => {
      const T = this.I32A;
      const XA = f.local(this.ref(T));
      const YA = f.local(this.ref(T));
      const R = f.local(I32);
      $.run(this.init());
      $.put(R, $.call(this.asciiCompare(primary ? 1 : 3), $.l(0), $.l(1)));
      $.if($.ne($.l(R), $.i(2)), () => $.ret($.l(R)));
      $.put(XA, $.call(this.ces(), $.l(0), $.i(0)));
      $.put(YA, $.call(this.ces(), $.l(1), $.i(1)));
      $.put(R, $.call(this.level(), $.l(XA), $.l(YA), $.i(0)));
      if (!primary) $.if($.not($.l(R)), () => {
        $.put(R, $.call(this.level(), $.l(XA), $.l(YA), $.i(1)));
        $.if($.not($.l(R)), () => $.put(R, $.call(this.level(), $.l(XA), $.l(YA), $.i(2))));
      });
      // scratch grown past 64K slots by a huge string is let go, not kept
      // for the rest of the run
      const big = (g: "bufC" | "bufO0" | "bufO1", n: number): X => $.gt($.alen($.g(this.g[g])), $.i(n));
      $.if($.orElse(big("bufC", 1 << 16), $.orElse(big("bufO0", 1 << 17), big("bufO1", 1 << 17))), () => {
        for (const g of ["bufC", "bufCC", "bufR", "bufRA", "bufO0", "bufO1"] as const) $.gput(this.g[g], $.nul(this.I32A));
      });
      $.do($.l(R));
    });
  },
} satisfies ThisType<CollationBuilder> & PartMethods;

declare module "../collation.js" {
  interface CollationBuilder {
    ces: (typeof collComparePart)["ces"];
    level: (typeof collComparePart)["level"];
    asciiCompare: (typeof collComparePart)["asciiCompare"];
    compare: (typeof collComparePart)["compare"];
  }
}
