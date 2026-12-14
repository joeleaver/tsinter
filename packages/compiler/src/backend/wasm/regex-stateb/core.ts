/* RegexStateBuilder part: the small pieces every entry point builds on
 * (the flag bits, a capture array, ToLength, AdvanceStringIndex, a
 * piece of the subject), RegExpBuiltinExec, and the match row.
 *
 * Installed on RegexStateBuilder.prototype by installPart (regex-state.ts). */
import type { A, X } from "../asm.js";
import { F64, I32, type ValType } from "../module.js";
import { LRE_FLAG_GLOBAL, LRE_FLAG_STICKY, RE_HEADER_FLAGS, RE_HEADER_REGISTER_COUNT } from "../regex-opcodes.js";
import { F_BC, F_CAPS, F_LAST } from "./fields.js";
import type { RegexStateBuilder } from "../regex-state.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const reStateCorePart = {
  /* ── small pieces ─────────────────────────────────────────────────── */

  /** The bytecode header's flag bits. */
  flags(): number {
    return this.fn("flagBits", [this.reT], [I32], ($) => {
      $.do($.call(this.d.interp.readU16(), $.get(this.d.re.regexType, F_BC, $.l(0)), $.i(RE_HEADER_FLAGS)));
    });
  },

  /** A capture array sized for `re` (captures + the register slots). */
  capNew(): number {
    return this.fn("capNew", [this.reT], [this.capT], ($) => {
      const bc = $.get(this.d.re.regexType, F_BC, $.l(0));
      const regs = $.call(this.d.interp.readU8(), bc, $.i(RE_HEADER_REGISTER_COUNT));
      $.do($.call(this.d.interp.newCaptureArray(), $.add($.get(this.d.re.regexType, F_CAPS, $.l(0)), $.shrU($.add(regs, $.i(1)), $.i(1)))));
    });
  },

  /** ToLength over the stored number, as an index candidate: NaN and
   * non-positive values are 0, fractions truncate, and anything past the
   * subject is simply "past the end" (2^31 stands in for every such
   * value — no subject is that long). */
  toIndex(): number {
    return this.fn("toIndex", [F64], [F64], ($) => {
      $.if($.not($.dgt($.l(0), $.d(0))), () => $.ret($.d(0)));
      $.if($.dge($.l(0), $.d(2147483648)), () => $.ret($.d(2147483648)));
      $.do($.l(0));
      $.c.f64Floor();
    });
  },

  /** AdvanceStringIndex(S, i, unicode): past a whole surrogate pair under
   * /u (or /v), one code unit otherwise. */
  advance(): number {
    return this.fn("advance", [this.strRefT, I32, I32], [I32], ($) => {
      const S = $.l(0);
      const I = $.l(1);
      const U = $.l(2);
      const n1 = $.add(I, $.i(1));
      $.if($.either($.not(U), $.ge(n1, $.alen(S))), () => $.ret(n1));
      const hi = $.agetU(this.d.strT, S, I);
      const lo = $.agetU(this.d.strT, S, n1);
      $.if(
        $.both($.both($.geU(hi, $.i(0xd800)), $.ltU(hi, $.i(0xdc00))), $.both($.geU(lo, $.i(0xdc00)), $.ltU(lo, $.i(0xe000)))),
        () => $.ret($.add(I, $.i(2))),
      );
      $.do(n1);
    });
  },

  /** Every capture slot back to -1 (a reused capture array: the matcher
   * does not reset a slot its taken path never touches). */
  reset($: A, cap: X, i: number): void {
    $.for(i, $.i(0), $.alen(cap), () => $.aset(this.d.interp.capType, cap, $.l(i), $.i(-1)));
  },

  /** RegExpBuiltinExec(re, S) into `cap`: 1 on a match, 0 otherwise. A
   * global or sticky regex starts at ToLength(lastIndex) and stores the
   * match end (or 0 on failure); any other starts at 0 and leaves
   * lastIndex alone, exactly the spec's steps. */
  bexec(): number {
    return this.fn("bexec", [this.reT, this.strRefT, this.capT], [I32], ($) => {
      const RE = $.l(0);
      const S = $.l(1);
      const CAP = $.l(2);
      const GY = $.local(I32);
      const LI = $.local(F64);
      const I = $.local(I32);
      const T = this.d.re.regexType;
      $.put(GY, $.and($.call(this.flags(), RE), $.i(LRE_FLAG_GLOBAL | LRE_FLAG_STICKY)));
      $.put(LI, $.sel(F64, $.l(GY), $.call(this.toIndex(), $.get(T, F_LAST, RE)), $.d(0)));
      const fail = (): void => {
        $.if($.l(GY), () => $.set(T, F_LAST, RE, $.d(0)));
        $.ret($.i(0));
      };
      $.if($.dgt($.l(LI), $.i2d($.alen(S))), fail);
      this.reset($, CAP, I);
      $.if($.not($.call(this.d.interp.exec(), $.get(T, F_BC, RE), S, $.d2i($.l(LI)), CAP)), fail);
      $.if($.l(GY), () => $.set(T, F_LAST, RE, $.i2d($.aget(this.d.interp.capType, CAP, $.i(1)))));
      $.do($.i(1));
    });
  },

  emptyStr($: A): X {
    return $.anew(this.d.strT, $.i(0));
  },

  /** A capture that did not participate, in a row or a split piece:
   * Node's `undefined` (null) under undefSlots, else "" (S064's c/llvm
   * reading). `t` is the slot's ref type (str, or the view eqref). */
  missCap($: A, t: ValType): X {
    if (this.d.undefCaps === true && t.kind === "ref") return $.nul(t.typeIndex);
    return this.emptyStr($);
  },

  sub($: A, S: X, a: X, b: X): X {
    return $.call(this.d.slice(), S, $.i2d(a), $.i2d(b));
  },

  /** A piece S[a, b) handed back to the program (a row element, a
   * global-match or split piece): with views live the cheapest value
   * (%w.str.span — a view at 13 units or more), else sub's flat copy. */
  piece($: A, S: X, a: X, b: X): X {
    const v = this.d.views;
    if (v === undefined) return this.sub($, S, a, b);
    return () => {
      const A0 = $.local(I32);
      $.put(A0, a);
      $.do($.call(v.span(), S, $.l(A0), $.sub(b, $.l(A0))));
    };
  },

  /** The honest match row: [whole, ...captures], `undefined` for a
   * capture that did not participate (missCap). */
  row(): number {
    return this.fn("row", [this.strRefT, this.capT, I32], [this.rowT], ($) => {
      const S = $.l(0);
      const CAP = $.l(1);
      const N = $.l(2);
      const OUT = $.local(this.rowT);
      const K = $.local(I32);
      const CS = $.local(I32);
      const capT = this.d.interp.capType;
      $.put(OUT, $.call(this.d.vecs.newLen(this.d.rowVec), $.d(0)));
      $.for(K, $.i(0), N, () => {
        $.put(CS, $.aget(capT, CAP, $.shl($.l(K), $.i(1))));
        $.run(
          this.d.vecs.pushOne(this.d.rowVec),
          $.l(OUT),
          $.sel(this.pieceT, $.lt($.l(CS), $.i(0)), this.missCap($, this.pieceT), this.piece($, S, $.l(CS), $.aget(capT, CAP, $.add($.shl($.l(K), $.i(1)), $.i(1))))),
        );
      });
      $.do($.l(OUT));
    });
  },
} satisfies ThisType<RegexStateBuilder> & PartMethods;

declare module "../regex-state.js" {
  interface RegexStateBuilder {
    flags: (typeof reStateCorePart)["flags"];
    capNew: (typeof reStateCorePart)["capNew"];
    toIndex: (typeof reStateCorePart)["toIndex"];
    advance: (typeof reStateCorePart)["advance"];
    reset: (typeof reStateCorePart)["reset"];
    bexec: (typeof reStateCorePart)["bexec"];
    emptyStr: (typeof reStateCorePart)["emptyStr"];
    missCap: (typeof reStateCorePart)["missCap"];
    sub: (typeof reStateCorePart)["sub"];
    piece: (typeof reStateCorePart)["piece"];
    row: (typeof reStateCorePart)["row"];
  }
}
