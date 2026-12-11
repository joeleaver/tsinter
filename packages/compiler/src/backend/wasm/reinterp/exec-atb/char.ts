/* execAt's literal-character handlers (reinterp/exec-at.ts defines them after fail.ts). */
import type { RegexInterpreterBuilder } from "../../regex-interpreter.js";
import type { ExecFailFrame, CharForms } from "./frame.js";

/** REOP_char(32)(_i)'s handler factory. Emits nothing itself. */
export function charForms(this: RegexInterpreterBuilder, g: ExecFailFrame): CharForms {
  const { BYTECODE, SUBJECT, PC, CPTR, IS_UNICODE, VAL, C_CHAR, NEW_CPTR, c, failIf, failIfMidPair } = g;
  // ignoreCase (REOP_char_i/char32_i, libregexp.c:2949-2951):
  // canonicalizes the character READ FROM THE SUBJECT before the
  // comparison — `val` (the bytecode operand) is ALREADY
  // canonicalized, at PARSE time, by the compiler — the retired regex-parser.ts's own
  // `st.ignoreCase ? canonicalize(c) : c` (see regexCanonicalize's
  // own doc comment). No isUnicode branch here: §6.3(a)'s fenced
  // scope guard means an ignoreCase char node is never produced
  // under /iu, so this port's assembler never emits char_i/
  // char32_i for a unicode-mode pattern in the first place.
  const emitTestChar = (is32: boolean, ignoreCase: boolean): ((continueLoopDepth: number) => void) => {
    return (continueLoopDepth: number) => {
      if (is32) {
        c.localGet(BYTECODE);
        c.localGet(PC);
        c.call(this.readU32());
        c.localSet(VAL);
        c.localGet(PC);
        c.i32Const(4);
        c.i32Add();
        c.localSet(PC);
      } else {
        c.localGet(BYTECODE);
        c.localGet(PC);
        c.call(this.readU16());
        c.localSet(VAL);
        c.localGet(PC);
        c.i32Const(2);
        c.i32Add();
        c.localSet(PC);
      }
      // if (cptr >= subject.length) goto no_match;
      failIf(() => {
        c.localGet(CPTR);
        this.emitEnd(c, SUBJECT);
        c.i32GeS();
      }, continueLoopDepth);
      failIfMidPair(continueLoopDepth);
      // GET_CHAR(c, cptr, ...): advances cptr, combines a surrogate
      // pair under isUnicode (getChar's own doc/tests).
      c.localGet(SUBJECT);
      c.localGet(CPTR);
      c.localGet(IS_UNICODE);
      c.call(this.getChar());
      c.localSet(NEW_CPTR);
      c.localSet(C_CHAR);
      c.localGet(NEW_CPTR);
      c.localSet(CPTR);
      if (ignoreCase) {
        c.localGet(C_CHAR);
        c.call(this.regexCanonicalize());
        c.localSet(C_CHAR);
      }
      // if (val != c) goto no_match;
      failIf(() => {
        c.localGet(VAL);
        c.localGet(C_CHAR);
        c.i32Ne();
      }, continueLoopDepth);
    };
  };
  return { emitTestChar };
}
