/* execAt's capture handlers (reinterp/exec-at.ts defines them after char.ts). */
import type { RegexInterpreterBuilder } from "../../regex-interpreter.js";
import type { ExecFailFrame, CaptureForms } from "./frame.js";

/** REOP_save_start / save_end / save_reset's handlers. Emits nothing itself. */
export function captureForms(this: RegexInterpreterBuilder, g: ExecFailFrame): CaptureForms {
  const { BYTECODE, CAPTURE_OUT, PC, CPTR, SP, STACK, VAL, IDX, RESET_END, c } = g;
  const emitSaveCapture = (offsetBit: 0 | 1): (() => void) => {
    return () => {
      // val = *pc++ (the capture-slot NUMBER, not yet the array idx)
      c.localGet(BYTECODE);
      c.localGet(PC);
      c.call(this.readU8());
      c.localSet(VAL);
      c.localGet(PC);
      c.i32Const(1);
      c.i32Add();
      c.localSet(PC);
      // idx = 2*val + offsetBit (libregexp.c:3046's own formula;
      // the bytecode-error bounds check on `val` is skipped — this
      // port's OWN assembler is the only bytecode source and is
      // already byte-identical-verified, so a malformed index here
      // would be an assembler bug, not a reachable runtime input;
      // an out-of-range idx traps naturally via array OOB instead
      // of this port replicating C's numeric LRE_RET_BYTECODE_ERROR
      // convention).
      c.localGet(VAL);
      c.i32Const(2);
      c.i32Mul();
      if (offsetBit) {
        c.i32Const(1);
        c.i32Add();
      }
      c.localSet(IDX);
      // SAVE_CAPTURE(idx, cptr): ensure room, push (idx, OLD value),
      // then write the new value.
      c.localGet(STACK);
      c.localGet(SP);
      c.i32Const(2);
      c.call(this.ensureStackSpace());
      c.localSet(STACK);
      c.localGet(STACK);
      c.localGet(SP);
      c.localGet(IDX);
      c.arraySet(this.capType);
      c.localGet(STACK);
      c.localGet(SP);
      c.i32Const(1);
      c.i32Add();
      c.localGet(CAPTURE_OUT);
      c.localGet(IDX);
      c.arrayGet(this.capType);
      c.arraySet(this.capType);
      c.localGet(SP);
      c.i32Const(2);
      c.i32Add();
      c.localSet(SP);
      c.localGet(CAPTURE_OUT);
      c.localGet(IDX);
      c.localGet(CPTR);
      c.arraySet(this.capType);
    };
  };

  // REOP_save_reset (libregexp.c:3049-3066): resets BOTH capture
  // slots (start and end) of EVERY capture index in [val, val2]
  // (inclusive, TWO SEPARATE u8 bytecode operands — not one count)
  // back to "unset" (this port's -1 sentinel for C's NULL, see
  // this file's own header, translation 2). Each slot write goes
  // through the SAME undo-stack push emitSaveCapture uses (its OWN
  // (idx, oldValue) 2-slot SAVE_CAPTURE pattern, called separately
  // per slot — matching libregexp.c's own two distinct SAVE_CAPTURE
  // calls per loop iteration, not merged into one bigger push),
  // which is why noMatch's existing generic 2-slot-pop undo loop
  // restores a reset exactly like any other capture write with no
  // special-casing needed there. Only reachable once QUANTIFIED
  // capturing groups compile (`(a)*`, where a later loop iteration
  // must not see a STALE capture from an earlier iteration that
  // didn't run this time) — the assembler already emits it
  // (last_capture_count bookkeeping, the compiler); exec()
  // just has to interpret it. `val`/`val2`'s own bytecode-error
  // bounds check (libregexp.c:3055-3056) is skipped for the same
  // reason emitSaveCapture skips its own: this port's assembler is
  // the ONLY bytecode source and is already byte-verified, so an
  // out-of-range idx here would be an assembler bug, not a
  // reachable runtime input — it traps naturally via array OOB.
  const emitSaveReset = (): void => {
    c.localGet(BYTECODE);
    c.localGet(PC);
    c.call(this.readU8());
    c.localSet(VAL);
    c.localGet(PC);
    c.i32Const(1);
    c.i32Add();
    c.localSet(PC);
    c.localGet(BYTECODE);
    c.localGet(PC);
    c.call(this.readU8());
    c.localSet(RESET_END);
    c.localGet(PC);
    c.i32Const(1);
    c.i32Add();
    c.localSet(PC);
    const pushReset = (): void => {
      c.localGet(STACK);
      c.localGet(SP);
      c.i32Const(2);
      c.call(this.ensureStackSpace());
      c.localSet(STACK);
      c.localGet(STACK);
      c.localGet(SP);
      c.localGet(IDX);
      c.arraySet(this.capType);
      c.localGet(STACK);
      c.localGet(SP);
      c.i32Const(1);
      c.i32Add();
      c.localGet(CAPTURE_OUT);
      c.localGet(IDX);
      c.arrayGet(this.capType);
      c.arraySet(this.capType);
      c.localGet(SP);
      c.i32Const(2);
      c.i32Add();
      c.localSet(SP);
      c.localGet(CAPTURE_OUT);
      c.localGet(IDX);
      c.i32Const(-1);
      c.arraySet(this.capType);
    };
    // while (val <= val2) { pushReset(2*val); pushReset(2*val+1); val++; }
    // — same "continue while true, fall through to exit" idiom as
    // noMatch's own undo loop (this file's established style, not
    // a fresh invention here).
    c.loop();
    c.localGet(VAL);
    c.localGet(RESET_END);
    c.i32LeS();
    c.ifVoid();
    c.localGet(VAL);
    c.i32Const(2);
    c.i32Mul();
    c.localSet(IDX);
    pushReset();
    c.localGet(IDX);
    c.i32Const(1);
    c.i32Add();
    c.localSet(IDX);
    pushReset();
    c.localGet(VAL);
    c.i32Const(1);
    c.i32Add();
    c.localSet(VAL);
    c.br(1); // continue the reset loop
    c.end();
    c.end(); // reset loop closes, exiting when val > val2
  };
  return { emitSaveCapture, emitSaveReset };
}
