/* execAt's failure path (reinterp/exec-at.ts builds ExecFailFrame from it after setup.ts). */
import { RE_EXEC_STATE_LOOKAHEAD } from "../exec-state.js";
import type { RegexInterpreterBuilder } from "../../regex-interpreter.js";
import type { ExecFrame, FailForms } from "./frame.js";

/** The failure path every handler shares: unwindToType, gotoNoMatch, failIf and failIfMidPair.
 * Emits nothing itself. */
export function failForms(this: RegexInterpreterBuilder, f: ExecFrame): FailForms {
  const { SUBJECT, CAPTURE_OUT, PC, CPTR, SP, BP, STACK, IS_UNICODE, SHOULD_RETURN0, c } = f;
  // unwindToType(stopType): calls this.noMatch() with the given
  // compareType/continueOnEqual, unpacks its results into PC/CPTR/
  // BP/SP, and returns 0 immediately if shouldReturn0 fired —
  // WITHOUT branching anywhere afterward. The shared piece BOTH
  // gotoNoMatch (compareType=LOOKAHEAD, continueOnEqual=true: skip
  // past LOOKAHEAD markers, stop on everything else — then branches
  // to continue dispatch) and emitNegativeLookaheadMatch
  // (compareType=NEGATIVE_LOOKAHEAD, continueOnEqual=FALSE: skip
  // past EVERYTHING except its own marker, stop there specifically
  // — the OPPOSITE polarity, see noMatch's own doc comment for why
  // — then falls through into a SECOND call, this time via
  // gotoNoMatch itself, exactly mirroring the reference's own
  // "separate loop, then goto no_match" structure, libregexp.c:
  // 2917-2935) need.
  const unwindToType = (compareType: number, continueOnEqual: boolean): void => {
    c.localGet(STACK);
    c.localGet(SP);
    c.localGet(BP);
    c.localGet(CAPTURE_OUT);
    c.i32Const(compareType);
    c.i32Const(continueOnEqual ? 1 : 0);
    c.call(this.noMatch());
    // Results declared [shouldReturn0, newPc, newCptr, newBp, newSp]
    // — popped in REVERSE declaration order (this file's own
    // established convention, e.g. getChar's doc comment).
    c.localSet(SP);
    c.localSet(BP);
    c.localSet(CPTR);
    c.localSet(PC);
    c.localSet(SHOULD_RETURN0);
    c.localGet(SHOULD_RETURN0);
    c.ifVoid();
    c.i32Const(0);
    c.return_();
    c.end();
  };

  // gotoNoMatch: libregexp.c:2862-2883's generic backtrack-pop loop,
  // via unwindToType(LOOKAHEAD) — independently oracle-proven, see
  // noMatch's own doc comment. `continueLoopDepth` is the SAME depth
  // emitSwitch computes for THIS case's own trailing "continue the
  // dispatch loop" br — passed through from the case body's own
  // parameter so a failure branch reachable from mid-case (not just
  // its very end) can jump to the identical target. NOT called
  // directly by opcode handlers — see failIf below, which is: this
  // bug's own origin was calling gotoNoMatch's `br` from ONE level
  // DEEPER than continueLoopDepth accounts for (nested inside the
  // handler's OWN `ifVoid` condition check), a real off-by-one that
  // validated cleanly and only surfaced as a runtime "unreachable"
  // trap — exactly the F2-p3 risk class (a wrong depth is not a
  // validator error). failIf owns the +1 internally so no future
  // opcode handler has to re-derive it by hand.
  const gotoNoMatch = (continueLoopDepth: number): void => {
    unwindToType(RE_EXEC_STATE_LOOKAHEAD, true);
    c.br(continueLoopDepth); // pc/cptr/bp/sp already point at the restored retry target
  };

  // failIf(pushCondition, continueLoopDepth): pushCondition() must
  // leave an i32 boolean on the stack; if true, goes to no_match.
  // Wraps pushCondition+ifVoid+gotoNoMatch+end as ONE unit so the
  // "+1 nesting level" gotoNoMatch's own `br` needs (it executes
  // INSIDE the ifVoid THIS function opens) is computed HERE, once,
  // rather than left for every call site to get right by hand.
  const failIf = (pushCondition: () => void, continueLoopDepth: number): void => {
    pushCondition();
    c.ifVoid();
    gotoNoMatch(continueLoopDepth + 1);
    c.end();
  };

  // V8's /u character matchers never consume half of a surrogate
  // pair (isMidPair's own doc, #269): a read or a backward step
  // starting between the halves fails.
  // (Only a /u body pays the call.)
  const failIfMidPair = (continueLoopDepth: number): void => {
    c.localGet(IS_UNICODE);
    c.ifVoid();
    failIf(() => {
      c.localGet(SUBJECT);
      c.localGet(CPTR);
      c.localGet(IS_UNICODE);
      c.call(this.isMidPair());
    }, continueLoopDepth + 1);
    c.end();
  };
  return { unwindToType, gotoNoMatch, failIf, failIfMidPair };
}
