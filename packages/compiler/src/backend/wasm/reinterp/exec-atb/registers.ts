/* execAt's register family (reinterp/exec-at.ts defines it after assertions.ts). */
import type { RegexInterpreterBuilder } from "../../regex-interpreter.js";
import type { ExecSharedFrame, RegisterForms } from "./frame.js";

/** The register family's handlers (set_i32, loop, set_char_pos, check_advance, the loop
 * splits). Emits nothing itself. */
export function registerForms(this: RegexInterpreterBuilder, h: ExecSharedFrame): RegisterForms {
  const {
    BYTECODE, CAPTURE_OUT, PC, CPTR, SP, BP, STACK, VAL, IDX, CAPTURE_COUNT, REG, LIMIT, NEW_COUNTER, c, failIf,
    pushSplitEntry,
  } = h;
  // computeRegIdx(): idx = 2*CAPTURE_COUNT + REG — the register
  // family's own shared address computation (libregexp.c's own
  // `idx = 2 * s->capture_count + pc[0]`, appearing at every one
  // of set_i32/loop/loop_split_*/set_char_pos/check_advance's own
  // case blocks). Leaves the computed idx on the stack; callers
  // localSet it into IDX.
  const computeRegIdx = (): void => {
    c.i32Const(2);
    c.localGet(CAPTURE_COUNT);
    c.i32Mul();
    c.localGet(REG);
    c.i32Add();
  };

  // saveRegister(idx, value): the register family's own shared
  // "read REG's undo-checked write" tail — call saveCaptureCheck
  // and store its two results back into STACK/SP, matching every
  // OTHER caller of a 2-result stack-mutating primitive in this
  // file (e.g. emitSaveCapture's own ensureStackSpace call).
  const saveRegister = (): void => {
    c.localGet(STACK);
    c.localGet(SP);
    c.localGet(BP);
    c.localGet(CAPTURE_OUT);
    c.localGet(IDX);
    c.localGet(NEW_COUNTER);
    c.call(this.saveCaptureCheck());
    c.localSet(SP);
    c.localSet(STACK);
  };

  // REOP_set_i32 (libregexp.c:3067-3072): idx = 2*captureCount+reg;
  // val = read u32; ONE saveCaptureCheck call. No fail path in the
  // reference at all.
  const emitSetI32 = (): void => {
    c.localGet(BYTECODE);
    c.localGet(PC);
    c.call(this.readU8());
    c.localSet(REG);
    c.localGet(BYTECODE);
    c.localGet(PC);
    c.i32Const(1);
    c.i32Add();
    c.call(this.readU32());
    c.localSet(NEW_COUNTER); // reused here as "the value to write", not a decremented counter
    c.localGet(PC);
    c.i32Const(5);
    c.i32Add();
    c.localSet(PC);
    computeRegIdx();
    c.localSet(IDX);
    saveRegister();
  };

  // REOP_loop (libregexp.c:3073-3088, minus the timeout poll — see
  // noMatch's own doc comment on why that's not ported): read
  // reg+offset (offset SIGNED, relative to the position AFTER the
  // operand — the SAME convention goto/split already use);
  // newCounter = captureOut[idx]-1; ONE saveCaptureCheck call; if
  // (newCounter!=0) pc += offset. No fail path.
  const emitLoop = (): void => {
    c.localGet(BYTECODE);
    c.localGet(PC);
    c.call(this.readU8());
    c.localSet(REG);
    c.localGet(BYTECODE);
    c.localGet(PC);
    c.i32Const(1);
    c.i32Add();
    c.call(this.readU32());
    c.localSet(VAL); // the relative offset
    c.localGet(PC);
    c.i32Const(5);
    c.i32Add();
    c.localSet(PC); // pc now points PAST the operand — base for the relative jump
    computeRegIdx();
    c.localSet(IDX);
    c.localGet(CAPTURE_OUT);
    c.localGet(IDX);
    c.arrayGet(this.capType);
    c.i32Const(1);
    c.i32Sub();
    c.localSet(NEW_COUNTER);
    saveRegister();
    c.localGet(NEW_COUNTER);
    c.i32Const(0);
    c.i32Ne();
    c.ifVoid();
    c.localGet(PC);
    c.localGet(VAL);
    c.i32Add();
    c.localSet(PC);
    c.end();
  };

  // REOP_set_char_pos (libregexp.c:3139-3143): idx=2*captureCount+
  // reg; ONE saveCaptureCheck call writing CPTR itself (a POSITION
  // snapshot, not a counter). No fail path.
  const emitSetCharPos = (): void => {
    c.localGet(BYTECODE);
    c.localGet(PC);
    c.call(this.readU8());
    c.localSet(REG);
    c.localGet(PC);
    c.i32Const(1);
    c.i32Add();
    c.localSet(PC);
    computeRegIdx();
    c.localSet(IDX);
    c.localGet(CPTR);
    c.localSet(NEW_COUNTER); // reused as "the value to write" — here a position, not a counter
    saveRegister();
  };

  // REOP_check_advance (libregexp.c:3144-3149): idx=2*captureCount
  // +reg; ONE flat failIf(() => captureOut[idx]==cptr) — exactly as
  // simple as non-multiline line_start's own single-condition
  // failIf (this file's own established shape for "no nested
  // control flow needed at all").
  const emitCheckAdvance = (continueLoopDepth: number): void => {
    c.localGet(BYTECODE);
    c.localGet(PC);
    c.call(this.readU8());
    c.localSet(REG);
    c.localGet(PC);
    c.i32Const(1);
    c.i32Add();
    c.localSet(PC);
    computeRegIdx();
    c.localSet(IDX);
    failIf(() => {
      c.localGet(CAPTURE_OUT);
      c.localGet(IDX);
      c.arrayGet(this.capType);
      c.localGet(CPTR);
      c.i32Eq();
    }, continueLoopDepth);
  };

  // REOP_loop_split_{goto,next}_first / REOP_loop_check_adv_split_
  // {goto,next}_first (libregexp.c:3089-3138): the register
  // family's own conditional split. isNextFirst mirrors plain
  // split's own meaning; checkAdvance is TS-compile-time (4
  // separate REOP values). The reference's OWN branch structure —
  // `if (val2>limit) jump; else { if (checkAdvance-guard) fail; if
  // (val2!=0) conditional-split }` — collapses into ONE flat
  // failIf whose condition ALREADY encodes the reference's own
  // branch guard algebraically: `(newCounter<=limit) &&
  // checkAdvance && (captureOut[idx+1]==cptr) && (newCounter!=
  // limit)` — the `newCounter<=limit` conjunct makes the WHOLE
  // expression false whenever the reference would have taken the
  // "jump" branch instead (where the guard is never evaluated), so
  // no genuine short-circuit is needed: every conjunct is a SAFE
  // array read/comparison (idx+1 is always in-bounds by the
  // assembler's own construction, the same trust already extended
  // to save_start/end's own indexing) — one flat i32And chain
  // computes the IDENTICAL branch selection the reference's nested
  // if/else does. AFTER that one failIf (which contains no OTHER
  // control flow, needing nothing beyond failIf's own "+1"), the
  // STRUCTURAL choice (jump vs push-a-split vs fall through) is
  // genuine runtime if/else — safe to nest freely since NEITHER
  // branch calls gotoNoMatch (the only fail check already
  // happened, flatly, before this section) — reusing
  // pushSplitEntry, not re-deriving the split-push a second time.
  const emitLoopSplit = (isNextFirst: boolean, checkAdvance: boolean): ((continueLoopDepth: number) => void) => {
    return (continueLoopDepth: number) => {
      c.localGet(BYTECODE);
      c.localGet(PC);
      c.call(this.readU8());
      c.localSet(REG);
      c.localGet(BYTECODE);
      c.localGet(PC);
      c.i32Const(1);
      c.i32Add();
      c.call(this.readU32());
      c.localSet(LIMIT);
      c.localGet(BYTECODE);
      c.localGet(PC);
      c.i32Const(5);
      c.i32Add();
      c.call(this.readU32());
      c.localSet(VAL); // the relative offset, same local pushSplitEntry expects
      c.localGet(PC);
      c.i32Const(9);
      c.i32Add();
      c.localSet(PC); // pc now points PAST the whole 9-byte operand
      computeRegIdx();
      c.localSet(IDX);
      c.localGet(CAPTURE_OUT);
      c.localGet(IDX);
      c.arrayGet(this.capType);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(NEW_COUNTER);
      saveRegister();

      if (checkAdvance) {
        failIf(() => {
          c.localGet(NEW_COUNTER);
          c.localGet(LIMIT);
          c.i32LeS();
          c.localGet(CAPTURE_OUT);
          c.localGet(IDX);
          c.i32Const(1);
          c.i32Add();
          c.arrayGet(this.capType);
          c.localGet(CPTR);
          c.i32Eq();
          c.i32And();
          c.localGet(NEW_COUNTER);
          c.localGet(LIMIT);
          c.i32Ne();
          c.i32And();
        }, continueLoopDepth);
      }

      c.localGet(NEW_COUNTER);
      c.localGet(LIMIT);
      c.i32GtS();
      c.ifVoid();
      // "normal loop": unconditional jump, same shape as emitLoop's own.
      c.localGet(PC);
      c.localGet(VAL);
      c.i32Add();
      c.localSet(PC);
      c.else_();
      c.localGet(NEW_COUNTER);
      c.i32Const(0);
      c.i32Ne();
      c.ifVoid();
      pushSplitEntry(isNextFirst);
      c.end();
      c.end();
    };
  };
  return { emitSetI32, emitLoop, emitSetCharPos, emitCheckAdvance, emitLoopSplit };
}
