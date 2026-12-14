/* IdnaBuilder part: ada's validity.cpp (a code point's bidi direction,
 * the combining-mark test and is_label_valid).
 *
 * Installed on IdnaBuilder.prototype by installPart (url-idna.ts). */
import { type A, type X } from "../asm.js";
import { I32 } from "../module.js";
import { URL_JOIN_D, URL_JOIN_L, URL_JOIN_R, URL_VIRAMA } from "../url-tables.js";
import { D_BN, D_CS, D_ES, D_ON, D_EN, D_L, D_R, D_NSM, D_AL, D_AN, D_ET } from "./layout.js";
import type { IdnaBuilder } from "../url-idna.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const idnaValidityPart = {
  /* ── validity.cpp ─────────────────────────────────────────────────── */

  directionFn(): number {
    return this.fn("direction", [I32], [I32], (f, $) => {
      const C = 0;
      const LO = f.local(I32);
      const HI = f.local(I32);
      const MID = f.local(I32);
      const n = this.tableGlobal("dirStart").len;
      // lower_bound: the first entry whose final_code >= c
      $.put(HI, $.i(n));
      $.while($.lt($.l(LO), $.l(HI)), () => {
        $.put(MID, $.shrU($.add($.l(LO), $.l(HI)), $.i(1)));
        $.if($.ltU(this.tget($, "dirFinal", $.l(MID)), $.l(C)), () => $.put(LO, $.add($.l(MID), $.i(1))), () => $.put(HI, $.l(MID)));
      });
      $.if($.eq($.l(LO), $.i(n)), () => $.ret($.i(0)));
      $.if($.geU($.l(C), this.tget($, "dirStart", $.l(LO))), () => $.ret(this.tget($, "dirDir", $.l(LO))));
      $.do($.i(0));
    });
  },

  inList($: A, v: X, list: readonly number[]): X {
    let x = $.eq(v, $.i(list[0]!));
    for (let i = 1; i < list.length; i++) x = $.either(x, $.eq(v, $.i(list[i]!)));
    return x;
  },

  combiningFn(): number {
    return this.fn("isCombining", [I32], [I32], (f, $) => {
      const C = 0;
      const LO = f.local(I32);
      const HI = f.local(I32);
      const MID = f.local(I32);
      const MV = f.local(I32);
      $.put(HI, $.i(this.tableGlobal("combining").len - 1));
      $.while($.le($.l(LO), $.l(HI)), () => {
        $.put(MID, $.shrU($.add($.l(LO), $.l(HI)), $.i(1)));
        $.put(MV, this.tget($, "combining", $.l(MID)));
        $.if($.eq($.l(MV), $.l(C)), () => $.ret($.i(1)));
        $.if($.ltU($.l(MV), $.l(C)), () => $.put(LO, $.add($.l(MID), $.i(1))), () => $.put(HI, $.sub($.l(MID), $.i(1))));
      });
      $.do($.i(0));
    });
  },

  /** is_label_valid(label) */
  labelValidFn(): number {
    return this.fn("labelValid", [this.cbRef], [I32], (f, $) => {
      const L = 0;
      const N = f.local(I32);
      const I = f.local(I32);
      const C = f.local(I32);
      const J = f.local(I32);
      const FB = f.local(I32);
      const FA = f.local(I32);
      const LAST = f.local(I32);
      const D = f.local(I32);
      const MASK = f.local(I32);
      const HAN = f.local(I32);
      const HEN = f.local(I32);
      const at = (i: X): X => this.cat($, $.l(L), i);
      const dir = (i: X): X => $.call(this.directionFn(), at(i));
      const isD = (d: X, ds: number[]): X => {
        let x = $.eq(d, $.i(ds[0]!));
        for (let k = 1; k < ds.length; k++) x = $.either(x, $.eq(d, $.i(ds[k]!)));
        return x;
      };
      $.put(N, this.clen($, $.l(L)));
      $.if($.not($.l(N)), () => $.ret($.i(1)));
      $.if($.call(this.combiningFn(), at($.i(0))), () => $.ret($.i(0)));
      $.for(I, $.i(0), $.l(N), () => {
        $.put(C, at($.l(I)));
        $.if($.eq($.l(C), $.i(0x200c)), () => {
          $.if($.andThen($.gt($.l(I), $.i(0)), this.inList($, at($.sub($.l(I), $.i(1))), URL_VIRAMA)), () => $.ret($.i(1)));
          $.if($.either($.not($.l(I)), $.ge($.add($.l(I), $.i(1)), $.l(N))), () => $.ret($.i(0)));
          $.put(FB, $.i(0));
          $.for(J, $.i(0), $.l(I), () => $.if($.either(this.inList($, at($.l(J)), URL_JOIN_L), this.inList($, at($.l(J)), URL_JOIN_D)), () => $.put(FB, $.i(1))));
          $.put(FA, $.i(0));
          $.for(J, $.add($.l(I), $.i(1)), $.l(N), () => $.if($.either(this.inList($, at($.l(J)), URL_JOIN_R), this.inList($, at($.l(J)), URL_JOIN_D)), () => $.put(FA, $.i(1))));
          $.ret($.both($.l(FB), $.l(FA)));
        });
        $.if($.eq($.l(C), $.i(0x200d)), () => {
          $.if($.andThen($.gt($.l(I), $.i(0)), this.inList($, at($.sub($.l(I), $.i(1))), URL_VIRAMA)), () => $.ret($.i(1)));
          $.ret($.i(0));
        });
      });
      // find_last_not_of_nsm
      $.put(LAST, $.i(-1));
      $.put(I, $.sub($.l(N), $.i(1)));
      $.while($.both($.ge($.l(I), $.i(0)), $.lt($.l(LAST), $.i(0))), () => {
        $.if($.ne(dir($.l(I)), $.i(D_NSM)), () => $.put(LAST, $.l(I)));
        $.put(I, $.sub($.l(I), $.i(1)));
      });
      $.if($.lt($.l(LAST), $.i(0)), () => $.ret($.i(0)));
      // is_rtl_label
      $.put(MASK, $.i(0));
      $.for(I, $.i(0), $.l(N), () => $.put(MASK, $.or($.l(MASK), $.shl($.i(1), dir($.l(I))))));
      $.if($.and($.l(MASK), $.i((1 << D_R) | (1 << D_AL) | (1 << D_AN))), () => {
        $.if($.eq(dir($.i(0)), $.i(D_L)), () => {
          $.for(I, $.i(0), $.l(LAST), () => {
            $.put(D, dir($.l(I)));
            $.if($.not(isD($.l(D), [D_L, D_EN, D_ES, D_CS, D_ET, D_ON, D_BN, D_NSM])), () => $.ret($.i(0)));
          });
          $.ret($.i(1));
        });
        $.for(I, $.i(0), $.add($.l(LAST), $.i(1)), () => {
          $.put(D, dir($.l(I)));
          $.if($.eq($.l(D), $.i(D_EN)), () => {
            $.put(HEN, $.i(1));
            $.if($.l(HAN), () => $.ret($.i(0)));
          });
          $.if($.eq($.l(D), $.i(D_AN)), () => {
            $.put(HAN, $.i(1));
            $.if($.l(HEN), () => $.ret($.i(0)));
          });
          $.if($.not(isD($.l(D), [D_R, D_AL, D_AN, D_EN, D_ES, D_CS, D_ET, D_ON, D_BN, D_NSM])), () => $.ret($.i(0)));
          $.if($.both($.eq($.l(I), $.l(LAST)), $.not(isD($.l(D), [D_R, D_AL, D_AN, D_EN]))), () => $.ret($.i(0)));
        });
        $.ret($.i(1));
      });
      $.do($.i(1));
    });
  },
} satisfies ThisType<IdnaBuilder> & PartMethods;

declare module "../url-idna.js" {
  interface IdnaBuilder {
    directionFn: (typeof idnaValidityPart)["directionFn"];
    inList: (typeof idnaValidityPart)["inList"];
    combiningFn: (typeof idnaValidityPart)["combiningFn"];
    labelValidFn: (typeof idnaValidityPart)["labelValidFn"];
  }
}
