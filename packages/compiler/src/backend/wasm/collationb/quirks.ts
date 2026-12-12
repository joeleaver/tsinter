/* CollationBuilder part: ICU's supplementary-mark quirk (SEMANTICS.md
 * S120): marking the runs it re-reads, a code point's lead ccc, and
 * applying the quirk.
 *
 * Installed on CollationBuilder.prototype by installPart (collation.ts). */
import { I32, type X } from "../asm.js";
import type { CollationBuilder } from "../collation.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const collQuirksPart = {
  /** ICU's supplementary-mark quirk, part one. After a contraction starter
   * S, ICU's lookahead reads the run R of non-starters that follows in
   * canonical order (it normalizes the FCD segment), reads past it, and
   * backs up through the RAW text. Reading backward,
   * FCDUTF16CollationIterator::previousCodePoint asks hasTccc of the unit
   * before each character, and the unit before a BMP mark that follows a
   * supplementary one is a trail surrogate, for which hasTccc is false
   * (collationfcd.h) — so when R ends in such a pair, the last mark is
   * re-read raw and the rest of R is normalized without it (a possible
   * Tibetan composite vowel, odd U+0F01..U+0FFF, is checked anyway).
   * Measured exactly against Node where S (a starter with contractions
   * ending in a non-starter) matches nothing: flag S's ccc slot as -(2 +
   * index of R's last raw code point). Where ICU's answer depends on more
   * of its iterator state than that — S matching something, or a
   * contraction starter inside R — stop by name (SEMANTICS.md S120 (c)).
   * With the raw code points RAW[0..nr) decomposed at RAWAT. */
  markQuirks(): number {
    const T = this.I32A;
    return this.fn("markQuirks", [this.ref(T), this.ref(T), I32, this.ref(T), this.ref(T)], [], (f, $) => {
      const [RAW, RAWAT, NR, , CC] = [0, 1, 2, 3, 4];
      const R = f.local(I32);
      const M = f.local(I32);
      const E = f.local(I32);
      const LST = f.local(I32);
      const K = f.local(I32);
      const J = f.local(I32);
      const V = f.local(I32);
      const X = f.local(I32);
      const PREV = f.local(I32);
      const UNSORTED = f.local(I32);
      const HASCTR = f.local(I32);
      const raw = (i: X): X => $.aget(T, $.l(RAW), i);
      const at = (i: X): X => $.aget(T, $.l(RAWAT), i);
      // R from -1: the run at the very start has no P
      $.put(R, $.i(-1));
      $.while($.lt($.add($.l(R), $.i(2)), $.l(NR)), () => {
        $.if($.orElse($.lt($.l(R), $.i(0)), $.not($.call(this.leadCcc(), raw($.l(R))))), () => {
          $.put(M, $.add($.l(R), $.i(1)));
          $.while($.andThen($.lt($.l(M), $.l(NR)), $.call(this.leadCcc(), raw($.l(M)))), () => $.put(M, $.add($.l(M), $.i(1))));
          $.put(LST, $.sub($.l(M), $.i(1)));
          $.if($.ge($.sub($.l(LST), $.l(R)), $.i(2)), () => {
            $.if($.both($.leU(raw($.l(LST)), $.i(0xffff)), $.gtU(raw($.sub($.l(LST), $.i(1))), $.i(0xffff))), () => {
              $.if($.ne($.and(raw($.l(LST)), $.i(0x1fff01)), $.i(0xf01)), () => {
                // the run's decomposed classes in raw order: sorted? a
                // contraction starter among them?
                $.put(PREV, $.i(0));
                $.put(UNSORTED, $.i(0));
                $.put(HASCTR, $.i(0));
                $.for(K, $.add($.l(R), $.i(1)), $.l(M), () => {
                  $.put(V, $.call(this.nfdOf(), raw($.l(K))));
                  $.for(J, $.i(0), $.sel(I32, $.and($.shrU($.l(V), $.i(8)), $.i(7)), $.and($.shrU($.l(V), $.i(8)), $.i(7)), $.i(1)), () => {
                    $.put(X, $.sel(I32, $.and($.shrU($.l(V), $.i(8)), $.i(7)), $.aget(T, $.g(this.g.dec), $.add($.shrU($.l(V), $.i(11)), $.l(J))), raw($.l(K))));
                    $.put(E, $.call(this.ceOf(), $.l(X)));
                    $.if($.eq($.and($.l(E), $.i(3)), $.i(3)), () => {
                      $.if($.aget(T, $.g(this.g.ctr), $.add($.shrU($.l(E), $.i(2)), $.i(2))), () => $.put(HASCTR, $.i(1)));
                    });
                    $.put(X, $.and($.call(this.nfdOf(), $.l(X)), $.i(255)));
                    $.if($.lt($.l(X), $.l(PREV)), () => $.put(UNSORTED, $.i(1)));
                    $.put(PREV, $.l(X));
                  });
                });
                $.if($.l(UNSORTED), () => {
                  $.if($.l(HASCTR), () => this.stop($), () => {
                    $.if($.ge($.l(R), $.i(0)), () => {
                      $.put(E, $.call(this.ceOf(), raw($.l(R))));
                      $.if($.eq($.and($.l(E), $.i(3)), $.i(3)), () => {
                        $.if($.eq($.sub(at($.add($.l(R), $.i(1))), at($.l(R))), $.i(1)), () => {
                          $.if($.call(this.ctrTrailing(), $.shrU($.l(E), $.i(2))), () =>
                            $.aset(T, $.l(CC), at($.l(R)), $.sub($.i(-2), $.l(LST))),
                          );
                        });
                      });
                    });
                  });
                });
              });
            });
          });
        });
        $.put(R, $.add($.l(R), $.i(1)));
      });
    });
  },

  /** A code point's lead ccc: its decomposition's first character's ccc. */
  leadCcc(): number {
    return this.fn("leadCcc", [I32], [I32], (f, $) => {
      const V = f.local(I32);
      $.put(V, $.call(this.nfdOf(), $.l(0)));
      $.if($.and($.shrU($.l(V), $.i(8)), $.i(7)), () =>
        $.ret($.and($.call(this.nfdOf(), $.aget(this.I32A, $.g(this.g.dec), $.shrU($.l(V), $.i(11)))), $.i(255))),
      );
      $.do($.and($.l(V), $.i(255)));
    });
  },

  /** Part two, when S matched nothing: its run becomes R's head in
   * canonical order, then the last raw mark's decomposition (`lastCp`). */
  applyQuirk(): number {
    const T = this.I32A;
    return this.fn("applyQuirk", [this.ref(T), this.ref(T), I32, I32, I32], [], (f, $) => {
      const [C, CC, I, N, LCP] = [0, 1, 2, 3, 4];
      const END = f.local(I32);
      const P = f.local(I32);
      const W = f.local(I32);
      const K = f.local(I32);
      const V = f.local(I32);
      const NT = f.local(I32);
      const T0 = f.local(I32);
      const FOUND = f.local(I32);
      const c = (i: X): X => $.aget(T, $.l(C), i);
      const cc = (i: X): X => $.aget(T, $.l(CC), i);
      $.put(END, $.add($.l(I), $.i(1)));
      $.while($.andThen($.lt($.l(END), $.l(N)), $.gt(cc($.l(END)), $.i(0))), () => $.put(END, $.add($.l(END), $.i(1))));
      // the last mark's decomposition: n parts at dec[off], or itself
      $.put(V, $.call(this.nfdOf(), $.l(LCP)));
      $.put(NT, $.and($.shrU($.l(V), $.i(8)), $.i(7)));
      const part = (k: X): X => $.sel(I32, $.l(NT), $.aget(T, $.g(this.g.dec), $.add($.shrU($.l(V), $.i(11)), k)), $.l(LCP));
      const nParts = (): X => $.sel(I32, $.l(NT), $.l(NT), $.i(1));
      // take one occurrence of each part out of the run (marked -9) ...
      $.for(K, $.i(0), nParts(), () => {
        $.put(T0, part($.l(K)));
        $.put(FOUND, $.i(0));
        $.put(P, $.l(END));
        $.while($.both($.not($.l(FOUND)), $.gt($.l(P), $.add($.l(I), $.i(1)))), () => {
          $.put(P, $.sub($.l(P), $.i(1)));
          $.if($.both($.eq(c($.l(P)), $.l(T0)), $.ne(cc($.l(P)), $.i(-9))), () => {
            $.aset(T, $.l(CC), $.l(P), $.i(-9));
            $.put(FOUND, $.i(1));
          });
        });
      });
      // ... close the gaps, and append the parts in their own order
      $.put(W, $.add($.l(I), $.i(1)));
      $.for(P, $.add($.l(I), $.i(1)), $.l(END), () => {
        $.if($.ne(cc($.l(P)), $.i(-9)), () => {
          $.aset(T, $.l(C), $.l(W), c($.l(P)));
          $.aset(T, $.l(CC), $.l(W), cc($.l(P)));
          $.put(W, $.add($.l(W), $.i(1)));
        });
      });
      $.for(K, $.i(0), nParts(), () => {
        $.aset(T, $.l(C), $.l(W), part($.l(K)));
        $.aset(T, $.l(CC), $.l(W), $.and($.call(this.nfdOf(), part($.l(K))), $.i(255)));
        $.put(W, $.add($.l(W), $.i(1)));
      });
    });
  },
} satisfies ThisType<CollationBuilder> & PartMethods;

declare module "../collation.js" {
  interface CollationBuilder {
    markQuirks: (typeof collQuirksPart)["markQuirks"];
    leadCcc: (typeof collQuirksPart)["leadCcc"];
    applyQuirk: (typeof collQuirksPart)["applyQuirk"];
  }
}
