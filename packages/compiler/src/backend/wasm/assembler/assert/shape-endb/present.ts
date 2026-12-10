/* %w.assert.shapeEnd's first steps (assert/shape-end.ts runs them in order):
 * stage 1's present flags and per-key equality, MATCH, and the early exits
 * (match: clear and return; a user message: throw it as is). */
import { RE_HEADER_REGISTER_COUNT } from "../../../regex-opcodes.js";
import { ERR_NAME, ERR_MESSAGE, ERR_CODE } from "../../consts/layout.js";
import type { Assembler } from "../../../emitter.js";
import type { ShapeEndFrame } from "./frame.js";

/** Stage 1: loads the present flags and sets EQ0/EQ1/EQ2 per present key (regex .test()
 * or strEqHelper per slot). */
export function emitPresentEq(this: Assembler, f: ShapeEndFrame): void {
  const {
    c, errT, errGlobal, val0, val1, val2, present0, present1, present2, isRegex0, isRegex1, isRegex2, regexVal0,
    regexVal1, regexVal2, P0, P1_, P2, AP0, EQ0, EQ1, EQ2, CODEACT, REBC, RECNT,
  } = f;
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
}

/** MATCH = every present key is actual-present AND value-equal. */
export function emitMatch(this: Assembler, f: ShapeEndFrame): void {
  const { c, P0, P1_, P2, AP0, EQ0, EQ1, EQ2, MATCH } = f;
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
}

/** A match clears the shape and returns; a user message (HASMSG) clears it and throws
 * that message. */
export function emitMatchExits(this: Assembler, f: ShapeEndFrame): void {
  const { c, clearAll, MSG, HASMSG, MATCH } = f;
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
}
