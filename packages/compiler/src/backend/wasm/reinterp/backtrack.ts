/* RegexInterpreterBuilder part: backtracking — popping a backtrack
 * entry (popBacktrackEntry), the backtrack-pop loop (noMatch) and a
 * lookahead's success (lookaheadMatch).
 *
 * Installed on RegexInterpreterBuilder.prototype by installPart (regex-interpreter.ts). */
import { I32 } from "../module.js";
import { Code } from "../code.js";
import { RE_EXEC_STATE_LOOKAHEAD } from "./exec-state.js";
import type { RegexInterpreterBuilder } from "../regex-interpreter.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const reInterpBacktrackPart = {
  /** popBacktrackEntry(stack, sp, bp, captureOut) -> (pc, cptr, newBp,
   * newSp, type) — the SHARED per-iteration body noMatch's own pop-loop
   * needs for EVERY (compareType, continueOnEqual) it's parameterized
   * over (findings-p1-v1.txt's own design-trace entry has the full
   * history: an earlier draft built a SEPARATE dedicated loop for the
   * negative-lookahead unwind instead of parameterizing noMatch, per
   * the lead's own leaning at the time; the lead's FINAL ruling
   * reconsidered that, since noMatch's own loop and the negative-
   * lookahead unwind share their ENTIRE per-iteration body — legitimate
   * parameterization, not the \S-style conflation of merged MECHANISMS
   * the leaning was guarding against — even though it turned out to
   * need TWO varying parameters, not the one originally estimated; see
   * noMatch's own doc comment for why). Runs the "undo
   * capture modifications" while-loop (captureOut[stack[sp-2]] =
   * stack[sp-1]; sp -= 2, while sp>bp — this ALWAYS terminates with
   * sp==bp exactly, a structural invariant of how captures are pushed
   * in 2s and markers in 4s with bp tracking marker boundaries, not an
   * assumption), THEN reads the 4-slot backtrack-point marker now
   * sitting at [sp-4,sp) (this port's UNPACKED equivalent of C's 3-slot
   * {ptr,ptr,bp-bitfield} — see this file's own header, translation 3),
   * restores bp from the marker's own bpVal field, and pops it (sp -=
   * 4). Deliberately does NOT decide continue-vs-stop: that decision is
   * exactly what noMatch's own compareType/continueOnEqual parameters
   * vary — sharing the BODY here is economy; sharing that CONTROL is
   * what those parameters now do explicitly, not silently. */
  popBacktrackEntry(): number {
    return this.cached("popBacktrackEntry", () => {
      const STACK = 0;
      const SP = 1;
      const BP = 2;
      const CAPTURE_OUT = 3;
      const PC_OUT = 4;
      const CPTR_OUT = 5;
      const TYPE_OUT = 6;
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.capRefType(), I32, I32, this.capRefType()], [I32, I32, I32, I32, I32]),
        "%w.re.popBacktrackEntry",
      );
      const c = new Code();
      // undo: while (sp > bp) { captureOut[stack[sp-2]] = stack[sp-1]; sp -= 2; }
      c.loop();
      c.localGet(SP);
      c.localGet(BP);
      c.i32GtS();
      c.ifVoid();
      c.localGet(CAPTURE_OUT);
      c.localGet(STACK);
      c.localGet(SP);
      c.i32Const(2);
      c.i32Sub();
      c.arrayGet(this.capType);
      c.localGet(STACK);
      c.localGet(SP);
      c.i32Const(1);
      c.i32Sub();
      c.arrayGet(this.capType);
      c.arraySet(this.capType);
      c.localGet(SP);
      c.i32Const(2);
      c.i32Sub();
      c.localSet(SP);
      c.br(1); // continue the undo loop
      c.end();
      c.end(); // undo loop closes — sp == bp now, exactly
      // Restore (pc, cptr, bp, type) from the 4-slot entry at [sp-4,sp),
      // then pop it (sp -= 4). `bp` is overwritten directly: MY bp is
      // already a plain offset (not a pointer), so this is just
      // `bp = stack[sp-2]`, no "stack_buf +" needed the way C's
      // `bp = s->stack_buf + sp[-1].bp.val` requires.
      c.localGet(STACK);
      c.localGet(SP);
      c.i32Const(4);
      c.i32Sub();
      c.arrayGet(this.capType);
      c.localSet(PC_OUT);
      c.localGet(STACK);
      c.localGet(SP);
      c.i32Const(3);
      c.i32Sub();
      c.arrayGet(this.capType);
      c.localSet(CPTR_OUT);
      c.localGet(STACK);
      c.localGet(SP);
      c.i32Const(1);
      c.i32Sub();
      c.arrayGet(this.capType);
      c.localSet(TYPE_OUT);
      c.localGet(STACK);
      c.localGet(SP);
      c.i32Const(2);
      c.i32Sub();
      c.arrayGet(this.capType);
      c.localSet(BP); // newBp
      c.localGet(SP);
      c.i32Const(4);
      c.i32Sub();
      c.localSet(SP); // newSp
      c.localGet(PC_OUT);
      c.localGet(CPTR_OUT);
      c.localGet(BP);
      c.localGet(SP);
      c.localGet(TYPE_OUT);
      this.mb.setBody(idx, [I32, I32, I32], c.bytes());
      return idx;
    });
  },

  /** no_match (libregexp.c:2862-2883), the generic backtrack-pop loop —
   * built as its OWN callable function, not inlined into exec()'s
   * dispatch loop, so it can be proven against a SYNTHETIC pre-built
   * stack BEFORE exec() ever calls it — the lead named this the
   * highest-risk hand-built control flow in the whole port, so it gets
   * the SAME "prove the mechanism first" treatment emitSwitch/
   * testDispatchLoop already earned.
   *
   * PARAMETERIZED with compareType/continueOnEqual — REVISED per the
   * lead's own explicit ruling, overruling their EARLIER leaning toward
   * a dedicated second loop for negative_lookahead_match: this loop and
   * that one share their ENTIRE per-iteration BODY (via
   * popBacktrackEntry) — the lead's own conflation concern (echoing \S's
   * double-inversion bug) applies to MERGED MECHANISMS, not a shared
   * body with varying parameters, and this IS parameterization's
   * legitimate case, not that conflation shape.
   *
   * TWO params vary, not one — caught by ACTUALLY BUILDING the first
   * (single-stopType) attempt and running its pins, not assumed from
   * the design alone: no_match's own loop (libregexp.c:2862-2883) skips
   * past ONE specific type (LOOKAHEAD) and stops on EVERYTHING else —
   * `if (type != LOOKAHEAD) break`. negative_lookahead_match's own
   * unwind (libregexp.c:2917-2935) skips past EVERYTHING except one
   * specific type (NEGATIVE_LOOKAHEAD) and stops THERE specifically —
   * `if (type == NEGATIVE_LOOKAHEAD) break`. These are OPPOSITE-
   * POLARITY conditions relative to their own target constant (stop
   * when type != target vs stop when type == target) — a single
   * "stopType" value compared ONE way can express only one of the two
   * shapes, not both; continueOnEqual is the SECOND parameter this
   * turned out to need, selecting which comparison direction applies.
   * exec()'s own gotoNoMatch always passes (LOOKAHEAD, true) —
   * unchanged behavior, zero call-site drift for the pre-existing path;
   * emitNegativeLookaheadMatch's own FIRST call passes (NEGATIVE_
   * LOOKAHEAD, false) (see unwindToType's own doc comment on exec()'s
   * side). Signature change (4 params -> 6) is isolated and re-tested
   * BEFORE any new lookahead code landed on top of it — see findings-
   * p1-v1.txt's own design-trace entry for the full history (this
   * function's body was ALSO refactored earlier this same pass to call
   * popBacktrackEntry, itself isolated and re-tested separately from
   * THIS signature change).
   *
   * Params: stack, sp, bp, captureOut, compareType, continueOnEqual —
   * the same locals exec()'s dispatch loop holds for the first four
   * (sp/bp are read AND overwritten in place across iterations,
   * matching how a wasm param is just a mutable local). MUTATES
   * captureOut directly (the "undo capture modifications" step,
   * libregexp.c:2867-2871 — a GC ref array, no need to return it).
   * Returns (shouldReturn0, newPc, newCptr, newBp, newSp): shouldReturn0
   * =1 means bp reached the stack's base (no more backtrack points, a
   * genuine failure) — the caller must `return 0` immediately; 0 means
   * pc/cptr/bp/sp have been restored to the most recent backtrack point
   * whose own continue-condition was FALSE, and dispatch should resume
   * from there (pc already IS the retry target — re-enter the loop,
   * don't re-run anything).
   *
   * lre_poll_timeout's own call (libregexp.c:2881) is DELIBERATELY not
   * ported: a periodic interrupt-check for pathologically long matches,
   * not a correctness requirement, and §9.3's own stance is "no step
   * cap in this increment... exhaustion surfaces as a wasm trap" — there
   * is no interrupt mechanism here to poll into. */
  noMatch(): number {
    return this.cached("noMatch", () => {
      const STACK = 0;
      const SP = 1;
      const BP = 2;
      const CAPTURE_OUT = 3;
      const COMPARE_TYPE = 4;
      const CONTINUE_ON_EQUAL = 5;
      const PC_OUT = 6;
      const CPTR_OUT = 7;
      const TYPE = 8;
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.capRefType(), I32, I32, this.capRefType(), I32, I32], [I32, I32, I32, I32, I32]),
        "%w.re.noMatch",
      );
      const c = new Code();
      c.loop(); // outer: repeats only while the popped entry's own continue-condition holds
      c.localGet(BP);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(1);
      c.i32Const(0);
      c.i32Const(0);
      c.i32Const(0);
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(STACK);
      c.localGet(SP);
      c.localGet(BP);
      c.localGet(CAPTURE_OUT);
      c.call(this.popBacktrackEntry());
      // Results declared [pc, cptr, newBp, newSp, type] — popped in
      // REVERSE declaration order, this file's own established
      // convention (e.g. getChar's own doc comment).
      c.localSet(TYPE);
      c.localSet(SP);
      c.localSet(BP);
      c.localSet(CPTR_OUT);
      c.localSet(PC_OUT);
      // continue iff (type == compareType) == continueOnEqual — i.e.
      // when continueOnEqual is TRUE(1): continue while type MATCHES
      // (exec()'s own gotoNoMatch: skip past LOOKAHEAD markers, stop on
      // everything else); when continueOnEqual is FALSE(0): continue
      // while type does NOT match (the negative-lookahead unwind: skip
      // past EVERYTHING except its own marker, stop there specifically)
      // — see this function's own doc comment for why this SECOND
      // parameter turned out to be genuinely needed, not just one.
      // Comparing two i32 booleans for equality is the flat, no-short-
      // circuit-needed way to express that XOR-shaped condition.
      c.localGet(TYPE);
      c.localGet(COMPARE_TYPE);
      c.i32Eq();
      c.localGet(CONTINUE_ON_EQUAL);
      c.i32Eq();
      c.ifVoid();
      c.br(1); // continue the outer loop
      c.end();
      c.end(); // outer loop — reached ONLY via the natural-fallthrough (continue-condition false) exit
      c.i32Const(0);
      c.localGet(PC_OUT);
      c.localGet(CPTR_OUT);
      c.localGet(BP);
      c.localGet(SP);
      this.mb.setBody(idx, [I32, I32, I32], c.bytes());
      return idx;
    });
  },

  /** lookaheadMatch(stack, sp, bp) -> (newStack, newPc, newCptr, newBp,
   * newSp) — REOP_lookahead_match (libregexp.c:2884-2916), a POSITIVE
   * lookahead's body having just succeeded. NOT a transcription of the
   * reference's own packed-pointer trick (findings-p1-v1.txt's own
   * design-trace entry has the full hand-traced equivalence proof and
   * states the CONTRACT this function preserves instead: the
   * reference's observable stack DISCIPLINE, not its C-internal storage
   * mechanism) — a SIMPLER, INCREMENTAL re-derivation: walk the bp chain
   * backward, and the MOMENT each backtrack-point marker is found,
   * immediately compact it away with ONE array.copy call (closing the 4-
   * slot gap it leaves), rather than C's own stash-then-second-pass.
   * Markers are discarded; the capture-save entries the lookahead's own
   * BODY pushed are PRESERVED (compacted, never undone — a successful
   * lookahead COMMITS its own capture writes, e.g. `(?=(a))b` must have
   * capture 1 set afterward). Stops at the FIRST LOOKAHEAD-type marker
   * found — by construction always THIS lookahead's own (a sibling or
   * nested lookahead's own _match would already have popped ITS OWN
   * marker before dispatch could reach here). No captureOut parameter:
   * this function never undoes anything, so it never touches it. No
   * ensureStackSpace call either: compaction only ever shrinks. */
  lookaheadMatch(): number {
    return this.cached("lookaheadMatch", () => {
      const STACK = 0;
      const SP = 1;
      const BP = 2;
      const TOP = 3;
      const CURSOR = 4;
      const PC_OUT = 5;
      const CPTR_OUT = 6;
      const TYPE = 7;
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.capRefType(), I32, I32], [this.capRefType(), I32, I32, I32, I32]),
        "%w.re.lookaheadMatch",
      );
      const c = new Code();
      c.localGet(SP);
      c.localSet(TOP);
      c.localGet(BP);
      c.localSet(CURSOR);
      c.loop();
      // read the marker at [CURSOR-4, CURSOR)
      c.localGet(STACK);
      c.localGet(CURSOR);
      c.i32Const(4);
      c.i32Sub();
      c.arrayGet(this.capType);
      c.localSet(PC_OUT);
      c.localGet(STACK);
      c.localGet(CURSOR);
      c.i32Const(3);
      c.i32Sub();
      c.arrayGet(this.capType);
      c.localSet(CPTR_OUT);
      c.localGet(STACK);
      c.localGet(CURSOR);
      c.i32Const(1);
      c.i32Sub();
      c.arrayGet(this.capType);
      c.localSet(TYPE);
      c.localGet(STACK);
      c.localGet(CURSOR);
      c.i32Const(2);
      c.i32Sub();
      c.arrayGet(this.capType);
      c.localSet(BP); // bpValNext — this marker's own recorded outer bp
      // compact: shift [CURSOR, TOP) down to start at (CURSOR-4)
      c.localGet(STACK);
      c.localGet(CURSOR);
      c.i32Const(4);
      c.i32Sub();
      c.localGet(STACK);
      c.localGet(CURSOR);
      c.localGet(TOP);
      c.localGet(CURSOR);
      c.i32Sub();
      c.arrayCopy(this.capType, this.capType);
      c.localGet(TOP);
      c.i32Const(4);
      c.i32Sub();
      c.localSet(TOP);
      c.localGet(BP);
      c.localSet(CURSOR); // move to the outer bp for the next iteration, if any
      // if type != LOOKAHEAD: keep searching (natural fallthrough on
      // the match is the "break" — the SAME idiom noMatch's own outer
      // loop already established, not a fresh invention).
      c.localGet(TYPE);
      c.i32Const(RE_EXEC_STATE_LOOKAHEAD);
      c.i32Ne();
      c.ifVoid();
      c.br(1); // continue the search loop
      c.end();
      c.end(); // loop — reached ONLY via the natural-fallthrough (found) exit
      c.localGet(STACK);
      c.localGet(PC_OUT);
      c.localGet(CPTR_OUT);
      c.localGet(BP);
      c.localGet(TOP); // newSp
      this.mb.setBody(idx, [I32, I32, I32, I32, I32], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<RegexInterpreterBuilder> & PartMethods;

declare module "../regex-interpreter.js" {
  interface RegexInterpreterBuilder {
    popBacktrackEntry: (typeof reInterpBacktrackPart)["popBacktrackEntry"];
    noMatch: (typeof reInterpBacktrackPart)["noMatch"];
    lookaheadMatch: (typeof reInterpBacktrackPart)["lookaheadMatch"];
  }
}
