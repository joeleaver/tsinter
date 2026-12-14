/* RegexCompilerBuilder part: the parse proper: the atom dispatch, a
 * term, an alternative, a disjunction, a name's UTF-8, and the whole
 * pattern under the current flags (fCore).
 *
 * Installed on RegexCompilerBuilder.prototype by installPart (regex-compiler.ts). */
import { I32 } from "../asm.js";
import { fenceId, RX } from "../regex-compiler-tables.js";
import {
  CAPTURE_COUNT_MAX,
  LRE_FLAG_DOTALL,
  LRE_FLAG_GLOBAL,
  LRE_FLAG_IGNORECASE,
  LRE_FLAG_MULTILINE,
  LRE_FLAG_NAMED_GROUPS,
  LRE_FLAG_STICKY,
  LRE_FLAG_UNICODE,
  REOP,
} from "../regex-opcodes.js";
import { C, K_ATOM, K_ASSERT, K_LOOK_Q, K_LOOK_NQ, MAX_NESTING, FM } from "./constants.js";
import type { RegexCompilerBuilder } from "../regex-compiler.js";
import type { PartAccessors } from "../../../partial-class/install-part.js";

export const rxcParsePart = {
  /** re_parse_term's atom dispatch (libregexp.c:1855). Status;
   * termKind says whether a quantifier may follow. */
  get fAtom(): number {
    return this.fn("atom", [I32], [I32], ($) => {
      const BACK = 0;
      const P = $.local(I32);
      const C0 = $.local(I32);
      const ESC = $.local(I32);
      const ST = $.local(I32);
      const UNI = this.gg($, "uni");
      $.put(P, this.gg($, "pos"));
      $.put(C0, this.ch($, $.l(P)));
      this.gs($, "termKind", $.i(K_ATOM));
      $.if($.anyEq($.l(C0), [C("^"), C("$")]), () => {
        this.gs($, "pos", $.add($.l(P), $.i(1)));
        $.if(
          $.eq($.l(C0), $.i(C("^"))),
          () => this.e8($, $.sel(I32, this.gg($, "ml"), $.i(REOP.line_start_m), $.i(REOP.line_start))),
          () => this.e8($, $.sel(I32, this.gg($, "ml"), $.i(REOP.line_end_m), $.i(REOP.line_end))),
        );
        this.modIf($, $.ne(this.gg($, "ml"), this.gg($, "topMl")));
        this.gs($, "termKind", $.i(K_ASSERT));
        $.ret($.i(0));
      });
      $.if($.eq($.l(C0), $.i(C("."))), () => {
        this.gs($, "pos", $.add($.l(P), $.i(1)));
        this.prevIf($, BACK);
        this.e8($, $.sel(I32, this.gg($, "da"), $.i(REOP.any), $.i(REOP.dot)));
        this.prevIf($, BACK);
        this.modIf($, $.ne(this.gg($, "da"), this.gg($, "topDa")));
        $.ret($.i(0));
      });
      $.if($.anyEq($.l(C0), [C("*"), C("+"), C("?")]), () => $.ret($.i(RX.NOTHING_TO_REPEAT)));
      $.if($.eq($.l(C0), $.i(C("{"))), () => {
        $.if(UNI, () => $.ret($.sel(I32, $.call(this.fLooksLikeQuant, $.l(P)), $.i(RX.NOTHING_TO_REPEAT), $.i(RX.LONE_QUANT))));
        $.if($.not($.call(this.fLooksLikeQuant, $.l(P))), () => $.ret($.call(this.fClassAtomTerm, $.l(P), $.l(BACK))));
        $.ret($.i(RX.NOTHING_TO_REPEAT));
      });
      $.if($.eq($.l(C0), $.i(C("("))), () => $.ret($.call(this.fGroup, $.l(P), $.l(BACK))));
      $.if($.eq($.l(C0), $.i(0x5c)), () => {
        $.put(ESC, this.ch($, $.add($.l(P), $.i(1))));
        $.if($.anyEq($.l(ESC), [C("b"), C("B")]), () => {
          this.gs($, "pos", $.add($.l(P), $.i(2)));
          $.if(
            $.eq($.l(ESC), $.i(C("b"))),
            () => this.e8($, $.sel(I32, $.both(this.gg($, "ic"), UNI), $.i(REOP.word_boundary_i), $.i(REOP.word_boundary))),
            () => this.e8($, $.sel(I32, $.both(this.gg($, "ic"), UNI), $.i(REOP.not_word_boundary_i), $.i(REOP.not_word_boundary))),
          );
          this.modIf($, $.ne($.both(this.gg($, "ic"), UNI), $.both(this.gg($, "topIc"), UNI)));
          this.gs($, "termKind", $.i(K_ASSERT));
          $.ret($.i(0));
        });
        $.if($.eq($.l(ESC), $.i(C("k"))), () => $.ret($.call(this.fNamedBackref, $.l(P), $.l(BACK))));
        $.if($.eq($.l(ESC), $.i(C("0"))), () => $.ret($.call(this.fZeroEscape, $.l(P), $.l(BACK))));
        $.if($.inR($.l(ESC), 0x31, 0x39), () => $.ret($.call(this.fNumberedBackref, $.l(P), $.l(BACK))));
        $.ret($.call(this.fClassAtomTerm, $.l(P), $.l(BACK)));
      });
      $.if($.eq($.l(C0), $.i(C("["))), () => {
        this.prevIf($, BACK);
        this.chk($, ST, $.call(this.fCharClass, $.l(P)));
        this.prevIf($, BACK);
        this.modIf($, $.ne(this.gg($, "ic"), this.gg($, "topIc")));
        this.gs($, "termKind", $.i(K_ATOM));
        $.ret($.i(0));
      });
      $.if($.anyEq($.l(C0), [C("]"), C("}")]), () => {
        $.if(UNI, () => $.ret($.i(RX.LONE_QUANT)));
      });
      $.ret($.call(this.fClassAtomTerm, $.l(P), $.l(BACK)));
    });
  },

  /** One term: an atom and its optional quantifier. */
  get fTerm(): number {
    return this.fn("term", [I32], [I32], ($) => {
      const BACK = 0;
      const ATOM = $.local(I32);
      const CAPB = $.local(I32);
      const ST = $.local(I32);
      const KIND = $.local(I32);
      $.put(ATOM, this.gg($, "bcSize"));
      $.put(CAPB, this.gg($, "capCount"));
      this.chk($, ST, $.call(this.fAtom, $.l(BACK)));
      $.put(KIND, this.gg($, "termKind"));
      // An assertion takes no quantifier: what follows parses as the next
      // atom, where a quantifier character is "Nothing to repeat" (V8's
      // order, and libregexp's last_atom_start < 0) — `^{2,1}` included.
      $.if($.eq($.l(KIND), $.i(K_ASSERT)), () => $.ret($.i(0)));
      this.chk($, ST, $.call(this.fQuantifier));
      $.if(this.gg($, "qPresent"), () => {
        $.if($.eq($.l(KIND), $.i(K_LOOK_NQ)), () => $.ret($.i(RX.INVALID_QUANTIFIER)));
        $.if($.eq($.l(KIND), $.i(K_LOOK_Q)), () => this.gs($, "qLook", $.i(1)));
        $.run(this.fEmitQuant, $.l(ATOM), $.l(CAPB));
      });
      $.ret($.i(0));
    });
  },

  get fAlternative(): number {
    return this.fn("alternative", [I32], [I32], ($) => {
      const BACK = 0;
      const START = $.local(I32);
      const TS = $.local(I32);
      const CC = $.local(I32);
      const ST = $.local(I32);
      $.put(START, this.gg($, "bcSize"));
      $.loop((brk) => {
        $.put(CC, this.ch($, this.gg($, "pos")));
        $.if($.anyEq($.l(CC), [-1, C("|"), C(")")]), () => $.br(brk));
        $.put(TS, this.gg($, "bcSize"));
        this.chk($, ST, $.call(this.fTerm, $.l(BACK)));
        $.if($.l(BACK), () => $.run(this.fMoveToFront, $.l(START), $.l(TS), this.gg($, "bcSize")));
      });
      $.ret($.i(0));
    });
  },

  get fDisjunction(): number {
    return this.fn("disjunction", [I32], [I32], ($) => {
      const BACK = 0;
      const START = $.local(I32);
      const LEN = $.local(I32);
      const GP = $.local(I32);
      const ST = $.local(I32);
      this.gs($, "depth", $.add(this.gg($, "depth"), $.i(1)));
      $.if($.gt(this.gg($, "depth"), $.i(MAX_NESTING)), () => $.ret($.i(fenceId("nesting-depth"))));
      $.put(START, this.gg($, "bcSize"));
      this.chk($, ST, $.call(this.fAlternative, $.l(BACK)));
      $.while($.eq(this.ch($, this.gg($, "pos")), $.i(C("|"))), () => {
        this.gs($, "pos", $.add(this.gg($, "pos"), $.i(1)));
        $.put(LEN, $.sub(this.gg($, "bcSize"), $.l(START)));
        $.run(this.fInsert, $.l(START), $.i(5));
        $.run(this.fPatch8, $.l(START), $.i(REOP.split_next_first));
        $.run(this.fPatch32, $.add($.l(START), $.i(1)), $.add($.l(LEN), $.i(5)));
        this.e8($, $.i(REOP.goto));
        $.put(GP, this.gg($, "bcSize"));
        $.run(this.fEmit32, $.i(0));
        this.gs($, "scope", $.add(this.gg($, "scope"), $.i(1)));
        // V8's RegExpParserState::NewAlternative: the captures started so
        // far join the state's non-participating interval (extending it,
        // or starting it at the state's own capture index).
        $.if(
          this.gg($, "stSecond"),
          () => this.gs($, "stSecond", $.sub(this.gg($, "capCount"), $.i(1))),
          () => {
            this.gs($, "stFirst", this.gg($, "stCap"));
            this.gs($, "stSecond", $.sub(this.gg($, "capCount"), $.i(1)));
          },
        );
        this.chk($, ST, $.call(this.fAlternative, $.l(BACK)));
        $.run(this.fPatch32, $.l(GP), $.sub(this.gg($, "bcSize"), $.add($.l(GP), $.i(4))));
      });
      this.gs($, "depth", $.sub(this.gg($, "depth"), $.i(1)));
      $.ret($.i(0));
    });
  },

  /* ── the whole pattern ──────────────────────────────────────────── */

  /** UTF-8 of a name (UTF-16 in), appended to the bytecode. */
  get fEmitUtf8(): number {
    return this.fn("emitUtf8", [this.ref(this.strT)], [], ($) => {
      const S = 0;
      const I = $.local(I32);
      const U = $.local(I32);
      const V = $.local(I32);
      $.while($.lt($.l(I), $.alen($.l(S))), () => {
        $.put(U, $.agetU(this.strT, $.l(S), $.l(I)));
        $.bump(I);
        $.if($.both($.inR($.l(U), 0xd800, 0xdbff), $.lt($.l(I), $.alen($.l(S)))), () => {
          $.put(V, $.agetU(this.strT, $.l(S), $.l(I)));
          $.if($.inR($.l(V), 0xdc00, 0xdfff), () => {
            $.put(U, $.add($.i(0x10000), $.add($.shl($.sub($.l(U), $.i(0xd800)), $.i(10)), $.sub($.l(V), $.i(0xdc00)))));
            $.bump(I);
          });
        });
        $.if(
          $.lt($.l(U), $.i(0x80)),
          () => this.e8($, $.l(U)),
          () =>
            $.if(
              $.lt($.l(U), $.i(0x800)),
              () => {
                this.e8($, $.or($.i(0xc0), $.shrU($.l(U), $.i(6))));
                this.e8($, $.or($.i(0x80), $.and($.l(U), $.i(0x3f))));
              },
              () =>
                $.if(
                  $.lt($.l(U), $.i(0x10000)),
                  () => {
                    this.e8($, $.or($.i(0xe0), $.shrU($.l(U), $.i(12))));
                    this.e8($, $.or($.i(0x80), $.and($.shrU($.l(U), $.i(6)), $.i(0x3f))));
                    this.e8($, $.or($.i(0x80), $.and($.l(U), $.i(0x3f))));
                  },
                  () => {
                    this.e8($, $.or($.i(0xf0), $.shrU($.l(U), $.i(18))));
                    this.e8($, $.or($.i(0x80), $.and($.shrU($.l(U), $.i(12)), $.i(0x3f))));
                    this.e8($, $.or($.i(0x80), $.and($.shrU($.l(U), $.i(6)), $.i(0x3f))));
                    this.e8($, $.or($.i(0x80), $.and($.l(U), $.i(0x3f))));
                  },
                ),
            ),
        );
      });
    });
  },

  /** Parse and assemble with the current flag globals (lre_compile's
   * shape). `strict` stops after the parse (the Annex-B re-parse). */
  get fCore(): number {
    return this.fn("core", [I32], [I32], ($) => {
      const STRICT = 0;
      const ST = $.local(I32);
      const REGS = $.local(I32);
      const I = $.local(I32);
      const ANY = $.local(I32);
      const NM = $.local(this.ref(this.strT));
      const z = (n: string): void => this.gs($, n, $.i(0));
      for (const n of ["pos", "scope", "bcSize", "stFirst", "stSecond", "stCap", "modUsed", "qLook", "deferredK", "depth", "creSeen", "uniIcMod"]) z(n);
      this.gs($, "capCount", $.i(1));
      this.gs($, "totalCap", $.i(-1));
      this.gs($, "names", $.anew(this.nameArrT, $.i(CAPTURE_COUNT_MAX + 1)));
      for (const n of ["nameScope", "closed"]) this.gs($, n, $.anew(this.crT, $.i(CAPTURE_COUNT_MAX + 1)));
      $.if($.isNull(this.gg($, "bc")), () => this.gs($, "bc", $.anew(this.bufT, $.i(256))));
      $.if($.isNull(this.gg($, "match")), () => this.gs($, "match", $.anew(this.crT, $.i(16))));
      $.if($.isNull(this.gg($, "nbuf")), () => this.gs($, "nbuf", $.anew(this.strT, $.i(16))));
      // header: flags, capture count, register count, bytecode length
      $.run(
        this.fEmit16,
        $.or(
          $.or($.sel(I32, $.and(this.gg($, "flagMask"), $.i(FM.g)), $.i(LRE_FLAG_GLOBAL), $.i(0)), $.sel(I32, this.gg($, "ic"), $.i(LRE_FLAG_IGNORECASE), $.i(0))),
          $.or(
            $.or($.sel(I32, this.gg($, "ml"), $.i(LRE_FLAG_MULTILINE), $.i(0)), $.sel(I32, this.gg($, "da"), $.i(LRE_FLAG_DOTALL), $.i(0))),
            $.or($.sel(I32, this.gg($, "uni"), $.i(LRE_FLAG_UNICODE), $.i(0)), $.sel(I32, this.gg($, "sticky"), $.i(LRE_FLAG_STICKY), $.i(0))),
          ),
        ),
      );
      this.e8($, $.i(0));
      this.e8($, $.i(0));
      $.run(this.fEmit32, $.i(0));
      $.if($.not(this.gg($, "sticky")), () => {
        this.e8($, $.i(REOP.split_goto_first));
        $.run(this.fEmit32, $.i(1 + 5));
        this.e8($, $.i(REOP.any));
        this.e8($, $.i(REOP.goto));
        $.run(this.fEmit32, $.i(-(5 + 1 + 5)));
      });
      this.e8($, $.i(REOP.save_start));
      this.e8($, $.i(0));
      this.chk($, ST, $.call(this.fDisjunction, $.i(0)));
      $.if($.ne(this.gg($, "pos"), this.gg($, "len")), () => $.ret($.i(RX.UNMATCHED_PAREN)));
      $.if(this.gg($, "deferredK"), () => $.ret($.i(RX.INVALID_NAMED_CAPTURE_REF)));
      $.if($.l(STRICT), () => $.ret($.i(0)));
      this.e8($, $.i(REOP.save_end));
      this.e8($, $.i(0));
      this.e8($, $.i(REOP.match));
      $.put(REGS, $.call(this.fRegisterCount, $.i(8), this.gg($, "bcSize")));
      $.if($.lt($.l(REGS), $.i(0)), () => $.ret($.i(fenceId("too-many-registers"))));
      $.run(this.fPatch32, $.i(4), $.sub(this.gg($, "bcSize"), $.i(8)));
      $.for(I, $.i(1), this.gg($, "capCount"), () => {
        $.if($.notNull($.aget(this.nameArrT, this.gg($, "names"), $.l(I))), () => $.put(ANY, $.i(1)));
      });
      $.if($.l(ANY), () => {
        $.for(I, $.i(1), this.gg($, "capCount"), () => {
          $.put(NM, $.aget(this.nameArrT, this.gg($, "names"), $.l(I)));
          $.if(
            $.notNull($.l(NM)),
            () => {
              $.run(this.fEmitUtf8, $.l(NM));
              this.e8($, $.i(0));
              this.e8($, $.and($.aget(this.crT, this.gg($, "nameScope"), $.l(I)), $.i(0xff)));
            },
            () => {
              this.e8($, $.i(0));
              this.e8($, $.i(0));
            },
          );
        });
        $.run(this.fPatch8, $.i(0), $.or(this.get8($, $.i(0)), $.i(LRE_FLAG_NAMED_GROUPS)));
      });
      $.run(this.fPatch8, $.i(2), this.gg($, "capCount"));
      $.run(this.fPatch8, $.i(3), $.l(REGS));
      $.ret($.i(0));
    });
  },
} satisfies ThisType<RegexCompilerBuilder> & PartAccessors;

declare module "../regex-compiler.js" {
  interface RegexCompilerBuilder {
    readonly fAtom: (typeof rxcParsePart)["fAtom"];
    readonly fTerm: (typeof rxcParsePart)["fTerm"];
    readonly fAlternative: (typeof rxcParsePart)["fAlternative"];
    readonly fDisjunction: (typeof rxcParsePart)["fDisjunction"];
    readonly fEmitUtf8: (typeof rxcParsePart)["fEmitUtf8"];
    readonly fCore: (typeof rxcParsePart)["fCore"];
  }
}
