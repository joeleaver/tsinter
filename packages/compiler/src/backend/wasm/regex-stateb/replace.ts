/* RegexStateBuilder part: Symbol.replace (the shared loop, a string
 * template, the collection for a function replacer) and replace /
 * replaceAll with a STRING pattern.
 *
 * Installed on RegexStateBuilder.prototype by installPart (regex-state.ts). */
import type { A, X } from "../asm.js";
import { I32 } from "../module.js";
import { LRE_FLAG_GLOBAL } from "../regex-opcodes.js";
import { F_CAPS, F_NAMES, F_LAST, V_LEN } from "./fields.js";
import type { RegexStateBuilder } from "../regex-state.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const reStateReplacePart = {
  /** The shared Symbol.replace loop. Each result calls `onMatch` with the
   * capture array in CAP (start/end in its slots 0/1); global regexes
   * start from lastIndex 0 and advance past empty matches. */
  replaceLoop($: A, RE: X, S: X, CAP: number, onMatch: () => void): void {
    const G = $.local(I32);
    const U = $.local(I32);
    const GO = $.local(I32);
    const capT = this.d.interp.capType;
    $.put(G, $.and($.call(this.flags(), RE), $.i(LRE_FLAG_GLOBAL)));
    $.put(U, this.unicodeOf($, RE));
    $.if($.l(G), () => $.set(this.d.re.regexType, F_LAST, RE, $.d(0)));
    $.put(CAP, $.call(this.capNew(), RE));
    $.put(GO, $.i(1));
    $.while($.l(GO), () => {
      $.if(
        $.call(this.bexec(), RE, S, $.l(CAP)),
        () => {
          onMatch();
          $.if(
            $.l(G),
            () => $.if($.eq($.aget(capT, $.l(CAP), $.i(0)), $.aget(capT, $.l(CAP), $.i(1))), () => this.bumpEmpty($, RE, S, $.l(U))),
            () => $.put(GO, $.i(0)),
          );
        },
        () => $.put(GO, $.i(0)),
      );
    });
  },

  /** Symbol.replace with a string template. */
  replace(): number {
    return this.fn("replace", [this.strRefT, this.reT, this.strRefT], [this.strRefT], ($) => {
      const S = $.l(0);
      const RE = $.l(1);
      const TPL = $.l(2);
      const CAP = $.local(this.capT);
      const OUT = $.local(this.rowT);
      const NEXT = $.local(I32);
      const ST = $.local(I32);
      const EN = $.local(I32);
      const capT = this.d.interp.capType;
      const T = this.d.re.regexType;
      $.put(OUT, $.call(this.d.vecs.newLen(this.d.rowVec), $.d(0)));
      $.put(NEXT, $.i(0));
      this.replaceLoop($, RE, S, CAP, () => {
        $.put(ST, $.aget(capT, $.l(CAP), $.i(0)));
        $.put(EN, $.aget(capT, $.l(CAP), $.i(1)));
        $.if($.ge($.l(ST), $.l(NEXT)), () => {
          $.if($.gt($.l(ST), $.l(NEXT)), () => $.run(this.d.vecs.pushOne(this.d.rowVec), $.l(OUT), this.sub($, S, $.l(NEXT), $.l(ST))));
          $.run(
            this.d.vecs.pushOne(this.d.rowVec),
            $.l(OUT),
            $.call(this.d.getSubstitution(), S, $.l(ST), $.l(EN), $.l(CAP), $.get(T, F_CAPS, RE), $.get(T, F_NAMES, RE), TPL),
          );
          $.put(NEXT, $.l(EN));
        });
      });
      // No match at all: the subject itself (strings are immutable).
      $.if($.both($.not($.l(NEXT)), $.not($.get(this.d.rowVec.struct, V_LEN, $.l(OUT)))), () => $.ret(S));
      $.run(this.d.vecs.pushOne(this.d.rowVec), $.l(OUT), this.sub($, S, $.l(NEXT), $.alen(S)));
      $.do($.call(this.d.join(), $.l(OUT), this.emptyStr($)));
    });
  },

  /** Symbol.replace's collection for a function replacer: every result's
   * row with the GAP before it appended ([whole, ...captures, gap]), then a
   * final [tail] row; each result's 2*n positions appended to `pos`
   * (cleared first). The gaps spare the caller any slicing of the subject. */
  collect(): number {
    return this.fn("collect", [this.strRefT, this.reT, this.numT], [this.rowsT], ($) => {
      const S = $.l(0);
      const RE = $.l(1);
      const P = $.l(2);
      const CAP = $.local(this.capT);
      const OUT = $.local(this.rowsT);
      const ROW = $.local(this.rowT);
      const NEXT = $.local(I32);
      const capT = this.d.interp.capType;
      const n = $.get(this.d.re.regexType, F_CAPS, RE);
      this.clearVec($, P);
      $.put(OUT, $.call(this.d.vecs.newLen(this.d.rowsVec), $.d(0)));
      $.put(NEXT, $.i(0));
      this.replaceLoop($, RE, S, CAP, () => {
        $.put(ROW, $.call(this.row(), S, $.l(CAP), n));
        // the gap before this match (results are in subject order)
        $.run(this.d.vecs.pushOne(this.d.rowVec), $.l(ROW), this.sub($, S, $.l(NEXT), $.aget(capT, $.l(CAP), $.i(0))));
        $.put(NEXT, $.aget(capT, $.l(CAP), $.i(1)));
        $.run(this.d.vecs.pushOne(this.d.rowsVec), $.l(OUT), $.l(ROW));
        $.run(this.pushPos(), P, $.l(CAP), n);
      });
      this.pushTail($, OUT, S, NEXT);
      $.do($.l(OUT));
    });
  },

  /** The final one-element row: the subject past the last match. */
  pushTail($: A, OUT: number, S: X, NEXT: number): void {
    const TAIL = $.local(this.rowT);
    $.put(TAIL, $.call(this.d.vecs.newLen(this.d.rowVec), $.d(0)));
    $.run(this.d.vecs.pushOne(this.d.rowVec), $.l(TAIL), this.sub($, S, $.l(NEXT), $.alen(S)));
    $.run(this.d.vecs.pushOne(this.d.rowsVec), $.l(OUT), $.l(TAIL));
  },

  /** A STRING pattern's collection for a function replacer: rows
   * [match, gap] per occurrence (replaceAll: every one, advancing by
   * max(1, |P|); replace: the first) and the final [tail] row, positions
   * [start, end] per occurrence appended to `pos` (cleared first). */
  strCollect(all: boolean): number {
    return this.fn(all ? "strCollectAll" : "strCollect", [this.strRefT, this.strRefT, this.numT], [this.rowsT], ($) => {
      const S = $.l(0);
      const PAT = $.l(1);
      const POS = $.l(2);
      const PL = $.local(I32);
      const P = $.local(I32);
      const NEXT = $.local(I32);
      const OUT = $.local(this.rowsT);
      const ROW = $.local(this.rowT);
      const find = (from: X): X => $.d2i($.call(this.d.indexOf(), S, PAT, $.i2d(from)));
      this.clearVec($, POS);
      $.put(OUT, $.call(this.d.vecs.newLen(this.d.rowsVec), $.d(0)));
      $.put(PL, $.alen(PAT));
      $.put(NEXT, $.i(0));
      $.put(P, find($.i(0)));
      $.while($.ge($.l(P), $.i(0)), () => {
        $.put(ROW, $.call(this.d.vecs.newLen(this.d.rowVec), $.d(0)));
        $.run(this.d.vecs.pushOne(this.d.rowVec), $.l(ROW), PAT);
        $.run(this.d.vecs.pushOne(this.d.rowVec), $.l(ROW), this.sub($, S, $.l(NEXT), $.l(P)));
        $.run(this.d.vecs.pushOne(this.d.rowsVec), $.l(OUT), $.l(ROW));
        $.run(this.d.vecs.pushOne(this.d.numVec), POS, $.i2d($.l(P)));
        $.run(this.d.vecs.pushOne(this.d.numVec), POS, $.i2d($.add($.l(P), $.l(PL))));
        $.put(NEXT, $.add($.l(P), $.l(PL)));
        if (!all) {
          $.put(P, $.i(-1));
        } else {
          $.put(P, $.add($.l(P), $.sel(I32, $.gt($.l(PL), $.i(1)), $.l(PL), $.i(1))));
          $.put(P, $.sel(I32, $.gt($.l(P), $.alen(S)), $.i(-1), find($.l(P))));
        }
      });
      this.pushTail($, OUT, S, NEXT);
      $.do($.l(OUT));
    });
  },

  /** String.prototype.replace / replaceAll with a STRING pattern and a
   * replacement template: every occurrence (replaceAll — advancing by
   * max(1, |P|), so an empty pattern inserts between every code unit and
   * at both ends) or the first; GetSubstitution over the template with the
   * occurrence as the one "capture" (no groups). */
  strReplace(all: boolean): number {
    return this.fn(all ? "strReplaceAll" : "strReplace", [this.strRefT, this.strRefT, this.strRefT], [this.strRefT], ($) => {
      const S = $.l(0);
      const PAT = $.l(1);
      const TPL = $.l(2);
      const PL = $.local(I32);
      const P = $.local(I32);
      const NEXT = $.local(I32);
      const OUT = $.local(this.rowT);
      const CAP = $.local(this.capT);
      const capT = this.d.interp.capType;
      const find = (from: X): X => $.d2i($.call(this.d.indexOf(), S, PAT, $.i2d(from)));
      $.put(PL, $.alen(PAT));
      $.put(P, find($.i(0)));
      $.if($.lt($.l(P), $.i(0)), () => $.ret(S));
      $.put(OUT, $.call(this.d.vecs.newLen(this.d.rowVec), $.d(0)));
      $.put(CAP, $.anew(capT, $.i(2)));
      $.put(NEXT, $.i(0));
      $.while($.ge($.l(P), $.i(0)), () => {
        $.run(this.d.vecs.pushOne(this.d.rowVec), $.l(OUT), this.sub($, S, $.l(NEXT), $.l(P)));
        $.aset(capT, $.l(CAP), $.i(0), $.l(P));
        $.aset(capT, $.l(CAP), $.i(1), $.add($.l(P), $.l(PL)));
        $.run(
          this.d.vecs.pushOne(this.d.rowVec),
          $.l(OUT),
          $.call(this.d.getSubstitution(), S, $.l(P), $.add($.l(P), $.l(PL)), $.l(CAP), $.i(1), $.nul(this.d.re.strArrType), TPL),
        );
        $.put(NEXT, $.add($.l(P), $.l(PL)));
        if (!all) {
          $.put(P, $.i(-1));
        } else {
          // next search from p + max(1, |P|); an empty pattern past the
          // end stops (indexOf would clamp it back to the end)
          $.put(P, $.add($.l(P), $.sel(I32, $.gt($.l(PL), $.i(1)), $.l(PL), $.i(1))));
          $.put(P, $.sel(I32, $.gt($.l(P), $.alen(S)), $.i(-1), find($.l(P))));
        }
      });
      $.run(this.d.vecs.pushOne(this.d.rowVec), $.l(OUT), this.sub($, S, $.l(NEXT), $.alen(S)));
      $.do($.call(this.d.join(), $.l(OUT), this.emptyStr($)));
    });
  },
} satisfies ThisType<RegexStateBuilder> & PartMethods;

declare module "../regex-state.js" {
  interface RegexStateBuilder {
    replaceLoop: (typeof reStateReplacePart)["replaceLoop"];
    replace: (typeof reStateReplacePart)["replace"];
    collect: (typeof reStateReplacePart)["collect"];
    pushTail: (typeof reStateReplacePart)["pushTail"];
    strCollect: (typeof reStateReplacePart)["strCollect"];
    strReplace: (typeof reStateReplacePart)["strReplace"];
  }
}
