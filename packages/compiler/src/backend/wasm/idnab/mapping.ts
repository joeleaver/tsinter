/* IdnaBuilder part: ada's mapping.cpp (find_range and map).
 *
 * Installed on IdnaBuilder.prototype by installPart (url-idna.ts). */
import { I32 } from "../module.js";
import type { IdnaBuilder } from "../url-idna.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const idnaMappingPart = {
  /* ── mapping.cpp ──────────────────────────────────────────────────── */

  findRangeFn(): number {
    return this.fn("findRange", [I32], [I32], (f, $) => {
      const KEY = 0;
      const LO = f.local(I32);
      const HI = f.local(I32);
      const MID = f.local(I32);
      const MV = f.local(I32);
      $.put(HI, $.i(this.tableGlobal("mapStart").len - 1));
      $.while($.le($.l(LO), $.l(HI)), () => {
        $.put(MID, $.shrU($.add($.l(LO), $.l(HI)), $.i(1)));
        $.put(MV, this.tget($, "mapStart", $.l(MID)));
        $.if($.ltU($.l(MV), $.l(KEY)), () => $.put(LO, $.add($.l(MID), $.i(1))), () => {
          $.if($.ltU($.l(KEY), $.l(MV)), () => $.put(HI, $.sub($.l(MID), $.i(1))), () => $.ret($.l(MID)));
        });
      });
      $.do($.sel(I32, $.not($.l(LO)), $.i(0), $.sub($.l(LO), $.i(1))));
    });
  },

  /** map(): the mapped code points, or null (a disallowed code point —
   * ada answers the empty string there). */
  mapFn(): number {
    return this.fn("map", [this.cbRef], [this.cbRef], (f, $) => {
      const IN = 0;
      const R = f.local(this.cbRef);
      const I = f.local(I32);
      const X1 = f.local(I32);
      const D = f.local(I32);
      const K = f.local(I32);
      const C = f.local(I32);
      $.put(R, this.cbNew($, $.add(this.clen($, $.l(IN)), $.i(1))));
      $.for(I, $.i(0), this.clen($, $.l(IN)), () => {
        $.put(X1, this.cat($, $.l(IN), $.l(I)));
        $.put(D, this.tget($, "mapDesc", $.call(this.findRangeFn(), $.l(X1))));
        $.put(C, $.and($.l(D), $.i(0xff)));
        $.if($.eq($.l(C), $.i(1)), () => this.cpush($, $.l(R), $.l(X1)), () => {
          $.if($.eq($.l(C), $.i(2)), () => $.ret($.nul(this.CB)));
          $.if($.ne($.l(C), $.i(0)), () => {
            $.for(K, $.and($.shrU($.l(D), $.i(8)), $.i(0xffff)), $.add($.and($.shrU($.l(D), $.i(8)), $.i(0xffff)), $.shrU($.l(D), $.i(24))), () => {
              this.cpush($, $.l(R), this.tget($, "mappings", $.l(K)));
            });
          });
        });
      });
      $.do($.l(R));
    });
  },
} satisfies ThisType<IdnaBuilder> & PartMethods;

declare module "../url-idna.js" {
  interface IdnaBuilder {
    findRangeFn: (typeof idnaMappingPart)["findRangeFn"];
    mapFn: (typeof idnaMappingPart)["mapFn"];
  }
}
