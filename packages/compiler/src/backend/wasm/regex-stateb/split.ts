/* RegexStateBuilder part: Symbol.split (V8's fast path and the spec's
 * slow one), its Smi and ToUint32 checks on the limit, and the
 * surrogate-pair test of its slow path.
 *
 * Installed on RegexStateBuilder.prototype by installPart (regex-state.ts). */
import type { A, X } from "../asm.js";
import { F64, I32 } from "../module.js";
import { LRE_FLAG_STICKY } from "../regex-opcodes.js";
import { F_BC, F_CAPS, F_LAST, V_LEN } from "./fields.js";
import type { RegexStateBuilder } from "../regex-state.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const reStateSplitPart = {
  /** 1 when `x` is what V8 holds as a non-negative Smi — an integer in
   * [0, 2^31-1], not -0 — the shape its fast split path requires of the
   * limit and of lastIndex (board #301 review). */
  fastSmi($: A, x: X): X {
    const t = (): void => {
      x();
      $.c.f64Trunc();
    };
    return $.both(
      $.both($.deq(x, t), $.dge(x, $.d(0))),
      $.both($.dle(x, $.d(2147483647)), $.dgt(() => {
        $.c.f64Const(1);
        x();
        $.c.f64Copysign();
      }, $.d(0))),
    );
  },

  /** ToUint32 over a number. */
  toUint32($: A, x: X): X {
    return $.sel(F64, $.deq(x, x), () => {
      // (NaN fails x == x; ±Infinity: t - floor(t/2^32)*2^32 is NaN → 0)
      const T = $.local(F64);
      x();
      $.c.f64Trunc();
      $.c.localSet(T);
      $.c.localGet(T);
      $.c.localGet(T);
      $.c.f64Const(4294967296);
      $.c.f64Div();
      $.c.f64Floor();
      $.c.f64Const(4294967296);
      $.c.f64Mul();
      $.c.f64Sub();
      $.c.localTee(T);
      $.c.localGet(T);
      $.c.f64Eq();
      $.c.ifResult(F64);
      $.c.localGet(T);
      $.c.else_();
      $.c.f64Const(0);
      $.c.end();
    }, $.d(0));
  },

  /** Symbol.split(S, limit): LIMARG is the limit argument (a number; HAS
   * 0 when it was absent — 2^32-1). Captures splice into the result. A
   * non-sticky regex finds the next split point by SEARCHING from q (the
   * spec's per-position sticky probe stops at the same first position) —
   * V8's fast path; a sticky one probes per position. V8 takes its SLOW
   * (spec) path when the regex is sticky, the limit is not a non-negative
   * Smi, or lastIndex is not one: there, under /u, the probes step whole
   * code points, so a match the search finds BETWEEN the halves of a
   * surrogate pair is no split point (S066). The regex's lastIndex is never
   * touched (the spec splits with a fresh clone). */
  split(): number {
    return this.fn("split", [this.strRefT, this.reT, F64, I32], [this.rowT], ($) => {
      const S = $.l(0);
      const RE = $.l(1);
      const LIMARG = $.l(2);
      const HAS = $.l(3);
      const LIM = $.local(F64);
      const SLOW = $.local(I32);
      const CAP = $.local(this.capT);
      const OUT = $.local(this.rowT);
      const U = $.local(I32);
      const Y = $.local(I32);
      const N = $.local(I32);
      const P = $.local(I32);
      const Q = $.local(I32);
      const I = $.local(I32);
      const ST = $.local(I32);
      const EN = $.local(I32);
      const K = $.local(I32);
      const CS = $.local(I32);
      const T = this.d.re.regexType;
      const capT = this.d.interp.capType;
      const bc = $.get(T, F_BC, RE);
      const outLen = (): X => $.i2d($.get(this.d.rowVec.struct, V_LEN, $.l(OUT)));
      const push = (v: X): void => {
        $.run(this.d.vecs.pushOne(this.d.rowVec), $.l(OUT), v);
        $.if($.deq(outLen(), $.l(LIM)), () => $.ret($.l(OUT)));
      };
      $.put(LIM, $.sel(F64, HAS, this.toUint32($, LIMARG), $.d(4294967295)));
      $.put(OUT, $.call(this.d.vecs.newLen(this.d.rowVec), $.d(0)));
      $.if($.deq($.l(LIM), $.d(0)), () => $.ret($.l(OUT)));
      $.put(U, this.unicodeOf($, RE));
      $.put(Y, $.and($.call(this.flags(), RE), $.i(LRE_FLAG_STICKY)));
      $.put(
        SLOW,
        $.either(
          $.ne($.l(Y), $.i(0)),
          $.either($.both(HAS, $.not(this.fastSmi($, LIMARG))), $.not(this.fastSmi($, $.get(T, F_LAST, RE)))),
        ),
      );
      $.put(N, $.get(T, F_CAPS, RE));
      $.put(CAP, $.call(this.capNew(), RE));
      $.if($.not($.alen(S)), () => {
        this.reset($, $.l(CAP), I);
        $.if($.not($.call(this.d.interp.exec(), bc, S, $.i(0), $.l(CAP))), () => $.run(this.d.vecs.pushOne(this.d.rowVec), $.l(OUT), S));
        $.ret($.l(OUT));
      });
      $.put(P, $.i(0));
      $.put(Q, $.i(0));
      $.while($.lt($.l(Q), $.alen(S)), () => {
        this.reset($, $.l(CAP), I);
        $.if(
          $.not($.call(this.d.interp.exec(), bc, S, $.l(Q), $.l(CAP))),
          () => {
            // no match anywhere right of q (a search), or none AT q (sticky)
            $.if($.not($.l(Y)), () => $.put(Q, $.alen(S)), () => $.put(Q, $.call(this.advance(), S, $.l(Q), $.l(U))));
          },
          () => {
            $.put(ST, $.aget(capT, $.l(CAP), $.i(0)));
            $.put(EN, $.aget(capT, $.l(CAP), $.i(1)));
            // The spec probes only q < size, so a match the search found AT
            // the end (`/$/`) is no split point; e == p is the empty match
            // adjacent to the last split (start == q == p there); on the
            // slow path under /u a search hit inside a surrogate pair is
            // no probe position — search on from the pair's end.
            $.if(
              $.ge($.l(ST), $.alen(S)),
              () => $.put(Q, $.alen(S)),
              () => $.if(
                $.andThen(
                  $.both($.l(SLOW), $.l(U)),
                  $.andThen($.gt($.l(ST), $.i(0)), $.call(this.midPair(), S, $.l(ST))),
                ),
                () => $.put(Q, $.add($.l(ST), $.i(1))),
                () => $.if(
                  $.eq($.l(EN), $.l(P)),
                  () => $.put(Q, $.call(this.advance(), S, $.l(ST), $.l(U))),
                  () => {
                    push(this.piece($, S, $.l(P), $.l(ST)));
                    $.put(P, $.l(EN));
                    $.for(K, $.i(1), $.l(N), () => {
                      $.put(CS, $.aget(capT, $.l(CAP), $.shl($.l(K), $.i(1))));
                      push($.sel(this.pieceT, $.lt($.l(CS), $.i(0)), this.missCap($, this.pieceT), this.piece($, S, $.l(CS), $.aget(capT, $.l(CAP), $.add($.shl($.l(K), $.i(1)), $.i(1))))));
                    });
                    $.put(Q, $.l(P));
                  },
                ),
              ),
            );
          },
        );
      });
      $.run(this.d.vecs.pushOne(this.d.rowVec), $.l(OUT), this.piece($, S, $.l(P), $.alen(S)));
      $.do($.l(OUT));
    });
  },

  /** (S, i > 0) -> 1 when i falls between the halves of a surrogate pair. */
  midPair(): number {
    return this.fn("midPair", [this.strRefT, I32], [I32], ($) => {
      const S = $.l(0);
      const I = $.l(1);
      $.if($.ge(I, $.alen(S)), () => $.ret($.i(0)));
      const hi = $.agetU(this.d.strT, S, $.sub(I, $.i(1)));
      const lo = $.agetU(this.d.strT, S, I);
      $.do($.both($.both($.geU(hi, $.i(0xd800)), $.ltU(hi, $.i(0xdc00))), $.both($.geU(lo, $.i(0xdc00)), $.ltU(lo, $.i(0xe000)))));
    });
  },
} satisfies ThisType<RegexStateBuilder> & PartMethods;

declare module "../regex-state.js" {
  interface RegexStateBuilder {
    fastSmi: (typeof reStateSplitPart)["fastSmi"];
    toUint32: (typeof reStateSplitPart)["toUint32"];
    split: (typeof reStateSplitPart)["split"];
    midPair: (typeof reStateSplitPart)["midPair"];
  }
}
