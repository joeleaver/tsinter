/* execAt's first step (reinterp/exec-at.ts runs it after reading the window): the setup reads. */
import { I32 } from "../../module.js";
import {
  RE_HEADER_FLAGS,
  RE_HEADER_CAPTURE_COUNT,
  RE_HEADER_LEN,
  LRE_FLAG_STICKY,
  LRE_FLAG_UNICODE,
  LRE_FLAG_UNICODE_SETS,
} from "../../regex-opcodes.js";
import type { RegexInterpreterBuilder } from "../../regex-interpreter.js";
import type { ExecFrame } from "./frame.js";

/** The setup reads (lre_exec's head): the flags, the prelude pc, the capture count, the
 * registers' start values, then the shared stack and \s / \S tables. */
export function emitSetup(this: RegexInterpreterBuilder, f: ExecFrame): void {
  const {
    BYTECODE, START_INDEX, PC, CPTR, SP, BP, STACK, IS_UNICODE, SPACE_TABLE, NOT_SPACE_TABLE, CAPTURE_COUNT,
    PRELUDE_PC, c,
  } = f;
  // Setup (lre_exec, libregexp.c:3346-3363, minus the capture[]=NULL
  // loop — that's the CALLER's job now: newCaptureArray() already
  // fills with -1, and captureOut is caller-owned).
  c.localGet(BYTECODE);
  c.i32Const(RE_HEADER_FLAGS);
  c.call(this.readU16());
  c.i32Const(LRE_FLAG_UNICODE | LRE_FLAG_UNICODE_SETS);
  c.i32And();
  c.i32Const(0);
  c.i32Ne();
  c.localSet(IS_UNICODE);

  // PRELUDE_PC: pc just past the non-sticky search prelude's `any`
  // (lre_compile emits split_goto_first(5 bytes) / any / goto at the
  // head of a non-sticky body), or -1 for a sticky body, which has no
  // prelude (its body may hold an ordinary `any` at that offset).
  c.localGet(BYTECODE);
  c.i32Const(RE_HEADER_FLAGS);
  c.call(this.readU16());
  c.i32Const(LRE_FLAG_STICKY);
  c.i32And();
  c.ifResult(I32);
  c.i32Const(-1);
  c.else_();
  c.i32Const(RE_HEADER_LEN + 6);
  c.end();
  c.localSet(PRELUDE_PC);

  // s->capture_count (libregexp.c:3348) — a NEW setup read this
  // slice needed: every earlier capture-touching opcode (save_
  // start/end/reset) takes the capture INDEX directly as its own
  // operand, never needing capture_count itself. The register
  // family (registers.ts) does: register N lives at captureOut[2*capture_
  // count + N] (past the real capture slots) — captureOut's own
  // SIZING to fit that is the CALLER's responsibility, same as
  // ever; exec() only reads capture_count to compute the offset.
  c.localGet(BYTECODE);
  c.i32Const(RE_HEADER_CAPTURE_COUNT);
  c.call(this.readU8());
  c.localSet(CAPTURE_COUNT);

  c.i32Const(RE_HEADER_LEN);
  c.localSet(PC);
  c.localGet(START_INDEX);
  c.localSet(CPTR);
  c.i32Const(0);
  c.localSet(SP);
  c.i32Const(0);
  c.localSet(BP);
  // Board #291: the initial backtrack stack (C's static_stack_buf[32])
  // and the fixed \s/\S tables (buildFixedRangeTable's own doc
  // comment) are allocated ONCE per module, lazily, into globals —
  // they used to be allocated fresh on every call, and a global
  // replace/split/matchAll calls this once per match, so those three
  // arrays were most of the per-match garbage. Sharing is sound:
  // execAt never re-enters itself (nothing it calls runs user code or
  // another match), every stack slot is written before it is read
  // (push before pop — sp starts at 0), the tables are never written,
  // and a stack that outgrows 32 is a NEW array (ensureStackSpace's
  // copy), so the shared one is never resized or retained beyond 32.
  const lazyGlobal = (g: number, make: () => void, local: number): void => {
    c.globalGet(g);
    c.refIsNull();
    c.ifVoid();
    make();
    c.globalSet(g);
    c.end();
    c.globalGet(g);
    c.localSet(local);
  };
  lazyGlobal(this.scratchGlobal("stack", this.capType), () => {
    c.i32Const(32);
    c.arrayNewDefault(this.capType);
  }, STACK);
  lazyGlobal(this.scratchGlobal("space", this.bcType), () => {
    c.i32Const(this.spaceTable.offset);
    c.i32Const(this.spaceTable.length);
    c.arrayNewData(this.bcType, 0);
  }, SPACE_TABLE);
  lazyGlobal(this.scratchGlobal("notSpace", this.bcType), () => {
    c.i32Const(this.notSpaceTable.offset);
    c.i32Const(this.notSpaceTable.length);
    c.arrayNewData(this.bcType, 0);
  }, NOT_SPACE_TABLE);
}
