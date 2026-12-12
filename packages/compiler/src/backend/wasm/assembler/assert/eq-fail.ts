/* Assembler part: the scalar equality family's failures, the interned
 * functions that build Node's diff and throw the AssertionError
 * (scr_assert_eq_fail / scr_assert_neq_fail ported).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { Code } from "../../code.js";
import { I32 } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const assertEqFailPart = {
  /** %w.assert.eqFail(ia, ib, quotes, bothZero, header, msg, hasMsg) →
   * str — scr_assert_eq_fail ported verbatim: msg-as-header when
   * non-empty else the CALLER-SUPPLIED default header, the
   * <=12-code-unit short form ("ia !== ib") unless bothZero, else the
   * stacked "+ actual - expected" form with a `^` first-difference
   * caret over the INSPECTED text (own Node measurements, plan.txt
   * §1a, confirm every P1 caller wants this — the C's `strings`
   * parameter is always true here, so it is dropped rather than
   * threaded through as a dead flag). `ia`/`ib` are ALREADY-INSPECTED
   * (quoted-if-string) text; `quotes` is the number of string-typed
   * SIDES (0 for eqF64/eqBool, 2 for eqStr), used only to exclude
   * their 2 quote characters each from the 12-unit budget. `header` is
   * a STRING, not a `deep` flag (des-23's D.5, adopted per the lead:
   * the caller picks EQ_HEADER_STRICT/DEEP_EQUAL_HEADER today, and P2's
   * dyn simple arm reuses this exact assembler with its own
   * strictEqualObject/notStrictEqualObject headers — no second
   * assembler, and 1603's scalar pins double as P2's simple-arm pins).
   * Referred to as `eqFailSimple` in design-p2.txt; kept as `eqFail`
   * here since nothing else in P1 needs the distinction yet. */
  eqFailHelper(): number {
    if (this.eqFailFunc !== null) return this.eqFailFunc;
    const strT = this.strType;
    const idx = this.mb.declareFunc(
      this.mb.funcType([this.strRef, this.strRef, I32, I32, this.strRef, this.strRef, I32], [this.strRef]),
      "%w.assert.eqFail",
    );
    this.eqFailFunc = idx;
    const c = new Code();
    const IA = 0;
    const IB = 1;
    const QUOTES = 2;
    const BOTHZERO = 3;
    const HEADER = 4;
    const MSG = 5;
    const HASMSG = 6;
    const MARK = 7;
    const STRLEN = 8;
    const I = 9;
    const LA = 10;
    const LB = 11;
    this.insp.pushMark(c);
    c.localSet(MARK);
    c.localGet(HASMSG);
    c.ifVoid();
    c.localGet(MSG);
    c.arrayLen();
    c.ifVoid();
    c.localGet(MSG);
    c.call(this.insp.ibPuts());
    c.else_();
    c.localGet(HEADER);
    c.call(this.insp.ibPuts());
    c.end();
    c.else_();
    c.localGet(HEADER);
    c.call(this.insp.ibPuts());
    c.end();
    c.localGet(IA);
    c.arrayLen();
    c.localSet(LA);
    c.localGet(IB);
    c.arrayLen();
    c.localSet(LB);
    // stringsLen = la + lb - quotes - quotes (avoids needing i32.mul for
    // a value that is always 0 or 2 anyway).
    c.localGet(LA);
    c.localGet(LB);
    c.i32Add();
    c.localGet(QUOTES);
    c.i32Sub();
    c.localGet(QUOTES);
    c.i32Sub();
    c.localSet(STRLEN);
    c.localGet(STRLEN);
    c.i32Const(12);
    c.i32LeS();
    c.localGet(BOTHZERO);
    c.i32Eqz();
    c.i32And(); // safe: both sides are pure compares, no effects
    c.ifVoid();
    // short form: "\n\n" + ia + " !== " + ib + "\n"
    this.pushStrLitInto(c, "\n\n");
    c.call(this.insp.ibPuts());
    c.localGet(IA);
    c.call(this.insp.ibPuts());
    this.pushStrLitInto(c, " !== ");
    c.call(this.insp.ibPuts());
    c.localGet(IB);
    c.call(this.insp.ibPuts());
    c.i32Const(0x0a);
    c.call(this.insp.ibPutc());
    c.else_();
    // stacked form
    this.pushStrLitInto(c, "\n+ actual - expected\n\n+ ");
    c.call(this.insp.ibPuts());
    c.localGet(IA);
    c.call(this.insp.ibPuts());
    this.pushStrLitInto(c, "\n- ");
    c.call(this.insp.ibPuts());
    c.localGet(IB);
    c.call(this.insp.ibPuts());
    // the caret: only when la+lb<=80 (Node's 80-column non-TTY default)
    c.localGet(LA);
    c.localGet(LB);
    c.i32Add();
    c.i32Const(80);
    c.i32LeS();
    c.ifVoid();
    // i = the shared-prefix length over the inspected text, bounded by
    // min(la, lb) — the SAME loop shape pickQuote/escapeInto already
    // use (block/loop + brIf(1) to break).
    c.i32Const(0);
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(LA);
    c.i32LtS();
    c.localGet(I);
    c.localGet(LB);
    c.i32LtS();
    c.i32And();
    c.i32Eqz();
    c.brIf(1);
    c.localGet(IA);
    c.localGet(I);
    c.arrayGetU(strT);
    c.localGet(IB);
    c.localGet(I);
    c.arrayGetU(strT);
    c.i32Eq();
    c.i32Eqz();
    c.brIf(1);
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    // suppressed when i<3 or i>=la (matches C exactly — see plan.txt
    // §1a for why i>=la could not be reached by measurement, kept
    // anyway).
    c.localGet(I);
    c.i32Const(3);
    c.i32GeS();
    c.localGet(I);
    c.localGet(LA);
    c.i32LtS();
    c.i32And();
    c.ifVoid();
    c.i32Const(0x0a);
    c.call(this.insp.ibPutc());
    c.localGet(I);
    c.i32Const(2);
    c.i32Add();
    c.call(this.insp.ibSpaces());
    c.i32Const(0x5e); // '^'
    c.call(this.insp.ibPutc());
    c.end();
    c.end();
    c.i32Const(0x0a);
    c.call(this.insp.ibPutc());
    c.end();
    c.localGet(MARK);
    c.call(this.insp.ibTake());
    this.mb.setBody(idx, [I32, I32, I32, I32, I32], c.bytes());
    return idx;
  },

  /** %w.assert.neqFail(base, insp, msg, hasMsg) → str — scr_assert_
   * neq_fail ported verbatim: msg ALONE (even "") when hasMsg, else
   * `base` + insp, inline (" ") under insp.length<=5, block ("\n\n")
   * above (own measurements, plan.txt §1a). `base` is a STRING, not a
   * `deep` flag (des-23's D.5 / the lead's own instruction — matches
   * eqFailHelper's own header-as-string change; param order here is
   * `(base, insp, ...)`, matching design-p2.txt's own naming exactly,
   * NOT `(insp, base, ...)` — the two functions' HEADER-like param
   * lands in a different position, so double-check at each call site).
   * ONLY ever called with a single-line `insp` — a multi-line
   * inspection is caught by eqStr's OWN sentinel before this is
   * reached (E-11: Node's real inline-vs-block rule is LINE COUNT, not
   * length, and this function's `length<=5` test only agrees with that
   * rule when the rendering is single-line, which is now guaranteed by
   * the caller). */
  neqFailHelper(): number {
    if (this.neqFailFunc !== null) return this.neqFailFunc;
    const idx = this.mb.declareFunc(
      this.mb.funcType([this.strRef, this.strRef, this.strRef, I32], [this.strRef]),
      "%w.assert.neqFail",
    );
    this.neqFailFunc = idx;
    const c = new Code();
    const BASE = 0;
    const INSP = 1;
    const MSG = 2;
    const HASMSG = 3;
    const MARK = 4;
    c.localGet(HASMSG);
    c.ifVoid();
    c.localGet(MSG);
    c.return_();
    c.end();
    this.insp.pushMark(c);
    c.localSet(MARK);
    c.localGet(BASE);
    c.call(this.insp.ibPuts());
    c.localGet(INSP);
    c.arrayLen();
    c.i32Const(5);
    c.i32GtS();
    c.ifVoid();
    this.pushStrLitInto(c, "\n\n");
    c.call(this.insp.ibPuts());
    c.else_();
    this.pushStrLitInto(c, " ");
    c.call(this.insp.ibPuts());
    c.end();
    c.localGet(INSP);
    c.call(this.insp.ibPuts());
    c.localGet(MARK);
    c.call(this.insp.ibTake());
    this.mb.setBody(idx, [I32], c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    eqFailHelper: (typeof assertEqFailPart)["eqFailHelper"];
    neqFailHelper: (typeof assertEqFailPart)["neqFailHelper"];
  }
}
