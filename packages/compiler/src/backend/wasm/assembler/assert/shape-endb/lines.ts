/* %w.assert.shapeEnd's diff lines (assert/shape-end.ts runs these after
 * present.ts): each present key's expected (elines) and actual (alines)
 * line, then the "Comparison {" .. "}" framing of both. */
import { ERR_NAME, ERR_MESSAGE } from "../../consts/layout.js";
import type { Assembler } from "../../../emitter.js";
import type { ShapeEndFrame } from "./frame.js";

/** Allocates alines/elines and builds each present key's expected and actual line. */
export function emitDiffLines(this: Assembler, f: ShapeEndFrame): void {
  const {
    c, errT, strArrT, errGlobal, val0, val1, val2, isRegex0, isRegex1, isRegex2, regexVal0, regexVal1, regexVal2, P0,
    P1_, P2, AP0, EQ0, EQ1, EQ2, CODEACT, ALINES, ELINES, AN, EN, LINEMARK,
  } = f;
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
  // LOCAL — EQ0/EQ1/EQ2, computed at stage 1, present.ts). A matched regex key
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
}

/** Frames elines and alines (alines collapses to "Comparison {}" when no key survived). */
export function emitFinalizeLines(this: Assembler, f: ShapeEndFrame): void {
  const { c, strArrT, ALINES, ELINES, AN, EN } = f;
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
}
