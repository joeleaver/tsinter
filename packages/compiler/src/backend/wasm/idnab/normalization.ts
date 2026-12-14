/* IdnaBuilder part: ada's normalization.cpp (a code point's ccc, NFC's
 * decompose and sort, and compose), with the unsigned i32 / and %.
 *
 * Installed on IdnaBuilder.prototype by installPart (url-idna.ts). */
import { type A, type X } from "../asm.js";
import { I32 } from "../module.js";
import { SBASE, TBASE, VBASE, LBASE, LCOUNT, VCOUNT, TCOUNT, NCOUNT, SCOUNT, CB_N } from "./layout.js";
import type { IdnaBuilder } from "../url-idna.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const idnaNormalizationPart = {
  /* ── normalization.cpp ────────────────────────────────────────────── */

  cccFn(): number {
    return this.fn("ccc", [I32], [I32], (_f, $) => {
      const C = 0;
      $.if($.geU($.l(C), $.i(0x110000)), () => $.ret($.i(0)));
      $.do(this.tget($, "cccBlock", $.add($.mul(this.tget($, "cccIndex", $.shrU($.l(C), $.i(8))), $.i(256)), $.and($.l(C), $.i(255)))));
    });
  },

  /** NFC: decompose, sort marks, compose — into a fresh buffer. */
  normalizeFn(): number {
    return this.fn("normalize", [this.cbRef], [this.cbRef], (f, $) => {
      const IN = 0;
      const R = f.local(this.cbRef);
      const I = f.local(I32);
      const C = f.local(I32);
      const SI = f.local(I32);
      const DP = f.local(I32);
      const D0 = f.local(I32);
      const DL = f.local(I32);
      const K = f.local(I32);
      const CC = f.local(I32);
      const BI = f.local(I32);
      const GO = f.local(I32);
      const CUR = f.local(I32);
      // decompose (forward; ada writes backward into a resized buffer —
      // the same sequence)
      $.put(R, this.cbNew($, $.add(this.clen($, $.l(IN)), $.i(4))));
      $.for(I, $.i(0), this.clen($, $.l(IN)), () => {
        $.put(C, this.cat($, $.l(IN), $.l(I)));
        $.if($.both($.geU($.l(C), $.i(SBASE)), $.ltU($.l(C), $.i(SBASE + SCOUNT))), () => {
          $.put(SI, $.sub($.l(C), $.i(SBASE)));
          this.cpush($, $.l(R), $.add($.i(LBASE), this.div($, $.l(SI), $.i(NCOUNT))));
          this.cpush($, $.l(R), $.add($.i(VBASE), this.div($, this.rem($, $.l(SI), $.i(NCOUNT)), $.i(TCOUNT))));
          $.if(this.rem($, $.l(SI), $.i(TCOUNT)), () => this.cpush($, $.l(R), $.add($.i(TBASE), this.rem($, $.l(SI), $.i(TCOUNT)))));
        }, () => {
          $.if($.ltU($.l(C), $.i(0x110000)), () => {
            $.put(DP, $.add($.mul(this.tget($, "decompIndex", $.shrU($.l(C), $.i(8))), $.i(257)), $.and($.l(C), $.i(255))));
            $.put(D0, this.tget($, "decompBlock", $.l(DP)));
            $.put(DL, $.sub($.shrU(this.tget($, "decompBlock", $.add($.l(DP), $.i(1))), $.i(2)), $.shrU($.l(D0), $.i(2))));
            $.if($.both($.gt($.l(DL), $.i(0)), $.and($.l(D0), $.i(1))), () => $.put(DL, $.i(0)));
            $.if($.gt($.l(DL), $.i(0)), () => {
              $.for(K, $.i(0), $.l(DL), () => this.cpush($, $.l(R), this.tget($, "decompData", $.add($.shrU($.l(D0), $.i(2)), $.l(K)))));
            }, () => this.cpush($, $.l(R), $.l(C)));
          }, () => this.cpush($, $.l(R), $.l(C)));
        });
      });
      // sort_marks
      $.for(I, $.i(1), this.clen($, $.l(R)), () => {
        $.put(CC, $.call(this.cccFn(), this.cat($, $.l(R), $.l(I))));
        $.if($.l(CC), () => {
          $.put(CUR, this.cat($, $.l(R), $.l(I)));
          $.put(BI, $.l(I));
          $.put(GO, $.i(1));
          $.while($.both($.l(GO), $.ne($.l(BI), $.i(0))), () => {
            $.if($.gt($.call(this.cccFn(), this.cat($, $.l(R), $.sub($.l(BI), $.i(1)))), $.l(CC)), () => {
              this.cset($, $.l(R), $.l(BI), this.cat($, $.l(R), $.sub($.l(BI), $.i(1))));
              $.put(BI, $.sub($.l(BI), $.i(1)));
            }, () => $.put(GO, $.i(0)));
          });
          this.cset($, $.l(R), $.l(BI), $.l(CUR));
        });
      });
      $.run(this.composeFn(), $.l(R));
      $.do($.l(R));
    });
  },

  div($: A, a: X, b: X): X {
    return () => {
      a();
      b();
      $.c.i32DivU();
    };
  },

  rem($: A, a: X, b: X): X {
    return () => {
      a();
      b();
      $.c.i32RemU();
    };
  },

  /** compose(), in place */
  composeFn(): number {
    return this.fn("compose", [this.cbRef], [], (f, $) => {
      const B = 0;
      const IC = f.local(I32);
      const CC = f.local(I32);
      const N = f.local(I32);
      const X1 = f.local(I32);
      const NX = f.local(I32);
      const CP = f.local(I32);
      const ICC = f.local(I32);
      const PREV = f.local(I32);
      const CCC = f.local(I32);
      const LEFT = f.local(I32);
      const RIGHT = f.local(I32);
      const MID = f.local(I32);
      const GO = f.local(I32);
      const FOUND = f.local(I32);
      const at = (i: X): X => this.cat($, $.l(B), i);
      const set = (i: X, v: X): void => this.cset($, $.l(B), i, v);
      const cdata = (i: X): X => this.tget($, "compData", i);
      const cblock = (i: X): X => this.tget($, "compBlock", i);
      const compPtr = (c: X): X => $.add($.mul(this.tget($, "compIndex", $.shrU(c, $.i(8))), $.i(257)), $.and(c, $.i(255)));
      const isT = (v: X): X => $.both($.gtU(v, $.i(TBASE)), $.ltU(v, $.i(TBASE + TCOUNT)));
      $.put(N, this.clen($, $.l(B)));
      $.while($.lt($.l(IC), $.l(N)), () => {
        $.put(X1, at($.l(IC)));
        set($.l(CC), $.l(X1));
        $.if($.both($.geU($.l(X1), $.i(LBASE)), $.ltU($.l(X1), $.i(LBASE + LCOUNT))), () => {
          $.if($.andThen($.lt($.add($.l(IC), $.i(1)), $.l(N)), $.both($.geU(at($.add($.l(IC), $.i(1))), $.i(VBASE)), $.ltU(at($.add($.l(IC), $.i(1))), $.i(VBASE + VCOUNT)))), () => {
            set($.l(CC), $.add($.i(SBASE), $.mul($.sub($.add($.mul($.sub($.l(X1), $.i(LBASE)), $.i(VCOUNT)), at($.add($.l(IC), $.i(1)))), $.i(VBASE)), $.i(TCOUNT))));
            $.put(IC, $.add($.l(IC), $.i(1)));
            $.if($.andThen($.lt($.add($.l(IC), $.i(1)), $.l(N)), isT(at($.add($.l(IC), $.i(1))))), () => {
              $.put(IC, $.add($.l(IC), $.i(1)));
              set($.l(CC), $.add(at($.l(CC)), $.sub(at($.l(IC)), $.i(TBASE))));
            });
          });
        }, () => $.if($.both($.geU($.l(X1), $.i(SBASE)), $.ltU($.l(X1), $.i(SBASE + SCOUNT))), () => {
          $.if($.andThen($.ne(this.rem($, $.sub($.l(X1), $.i(SBASE)), $.i(TCOUNT)), $.i(0)), $.andThen($.lt($.add($.l(IC), $.i(1)), $.l(N)), isT(at($.add($.l(IC), $.i(1)))))), () => {
            $.put(IC, $.add($.l(IC), $.i(1)));
            set($.l(CC), $.add(at($.l(CC)), $.sub(at($.l(IC)), $.i(TBASE))));
          });
        }, () => $.if($.ltU($.l(X1), $.i(0x110000)), () => {
          $.put(CP, compPtr($.l(X1)));
          $.put(ICC, $.l(CC));
          $.put(PREV, $.i(-1));
          $.put(GO, $.i(1));
          $.while($.both($.l(GO), $.lt($.add($.l(IC), $.i(1)), $.l(N))), () => {
            $.put(NX, at($.add($.l(IC), $.i(1))));
            $.put(CCC, $.call(this.cccFn(), $.l(NX)));
            $.put(FOUND, $.i(0));
            $.if($.both($.ne(cblock($.add($.l(CP), $.i(1))), cblock($.l(CP))), $.lt($.l(PREV), $.l(CCC))), () => {
              $.put(LEFT, cblock($.l(CP)));
              $.put(RIGHT, cblock($.add($.l(CP), $.i(1))));
              $.while($.lt($.add($.l(LEFT), $.i(2)), $.l(RIGHT)), () => {
                $.put(MID, $.add($.l(LEFT), $.and($.shrU($.sub($.l(RIGHT), $.l(LEFT)), $.i(1)), $.i(~1))));
                $.if($.leU(cdata($.l(MID)), $.l(NX)), () => $.put(LEFT, $.l(MID)));
                $.if($.geU(cdata($.l(MID)), $.l(NX)), () => $.put(RIGHT, $.l(MID)));
              });
              $.if($.eq(cdata($.l(LEFT)), $.l(NX)), () => {
                set($.l(ICC), cdata($.add($.l(LEFT), $.i(1))));
                $.put(CP, compPtr(cdata($.add($.l(LEFT), $.i(1)))));
                $.put(FOUND, $.i(1));
              });
            });
            $.if($.l(FOUND), () => $.put(IC, $.add($.l(IC), $.i(1))), () => {
              $.if($.not($.l(CCC)), () => $.put(GO, $.i(0)), () => {
                $.put(PREV, $.l(CCC));
                $.put(CC, $.add($.l(CC), $.i(1)));
                set($.l(CC), $.l(NX));
                $.put(IC, $.add($.l(IC), $.i(1)));
              });
            });
          });
        })));
        $.put(IC, $.add($.l(IC), $.i(1)));
        $.put(CC, $.add($.l(CC), $.i(1)));
      });
      $.if($.lt($.l(CC), $.l(IC)), () => $.set(this.CB, CB_N, $.l(B), $.l(CC)));
    });
  },
} satisfies ThisType<IdnaBuilder> & PartMethods;

declare module "../url-idna.js" {
  interface IdnaBuilder {
    cccFn: (typeof idnaNormalizationPart)["cccFn"];
    normalizeFn: (typeof idnaNormalizationPart)["normalizeFn"];
    div: (typeof idnaNormalizationPart)["div"];
    rem: (typeof idnaNormalizationPart)["rem"];
    composeFn: (typeof idnaNormalizationPart)["composeFn"];
  }
}
