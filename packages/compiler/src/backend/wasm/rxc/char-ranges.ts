/* RegexCompilerBuilder part: the CharRange algebra (libunicode.c cr_*:
 * compress, op, invert, membership), case closure, \d\s\w and the
 * General_Category ranges.
 *
 * Installed on RegexCompilerBuilder.prototype by installPart (regex-compiler.ts). */
import { I32, type X } from "../asm.js";
import { classRangeDSW, GC_LL_BIT, GC_LU_BIT } from "../regex-compiler-tables.js";
import { C, CR_SUB, CR_UNION } from "./constants.js";
import type { RegexCompilerBuilder } from "../regex-compiler.js";
import type { PartAccessors } from "../../../partial-class/install-part.js";

export const rxcCharRangesPart = {
  /* ── CharRange algebra (libunicode.c cr_op :455 / cr_invert :522; u32 points) ──────── */
  /** cr_compress over pts[0..n) into an exact-length array. */
  get fCrCompress(): number {
    return this.fn("crCompress", [this.crRef(), I32], [this.crRef()], ($) => {
      const P = 0;
      const N = 1;
      const OUT = $.local(this.crRef());
      const K = $.local(I32);
      const I = $.local(I32);
      const J = $.local(I32);
      const RES = $.local(this.crRef());
      const at = (x: X): X => $.aget(this.crT, $.l(P), x);
      $.put(OUT, $.anew(this.crT, $.l(N)));
      $.whileL($.lt($.add($.l(I), $.i(1)), $.l(N)), (_brk, cont) => {
        $.if($.eq(at($.l(I)), at($.add($.l(I), $.i(1)))), () => {
          $.bump(I, 2);
          $.br(cont);
        });
        $.put(J, $.l(I));
        $.loop((brk) => {
          $.if($.not($.lt($.add($.l(J), $.i(3)), $.l(N))), () => $.br(brk));
          $.if($.ne(at($.add($.l(J), $.i(1))), at($.add($.l(J), $.i(2)))), () => $.br(brk));
          $.bump(J, 2);
        });
        $.aset(this.crT, $.l(OUT), $.l(K), at($.l(I)));
        $.bump(K);
        $.aset(this.crT, $.l(OUT), $.l(K), at($.add($.l(J), $.i(1))));
        $.bump(K);
        $.put(I, $.add($.l(J), $.i(2)));
      });
      $.put(RES, $.anew(this.crT, $.l(K)));
      $.do($.l(RES), $.i(0), $.l(OUT), $.i(0), $.l(K));
      $.c.arrayCopy(this.crT, this.crT);
      $.ret($.l(RES));
    });
  },

  /** cr_op: 0 union, 1 inter, 2 xor, 3 sub. */
  get fCrOp(): number {
    return this.fn("crOp", [this.crRef(), this.crRef(), I32], [this.crRef()], ($) => {
      const A_ = 0;
      const B_ = 1;
      const OP = 2;
      const AL = $.local(I32);
      const BL = $.local(I32);
      const OUT = $.local(this.crRef());
      const N = $.local(I32);
      const AI = $.local(I32);
      const BI = $.local(I32);
      const V = $.local(I32);
      const X_ = $.local(I32);
      const Y = $.local(I32);
      const AIN = $.local(I32);
      const BIN = $.local(I32);
      const IN = $.local(I32);
      $.put(AL, $.alen($.l(A_)));
      $.put(BL, $.alen($.l(B_)));
      $.put(OUT, $.anew(this.crT, $.add($.l(AL), $.l(BL))));
      $.loop((brk) => {
        $.if(
          $.both($.lt($.l(AI), $.l(AL)), $.lt($.l(BI), $.l(BL))),
          () => {
            $.put(X_, $.aget(this.crT, $.l(A_), $.l(AI)));
            $.put(Y, $.aget(this.crT, $.l(B_), $.l(BI)));
            $.if(
              $.ltU($.l(X_), $.l(Y)),
              () => {
                $.put(V, $.l(X_));
                $.bump(AI);
              },
              () =>
                $.if(
                  $.eq($.l(X_), $.l(Y)),
                  () => {
                    $.put(V, $.l(X_));
                    $.bump(AI);
                    $.bump(BI);
                  },
                  () => {
                    $.put(V, $.l(Y));
                    $.bump(BI);
                  },
                ),
            );
          },
          () =>
            $.if(
              $.lt($.l(AI), $.l(AL)),
              () => {
                $.put(V, $.aget(this.crT, $.l(A_), $.l(AI)));
                $.bump(AI);
              },
              () =>
                $.if(
                  $.lt($.l(BI), $.l(BL)),
                  () => {
                    $.put(V, $.aget(this.crT, $.l(B_), $.l(BI)));
                    $.bump(BI);
                  },
                  () => $.br(brk),
                ),
            ),
        );
        $.put(AIN, $.and($.l(AI), $.i(1)));
        $.put(BIN, $.and($.l(BI), $.i(1)));
        $.put(IN, $.or($.l(AIN), $.l(BIN)));
        $.if($.eq($.l(OP), $.i(1)), () => $.put(IN, $.and($.l(AIN), $.l(BIN))));
        $.if($.eq($.l(OP), $.i(2)), () => $.put(IN, $.xor($.l(AIN), $.l(BIN))));
        $.if($.eq($.l(OP), $.i(3)), () => $.put(IN, $.and($.l(AIN), $.xor($.l(BIN), $.i(1)))));
        $.if($.ne($.l(IN), $.and($.l(N), $.i(1))), () => {
          $.aset(this.crT, $.l(OUT), $.l(N), $.l(V));
          $.bump(N);
        });
      });
      $.ret($.call(this.fCrCompress, $.l(OUT), $.l(N)));
    });
  },

  get fCrInvert(): number {
    return this.fn("crInvert", [this.crRef()], [this.crRef()], ($) => {
      const A_ = 0;
      const L = $.local(I32);
      const T = $.local(this.crRef());
      $.put(L, $.alen($.l(A_)));
      $.put(T, $.anew(this.crT, $.add($.l(L), $.i(2))));
      $.do($.l(T), $.i(1), $.l(A_), $.i(0), $.l(L));
      $.c.arrayCopy(this.crT, this.crT);
      $.aset(this.crT, $.l(T), $.add($.l(L), $.i(1)), $.i(-1));
      $.ret($.call(this.fCrCompress, $.l(T), $.add($.l(L), $.i(2))));
    });
  },

  /** Membership of x in a sorted point list (u32 compare). */
  get fCrHas(): number {
    return this.fn("crHas", [this.crRef(), I32], [I32], ($) => {
      const A_ = 0;
      const X_ = 1;
      const LO = $.local(I32);
      const HI = $.local(I32);
      const MID = $.local(I32);
      $.put(HI, $.alen($.l(A_)));
      $.while($.lt($.l(LO), $.l(HI)), () => {
        $.put(MID, $.shrU($.add($.l(LO), $.l(HI)), $.i(1)));
        $.if(
          $.leU($.aget(this.crT, $.l(A_), $.l(MID)), $.l(X_)),
          () => $.put(LO, $.add($.l(MID), $.i(1))),
          () => $.put(HI, $.l(MID)),
        );
      });
      $.ret($.and($.l(LO), $.i(1)));
    });
  },

  /** cr_regexp_canonicalize (libunicode.c:1496) as a set identity:
   * (S minus the moved points) united with the moved points' images. */
  get fCaseClose(): number {
    return this.fn("caseClose", [this.crRef()], [this.crRef()], ($) => {
      const S = 0;
      const BASE = $.local(this.crRef());
      const PAIRS = $.local(this.crRef());
      const NP = $.local(I32);
      const IMG = $.local(this.crRef());
      const M = $.local(I32);
      const I = $.local(I32);
      const J = $.local(I32);
      const V = $.local(I32);
      const PTS = $.local(this.crRef());
      const N = $.local(I32);
      const ST = $.local(I32);
      const EN = $.local(I32);
      $.put(BASE, this.crOp($, $.l(S), this.gg($, "tCanonNF"), CR_SUB));
      $.put(PAIRS, this.gg($, "tCanon"));
      $.put(NP, $.shrU($.alen($.l(PAIRS)), $.i(1)));
      $.put(IMG, $.anew(this.crT, $.l(NP)));
      $.for(I, $.i(0), $.l(NP), () => {
        $.if($.call(this.fCrHas, $.l(S), $.aget(this.crT, $.l(PAIRS), $.shl($.l(I), $.i(1)))), () => {
          $.aset(this.crT, $.l(IMG), $.l(M), $.aget(this.crT, $.l(PAIRS), $.add($.shl($.l(I), $.i(1)), $.i(1))));
          $.bump(M);
        });
      });
      // insertion sort IMG[0..M)
      $.for(I, $.i(1), $.l(M), () => {
        $.put(V, $.aget(this.crT, $.l(IMG), $.l(I)));
        $.put(J, $.sub($.l(I), $.i(1)));
        $.loop((brk) => {
          $.if($.lt($.l(J), $.i(0)), () => $.br(brk));
          $.if($.le($.aget(this.crT, $.l(IMG), $.l(J)), $.l(V)), () => $.br(brk));
          $.aset(this.crT, $.l(IMG), $.add($.l(J), $.i(1)), $.aget(this.crT, $.l(IMG), $.l(J)));
          $.bump(J, -1);
        });
        $.aset(this.crT, $.l(IMG), $.add($.l(J), $.i(1)), $.l(V));
      });
      $.put(PTS, $.anew(this.crT, $.add($.mul($.l(M), $.i(2)), $.i(2))));
      $.put(I, $.i(0));
      $.while($.lt($.l(I), $.l(M)), () => {
        $.put(ST, $.aget(this.crT, $.l(IMG), $.l(I)));
        $.put(EN, $.add($.l(ST), $.i(1)));
        $.bump(I);
        $.loop((brk) => {
          $.if($.not($.lt($.l(I), $.l(M))), () => $.br(brk));
          $.if($.gt($.aget(this.crT, $.l(IMG), $.l(I)), $.l(EN)), () => $.br(brk));
          $.if($.eq($.aget(this.crT, $.l(IMG), $.l(I)), $.l(EN)), () => $.bump(EN));
          $.bump(I);
        });
        $.aset(this.crT, $.l(PTS), $.l(N), $.l(ST));
        $.bump(N);
        $.aset(this.crT, $.l(PTS), $.l(N), $.l(EN));
        $.bump(N);
      });
      $.ret(this.crOp($, $.l(BASE), $.call(this.fCrCompress, $.l(PTS), $.l(N)), CR_UNION));
    });
  },

  /** \d \D \s \S \w \W (classRangeDSW) by letter. */
  get fDsw(): number {
    return this.fn("dsw", [I32], [this.crRef()], ($) => {
      for (const l of ["d", "D", "s", "S", "w", "W"] as const) {
        $.if($.eq($.l(0), $.i(C(l))), () => $.ret(this.dataI32($, classRangeDSW(l).map((v) => v | 0))));
      }
      $.trap();
    });
  },

  /** unicode_general_category1 over GC_TABLE. */
  get fGc1(): number {
    return this.fn("gc1", [I32], [this.crRef()], ($) => {
      const MASK = 0;
      const OUT = $.local(this.crRef());
      const N = $.local(I32);
      const P = $.local(I32);
      const PEND = $.local(I32);
      const CC = $.local(I32);
      const B = $.local(I32);
      const RL = $.local(I32);
      const V = $.local(I32);
      const C0 = $.local(I32);
      const LULL = $.local(I32);
      const X_ = $.local(I32);
      const T = (x: X): X => $.agetU(this.bufT, this.gg($, "tGc"), x);
      const next = (): X => () => {
        T($.l(P))();
        $.bump(P);
      };
      const push = (a: X, b: X): void => {
        $.put(OUT, $.call(this.fI32Push2, $.l(OUT), $.l(N), a, b));
        $.bump(N, 2);
      };
      $.put(OUT, $.anew(this.crT, $.i(64)));
      $.put(PEND, $.alen(this.gg($, "tGc")));
      $.while($.lt($.l(P), $.l(PEND)), () => {
        $.put(B, next());
        $.put(RL, $.shrU($.l(B), $.i(5)));
        $.put(V, $.and($.l(B), $.i(0x1f)));
        $.if($.eq($.l(RL), $.i(7)), () => {
          $.put(RL, next());
          $.if(
            $.lt($.l(RL), $.i(128)),
            () => $.put(RL, $.add($.l(RL), $.i(7))),
            () =>
              $.if(
                $.lt($.l(RL), $.i(128 + 64)),
                () => {
                  $.put(RL, $.shl($.sub($.l(RL), $.i(128)), $.i(8)));
                  $.put(RL, $.or($.l(RL), next()));
                  $.put(RL, $.add($.l(RL), $.i(7 + 128)));
                },
                () => {
                  $.put(RL, $.shl($.sub($.l(RL), $.i(128 + 64)), $.i(16)));
                  $.put(RL, $.or($.l(RL), $.shl(next(), $.i(8))));
                  $.put(RL, $.or($.l(RL), next()));
                  $.put(RL, $.add($.l(RL), $.i(7 + 128 + (1 << 14))));
                },
              ),
          );
        });
        $.put(C0, $.l(CC));
        $.put(CC, $.add($.l(CC), $.add($.l(RL), $.i(1))));
        $.if(
          $.eq($.l(V), $.i(31)),
          () => {
            $.put(LULL, $.and($.l(MASK), $.i(GC_LU_BIT | GC_LL_BIT)));
            $.if($.ne($.l(LULL), $.i(0)), () => {
              $.if(
                $.eq($.l(LULL), $.i(GC_LU_BIT | GC_LL_BIT)),
                () => push($.l(C0), $.l(CC)),
                () => {
                  $.put(X_, $.add($.l(C0), $.ne($.and($.l(MASK), $.i(GC_LL_BIT)), $.i(0))));
                  $.while($.lt($.l(X_), $.l(CC)), () => {
                    push($.l(X_), $.add($.l(X_), $.i(1)));
                    $.bump(X_, 2);
                  });
                },
              );
            });
          },
          () => $.if($.and($.shrU($.l(MASK), $.l(V)), $.i(1)), () => push($.l(C0), $.l(CC))),
        );
      });
      // RAW, like unicode_general_category1's cr_add_interval appends:
      // adjacent runs stay separate intervals (a bare \p{..} emits them
      // that way; a class or \P{..} compresses through cr_op/cr_invert).
      $.ret($.call(this.fCrTrim, $.l(OUT), $.l(N)));
    });
  },

  /** pts[0..n) into an exact-length array, unchanged. */
  get fCrTrim(): number {
    return this.fn("crTrim", [this.crRef(), I32], [this.crRef()], ($) => {
      const RES = $.local(this.crRef());
      $.put(RES, $.anew(this.crT, $.l(1)));
      $.do($.l(RES), $.i(0), $.l(0), $.i(0), $.l(1));
      $.c.arrayCopy(this.crT, this.crT);
      $.ret($.l(RES));
    });
  },

  /** arr[n] = a; arr[n+1] = b, growing arr; returns the (possibly new) arr. */
  get fI32Push2(): number {
    return this.fn("i32Push2", [this.crRef(), I32, I32, I32], [this.crRef()], ($) => {
      const ARR = 0;
      const N = 1;
      const NA = $.local(this.crRef());
      $.if($.gt($.add($.l(N), $.i(2)), $.alen($.l(ARR))), () => {
        $.put(NA, $.anew(this.crT, $.add($.mul($.alen($.l(ARR)), $.i(2)), $.i(2))));
        $.do($.l(NA), $.i(0), $.l(ARR), $.i(0), $.l(N));
        $.c.arrayCopy(this.crT, this.crT);
        $.put(ARR, $.l(NA));
      });
      $.aset(this.crT, $.l(ARR), $.l(N), $.l(2));
      $.aset(this.crT, $.l(ARR), $.add($.l(N), $.i(1)), $.l(3));
      $.ret($.l(ARR));
    });
  },
} satisfies ThisType<RegexCompilerBuilder> & PartAccessors;

declare module "../regex-compiler.js" {
  interface RegexCompilerBuilder {
    readonly fCrCompress: (typeof rxcCharRangesPart)["fCrCompress"];
    readonly fCrOp: (typeof rxcCharRangesPart)["fCrOp"];
    readonly fCrInvert: (typeof rxcCharRangesPart)["fCrInvert"];
    readonly fCrHas: (typeof rxcCharRangesPart)["fCrHas"];
    readonly fCaseClose: (typeof rxcCharRangesPart)["fCaseClose"];
    readonly fDsw: (typeof rxcCharRangesPart)["fDsw"];
    readonly fGc1: (typeof rxcCharRangesPart)["fGc1"];
    readonly fCrTrim: (typeof rxcCharRangesPart)["fCrTrim"];
    readonly fI32Push2: (typeof rxcCharRangesPart)["fI32Push2"];
  }
}
