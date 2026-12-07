/* Assembler part: %w.assert.shapeEnd, Node's expectedException
 * comparison diff over assert.throws's 3-slot shape. One method, over
 * the size ceiling (SIZE_PENDING): its body is one build over shared
 * locals and closures.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { RE_HEADER_REGISTER_COUNT } from "../../regex-opcodes.js";
import { Code } from "../../code.js";
import { I32 } from "../../module.js";
import { ERR_NAME, ERR_MESSAGE, ERR_CODE } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../install-part.js";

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
   * carry a regex expected value (assert.shapeRe, above) — per slot,
   * `shapeIsRegexGlobal` picks the comparator (regex .test() vs
   * strEqHelper) AND the expected-side render (raw `/src/flags` via
   * regex.inspectHelper() vs the quoted-string ladder); the ACTUAL side
   * is unaffected either way — MEASURED against Node directly: the
   * actual value always renders as a plain quoted string regardless of
   * what the expected side is. The LCS/diff-walk stage below this needs
   * NO knowledge of any of this — it operates purely on the already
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

    // pushes an i32 (1/0) — regexValG's own compiled pattern tested
    // against the actual field named by structField. Reused per slot;
    // REBC/RECNT are scratch, never live across two calls of this.
    const emitRegexEq = (structField: number, regexValG: number): void => {
      c.globalGet(regexValG);
      c.structGet(this.regex.regexType, 2); // bytecode
      c.localSet(REBC);
      c.localGet(REBC);
      c.i32Const(RE_HEADER_REGISTER_COUNT);
      c.call(this.regexInterp.readU8());
      c.i32Const(1);
      c.i32Add();
      c.i32Const(1);
      c.i32ShrU();
      c.globalGet(regexValG);
      c.structGet(this.regex.regexType, 3); // captureCount
      c.i32Add();
      c.localSet(RECNT);
      // Board #301: RegExpPrototypeExec, lastIndex-aware (assert.match's).
      c.globalGet(regexValG);
      c.globalGet(errGlobal);
      c.structGet(errT, structField);
      c.globalGet(regexValG);
      c.call(this.regexState.capNew());
      c.call(this.regexState.bexec());
    };

    // ── stage 1: present flags + per-key equality ──
    c.globalGet(present0);
    c.localSet(P0);
    c.globalGet(present1);
    c.localSet(P1_);
    c.globalGet(present2);
    c.localSet(P2);
    c.i32Const(0);
    c.localSet(AP0);
    c.i32Const(0);
    c.localSet(EQ0);
    c.localGet(P0);
    c.ifVoid();
    c.globalGet(errGlobal);
    c.structGet(errT, ERR_CODE);
    c.localSet(CODEACT);
    c.localGet(CODEACT);
    c.refIsNull();
    c.i32Eqz();
    c.localSet(AP0);
    c.localGet(AP0);
    c.ifVoid();
    c.globalGet(isRegex0);
    c.ifVoid();
    emitRegexEq(ERR_CODE, regexVal0);
    c.localSet(EQ0);
    c.else_();
    c.localGet(CODEACT);
    c.globalGet(val0);
    c.call(this.strEqHelper());
    c.localSet(EQ0);
    c.end();
    c.end();
    c.end();
    c.i32Const(0);
    c.localSet(EQ1);
    c.localGet(P1_);
    c.ifVoid();
    c.globalGet(isRegex1);
    c.ifVoid();
    emitRegexEq(ERR_MESSAGE, regexVal1);
    c.localSet(EQ1);
    c.else_();
    c.globalGet(errGlobal);
    c.structGet(errT, ERR_MESSAGE);
    c.globalGet(val1);
    c.call(this.strEqHelper());
    c.localSet(EQ1);
    c.end();
    c.end();
    c.i32Const(0);
    c.localSet(EQ2);
    c.localGet(P2);
    c.ifVoid();
    c.globalGet(isRegex2);
    c.ifVoid();
    emitRegexEq(ERR_NAME, regexVal2);
    c.localSet(EQ2);
    c.else_();
    c.globalGet(errGlobal);
    c.structGet(errT, ERR_NAME);
    c.globalGet(val2);
    c.call(this.strEqHelper());
    c.localSet(EQ2);
    c.end();
    c.end();

    // ── MATCH = every present key is actual-present AND value-equal ──
    c.i32Const(1);
    c.localSet(MATCH);
    c.localGet(P0);
    c.ifVoid();
    c.localGet(AP0);
    c.i32Eqz();
    c.localGet(EQ0);
    c.i32Eqz();
    c.i32Or();
    c.ifVoid();
    c.i32Const(0);
    c.localSet(MATCH);
    c.end();
    c.end();
    c.localGet(P1_);
    c.ifVoid();
    c.localGet(EQ1);
    c.i32Eqz();
    c.ifVoid();
    c.i32Const(0);
    c.localSet(MATCH);
    c.end();
    c.end();
    c.localGet(P2);
    c.ifVoid();
    c.localGet(EQ2);
    c.i32Eqz();
    c.ifVoid();
    c.i32Const(0);
    c.localSet(MATCH);
    c.end();
    c.end();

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

    c.localGet(MATCH);
    c.ifVoid();
    clearAll();
    c.return_();
    c.end();

    c.localGet(HASMSG);
    c.ifVoid();
    clearAll();
    this.emitSetCellError(c, "%Error", "AssertionError", (m) => m.localGet(MSG), "ERR_ASSERTION");
    c.return_();
    c.end();

    // ── the diff: build alines/elines (>=1 present key guaranteed —
    // MATCH would have been trivially true otherwise) ──
    c.i32Const(5);
    c.arrayNewDefault(strArrT);
    c.localSet(ALINES);
    c.i32Const(5);
    c.arrayNewDefault(strArrT);
    c.localSet(ELINES);
    c.i32Const(0);
    c.localSet(AN);
    c.i32Const(0);
    c.localSet(EN);

    // regexBranch is non-null ONLY on the expected (elines) side, where a
    // slot's value may be a regex — MEASURED: that renders RAW `/src/
    // flags` (regex.inspectHelper(), no quote ladder), picked at RUNTIME
    // via the slot's own isRegexN flag (shapeEndHelper is ONE generic
    // function serving every call, so this can't be a compile-time
    // choice). The actual side never needs this — MEASURED: it always
    // renders as a plain quoted string regardless of the expected side.
    // delta-1720 (35a6cad6, P4-J4, 3I-1): a slot's RAW-pattern render is
    // gated on THAT SLOT's own already-computed equality flag (`eqL`, a
    // LOCAL — EQ0/EQ1/EQ2, computed above at stage 1). A matched regex key
    // no longer renders the raw `/src/flags` on the expected side at all —
    // it renders the ACTUAL value, quoted, the SAME text `pushActualValue`
    // independently builds for that key's OWN alines entry a few lines
    // below (CODEACT / errT.message / errT.name) — so the (unrelated,
    // downstream) diff walk sees IDENTICAL text on both sides for that key
    // and renders it as ONE unchanged line, matching Node's own per-key
    // decision (measured: impl-p4/probes/probe-assert-regex.ts and
    // probe-assert-regex2.ts, hashed in finding-1720.txt). `pushStrValue`
    // (the plain-string expected value, e.g. `val0`) is UNSAFE to reuse
    // here — it is never populated when a slot is regex-typed (only
    // `regexValN`/`isRegexN` are), so the matched-regex fallback needs its
    // OWN actual-value pusher, not the non-regex one. Before this fix,
    // `regexBranch` rendered the RAW pattern whenever a slot was
    // regex-typed, with no regard to whether THAT slot's own comparison
    // had matched — so a matched regex key still printed as a mismatched
    // pair whenever any OTHER key in the same shape mismatched (1720's
    // row M).
    const buildLine = (
      keyName: string,
      pushStrValue: () => void,
      pushIsLast: () => void,
      regexBranch: { isRegexG: number; eqL: number; pushRegexValue: () => void; pushActualValue: () => void } | null,
    ): void => {
      this.insp.pushMark(c);
      c.localSet(LINEMARK);
      this.pushStrLitInto(c, "  ");
      c.call(this.insp.ibPuts());
      this.pushStrLitInto(c, keyName);
      c.call(this.insp.ibPuts());
      this.pushStrLitInto(c, ": ");
      c.call(this.insp.ibPuts());
      if (regexBranch !== null) {
        c.globalGet(regexBranch.isRegexG);
        c.ifVoid();
        c.localGet(regexBranch.eqL);
        c.ifVoid();
        // regex AND matched: render the ACTUAL value, quoted — never the
        // raw pattern — so this key reads identically on both sides.
        regexBranch.pushActualValue();
        c.i32Const(0);
        regexBranch.pushActualValue();
        c.arrayLen();
        c.call(this.insp.quoteInto());
        c.else_();
        // regex AND mismatched: unchanged — the raw pattern.
        regexBranch.pushRegexValue();
        c.call(this.regex.inspectHelper());
        c.call(this.insp.ibPuts());
        c.end();
        c.else_();
        pushStrValue();
        c.i32Const(0);
        pushStrValue();
        c.arrayLen();
        c.call(this.insp.quoteInto());
        c.end();
      } else {
        pushStrValue();
        c.i32Const(0);
        pushStrValue();
        c.arrayLen();
        c.call(this.insp.quoteInto());
      }
      pushIsLast();
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0x2c); // ','
      c.call(this.insp.ibPutc());
      c.end();
      c.localGet(LINEMARK);
      c.call(this.insp.ibTake());
    };
    const isLastFrom = (k: 0 | 1 | 2): (() => void) => {
      if (k === 2) return () => c.i32Const(1);
      if (k === 1) return () => { c.localGet(P2); c.i32Eqz(); };
      return () => {
        c.localGet(P1_);
        c.i32Eqz();
        c.localGet(P2);
        c.i32Eqz();
        c.i32And();
      };
    };

    // key 0 = code
    c.localGet(P0);
    c.ifVoid();
    c.localGet(ELINES);
    c.localGet(EN);
    c.i32Const(1);
    c.i32Add();
    buildLine("code", () => c.globalGet(val0), isLastFrom(0), {
      isRegexG: isRegex0,
      eqL: EQ0,
      pushRegexValue: () => c.globalGet(regexVal0),
      // SAME pusher as this key's own ALINES call a few lines below
      // (CODEACT) — a matched regex slot renders IDENTICAL text there.
      pushActualValue: () => c.localGet(CODEACT),
    });
    c.arraySet(strArrT);
    c.localGet(EN);
    c.i32Const(1);
    c.i32Add();
    c.localSet(EN);
    c.localGet(AP0);
    c.ifVoid();
    c.localGet(ALINES);
    c.localGet(AN);
    c.i32Const(1);
    c.i32Add();
    buildLine("code", () => c.localGet(CODEACT), isLastFrom(0), null);
    c.arraySet(strArrT);
    c.localGet(AN);
    c.i32Const(1);
    c.i32Add();
    c.localSet(AN);
    c.end();
    c.end();
    // key 1 = message (always actual-present when present — errT.message
    // is non-nullable, errToStrHelper's own stance)
    c.localGet(P1_);
    c.ifVoid();
    c.localGet(ELINES);
    c.localGet(EN);
    c.i32Const(1);
    c.i32Add();
    buildLine("message", () => c.globalGet(val1), isLastFrom(1), {
      isRegexG: isRegex1,
      eqL: EQ1,
      pushRegexValue: () => c.globalGet(regexVal1),
      // SAME pusher as this key's own ALINES call a few lines below.
      pushActualValue: () => {
        c.globalGet(errGlobal);
        c.structGet(errT, ERR_MESSAGE);
      },
    });
    c.arraySet(strArrT);
    c.localGet(EN);
    c.i32Const(1);
    c.i32Add();
    c.localSet(EN);
    c.localGet(ALINES);
    c.localGet(AN);
    c.i32Const(1);
    c.i32Add();
    buildLine(
      "message",
      () => {
        c.globalGet(errGlobal);
        c.structGet(errT, ERR_MESSAGE);
      },
      isLastFrom(1),
      null,
    );
    c.arraySet(strArrT);
    c.localGet(AN);
    c.i32Const(1);
    c.i32Add();
    c.localSet(AN);
    c.end();
    // key 2 = name (same non-nullable stance)
    c.localGet(P2);
    c.ifVoid();
    c.localGet(ELINES);
    c.localGet(EN);
    c.i32Const(1);
    c.i32Add();
    buildLine("name", () => c.globalGet(val2), isLastFrom(2), {
      isRegexG: isRegex2,
      eqL: EQ2,
      pushRegexValue: () => c.globalGet(regexVal2),
      // SAME pusher as this key's own ALINES call a few lines below.
      pushActualValue: () => {
        c.globalGet(errGlobal);
        c.structGet(errT, ERR_NAME);
      },
    });
    c.arraySet(strArrT);
    c.localGet(EN);
    c.i32Const(1);
    c.i32Add();
    c.localSet(EN);
    c.localGet(ALINES);
    c.localGet(AN);
    c.i32Const(1);
    c.i32Add();
    buildLine(
      "name",
      () => {
        c.globalGet(errGlobal);
        c.structGet(errT, ERR_NAME);
      },
      isLastFrom(2),
      null,
    );
    c.arraySet(strArrT);
    c.localGet(AN);
    c.i32Const(1);
    c.i32Add();
    c.localSet(AN);
    c.end();

    // finalize elines: "Comparison {" .. "}" (EN >= 1 already)
    c.localGet(ELINES);
    c.i32Const(0);
    this.pushStrLitInto(c, "Comparison {");
    c.arraySet(strArrT);
    c.localGet(ELINES);
    c.localGet(EN);
    c.i32Const(1);
    c.i32Add();
    this.pushStrLitInto(c, "}");
    c.arraySet(strArrT);
    c.localGet(EN);
    c.i32Const(2);
    c.i32Add();
    c.localSet(EN);

    // finalize alines: the "Comparison {}" single-line collapse when no
    // key survived on the actual side, else "Comparison {" .. "}".
    c.localGet(AN);
    c.i32Eqz();
    c.ifVoid();
    c.localGet(ALINES);
    c.i32Const(0);
    this.pushStrLitInto(c, "Comparison {}");
    c.arraySet(strArrT);
    c.i32Const(1);
    c.localSet(AN);
    c.else_();
    c.localGet(ALINES);
    c.i32Const(0);
    this.pushStrLitInto(c, "Comparison {");
    c.arraySet(strArrT);
    c.localGet(ALINES);
    c.localGet(AN);
    c.i32Const(1);
    c.i32Add();
    this.pushStrLitInto(c, "}");
    c.arraySet(strArrT);
    c.localGet(AN);
    c.i32Const(2);
    c.i32Add();
    c.localSet(AN);
    c.end();

    // ── the LCS table: L[i][j] over alines[i..an), elines[j..en) —
    // C's L[6][6], flattened to one 36-cell array (index i*6+j). ──
    c.i32Const(36);
    c.arrayNewDefault(i32ArrT);
    c.localSet(LTAB);
    c.localGet(AN);
    c.i32Const(1);
    c.i32Sub();
    c.localSet(I);
    c.block(); // outer break
    c.loop(); // outer continue
    c.localGet(I);
    c.i32Const(0);
    c.i32LtS();
    c.brIf(1);
    c.localGet(EN);
    c.i32Const(1);
    c.i32Sub();
    c.localSet(J);
    c.block(); // inner break
    c.loop(); // inner continue
    c.localGet(J);
    c.i32Const(0);
    c.i32LtS();
    c.brIf(1);
    c.localGet(ALINES);
    c.localGet(I);
    c.arrayGet(strArrT);
    c.localGet(ELINES);
    c.localGet(J);
    c.arrayGet(strArrT);
    c.call(this.strEqHelper());
    c.ifVoid();
    c.localGet(LTAB);
    c.localGet(I);
    c.i32Const(6);
    c.i32Mul();
    c.localGet(J);
    c.i32Add();
    c.localGet(LTAB);
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.i32Const(6);
    c.i32Mul();
    c.localGet(J);
    c.i32Const(1);
    c.i32Add();
    c.i32Add();
    c.arrayGet(i32ArrT);
    c.i32Const(1);
    c.i32Add();
    c.arraySet(i32ArrT);
    c.else_();
    c.localGet(LTAB);
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.i32Const(6);
    c.i32Mul();
    c.localGet(J);
    c.i32Add();
    c.arrayGet(i32ArrT);
    c.localSet(A1);
    c.localGet(LTAB);
    c.localGet(I);
    c.i32Const(6);
    c.i32Mul();
    c.localGet(J);
    c.i32Const(1);
    c.i32Add();
    c.i32Add();
    c.arrayGet(i32ArrT);
    c.localSet(A2);
    c.localGet(LTAB);
    c.localGet(I);
    c.i32Const(6);
    c.i32Mul();
    c.localGet(J);
    c.i32Add();
    c.localGet(A1);
    c.localGet(A2);
    c.i32GeS();
    c.ifResult(I32);
    c.localGet(A1);
    c.else_();
    c.localGet(A2);
    c.end();
    c.arraySet(i32ArrT);
    c.end();
    c.localGet(J);
    c.i32Const(1);
    c.i32Sub();
    c.localSet(J);
    c.br(0);
    c.end();
    c.end();
    c.localGet(I);
    c.i32Const(1);
    c.i32Sub();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();

    // ── the walk: banner, then the myers-tie-break line-by-line print
    // (L[i+1][j] >= L[i][j+1] prefers actual — C's own tie-break,
    // MEASURED to genuinely reorder +/- lines, plan.txt §4). ──
    this.insp.pushMark(c);
    c.localSet(DIFFMARK);
    this.pushStrLitInto(c, "Expected values to be strictly deep-equal:\n+ actual - expected\n");
    c.call(this.insp.ibPuts());
    c.i32Const(0);
    c.localSet(I);
    c.i32Const(0);
    c.localSet(J);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(AN);
    c.i32LtS();
    c.localGet(J);
    c.localGet(EN);
    c.i32LtS();
    c.i32And();
    c.i32Eqz();
    c.brIf(1);
    c.localGet(ALINES);
    c.localGet(I);
    c.arrayGet(strArrT);
    c.localGet(ELINES);
    c.localGet(J);
    c.arrayGet(strArrT);
    c.call(this.strEqHelper());
    c.ifVoid();
    this.pushStrLitInto(c, "\n  ");
    c.call(this.insp.ibPuts());
    c.localGet(ALINES);
    c.localGet(I);
    c.arrayGet(strArrT);
    c.call(this.insp.ibPuts());
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.localGet(J);
    c.i32Const(1);
    c.i32Add();
    c.localSet(J);
    c.else_();
    c.localGet(LTAB);
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.i32Const(6);
    c.i32Mul();
    c.localGet(J);
    c.i32Add();
    c.arrayGet(i32ArrT);
    c.localGet(LTAB);
    c.localGet(I);
    c.i32Const(6);
    c.i32Mul();
    c.localGet(J);
    c.i32Const(1);
    c.i32Add();
    c.i32Add();
    c.arrayGet(i32ArrT);
    c.i32GeS();
    c.ifVoid();
    this.pushStrLitInto(c, "\n+ ");
    c.call(this.insp.ibPuts());
    c.localGet(ALINES);
    c.localGet(I);
    c.arrayGet(strArrT);
    c.call(this.insp.ibPuts());
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.else_();
    this.pushStrLitInto(c, "\n- ");
    c.call(this.insp.ibPuts());
    c.localGet(ELINES);
    c.localGet(J);
    c.arrayGet(strArrT);
    c.call(this.insp.ibPuts());
    c.localGet(J);
    c.i32Const(1);
    c.i32Add();
    c.localSet(J);
    c.end();
    c.end();
    c.br(0);
    c.end();
    c.end();
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(AN);
    c.i32LtS();
    c.i32Eqz();
    c.brIf(1);
    this.pushStrLitInto(c, "\n+ ");
    c.call(this.insp.ibPuts());
    c.localGet(ALINES);
    c.localGet(I);
    c.arrayGet(strArrT);
    c.call(this.insp.ibPuts());
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    c.block();
    c.loop();
    c.localGet(J);
    c.localGet(EN);
    c.i32LtS();
    c.i32Eqz();
    c.brIf(1);
    this.pushStrLitInto(c, "\n- ");
    c.call(this.insp.ibPuts());
    c.localGet(ELINES);
    c.localGet(J);
    c.arrayGet(strArrT);
    c.call(this.insp.ibPuts());
    c.localGet(J);
    c.i32Const(1);
    c.i32Add();
    c.localSet(J);
    c.br(0);
    c.end();
    c.end();
    c.i32Const(0x0a);
    c.call(this.insp.ibPutc());
    c.localGet(DIFFMARK);
    c.call(this.insp.ibTake());
    c.localSet(RESULT);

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
