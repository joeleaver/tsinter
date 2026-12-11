/* execAt's lookahead family (reinterp/exec-at.ts defines it after registers.ts). */
import { RE_EXEC_STATE_LOOKAHEAD, RE_EXEC_STATE_NEGATIVE_LOOKAHEAD } from "../exec-state.js";
import type { RegexInterpreterBuilder } from "../../regex-interpreter.js";
import type { ExecFailFrame, LookaheadForms } from "./frame.js";

/** The lookahead family's handlers. Emits nothing itself. */
export function lookaheadForms(this: RegexInterpreterBuilder, g: ExecFailFrame): LookaheadForms {
  const { BYTECODE, PC, CPTR, SP, BP, STACK, VAL, c, unwindToType, gotoNoMatch } = g;
  // REOP_lookahead/REOP_negative_lookahead (libregexp.c:2977-2988):
  // reads the CONTINUATION offset (reached once the matching
  // _match opcode fires — NOT a redirect of pc itself: dispatch
  // continues SEQUENTIALLY into the lookahead's own body, which the
  // assembler emits immediately following this instruction),
  // pushes (continuation-pc, cptr, bp, LOOKAHEAD+isNegative), bp=sp.
  // Deliberately NOT built on pushSplitEntry: that closure ALWAYS
  // redirects pc based on isNextFirst, which is exactly what a
  // lookahead must NOT do (pc stays pointing at the body).
  const emitLookaheadPush = (isNegative: boolean): (() => void) => {
    return () => {
      c.localGet(BYTECODE);
      c.localGet(PC);
      c.call(this.readU32());
      c.localSet(VAL);
      c.localGet(PC);
      c.i32Const(4);
      c.i32Add();
      c.localSet(PC); // pc now points PAST the operand, at the body — never redirected
      c.localGet(STACK);
      c.localGet(SP);
      c.i32Const(4);
      c.call(this.ensureStackSpace());
      c.localSet(STACK);
      c.localGet(STACK);
      c.localGet(SP);
      c.localGet(PC);
      c.localGet(VAL);
      c.i32Add(); // the continuation point: pc + val
      c.arraySet(this.capType);
      c.localGet(STACK);
      c.localGet(SP);
      c.i32Const(1);
      c.i32Add();
      c.localGet(CPTR);
      c.arraySet(this.capType);
      c.localGet(STACK);
      c.localGet(SP);
      c.i32Const(2);
      c.i32Add();
      c.localGet(BP);
      c.arraySet(this.capType);
      c.localGet(STACK);
      c.localGet(SP);
      c.i32Const(3);
      c.i32Add();
      c.i32Const(isNegative ? RE_EXEC_STATE_NEGATIVE_LOOKAHEAD : RE_EXEC_STATE_LOOKAHEAD);
      c.arraySet(this.capType);
      c.localGet(SP);
      c.i32Const(4);
      c.i32Add();
      c.localSet(SP);
      c.localGet(SP);
      c.localSet(BP);
    };
  };

  // REOP_lookahead_match (libregexp.c:2884-2916): the lookahead's
  // body just SUCCEEDED. lookaheadMatch() does the whole compaction
  // (findings-p1-v1.txt's own design-trace entry has the hand-
  // traced equivalence proof against the reference's own packed-
  // pointer version) — this handler just calls it and threads the
  // results back into the dispatch loop's own locals. No fail path.
  const emitLookaheadMatch = (): void => {
    c.localGet(STACK);
    c.localGet(SP);
    c.localGet(BP);
    c.call(this.lookaheadMatch());
    // Results declared [newStack, newPc, newCptr, newBp, newSp] —
    // popped in REVERSE declaration order, this file's own
    // established convention.
    c.localSet(SP);
    c.localSet(BP);
    c.localSet(CPTR);
    c.localSet(PC);
    c.localSet(STACK);
  };

  // REOP_negative_lookahead_match (libregexp.c:2917-2935): the
  // negative lookahead's body just SUCCEEDED, which means the
  // negative lookahead itself must FAIL. unwindToType(NEGATIVE_
  // LOOKAHEAD) does the first half (undo back through its own
  // marker, via the SAME parameterized noMatch gotoNoMatch itself
  // uses); the STANDARD gotoNoMatch does the second — TWO VISIBLE
  // calls in sequence, exactly mirroring the reference's own
  // "separate loop, then goto no_match" structure (findings-
  // p1-v1.txt's own design-trace entry — the lead's FINAL ruling,
  // reconsidering an earlier leaning toward a dedicated second
  // loop, since this loop and gotoNoMatch's own share their ENTIRE
  // per-iteration body and differ in exactly one constant, which is
  // parameterization's legitimate case, not the \S-style
  // conflation the earlier leaning was guarding against).
  const emitNegativeLookaheadMatch = (continueLoopDepth: number): void => {
    unwindToType(RE_EXEC_STATE_NEGATIVE_LOOKAHEAD, false);
    gotoNoMatch(continueLoopDepth);
  };
  return { emitLookaheadPush, emitLookaheadMatch, emitNegativeLookaheadMatch };
}
