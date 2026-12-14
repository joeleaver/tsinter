/* RegexInterpreterBuilder part: the capture array (newCaptureArray), the
 * growable backtrack stack (ensureStackSpace) and the capture save
 * check (saveCaptureCheck).
 *
 * Installed on RegexInterpreterBuilder.prototype by installPart (regex-interpreter.ts). */
import { I32 } from "../module.js";
import { Code } from "../code.js";
import type { RegexInterpreterBuilder } from "../regex-interpreter.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const reInterpCapturesPart = {
  /** newCaptureArray(count: i32) -> (array (mut i32)) of length 2*count,
   * every slot initialized to -1 (matching lre_exec's own `capture[i] =
   * NULL` loop, libregexp.c:3360-3361 — this port's "unset" sentinel).
   * arrayNewDefault zero-fills, so an explicit fill-with(-1) loop
   * follows — there is no `array.fill` in this codebase's Code (per the
   * code.ts survey), so this is a hand-written loop, not a builtin. */
  newCaptureArray(): number {
    return this.cached("newCaptureArray", () => {
      const COUNT = 0;
      const ARR = 1;
      const I = 2;
      const idx = this.mb.declareFunc(this.mb.funcType([I32], [this.capRefType()]), "%w.re.newCaptureArray");
      const c = new Code();
      c.localGet(COUNT);
      c.i32Const(2);
      c.i32Mul();
      c.arrayNewDefault(this.capType);
      c.localSet(ARR);
      c.i32Const(0);
      c.localSet(I);
      c.loop();
      c.localGet(I);
      c.localGet(ARR);
      c.arrayLen();
      c.i32GeS();
      c.ifVoid();
      c.localGet(ARR);
      c.return_();
      c.end();
      c.localGet(ARR);
      c.localGet(I);
      c.i32Const(-1);
      c.arraySet(this.capType);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.localGet(ARR);
      this.mb.setBody(idx, [this.capRefType(), I32], c.bytes());
      return idx;
    });
  },

  /** ensureStackSpace(stack, sp, needed) -> possibly-NEW stack array,
   * grown to hold at least `needed` more slots past `sp` — the wasm
   * equivalent of stack_realloc (libregexp.c:2760-2781): grow-by-1.5x
   * (clamped up to whatever `needed` actually requires), copy the
   * VALID prefix [0, sp) into the new array, return it. Per this file's
   * own header (translation 4): sp/bp are already plain offsets, not
   * raw pointers, so — unlike the C version — nothing else needs
   * adjusting across a grow; the caller just rebinds its `stack` local
   * to this function's return value. */
  ensureStackSpace(): number {
    return this.cached("ensureStackSpace", () => {
      const STACK = 0;
      const SP = 1;
      const NEEDED = 2;
      const NEW_LEN = 3;
      const NEW_STACK = 4;
      const idx = this.mb.declareFunc(this.mb.funcType([this.capRefType(), I32, I32], [this.capRefType()]), "%w.re.ensureStackSpace");
      const c = new Code();
      // if (stack.len - sp) >= needed: return stack (fast path, no grow)
      c.localGet(STACK);
      c.arrayLen();
      c.localGet(SP);
      c.i32Sub();
      c.localGet(NEEDED);
      c.i32GeS();
      c.ifVoid();
      c.localGet(STACK);
      c.return_();
      c.end();
      // newLen = max(stack.len * 3 / 2, sp + needed)
      c.localGet(STACK);
      c.arrayLen();
      c.i32Const(3);
      c.i32Mul();
      c.i32Const(2);
      c.i32DivS();
      c.localGet(SP);
      c.localGet(NEEDED);
      c.i32Add();
      c.localTee(NEW_LEN); // stash sp+needed while comparing
      c.i32GeS(); // (len*3/2) >= (sp+needed) ?
      c.ifVoid();
      c.localGet(STACK);
      c.arrayLen();
      c.i32Const(3);
      c.i32Mul();
      c.i32Const(2);
      c.i32DivS();
      c.localSet(NEW_LEN);
      c.end();
      c.localGet(NEW_LEN);
      c.arrayNewDefault(this.capType);
      c.localSet(NEW_STACK);
      c.localGet(NEW_STACK);
      c.i32Const(0);
      c.localGet(STACK);
      c.i32Const(0);
      c.localGet(SP);
      c.arrayCopy(this.capType, this.capType);
      c.localGet(NEW_STACK);
      this.mb.setBody(idx, [I32, this.capRefType()], c.bytes());
      return idx;
    });
  },

  /** saveCaptureCheck(stack, sp, bp, captureOut, idx, value) ->
   * (newStack, newSp) — SAVE_CAPTURE_CHECK (libregexp.c:2824-2843),
   * NOT SAVE_CAPTURE: "avoid saving the previous value if already
   * saved". Scans BACKWARD from sp toward bp, 2 slots at a time,
   * looking for an EXISTING undo entry for this idx WITHIN the current
   * [bp, sp) segment only (the scan stops at bp, never looks further
   * back); if found, no new entry is pushed (stack/sp UNCHANGED) —
   * only capture[idx] is overwritten. Only once the scan reaches bp
   * without a match does it fall through to push a NEW 2-slot entry,
   * exactly like SAVE_CAPTURE. This is what keeps a bounded-count
   * quantifier's own counter register from growing the backtrack stack
   * without bound on every pass: repeated writes to the SAME register
   * between backtrack points collapse into ONE undo entry (the first
   * one, holding the value from before ANY of this segment's writes —
   * exactly what a full backtrack past this segment needs; the later,
   * superseded writes have nothing left to undo once that first entry
   * exists). noMatch's own generic 2-slot undo-pop loop needs ZERO
   * changes to support this: a register-save entry is structurally
   * IDENTICAL to an ordinary capture-save entry, idx-agnostic already.
   *
   * The "found" path is an EARLY RETURN (safe regardless of block
   * nesting — the same idiom newCaptureArray's own fill loop already
   * established), not a flag threaded back out through the loop. */
  saveCaptureCheck(): number {
    return this.cached("saveCaptureCheck", () => {
      const STACK = 0;
      const SP = 1;
      const BP = 2;
      const CAPTURE_OUT = 3;
      const IDX = 4;
      const VALUE = 5;
      const SP1 = 6;
      const NEW_STACK = 7;
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.capRefType(), I32, I32, this.capRefType(), I32, I32], [this.capRefType(), I32]),
        "%w.re.saveCaptureCheck",
      );
      const c = new Code();
      c.localGet(SP);
      c.localSet(SP1);
      c.loop();
      c.localGet(SP1);
      c.localGet(BP);
      c.i32GtS();
      c.ifVoid();
      // sp1 > bp: does the entry at [sp1-2] match idx?
      c.localGet(STACK);
      c.localGet(SP1);
      c.i32Const(2);
      c.i32Sub();
      c.arrayGet(this.capType);
      c.localGet(IDX);
      c.i32Eq();
      c.ifVoid();
      // FOUND: no push needed — stack/sp unchanged, just write.
      c.localGet(CAPTURE_OUT);
      c.localGet(IDX);
      c.localGet(VALUE);
      c.arraySet(this.capType);
      c.localGet(STACK);
      c.localGet(SP);
      c.return_();
      c.end();
      // not found here: sp1 -= 2, continue the scan.
      c.localGet(SP1);
      c.i32Const(2);
      c.i32Sub();
      c.localSet(SP1);
      c.br(1); // continue the scan loop
      c.end();
      // sp1 <= bp: exhausted the segment — fall through (do NOT loop again).
      c.end(); // loop
      // EXHAUSTED: push a new 2-slot entry, same shape as SAVE_CAPTURE.
      c.localGet(STACK);
      c.localGet(SP);
      c.i32Const(2);
      c.call(this.ensureStackSpace());
      c.localSet(NEW_STACK);
      c.localGet(NEW_STACK);
      c.localGet(SP);
      c.localGet(IDX);
      c.arraySet(this.capType);
      c.localGet(NEW_STACK);
      c.localGet(SP);
      c.i32Const(1);
      c.i32Add();
      c.localGet(CAPTURE_OUT);
      c.localGet(IDX);
      c.arrayGet(this.capType);
      c.arraySet(this.capType);
      c.localGet(CAPTURE_OUT);
      c.localGet(IDX);
      c.localGet(VALUE);
      c.arraySet(this.capType);
      c.localGet(NEW_STACK);
      c.localGet(SP);
      c.i32Const(2);
      c.i32Add();
      this.mb.setBody(idx, [I32, this.capRefType()], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<RegexInterpreterBuilder> & PartMethods;

declare module "../regex-interpreter.js" {
  interface RegexInterpreterBuilder {
    newCaptureArray: (typeof reInterpCapturesPart)["newCaptureArray"];
    ensureStackSpace: (typeof reInterpCapturesPart)["ensureStackSpace"];
    saveCaptureCheck: (typeof reInterpCapturesPart)["saveCaptureCheck"];
  }
}
