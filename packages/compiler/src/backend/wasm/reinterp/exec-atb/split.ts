/* execAt's split and goto handlers (reinterp/exec-at.ts defines them after captures.ts). */
import { RE_EXEC_STATE_SPLIT } from "../exec-state.js";
import type { RegexInterpreterBuilder } from "../../regex-interpreter.js";
import type { ExecFailFrame, SplitForms } from "./frame.js";

/** REOP_split_* and REOP_goto's handlers, and pushSplitEntry (the loop splits reuse it).
 * Emits nothing itself. */
export function splitForms(this: RegexInterpreterBuilder, g: ExecFailFrame): SplitForms {
  const { BYTECODE, PC, CPTR, SP, BP, STACK, VAL, PC1, c } = g;
  // REOP_split_goto_first / REOP_split_next_first (libregexp.c:
  // 2955-2976): read a relative offset, choose which branch runs
  // immediately (pc) vs which becomes the backtrack target (pc1)
  // per isNextFirst, push a 4-slot backtrack-point entry (pc1,
  // cptr, bp, SPLIT — this port's unpacked equivalent of C's 3-slot
  // {ptr,ptr,bp-bitfield}, see this file's own header), then
  // bp = sp (the new backtrack base).
  // pushSplitEntry(isNextFirst): given VAL already holding the
  // relative offset and PC already pointing PAST that offset's own
  // operand bytes, computes pc1 (backtrack target) vs pc (runs
  // immediately) per isNextFirst, then pushes the 4-slot backtrack-
  // point entry (pc1, cptr, bp, SPLIT) and sets bp=sp — the shared
  // tail BOTH emitSplit (plain REOP_split_*, its own 4-byte operand
  // read immediately before this) and emitLoopSplit (the register
  // family's own conditional split, VAL populated from a DIFFERENT
  // multi-field operand layout) reuse, rather than duplicating this
  // push logic a second time.
  const pushSplitEntry = (isNextFirst: boolean): void => {
    if (isNextFirst) {
      // pc1 (backtrack target) = pc + val; pc (runs immediately) stays put.
      c.localGet(PC);
      c.localGet(VAL);
      c.i32Add();
      c.localSet(PC1);
    } else {
      // pc1 (backtrack target) = pc (unchanged); pc (runs immediately) = pc + val.
      c.localGet(PC);
      c.localSet(PC1);
      c.localGet(PC);
      c.localGet(VAL);
      c.i32Add();
      c.localSet(PC);
    }
    c.localGet(STACK);
    c.localGet(SP);
    c.i32Const(4);
    c.call(this.ensureStackSpace());
    c.localSet(STACK);
    c.localGet(STACK);
    c.localGet(SP);
    c.localGet(PC1);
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
    c.i32Const(RE_EXEC_STATE_SPLIT);
    c.arraySet(this.capType);
    c.localGet(SP);
    c.i32Const(4);
    c.i32Add();
    c.localSet(SP);
    c.localGet(SP);
    c.localSet(BP);
  };

  const emitSplit = (isNextFirst: boolean): (() => void) => {
    return () => {
      c.localGet(BYTECODE);
      c.localGet(PC);
      c.call(this.readU32());
      c.localSet(VAL);
      c.localGet(PC);
      c.i32Const(4);
      c.i32Add();
      c.localSet(PC); // pc now points PAST the 4-byte relative-offset operand
      pushSplitEntry(isNextFirst);
    };
  };

  // REOP_goto (libregexp.c:2989-2994, minus the timeout poll — see
  // noMatch's own doc comment on why that's not ported): an
  // unconditional relative jump.
  const emitGoto = (): void => {
    c.localGet(BYTECODE);
    c.localGet(PC);
    c.call(this.readU32());
    c.localSet(VAL);
    c.localGet(PC);
    c.i32Const(4);
    c.i32Add();
    c.localGet(VAL);
    c.i32Add();
    c.localSet(PC);
  };
  return { pushSplitEntry, emitSplit, emitGoto };
}
