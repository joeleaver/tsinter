/* execAt's back-reference handlers (reinterp/exec-at.ts defines them last, before its dispatch
 * loop). */
import type { RegexInterpreterBuilder } from "../../regex-interpreter.js";
import type { ExecFailFrame, BackReferenceForms } from "./frame.js";

/** REOP_(backward_)back_reference(_i)'s handler factory. Emits nothing itself. */
export function backReferenceForms(this: RegexInterpreterBuilder, g: ExecFailFrame): BackReferenceForms {
  const {
    BYTECODE, SUBJECT, CAPTURE_OUT, PC, CPTR, IS_UNICODE, VAL, NEW_CPTR, N, TABLE_POS, MATCHED, I, CAP_START, CAP_END,
    S0, S1, SELF_REF, c, failIf, failIfMidPair,
  } = g;
  // REOP_back_reference(_i)/backward_back_reference(_i) (libregexp.c:
  // 3184-3240): reads n (u8) candidate capture-group indices, finds
  // the FIRST one whose capture is actually SET (both slots != -1
  // — "test the first not empty capture", n genuinely exceeding 1
  // for ES2025's duplicate named capture groups across alternation,
  // confirmed reachable by probing this port's own assembler
  // directly), then calls backRefCompare() once with that
  // candidate's own bounds. The SEARCH loop has NO fail path at
  // all — it either overrides CAP_START/CAP_END or falls through
  // with the DEFAULT (both 0), which makes backRefCompare's own
  // loop run ZERO iterations and report success immediately,
  // exactly ECMA-262's own "an unset backreference matches empty"
  // rule via the default value itself rather than a special-cased
  // branch — so no br-depth arithmetic is needed for the search
  // loop either. This leaves emitBackReference with the SAME flat
  // shape as every other opcode handler: read operands, a
  // structural (non-failing) loop, ONE call to a standalone
  // primitive, ONE flat failIf on its boolean result.
  const emitBackReference = (isBackward: boolean, ignoreCase: boolean): ((continueLoopDepth: number) => void) => {
    return (continueLoopDepth: number) => {
      c.localGet(BYTECODE);
      c.localGet(PC);
      c.call(this.readU8());
      c.localSet(N);
      c.localGet(PC);
      c.i32Const(1);
      c.i32Add();
      c.localSet(PC);
      c.localGet(PC); // TABLE_POS: where the n index bytes begin
      c.localSet(TABLE_POS);
      c.localGet(PC);
      c.localGet(N);
      c.i32Add();
      c.localSet(PC); // pc now points PAST the n index bytes

      c.i32Const(0);
      c.localSet(CAP_START);
      c.i32Const(0);
      c.localSet(CAP_END);
      c.i32Const(0);
      c.localSet(I);
      c.i32Const(0);
      c.localSet(SELF_REF);
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32LtS();
      c.ifVoid();
      c.localGet(BYTECODE);
      c.localGet(TABLE_POS);
      c.localGet(I);
      c.i32Add();
      c.call(this.readU8());
      c.localSet(VAL); // the candidate's own capture-group index
      c.localGet(CAPTURE_OUT);
      c.localGet(VAL);
      c.i32Const(2);
      c.i32Mul();
      c.arrayGet(this.capType);
      c.localSet(S0);
      c.localGet(CAPTURE_OUT);
      c.localGet(VAL);
      c.i32Const(2);
      c.i32Mul();
      c.i32Const(1);
      c.i32Add();
      c.arrayGet(this.capType);
      c.localSet(S1);
      // SELF_REF |= exactly one end of the candidate set: the group is
      // OPEN, i.e. this reference sits inside the group it names
      // (forward: save_start done, save_end not yet; inside a
      // lookbehind the other way round). V8 parses such a reference
      // as EMPTY (regexp-parser.cc IsInsideCaptureGroup → AddEmpty),
      // so it is no BackReferenceNode at all and escapes the surrogate
      // check below (#269 review B2).
      c.localGet(SELF_REF);
      c.localGet(S0);
      c.i32Const(-1);
      c.i32Eq();
      c.localGet(S1);
      c.i32Const(-1);
      c.i32Eq();
      c.i32Xor();
      c.i32Or();
      c.localSet(SELF_REF);
      c.localGet(S0);
      c.i32Const(-1);
      c.i32Ne();
      c.localGet(S1);
      c.i32Const(-1);
      c.i32Ne();
      c.i32And();
      c.ifVoid();
      // FOUND: override CAP_START/CAP_END, do NOT continue the search.
      c.localGet(S0);
      c.localSet(CAP_START);
      c.localGet(S1);
      c.localSet(CAP_END);
      c.else_();
      // not found: I += 1, continue searching. TWO enclosing blocks
      // sit between here and the loop (this found/else ifVoid, then
      // the "I<N" ifVoid) — br(2), not br(1); hand-traced and
      // caught BEFORE running anything, not after a wrong result
      // (this port's search fixture below is specifically built to
      // scan PAST a non-matching first candidate, which a br(1)
      // mistake here would have exited on instead of continuing).
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(2); // continue the search loop
      c.end();
      c.end();
      c.end(); // search loop — reached ONLY via I>=N or FOUND, never by falling off mid-scan

      c.localGet(SUBJECT);
      c.localGet(CPTR);
      c.localGet(CAP_START);
      c.localGet(CAP_END);
      c.localGet(IS_UNICODE);
      c.i32Const(isBackward ? 1 : 0);
      c.i32Const(ignoreCase ? 1 : 0);
      c.call(this.backRefCompare());
      // Results declared [matches, newCptr] — popped in REVERSE
      // declaration order.
      c.localSet(NEW_CPTR);
      c.localSet(MATCHED);
      c.localGet(NEW_CPTR);
      c.localSet(CPTR);
      failIf(() => {
        c.localGet(MATCHED);
        c.i32Eqz();
      }, continueLoopDepth);
      // V8 (BackReferenceNode::Emit): under /u a back reference —
      // even an empty or unset one — must not END between the halves
      // of a surrogate pair (CheckNotInSurrogatePair), #269; except a
      // reference inside its own group, which V8 compiled as empty.
      c.localGet(SELF_REF);
      c.i32Eqz();
      c.ifVoid();
      failIfMidPair(continueLoopDepth + 1);
      c.end();
    };
  };
  return { emitBackReference };
}
