/* execAt's line and word-boundary assertions (reinterp/exec-at.ts defines them after match.ts). */
import type { RegexInterpreterBuilder } from "../../regex-interpreter.js";
import type { ExecSharedFrame, AssertionForms } from "./frame.js";

/** The line and word-boundary assertions' handler factories. Emits nothing itself. */
export function assertionForms(this: RegexInterpreterBuilder, h: ExecSharedFrame): AssertionForms {
  const { SUBJECT, CPTR, IS_UNICODE, C_CHAR, MATCHED, V1, V2, c, failIf, emitIsLineTerminator } = h;
  // isWordByte(cLocal): libunicode.c:568-608's lre_ctype_bits[256]
  // table, verified ROW BY ROW (not assumed from the macro names)
  // to have NO U/L/D/_ bit set anywhere above 127 — so for c<256
  // "word byte" is exactly the plain ASCII test [A-Za-z0-9_], not
  // a 256-entry table port. A flat i32-op chain is SAFE here (no
  // memory access, cLocal is already a resolved value), matching
  // emitIsLineTerminator's own flat-OR-of-comparisons shape.
  const emitIsWordByte = (cLocal: number): void => {
    c.localGet(cLocal);
    c.i32Const(0x41);
    c.i32GeS();
    c.localGet(cLocal);
    c.i32Const(0x5a);
    c.i32LeS();
    c.i32And();
    c.localGet(cLocal);
    c.i32Const(0x61);
    c.i32GeS();
    c.localGet(cLocal);
    c.i32Const(0x7a);
    c.i32LeS();
    c.i32And();
    c.i32Or();
    c.localGet(cLocal);
    c.i32Const(0x30);
    c.i32GeS();
    c.localGet(cLocal);
    c.i32Const(0x39);
    c.i32LeS();
    c.i32And();
    c.i32Or();
    c.localGet(cLocal);
    c.i32Const(0x5f);
    c.i32Eq();
    c.i32Or();
  };

  // REOP_line_start(_m)/line_end(_m) (libregexp.c:2995-3014): the
  // DESIGN PAPER-TRACE (findings-p1-v1.txt, written BEFORE this
  // code) resolves the short-circuit need by computing a FLAT fail
  // flag FIRST, then ONE failIf at the outer level — the gotoNoMatch
  // call site never sits any deeper than failIf's own proven "+1",
  // no matter how much nested control flow it took to compute the
  // flag safely. isMultiline is TS-compile-time (line_start vs
  // line_start_m are separate REOP values, like emitDotOrAny's own
  // isAny split) — non-multiline reduces to a FLAT failIf directly,
  // no scratch local or nested control flow needed at all.
  const emitLineStart = (isMultiline: boolean): ((continueLoopDepth: number) => void) => {
    return (continueLoopDepth: number) => {
      if (!isMultiline) {
        failIf(() => {
          c.localGet(CPTR);
          this.emitBegin(c);
          c.i32Ne();
        }, continueLoopDepth);
        return;
      }
      c.i32Const(0);
      c.localSet(MATCHED); // reused as the FAIL flag here, not a rangeSearch result
      c.localGet(CPTR);
      this.emitBegin(c);
      c.i32Ne();
      c.ifVoid();
      // cptr != 0 here — PEEK_PREV_CHAR is provably safe.
      c.localGet(SUBJECT);
      c.localGet(CPTR);
      c.localGet(IS_UNICODE);
      c.call(this.peekPrevChar());
      c.localSet(C_CHAR);
      emitIsLineTerminator(C_CHAR);
      c.i32Eqz();
      c.localSet(MATCHED);
      c.end();
      failIf(() => c.localGet(MATCHED), continueLoopDepth);
    };
  };

  const emitLineEnd = (isMultiline: boolean): ((continueLoopDepth: number) => void) => {
    return (continueLoopDepth: number) => {
      if (!isMultiline) {
        failIf(() => {
          c.localGet(CPTR);
          this.emitEnd(c, SUBJECT);
          c.i32Ne();
        }, continueLoopDepth);
        return;
      }
      c.i32Const(0);
      c.localSet(MATCHED);
      c.localGet(CPTR);
      this.emitEnd(c, SUBJECT);
      c.i32Ne();
      c.ifVoid();
      // cptr != subject.length here — PEEK_CHAR is provably safe.
      c.localGet(SUBJECT);
      c.localGet(CPTR);
      c.localGet(IS_UNICODE);
      c.call(this.peekChar());
      c.localSet(C_CHAR);
      emitIsLineTerminator(C_CHAR);
      c.i32Eqz();
      c.localSet(MATCHED);
      c.end();
      failIf(() => c.localGet(MATCHED), continueLoopDepth);
    };
  };

  // REOP_word_boundary(_i)/not_word_boundary(_i) (libregexp.c:3150-
  // 3183): the SAME "compute flat locals first, one failIf at the
  // end" shape, applied to TWO independent side-results (V1: is
  // the char BEFORE cptr a word byte; V2: is the char AT cptr).
  // Both default to 0 (false — the reference's own `v1 = false`/
  // `v2 = false` at each side's respective subject boundary); a
  // guard ifVoid contains a peek followed by TWO SIBLING ifVoids
  // (c<256 / c>=256, mutually exclusive and jointly exhaustive —
  // NOT nested in each other, so neither adds depth the other
  // needs to account for) overriding V1/V2 with the ASCII
  // word-byte formula or the ignoreCase-gated KELVIN SIGN (0x212a)
  // / LATIN SMALL LETTER LONG S (0x17f) special case respectively.
  // `isBoundary` (also TS-compile-time) folds into the final check
  // ALGEBRAICALLY: `v1^v2^is_boundary` becomes a flat i32Xor, plus
  // one i32Eqz ONLY when isBoundary is compile-time true (X^1 =
  // !X) — still exactly one flat i32 boolean, no extra nesting.
  const emitWordBoundary = (isBoundary: boolean, ignoreCase: boolean): ((continueLoopDepth: number) => void) => {
    return (continueLoopDepth: number) => {
      c.i32Const(0);
      c.localSet(V1);
      c.localGet(CPTR);
      this.emitBegin(c);
      c.i32Ne();
      c.ifVoid();
      c.localGet(SUBJECT);
      c.localGet(CPTR);
      c.localGet(IS_UNICODE);
      c.call(this.peekPrevChar());
      c.localSet(C_CHAR);
      c.localGet(C_CHAR);
      c.i32Const(256);
      c.i32LtS();
      c.ifVoid();
      emitIsWordByte(C_CHAR);
      c.localSet(V1);
      c.end();
      c.localGet(C_CHAR);
      c.i32Const(256);
      c.i32GeS();
      c.ifVoid();
      c.i32Const(ignoreCase ? 1 : 0);
      c.localGet(C_CHAR);
      c.i32Const(0x017f);
      c.i32Eq();
      c.localGet(C_CHAR);
      c.i32Const(0x212a);
      c.i32Eq();
      c.i32Or();
      c.i32And();
      c.localSet(V1);
      c.end();
      c.end();

      c.i32Const(0);
      c.localSet(V2);
      c.localGet(CPTR);
      this.emitEnd(c, SUBJECT);
      c.i32LtS();
      c.ifVoid();
      c.localGet(SUBJECT);
      c.localGet(CPTR);
      c.localGet(IS_UNICODE);
      c.call(this.peekChar());
      c.localSet(C_CHAR);
      c.localGet(C_CHAR);
      c.i32Const(256);
      c.i32LtS();
      c.ifVoid();
      emitIsWordByte(C_CHAR);
      c.localSet(V2);
      c.end();
      c.localGet(C_CHAR);
      c.i32Const(256);
      c.i32GeS();
      c.ifVoid();
      c.i32Const(ignoreCase ? 1 : 0);
      c.localGet(C_CHAR);
      c.i32Const(0x017f);
      c.i32Eq();
      c.localGet(C_CHAR);
      c.i32Const(0x212a);
      c.i32Eq();
      c.i32Or();
      c.i32And();
      c.localSet(V2);
      c.end();
      c.end();

      failIf(() => {
        c.localGet(V1);
        c.localGet(V2);
        c.i32Xor();
        if (isBoundary) c.i32Eqz();
      }, continueLoopDepth);
    };
  };
  return { emitLineStart, emitLineEnd, emitWordBoundary };
}
