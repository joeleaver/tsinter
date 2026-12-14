/* Assembler part: %w.assert.shapeEnd, Node's expectedException
 * comparison diff over assert.throws's 3-slot shape.
 *
 * shapeEndHelper holds the shape's globals, the locals and the clearAll
 * closure, and runs the body's steps in order; each step's emitter lives in
 * shape-endb/ (present: stage 1's per-key equality, MATCH and the early
 * exits; lines: alines/elines; lcs: the LCS table; walk: the diff message)
 * and reads the shared state from one ShapeEndFrame (shape-endb/frame.ts).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { Code } from "../../code.js";
import { I32 } from "../../module.js";
import type { ShapeEndFrame } from "./shape-endb/frame.js";
import { emitPresentEq, emitMatch, emitMatchExits } from "./shape-endb/present.js";
import { emitDiffLines, emitFinalizeLines } from "./shape-endb/lines.js";
import { emitLcsTable } from "./shape-endb/lcs.js";
import { emitWalk } from "./shape-endb/walk.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const assertShapeEndPart = {
  /** %w.assert.shapeEnd(msg, hasMsg) → void — Node's expectedException
   * Comparison diff over the 3-slot accumulator (scr_assert_shape_end /
   * scr_shape_matches / scr_shape_diff_fail, scr_assert.c 1216-1394,
   * ported verbatim including the <=5-line LCS table and its tie-break
   * — measured against Node directly (own probes) BEYOND 1727's own
   * single shape: the walk genuinely REORDERS +/- lines relative to
   * naive per-key emission (a code-absent key plus a later
   * value-mismatched key renders "+laterKey, -code, -laterKey", NOT
   * "-code, +laterKey, -laterKey" — a simpler per-key-order shortcut
   * was tried first and DISPROVED by this measurement before this
   * function was written the way it is now). INC-24 P6: a slot can now
   * carry a regex expected value (assert.shapeRe, throws.ts) — per slot,
   * `shapeIsRegexGlobal` picks the comparator (regex .test() vs
   * strEqHelper) AND the expected-side render (raw `/src/flags` via
   * regex.inspectHelper() vs the quoted-string ladder); the ACTUAL side
   * is unaffected either way — MEASURED against Node directly: the
   * actual value always renders as a plain quoted string regardless of
   * what the expected side is. The LCS/diff-walk stage (shape-endb/lcs.ts,
   * walk.ts) needs NO knowledge of any of this — it operates purely on the already
   * fully-rendered alines/elines strings. Sets the exception cell itself
   * (unlike eqFail/neqFail, which only build a string) because the
   * "match vs mismatch" decision lives entirely inside this one generic
   * function — the caller (assert.shapeEnd's case arm) just calls this
   * then `emitPendingCheck()`, the ordinary may-throw-call discipline. */
  shapeEndHelper(): number {
    if (this.shapeEndFunc !== null) return this.shapeEndFunc;
    const errT = this.exc().errT;
    const strArrT = this.mb.arrayType(this.strRef, true);
    const i32ArrT = this.mb.arrayType(I32, true);
    const idx = this.mb.declareFunc(this.mb.funcType([this.strRef, I32], []), "%w.assert.shapeEnd");
    this.shapeEndFunc = idx;
    const errGlobal = this.shapeErrGlobal(errT);
    const val0 = this.shapeValGlobal(0);
    const val1 = this.shapeValGlobal(1);
    const val2 = this.shapeValGlobal(2);
    const present0 = this.shapePresentGlobal(0);
    const present1 = this.shapePresentGlobal(1);
    const present2 = this.shapePresentGlobal(2);
    const isRegex0 = this.shapeIsRegexGlobal(0);
    const isRegex1 = this.shapeIsRegexGlobal(1);
    const isRegex2 = this.shapeIsRegexGlobal(2);
    const regexVal0 = this.shapeRegexValGlobal(0);
    const regexVal1 = this.shapeRegexValGlobal(1);
    const regexVal2 = this.shapeRegexValGlobal(2);
    const c = new Code();
    const MSG = 0;
    const HASMSG = 1;
    const P0 = 2;
    const P1_ = 3;
    const P2 = 4;
    const AP0 = 5;
    const EQ0 = 6;
    const EQ1 = 7;
    const EQ2 = 8;
    const CODEACT = 9;
    const MATCH = 10;
    const ALINES = 11;
    const ELINES = 12;
    const AN = 13;
    const EN = 14;
    const LTAB = 15;
    const I = 16;
    const J = 17;
    const A1 = 18;
    const A2 = 19;
    const LINEMARK = 20;
    const DIFFMARK = 21;
    const RESULT = 22;
    const REBC = 23;
    const RECNT = 24;


    const clearAll = (): void => {
      c.refNull(errT);
      c.globalSet(errGlobal);
      c.i32Const(0);
      c.globalSet(present0);
      c.i32Const(0);
      c.globalSet(present1);
      c.i32Const(0);
      c.globalSet(present2);
      c.refNull(this.strType);
      c.globalSet(val0);
      c.refNull(this.strType);
      c.globalSet(val1);
      c.refNull(this.strType);
      c.globalSet(val2);
      c.i32Const(0);
      c.globalSet(isRegex0);
      c.i32Const(0);
      c.globalSet(isRegex1);
      c.i32Const(0);
      c.globalSet(isRegex2);
      c.refNull(this.regex.regexType);
      c.globalSet(regexVal0);
      c.refNull(this.regex.regexType);
      c.globalSet(regexVal1);
      c.refNull(this.regex.regexType);
      c.globalSet(regexVal2);
    };

    const f: ShapeEndFrame = {
      c, errT, strArrT, i32ArrT, errGlobal, val0, val1, val2, present0, present1, present2, isRegex0, isRegex1,
      isRegex2, regexVal0, regexVal1, regexVal2, clearAll, MSG, HASMSG, P0, P1_, P2, AP0, EQ0, EQ1, EQ2, CODEACT, MATCH,
      ALINES, ELINES, AN, EN, LTAB, I, J, A1, A2, LINEMARK, DIFFMARK, RESULT, REBC, RECNT,
    };

    emitPresentEq.call(this, f);
    emitMatch.call(this, f);
    emitMatchExits.call(this, f);
    emitDiffLines.call(this, f);
    emitFinalizeLines.call(this, f);
    emitLcsTable.call(this, f);
    emitWalk.call(this, f);

    clearAll();
    this.emitSetCellError(c, "%Error", "AssertionError", (m) => m.localGet(RESULT), "ERR_ASSERTION");

    this.mb.setBody(
      idx,
      [
        I32, // P0
        I32, // P1_
        I32, // P2
        I32, // AP0
        I32, // EQ0
        I32, // EQ1
        I32, // EQ2
        this.strRef, // CODEACT
        I32, // MATCH
        { kind: "ref", nullable: true, typeIndex: strArrT }, // ALINES
        { kind: "ref", nullable: true, typeIndex: strArrT }, // ELINES
        I32, // AN
        I32, // EN
        { kind: "ref", nullable: true, typeIndex: i32ArrT }, // LTAB
        I32, // I
        I32, // J
        I32, // A1
        I32, // A2
        I32, // LINEMARK
        I32, // DIFFMARK
        this.strRef, // RESULT
        { kind: "ref", nullable: true, typeIndex: this.regex.bcType }, // REBC
        I32, // RECNT
      ],
      c.bytes(),
    );
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    shapeEndHelper: (typeof assertShapeEndPart)["shapeEndHelper"];
  }
}
