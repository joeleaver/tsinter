/* RegexStateBuilder part: RegExp.prototype.exec with its capture
 * positions, Symbol.match, and String.prototype.matchAll's drain.
 *
 * Installed on RegexStateBuilder.prototype by installPart (regex-state.ts). */
import type { A, X } from "../asm.js";
import { F64, I32 } from "../module.js";
import { LRE_FLAG_GLOBAL, LRE_FLAG_UNICODE, LRE_FLAG_UNICODE_SETS } from "../regex-opcodes.js";
import { F_BC, F_CAPS, F_LAST, V_LEN } from "./fields.js";
import type { RegexStateBuilder } from "../regex-state.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const reStateMatchPart = {
  /** Appends the match's 2*n capture positions (start, end; -1 unset). */
  pushPos(): number {
    return this.fn("pushPos", [this.numT, this.capT, I32], [], ($) => {
      const P = $.l(0);
      const CAP = $.l(1);
      const K = $.local(I32);
      $.for(K, $.i(0), $.shl($.l(2), $.i(1)), () => {
        $.run(this.d.vecs.pushOne(this.d.numVec), P, $.i2d($.aget(this.d.interp.capType, CAP, $.l(K))));
      });
    });
  },

  clearVec($: A, v: X): void {
    $.set(this.d.numVec.struct, V_LEN, v, $.i(0));
  },

  /** RegExp.prototype.exec: the row, or null. `pos` (nullable) is cleared
   * and receives the match's capture positions. */
  exec(): number {
    return this.fn("execRow", [this.reT, this.strRefT, this.numT], [this.rowT], ($) => {
      const RE = $.l(0);
      const S = $.l(1);
      const P = $.l(2);
      const CAP = $.local(this.capT);
      $.if($.notNull(P), () => this.clearVec($, P));
      $.put(CAP, $.call(this.capNew(), RE));
      $.if($.not($.call(this.bexec(), RE, S, $.l(CAP))), () => $.ret($.nul(this.d.rowVec.struct)));
      const n = $.get(this.d.re.regexType, F_CAPS, RE);
      $.if($.notNull(P), () => $.run(this.pushPos(), P, $.l(CAP), n));
      $.do($.call(this.row(), S, $.l(CAP), n));
    });
  },

  unicodeOf($: A, re: X): X {
    return $.ne($.and($.call(this.flags(), re), $.i(LRE_FLAG_UNICODE | LRE_FLAG_UNICODE_SETS)), $.i(0));
  },

  /** After an empty match of a global loop: lastIndex = AdvanceStringIndex
   * (S, ToLength(lastIndex), unicode). lastIndex holds the match end the
   * last bexec stored, an index within S. */
  bumpEmpty($: A, RE: X, S: X, U: X): void {
    const T = this.d.re.regexType;
    $.set(T, F_LAST, RE, $.i2d($.call(this.advance(), S, $.d2i($.get(T, F_LAST, RE)), U)));
  },

  /** Symbol.match: exec when the regex is not global; otherwise every
   * whole match (lastIndex set to 0 first), or null when there is none. */
  match(): number {
    return this.fn("match", [this.reT, this.strRefT, this.numT], [this.rowT], ($) => {
      const RE = $.l(0);
      const S = $.l(1);
      const P = $.l(2);
      const CAP = $.local(this.capT);
      const OUT = $.local(this.rowT);
      const U = $.local(I32);
      const GO = $.local(I32);
      const capT = this.d.interp.capType;
      $.if($.not($.and($.call(this.flags(), RE), $.i(LRE_FLAG_GLOBAL))), () => $.ret($.call(this.exec(), RE, S, P)));
      $.if($.notNull(P), () => this.clearVec($, P));
      $.put(U, this.unicodeOf($, RE));
      $.set(this.d.re.regexType, F_LAST, RE, $.d(0));
      $.put(CAP, $.call(this.capNew(), RE));
      $.put(OUT, $.call(this.d.vecs.newLen(this.d.rowVec), $.d(0)));
      $.put(GO, $.i(1));
      $.while($.l(GO), () => {
        $.if(
          $.call(this.bexec(), RE, S, $.l(CAP)),
          () => {
            const s0 = $.aget(capT, $.l(CAP), $.i(0));
            const e0 = $.aget(capT, $.l(CAP), $.i(1));
            $.run(this.d.vecs.pushOne(this.d.rowVec), $.l(OUT), this.piece($, S, s0, e0));
            $.if($.eq(s0, e0), () => this.bumpEmpty($, RE, S, $.l(U)));
          },
          () => $.put(GO, $.i(0)),
        );
      });
      $.if($.not($.get(this.d.rowVec.struct, V_LEN, $.l(OUT))), () => $.ret($.nul(this.d.rowVec.struct)));
      $.do($.l(OUT));
    });
  },

  /** matchAll's drain over the spec's clone (a GLOBAL regex — the caller
   * threw for any other): from ToLength(re.lastIndex), never writing re.
   * `idx` (nullable) receives each match's start. */
  matchAll(): number {
    return this.fn("matchAll", [this.strRefT, this.reT, this.numT], [this.rowsT], ($) => {
      const S = $.l(0);
      const RE = $.l(1);
      const IDX = $.l(2);
      const CAP = $.local(this.capT);
      const OUT = $.local(this.rowsT);
      const U = $.local(I32);
      const LI = $.local(F64);
      const I = $.local(I32);
      const ST = $.local(I32);
      const EN = $.local(I32);
      const T = this.d.re.regexType;
      const capT = this.d.interp.capType;
      $.put(U, this.unicodeOf($, RE));
      $.put(LI, $.call(this.toIndex(), $.get(T, F_LAST, RE)));
      $.put(CAP, $.call(this.capNew(), RE));
      $.put(OUT, $.call(this.d.vecs.newLen(this.d.rowsVec), $.d(0)));
      $.while($.dle($.l(LI), $.i2d($.alen(S))), () => {
        this.reset($, $.l(CAP), I);
        $.if($.not($.call(this.d.interp.exec(), $.get(T, F_BC, RE), S, $.d2i($.l(LI)), $.l(CAP))), () => $.ret($.l(OUT)));
        $.put(ST, $.aget(capT, $.l(CAP), $.i(0)));
        $.put(EN, $.aget(capT, $.l(CAP), $.i(1)));
        $.run(this.d.vecs.pushOne(this.d.rowsVec), $.l(OUT), $.call(this.row(), S, $.l(CAP), $.get(T, F_CAPS, RE)));
        $.if($.notNull(IDX), () => $.run(this.d.vecs.pushOne(this.d.numVec), IDX, $.i2d($.l(ST))));
        $.put(LI, $.i2d($.sel(I32, $.eq($.l(ST), $.l(EN)), $.call(this.advance(), S, $.l(EN), $.l(U)), $.l(EN))));
      });
      $.do($.l(OUT));
    });
  },
} satisfies ThisType<RegexStateBuilder> & PartMethods;

declare module "../regex-state.js" {
  interface RegexStateBuilder {
    pushPos: (typeof reStateMatchPart)["pushPos"];
    clearVec: (typeof reStateMatchPart)["clearVec"];
    exec: (typeof reStateMatchPart)["exec"];
    unicodeOf: (typeof reStateMatchPart)["unicodeOf"];
    bumpEmpty: (typeof reStateMatchPart)["bumpEmpty"];
    match: (typeof reStateMatchPart)["match"];
    matchAll: (typeof reStateMatchPart)["matchAll"];
  }
}
