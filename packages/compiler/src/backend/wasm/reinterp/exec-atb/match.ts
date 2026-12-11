/* execAt's one-character matchers (reinterp/exec-at.ts defines them after split.ts). */
import type { RegexInterpreterBuilder } from "../../regex-interpreter.js";
import type { ExecFailFrame, MatchForms } from "./frame.js";

/** The one-character matchers (dot / any, prev, ranges, \s / \S) and emitIsLineTerminator
 * (the line assertions reuse it). Emits nothing itself. */
export function matchForms(this: RegexInterpreterBuilder, g: ExecFailFrame): MatchForms {
  const {
    BYTECODE, SUBJECT, PC, CPTR, IS_UNICODE, C_CHAR, NEW_CPTR, N, TABLE_POS, MATCHED, SPACE_TABLE, NOT_SPACE_TABLE,
    PRELUDE_PC, c, failIf, failIfMidPair,
  } = g;
  // isLineTerminator(cLocal): pushes an i32 boolean — libregexp.c:
  // 2626-2629's `c == '\n' || c == '\r' || c == CP_LS || c == CP_PS`.
  const emitIsLineTerminator = (cLocal: number): void => {
    c.localGet(cLocal);
    c.i32Const(0x0a);
    c.i32Eq();
    c.localGet(cLocal);
    c.i32Const(0x0d);
    c.i32Eq();
    c.i32Or();
    c.localGet(cLocal);
    c.i32Const(0x2028);
    c.i32Eq();
    c.i32Or();
    c.localGet(cLocal);
    c.i32Const(0x2029);
    c.i32Eq();
    c.i32Or();
  };

  // REOP_dot / REOP_any (libregexp.c:3015-3026): both GET_CHAR one
  // character (failing if none is available); dot additionally
  // fails when that character is a line terminator, any accepts
  // anything. No bytecode operand for either (REOP_SIZE=1).
  // The `any` of the non-sticky search prelude (split_goto_first /
  // any / goto at the head of the body, PRELUDE_PC) steps ONE CODE
  // UNIT, also under /u: V8's unanchored search loop is `.*?` over
  // any code unit (regexp-compiler-tonode.cc UnanchoredAdvance), so a
  // /u search tries the position between the halves of a pair too —
  // where only zero-width assertions can match (#269:
  // "a😀b".search(/\B/u) is 2). libregexp's own prelude steps a whole
  // code point.
  const emitDotOrAny = (isAny: boolean): ((continueLoopDepth: number) => void) => {
    const readOne = (depth: number): void => {
      failIfMidPair(depth);
      c.localGet(SUBJECT);
      c.localGet(CPTR);
      c.localGet(IS_UNICODE);
      c.call(this.getChar());
      c.localSet(NEW_CPTR);
      c.localSet(C_CHAR);
      c.localGet(NEW_CPTR);
      c.localSet(CPTR);
    };
    return (continueLoopDepth: number) => {
      failIf(() => {
        c.localGet(CPTR);
        this.emitEnd(c, SUBJECT);
        c.i32GeS();
      }, continueLoopDepth);
      if (isAny) {
        c.localGet(PC);
        c.localGet(PRELUDE_PC);
        c.i32Eq();
        c.ifVoid();
        c.localGet(CPTR);
        c.i32Const(1);
        c.i32Add();
        c.localSet(CPTR);
        c.else_();
        readOne(continueLoopDepth + 1);
        c.end();
      } else {
        readOne(continueLoopDepth);
        failIf(() => emitIsLineTerminator(C_CHAR), continueLoopDepth);
      }
    };
  };

  // REOP_prev (libregexp.c:3320-3325): "go to the previous char" —
  // fails at the very start of the subject (cptr == 0, this port's
  // index-based equivalent of `cptr == s->cbuf`); otherwise steps
  // cptr backward by one character via prevChar (independently
  // tested — combines a surrogate pair backward under isUnicode).
  const emitPrev = (continueLoopDepth: number): void => {
    failIf(() => {
      c.localGet(CPTR);
      this.emitIsBegin(c);
    }, continueLoopDepth);
    failIfMidPair(continueLoopDepth);
    c.localGet(SUBJECT);
    c.localGet(CPTR);
    c.localGet(IS_UNICODE);
    c.call(this.prevChar());
    c.localSet(CPTR);
  };

  // REOP_range/range32(_i) (libregexp.c:3241-3319): n = read u16
  // (ALWAYS u16, regardless of is32 — confirmed reading BOTH C case
  // blocks, not assumed symmetric), the range TABLE itself follows
  // immediately in the bytecode at the now-current pc. GET_CHAR,
  // canonicalize if ignoreCase, then rangeSearch() does the actual
  // membership test (its own doc comment). pc only advances PAST
  // the table on a MATCH — matching the reference's own structure
  // (pc += 4*n/8*n sits AFTER the `goto no_match`s, at the
  // range_match: label) — a failure branches away via failIf before
  // ever reaching that advance, so leaving pc stale there is fine
  // (noMatch's own restore overwrites it on backtrack).
  const emitRangeTest = (is32: boolean, ignoreCase: boolean): ((continueLoopDepth: number) => void) => {
    return (continueLoopDepth: number) => {
      c.localGet(BYTECODE);
      c.localGet(PC);
      c.call(this.readU16());
      c.localSet(N);
      c.localGet(PC);
      c.i32Const(2);
      c.i32Add();
      c.localSet(PC);
      c.localGet(PC);
      c.localSet(TABLE_POS);
      failIf(() => {
        c.localGet(CPTR);
        this.emitEnd(c, SUBJECT);
        c.i32GeS();
      }, continueLoopDepth);
      failIfMidPair(continueLoopDepth);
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
      c.localGet(BYTECODE);
      c.localGet(TABLE_POS);
      c.localGet(N);
      c.i32Const(is32 ? 1 : 0);
      c.localGet(C_CHAR);
      c.call(this.rangeSearch());
      c.localSet(MATCHED);
      failIf(() => {
        c.localGet(MATCHED);
        c.i32Eqz();
      }, continueLoopDepth);
      c.localGet(TABLE_POS);
      c.localGet(N);
      c.i32Const(is32 ? 8 : 4);
      c.i32Mul();
      c.i32Add();
      c.localSet(PC);
    };
  };

  // REOP_space/REOP_not_space (libregexp.c:3027-3040): NO bytecode
  // operand (unlike range/range32) — GET_CHAR, then rangeSearch()
  // against a FIXED table materialized once at the top of this
  // function (SPACE_TABLE/NOT_SPACE_TABLE), never against anything
  // read from the bytecode array itself. NOT_SPACE_TABLE is \S's
  // OWN CharRange (crInvert of \s, buildFixedRangeTable's own
  // construction in the constructor) — NOT the \s table queried
  // with an inverted check. Because of that, `matched` ALREADY
  // means "c belongs to THIS opcode's own target set" for BOTH
  // opcodes (space: c is whitespace; not_space: c is NOT
  // whitespace) — so the fail condition is IDENTICAL for both:
  // fail iff !matched. (A first draft of this function queried the
  // correct per-opcode table but then ALSO conditionally skipped
  // the Eqz for not_space, as if it were still checking the SPACE
  // table with inverted polarity — two inversions stacked, which
  // canceled out wrong: /\S/ matched exactly backwards. Caught by
  // the CASES pins immediately below, both directions failing in
  // the exact inverted shape, not by inspection.)
  const emitSpaceTest = (isNotSpace: boolean): ((continueLoopDepth: number) => void) => {
    return (continueLoopDepth: number) => {
      failIf(() => {
        c.localGet(CPTR);
        this.emitEnd(c, SUBJECT);
        c.i32GeS();
      }, continueLoopDepth);
      failIfMidPair(continueLoopDepth);
      c.localGet(SUBJECT);
      c.localGet(CPTR);
      c.localGet(IS_UNICODE);
      c.call(this.getChar());
      c.localSet(NEW_CPTR);
      c.localSet(C_CHAR);
      c.localGet(NEW_CPTR);
      c.localSet(CPTR);
      const table = isNotSpace ? this.notSpaceTable : this.spaceTable;
      c.localGet(isNotSpace ? NOT_SPACE_TABLE : SPACE_TABLE);
      c.i32Const(0); // pos: these are their OWN dedicated arrays, not a slice of BYTECODE
      c.i32Const(table.n);
      c.i32Const(table.is32 ? 1 : 0);
      c.localGet(C_CHAR);
      c.call(this.rangeSearch());
      c.localSet(MATCHED);
      failIf(() => {
        c.localGet(MATCHED);
        c.i32Eqz(); // fail iff c is NOT in this opcode's own target set
      }, continueLoopDepth);
    };
  };
  return { emitIsLineTerminator, emitDotOrAny, emitPrev, emitRangeTest, emitSpaceTest };
}
