/* RegexStateBuilder part: a regex's capture names as a string[] (GH #656),
 * for a match's `groups` object when the pattern is known only at run
 * time (frontend regex/match-extras.ts builds the object from them).
 *
 * Installed on RegexStateBuilder.prototype by installPart (regex-state.ts). */
import { I32 } from "../module.js";
import { F_NAMES } from "./fields.js";
import type { RegexStateBuilder } from "../regex-state.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const reStateGroupsPart = {
  /** (re) → string[]: entry k names capture k+1 ("" for an unnamed one);
   * empty when the pattern has no named group (groupNames null). */
  groupNames(): number {
    return this.fn("groupNames", [this.reT], [this.rowT], ($) => {
      const T = this.d.re.regexType;
      const NAMES = $.local({ kind: "ref", nullable: true, typeIndex: this.d.re.strArrType });
      const OUT = $.local(this.rowT);
      const K = $.local(I32);
      $.put(OUT, $.call(this.d.vecs.newLen(this.d.rowVec), $.d(0)));
      $.put(NAMES, $.get(T, F_NAMES, $.l(0)));
      $.if($.notNull($.l(NAMES)), () => {
        $.for(K, $.i(0), $.alen($.l(NAMES)), () => {
          $.run(this.d.vecs.pushOne(this.d.rowVec), $.l(OUT), $.aget(this.d.re.strArrType, $.l(NAMES), $.l(K)));
        });
      });
      $.do($.l(OUT));
    });
  },
} satisfies ThisType<RegexStateBuilder> & PartMethods;

declare module "../regex-state.js" {
  interface RegexStateBuilder {
    groupNames: (typeof reStateGroupsPart)["groupNames"];
  }
}
