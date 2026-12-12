/* RegexCompilerBuilder part: the groups: capturing groups, lookaround,
 * modifier groups (re_parse_modifiers) and the '(' dispatch.
 *
 * Installed on RegexCompilerBuilder.prototype by installPart (regex-compiler.ts). */
import { I32 } from "../asm.js";
import { fenceId, RX } from "../regex-compiler-tables.js";
import { CAPTURE_COUNT_MAX, REOP } from "../regex-opcodes.js";
import { C, K_ATOM, K_LOOK_Q, K_LOOK_NQ } from "./constants.js";
import type { RegexCompilerBuilder } from "../regex-compiler.js";
import type { PartAccessors } from "../../../partial-class/install-part.js";

export const rxcGroupsPart = {
  /** A capturing group (named when `named`, its name in nameStr). */
  get fCapture(): number {
    return this.fn("capture", [I32, I32, I32], [I32], ($) => {
      const START = 0;
      const BACK = 1;
      const NAMED = 2;
      const IDX = $.local(I32);
      const ST = $.local(I32);
      const J = $.local(I32);
      const NAME = $.local(this.ref(this.strT));
      const SV = this.stateLocals($);
      $.if($.ge(this.gg($, "capCount"), $.i(CAPTURE_COUNT_MAX)), () => $.ret($.i(fenceId("too-many-captures"))));
      $.put(IDX, this.gg($, "capCount"));
      this.gs($, "capCount", $.add($.l(IDX), $.i(1)));
      this.stateOpen($, SV, $.l(IDX));
      $.if($.l(NAMED), () => {
        $.put(NAME, this.gg($, "nameStr"));
        $.aset(this.nameArrT, this.gg($, "names"), $.l(IDX), $.l(NAME));
        $.aset(this.crT, this.gg($, "nameScope"), $.l(IDX), this.gg($, "scope"));
      });
      this.gs($, "pos", $.l(START));
      this.e8($, $.sel(I32, $.l(BACK), $.i(REOP.save_end), $.i(REOP.save_start)));
      this.e8($, $.l(IDX));
      this.chk($, ST, $.call(this.fDisjunction, $.l(BACK)));
      $.if($.ne(this.ch($, this.gg($, "pos")), $.i(C(")"))), () => $.ret($.i(RX.UNTERMINATED_GROUP)));
      this.gs($, "pos", $.add(this.gg($, "pos"), $.i(1)));
      this.e8($, $.sel(I32, $.l(BACK), $.i(REOP.save_start), $.i(REOP.save_end)));
      this.e8($, $.l(IDX));
      $.if($.l(NAMED), () => {
        // V8 (CreateNamedCaptureAtIndex) checks a duplicate name when the
        // group CLOSES, against the groups already registered: one of the
        // same name is allowed only when its index lies in this group's
        // non-participating interval (see stateOpen / fDisjunction) — V8's
        // approximation of ES2025's "different alternatives" rule, followed
        // as V8 has it (it accepts `(?<a>y)(?:z|(?<a>w))`).
        $.for(J, $.i(1), this.gg($, "capCount"), () => {
          $.if(
            $.andThen(
              $.andThen($.aget(this.crT, this.gg($, "closed"), $.l(J)), $.notNull($.aget(this.nameArrT, this.gg($, "names"), $.l(J)))),
              $.andThen(
                $.call(this.fStrEq, $.aget(this.nameArrT, this.gg($, "names"), $.l(J)), $.l(NAME)),
                $.or($.lt($.l(J), this.gg($, "stFirst")), $.gt($.l(J), this.gg($, "stSecond"))),
              ),
            ),
            () => $.ret($.i(RX.DUP_NAME)),
          );
        });
      });
      $.aset(this.crT, this.gg($, "closed"), $.l(IDX), $.i(1));
      this.stateClose($, SV);
      this.gs($, "termKind", $.i(K_ATOM));
      $.ret($.i(0));
    });
  },

  /** Lookahead / lookbehind; `pos` already past the opener. */
  get fLookaround(): number {
    return this.fn("lookaround", [I32, I32], [I32], ($) => {
      const NEG = 0;
      const BACKWARD = 1;
      const JP = $.local(I32);
      const ST = $.local(I32);
      const SV = this.stateLocals($);
      this.e8($, $.add($.i(REOP.lookahead), $.l(NEG)));
      $.put(JP, this.gg($, "bcSize"));
      $.run(this.fEmit32, $.i(0));
      this.stateOpen($, SV, $.sub(this.gg($, "capCount"), $.i(1)));
      this.chk($, ST, $.call(this.fDisjunction, $.l(BACKWARD)));
      this.stateClose($, SV);
      $.if($.ne(this.ch($, this.gg($, "pos")), $.i(C(")"))), () => $.ret($.i(RX.UNTERMINATED_GROUP)));
      this.gs($, "pos", $.add(this.gg($, "pos"), $.i(1)));
      this.e8($, $.add($.i(REOP.lookahead_match), $.l(NEG)));
      $.run(this.fPatch32, $.l(JP), $.sub(this.gg($, "bcSize"), $.add($.l(JP), $.i(4))));
      this.gs($, "termKind", $.sel(I32, $.or($.l(BACKWARD), this.gg($, "uni")), $.i(K_LOOK_NQ), $.i(K_LOOK_Q)));
      $.ret($.i(0));
    });
  },

  /** re_parse_modifiers: the mask (i=1, m=2, s=4) or -1 on a repeat; sets
   * digNext to the first unconsumed index. */
  get fModifiers(): number {
    return this.fn("modifiers", [I32], [I32], ($) => {
      const P = 0;
      const MASK = $.local(I32);
      const V = $.local(I32);
      const CC = $.local(I32);
      $.loop((brk) => {
        $.put(CC, this.ch($, $.l(P)));
        $.put(V, $.i(0));
        $.if($.eq($.l(CC), $.i(C("i"))), () => $.put(V, $.i(1)));
        $.if($.eq($.l(CC), $.i(C("m"))), () => $.put(V, $.i(2)));
        $.if($.eq($.l(CC), $.i(C("s"))), () => $.put(V, $.i(4)));
        $.if($.not($.l(V)), () => $.br(brk));
        $.if($.and($.l(MASK), $.l(V)), () => $.ret($.i(-1)));
        $.put(MASK, $.or($.l(MASK), $.l(V)));
        $.bump(P);
      });
      this.gs($, "digNext", $.l(P));
      $.ret($.l(MASK));
    });
  },

  get fModifierGroup(): number {
    return this.fn("modifierGroup", [I32, I32], [I32], ($) => {
      const OPEN = 0;
      const BACK = 1;
      const P = $.local(I32);
      const ADD = $.local(I32);
      const REM = $.local(I32);
      const SIC = $.local(I32);
      const SML = $.local(I32);
      const SDA = $.local(I32);
      const ST = $.local(I32);
      const SV = this.stateLocals($);
      const upd = (name: string, bit: number): void => {
        $.if($.and($.l(ADD), $.i(bit)), () => this.gs($, name, $.i(1)));
        $.if($.and($.l(REM), $.i(bit)), () => this.gs($, name, $.i(0)));
      };
      // V8's order: a repeated flag (within a side, or on both sides) and a
      // second dash as the flags are scanned; then a missing ':' ("Invalid
      // group"); then no flag at all ("Invalid flag group").
      $.put(ADD, $.call(this.fModifiers, $.add($.l(OPEN), $.i(2))));
      $.if($.lt($.l(ADD), $.i(0)), () => $.ret($.i(RX.REPEATED_FLAG)));
      $.put(P, this.gg($, "digNext"));
      $.if($.eq(this.ch($, $.l(P)), $.i(C("-"))), () => {
        $.put(REM, $.call(this.fModifiers, $.add($.l(P), $.i(1))));
        $.if($.lt($.l(REM), $.i(0)), () => $.ret($.i(RX.REPEATED_FLAG)));
        $.put(P, this.gg($, "digNext"));
        $.if($.and($.l(ADD), $.l(REM)), () => $.ret($.i(RX.REPEATED_FLAG)));
        $.if($.eq(this.ch($, $.l(P)), $.i(C("-"))), () => $.ret($.i(RX.MULTIPLE_DASHES)));
      });
      $.if($.ne(this.ch($, $.l(P)), $.i(C(":"))), () => $.ret($.i(RX.INVALID_GROUP)));
      $.if($.both($.not($.l(ADD)), $.not($.l(REM))), () => $.ret($.i(RX.INVALID_FLAG_GROUP)));
      $.put(SIC, this.gg($, "ic"));
      $.put(SML, this.gg($, "ml"));
      $.put(SDA, this.gg($, "da"));
      upd("ic", 1);
      upd("ml", 2);
      upd("da", 4);
      this.gs($, "pos", $.add($.l(P), $.i(1)));
      this.stateOpen($, SV, $.sub(this.gg($, "capCount"), $.i(1)));
      $.put(ST, $.call(this.fDisjunction, $.l(BACK)));
      this.stateClose($, SV);
      this.gs($, "ic", $.l(SIC));
      this.gs($, "ml", $.l(SML));
      this.gs($, "da", $.l(SDA));
      $.if($.l(ST), () => $.ret($.l(ST)));
      $.if($.ne(this.ch($, this.gg($, "pos")), $.i(C(")"))), () => $.ret($.i(RX.UNTERMINATED_GROUP)));
      this.gs($, "pos", $.add(this.gg($, "pos"), $.i(1)));
      this.gs($, "termKind", $.i(K_ATOM));
      $.ret($.i(0));
    });
  },

  /** The '(' dispatch (libregexp.c re_parse_term's `(` arm, :1855). */
  get fGroup(): number {
    return this.fn("group", [I32, I32], [I32], ($) => {
      const OPEN = 0;
      const BACK = 1;
      const P2 = $.local(I32);
      const P3 = $.local(I32);
      const ST = $.local(I32);
      const SV = this.stateLocals($);
      $.if($.ne(this.ch($, $.add($.l(OPEN), $.i(1))), $.i(C("?"))), () => $.ret($.call(this.fCapture, $.add($.l(OPEN), $.i(1)), $.l(BACK), $.i(0))));
      $.put(P2, this.ch($, $.add($.l(OPEN), $.i(2))));
      $.if($.eq($.l(P2), $.i(C(":"))), () => {
        this.gs($, "pos", $.add($.l(OPEN), $.i(3)));
        this.stateOpen($, SV, $.sub(this.gg($, "capCount"), $.i(1)));
        this.chk($, ST, $.call(this.fDisjunction, $.l(BACK)));
        this.stateClose($, SV);
        $.if($.ne(this.ch($, this.gg($, "pos")), $.i(C(")"))), () => $.ret($.i(RX.UNTERMINATED_GROUP)));
        this.gs($, "pos", $.add(this.gg($, "pos"), $.i(1)));
        this.gs($, "termKind", $.i(K_ATOM));
        $.ret($.i(0));
      });
      $.if($.anyEq($.l(P2), [C("i"), C("m"), C("s"), C("-")]), () => $.ret($.call(this.fModifierGroup, $.l(OPEN), $.l(BACK))));
      $.if($.anyEq($.l(P2), [C("="), C("!")]), () => {
        this.gs($, "pos", $.add($.l(OPEN), $.i(3)));
        $.ret($.call(this.fLookaround, $.eq($.l(P2), $.i(C("!"))), $.i(0)));
      });
      $.put(P3, this.ch($, $.add($.l(OPEN), $.i(3))));
      $.if($.both($.eq($.l(P2), $.i(C("<"))), $.anyEq($.l(P3), [C("="), C("!")])), () => {
        this.gs($, "pos", $.add($.l(OPEN), $.i(4)));
        $.ret($.call(this.fLookaround, $.eq($.l(P3), $.i(C("!"))), $.i(1)));
      });
      $.if($.eq($.l(P2), $.i(C("<"))), () => {
        $.put(ST, $.call(this.fGroupName, $.add($.l(OPEN), $.i(3))));
        $.if($.eq($.l(ST), $.i(2)), () => $.ret($.i(RX.INVALID_UNICODE_ESCAPE)));
        $.if($.l(ST), () => $.ret($.i(RX.INVALID_CAP_NAME)));
        $.ret($.call(this.fCapture, this.gg($, "nameNext"), $.l(BACK), $.i(1)));
      });
      $.ret($.i(RX.INVALID_GROUP));
    });
  },
} satisfies ThisType<RegexCompilerBuilder> & PartAccessors;

declare module "../regex-compiler.js" {
  interface RegexCompilerBuilder {
    readonly fCapture: (typeof rxcGroupsPart)["fCapture"];
    readonly fLookaround: (typeof rxcGroupsPart)["fLookaround"];
    readonly fModifiers: (typeof rxcGroupsPart)["fModifiers"];
    readonly fModifierGroup: (typeof rxcGroupsPart)["fModifierGroup"];
    readonly fGroup: (typeof rxcGroupsPart)["fGroup"];
  }
}
