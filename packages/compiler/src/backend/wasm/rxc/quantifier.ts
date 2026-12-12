/* RegexCompilerBuilder part: quantifiers: the digit parsers, the brace
 * look-ahead, the quantifier suffix and its emission over the atom.
 *
 * Installed on RegexCompilerBuilder.prototype by installPart (regex-compiler.ts). */
import { I32, type X } from "../asm.js";
import { RX } from "../regex-compiler-tables.js";
import { REOP } from "../regex-opcodes.js";
import { C } from "./constants.js";
import type { RegexCompilerBuilder } from "../regex-compiler.js";
import type { PartAccessors } from "../../../partial-class/install-part.js";

export const rxcQuantifierPart = {
  /* ── digits ─────────────────────────────────────────────────────── */

  /** parse_digits(.., true): clamps at INT32_MAX; sets digNext. */
  get fDigitsClamped(): number {
    return this.fn("digitsClamped", [I32], [I32], ($) => {
      const P = 0;
      const V = $.local(I32);
      const D = $.local(I32);
      $.loop((brk) => {
        $.put(D, this.ch($, $.l(P)));
        $.if($.not(this.isDigit($, $.l(D))), () => $.br(brk));
        $.put(D, $.sub($.l(D), $.i(0x30)));
        $.if(
          $.or($.gt($.l(V), $.i(214748364)), $.both($.eq($.l(V), $.i(214748364)), $.ge($.l(D), $.i(7)))),
          () => $.put(V, $.i(0x7fffffff)),
          () => $.put(V, $.add($.mul($.l(V), $.i(10)), $.l(D))),
        );
        $.bump(P);
      });
      this.gs($, "digNext", $.l(P));
      $.ret($.l(V));
    });
  },

  /** parse_digits(.., false): -1 on overflow; sets digNext. */
  get fDigitsSigned(): number {
    return this.fn("digitsSigned", [I32], [I32], ($) => {
      const P = 0;
      const V = $.local(I32);
      const D = $.local(I32);
      $.loop((brk) => {
        $.put(D, this.ch($, $.l(P)));
        $.if($.not(this.isDigit($, $.l(D))), () => $.br(brk));
        $.put(D, $.sub($.l(D), $.i(0x30)));
        $.if($.or($.gt($.l(V), $.i(214748364)), $.both($.eq($.l(V), $.i(214748364)), $.ge($.l(D), $.i(7)))), () => {
          this.gs($, "digNext", $.l(P));
          $.ret($.i(-1));
        });
        $.put(V, $.add($.mul($.l(V), $.i(10)), $.l(D)));
        $.bump(P);
      });
      this.gs($, "digNext", $.l(P));
      $.ret($.l(V));
    });
  },

  /** looksLikeQuantifierBrace: {digits}, {digits,} or {digits,digits}. */
  get fLooksLikeQuant(): number {
    return this.fn("looksLikeQuant", [I32], [I32], ($) => {
      const P = 0;
      $.bump(P);
      $.if($.not(this.isDigit($, this.ch($, $.l(P)))), () => $.ret($.i(0)));
      $.while(this.isDigit($, this.ch($, $.l(P))), () => $.bump(P));
      $.if($.eq(this.ch($, $.l(P)), $.i(C(","))), () => {
        $.bump(P);
        $.while(this.isDigit($, this.ch($, $.l(P))), () => $.bump(P));
      });
      $.ret($.eq(this.ch($, $.l(P)), $.i(C("}"))));
    });
  },

  /** The quantifier suffix (libregexp.c re_parse_term :2206-2258): status;
   * qPresent 0 for none (pos untouched), else qMin/qMax/qInf/qGreedy. */
  get fQuantifier(): number {
    return this.fn("quantifier", [], [I32], ($) => {
      const P = $.local(I32);
      const CC = $.local(I32);
      const MIN = $.local(I32);
      const MAX = $.local(I32);
      const INF = $.local(I32);
      const GREEDY = $.local(I32);
      this.gs($, "qPresent", $.i(0));
      $.put(P, this.gg($, "pos"));
      $.put(CC, this.ch($, $.l(P)));
      $.put(GREEDY, $.i(1));
      $.loop((brk) => {
        $.if($.eq($.l(CC), $.i(C("*"))), () => {
          $.bump(P);
          $.put(INF, $.i(1));
          $.br(brk);
        });
        $.if($.eq($.l(CC), $.i(C("+"))), () => {
          $.bump(P);
          $.put(MIN, $.i(1));
          $.put(INF, $.i(1));
          $.br(brk);
        });
        $.if($.eq($.l(CC), $.i(C("?"))), () => {
          $.bump(P);
          $.put(MAX, $.i(1));
          $.br(brk);
        });
        $.if($.ne($.l(CC), $.i(C("{"))), () => $.ret($.i(0)));
        $.if($.not(this.isDigit($, this.ch($, $.add($.l(P), $.i(1))))), () => {
          $.if(this.gg($, "uni"), () => $.ret($.i(RX.INCOMPLETE_QUANT)));
          $.ret($.i(0));
        });
        $.bump(P);
        $.put(MIN, $.call(this.fDigitsClamped, $.l(P)));
        $.put(P, this.gg($, "digNext"));
        $.put(MAX, $.l(MIN));
        $.if($.eq(this.ch($, $.l(P)), $.i(C(","))), () => {
          $.bump(P);
          $.if(
            this.isDigit($, this.ch($, $.l(P))),
            () => {
              $.put(MAX, $.call(this.fDigitsClamped, $.l(P)));
              $.put(P, this.gg($, "digNext"));
            },
            () => $.put(INF, $.i(1)),
          );
        });
        // V8 checks the closing brace before the bounds' order: `a{2,1`
        // is a literal without /u (libregexp reports
        // the order first) and "Incomplete quantifier" with it.
        $.if($.ne(this.ch($, $.l(P)), $.i(C("}"))), () => {
          $.if($.not(this.gg($, "uni")), () => $.ret($.i(0)));
          $.ret($.i(RX.INCOMPLETE_QUANT));
        });
        $.if($.both($.not($.l(INF)), $.lt($.l(MAX), $.l(MIN))), () => $.ret($.i(RX.NUM_ORDER)));
        $.bump(P);
        $.br(brk);
      });
      $.if($.eq(this.ch($, $.l(P)), $.i(C("?"))), () => {
        $.bump(P);
        $.put(GREEDY, $.i(0));
      });
      this.gs($, "pos", $.l(P));
      this.gs($, "qPresent", $.i(1));
      this.gs($, "qMin", $.l(MIN));
      this.gs($, "qMax", $.l(MAX));
      this.gs($, "qInf", $.l(INF));
      this.gs($, "qGreedy", $.l(GREEDY));
      $.ret($.i(0));
    });
  },

  /** the quantifier emission (libregexp.c re_parse_term :2258) over the atom at
   * [atomStart, bcSize), whose captures are [capBefore, capCount). */
  get fEmitQuant(): number {
    return this.fn("emitQuant", [I32, I32], [], ($) => {
      const ATOM = 0;
      const CAPB = 1;
      const BITS = $.local(I32);
      const NCA = $.local(I32);
      const NCI = $.local(I32);
      const HAS_CAPS = $.local(I32);
      const WRAP = $.local(I32);
      const LEN = $.local(I32);
      const MIN = $.local(I32);
      const MAX = $.local(I32);
      const INF = $.local(I32);
      const GREEDY = $.local(I32);
      const POS = $.local(I32);
      const LAS = $.local(I32);
      const TP = $.local(I32);
      const MAXU = $.local(I32);
      const EFF = $.local(I32);
      const p8 = (p: X, v: X): void => $.run(this.fPatch8, p, v);
      const p32 = (p: X, v: X): void => $.run(this.fPatch32, p, v);
      const saveReset = (at: X): void => {
        $.run(this.fInsert, at, $.i(3));
        p8(at, $.i(REOP.save_reset));
        p8($.add(at, $.i(1)), $.l(CAPB));
        p8($.add(at, $.i(2)), $.sub(this.gg($, "capCount"), $.i(1)));
      };
      const jumpBack = (op: X, target: X): void => {
        this.e8($, op);
        $.put(TP, this.gg($, "bcSize"));
        $.run(this.fEmit32, $.i(0));
        p32($.l(TP), $.sub(target, $.add($.l(TP), $.i(4))));
      };
      $.put(MIN, this.gg($, "qMin"));
      $.put(MAX, this.gg($, "qMax"));
      $.put(INF, this.gg($, "qInf"));
      $.put(GREEDY, this.gg($, "qGreedy"));
      $.put(BITS, $.call(this.fNeedCheckAdv, $.l(ATOM), this.gg($, "bcSize")));
      $.put(NCA, $.and($.l(BITS), $.i(1)));
      $.put(NCI, $.shrU($.l(BITS), $.i(1)));
      $.put(HAS_CAPS, $.gt(this.gg($, "capCount"), $.l(CAPB)));
      $.put(WRAP, $.l(ATOM));
      $.if($.both($.l(NCI), $.l(HAS_CAPS)), () => saveReset($.l(ATOM)));
      $.if(
        $.not($.l(MIN)),
        () => {
          $.if($.both($.not($.l(NCI)), $.l(HAS_CAPS)), () => {
            saveReset($.l(WRAP));
            $.bump(WRAP, 3);
          });
          $.put(LEN, $.sub(this.gg($, "bcSize"), $.l(WRAP)));
          $.if(
            $.both($.not($.l(INF)), $.not($.l(MAX))),
            () => this.gs($, "bcSize", $.l(ATOM)),
            () =>
              $.if(
                $.or($.l(INF), $.eq($.l(MAX), $.i(1))),
                () => {
                  $.run(this.fInsert, $.l(WRAP), $.add($.i(5), $.mul($.l(NCA), $.i(2))));
                  p8($.l(WRAP), $.add($.i(REOP.split_goto_first), $.l(GREEDY)));
                  p32($.add($.l(WRAP), $.i(1)), $.add($.add($.l(LEN), $.mul($.l(INF), $.i(5))), $.mul($.l(NCA), $.i(4))));
                  $.if($.l(NCA), () => {
                    p8($.add($.l(WRAP), $.i(5)), $.i(REOP.set_char_pos));
                    p8($.add($.l(WRAP), $.i(6)), $.i(0));
                    this.e8($, $.i(REOP.check_advance));
                    this.e8($, $.i(0));
                  });
                  $.if($.l(INF), () => jumpBack($.i(REOP.goto), $.l(WRAP)));
                },
                () => {
                  $.run(this.fInsert, $.l(WRAP), $.add($.i(11), $.mul($.l(NCA), $.i(2))));
                  $.put(POS, $.l(WRAP));
                  p8($.l(POS), $.add($.i(REOP.split_goto_first), $.l(GREEDY)));
                  $.bump(POS);
                  p32($.l(POS), $.add($.add($.i(6 + 10), $.mul($.l(NCA), $.i(2))), $.l(LEN)));
                  $.bump(POS, 4);
                  p8($.l(POS), $.i(REOP.set_i32));
                  $.bump(POS);
                  p8($.l(POS), $.i(0));
                  $.bump(POS);
                  p32($.l(POS), $.l(MAX));
                  $.bump(POS, 4);
                  $.put(LAS, $.l(POS));
                  $.if($.l(NCA), () => {
                    p8($.l(POS), $.i(REOP.set_char_pos));
                    $.bump(POS);
                    p8($.l(POS), $.i(0));
                    $.bump(POS);
                  });
                  this.e8($, $.sub($.sel(I32, $.l(NCA), $.i(REOP.loop_check_adv_split_next_first), $.i(REOP.loop_split_next_first)), $.l(GREEDY)));
                  this.e8($, $.i(0));
                  $.run(this.fEmit32, $.l(MAX));
                  $.put(TP, this.gg($, "bcSize"));
                  $.run(this.fEmit32, $.i(0));
                  p32($.l(TP), $.sub($.l(LAS), $.add($.l(TP), $.i(4))));
                },
              ),
          );
        },
        () =>
          $.if(
            $.both($.both($.eq($.l(MIN), $.i(1)), $.l(INF)), $.not($.l(NCA))),
            () => jumpBack($.sub($.i(REOP.split_next_first), $.l(GREEDY)), $.l(WRAP)),
            () => {
              $.put(MAXU, $.sel(I32, $.l(INF), $.i(0x7fffffff), $.l(MAX)));
              $.put(EFF, $.l(NCA));
              $.if($.both($.not($.l(INF)), $.eq($.l(MIN), $.l(MAX))), () => $.put(EFF, $.i(0)));
              $.run(this.fInsert, $.l(WRAP), $.add($.i(6), $.mul($.l(EFF), $.i(2))));
              $.put(POS, $.l(WRAP));
              p8($.l(POS), $.i(REOP.set_i32));
              $.bump(POS);
              p8($.l(POS), $.i(0));
              $.bump(POS);
              p32($.l(POS), $.l(MAXU));
              $.bump(POS, 4);
              $.put(LAS, $.l(POS));
              $.if($.l(EFF), () => {
                p8($.l(POS), $.i(REOP.set_char_pos));
                $.bump(POS);
                p8($.l(POS), $.i(0));
                $.bump(POS);
              });
              $.if(
                $.both($.not($.l(INF)), $.eq($.l(MIN), $.l(MAX))),
                () => {
                  this.e8($, $.i(REOP.loop));
                  this.e8($, $.i(0));
                  $.put(TP, this.gg($, "bcSize"));
                  $.run(this.fEmit32, $.i(0));
                  p32($.l(TP), $.sub($.l(LAS), $.add($.l(TP), $.i(4))));
                },
                () => {
                  this.e8($, $.sub($.sel(I32, $.l(EFF), $.i(REOP.loop_check_adv_split_next_first), $.i(REOP.loop_split_next_first)), $.l(GREEDY)));
                  this.e8($, $.i(0));
                  $.run(this.fEmit32, $.sub($.l(MAXU), $.l(MIN)));
                  $.put(TP, this.gg($, "bcSize"));
                  $.run(this.fEmit32, $.i(0));
                  p32($.l(TP), $.sub($.l(LAS), $.add($.l(TP), $.i(4))));
                },
              );
            },
          ),
      );
    });
  },
} satisfies ThisType<RegexCompilerBuilder> & PartAccessors;

declare module "../regex-compiler.js" {
  interface RegexCompilerBuilder {
    readonly fDigitsClamped: (typeof rxcQuantifierPart)["fDigitsClamped"];
    readonly fDigitsSigned: (typeof rxcQuantifierPart)["fDigitsSigned"];
    readonly fLooksLikeQuant: (typeof rxcQuantifierPart)["fLooksLikeQuant"];
    readonly fQuantifier: (typeof rxcQuantifierPart)["fQuantifier"];
    readonly fEmitQuant: (typeof rxcQuantifierPart)["fEmitQuant"];
  }
}
