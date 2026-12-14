/* RegexInterpreterBuilder part: back-reference compare
 * (backRefCompare), ignoreCase canonicalization (regexCanonicalize)
 * and the character-class range search (rangeSearch).
 *
 * Installed on RegexInterpreterBuilder.prototype by installPart (regex-interpreter.ts). */
import { I32 } from "../module.js";
import { Code } from "../code.js";
import type { RegexInterpreterBuilder } from "../regex-interpreter.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const reInterpBackrefClassesPart = {
  /** backRefCompare(subject, cptr, capStart, capEnd, isUnicode,
   * isBackward, ignoreCase) -> (matches, newCptr) — the ENTIRE
   * character-comparison walk for REOP_back_reference(_i)/backward_
   * back_reference(_i) (libregexp.c:3184-3240's own forward/backward
   * while-loops), built as its OWN standalone function rather than
   * inlined into exec()'s dispatch loop — findings-p1-v1.txt's own
   * design-trace entry has the full reasoning: this is the first
   * opcode that would otherwise need a genuine loop NESTED inside a
   * case body with failIf/gotoNoMatch calls from WITHIN that loop, a
   * combination with no existing precedent in this file to verify a
   * hand-derived br-depth formula against. Sidestepping that risk
   * entirely (rather than deriving the formula carefully) by giving
   * the loop its own function, using the SAME free early-return
   * semantics noMatch/lookaheadMatch/newCaptureArray already
   * established — every exit here is `return_()`, which needs no
   * depth arithmetic regardless of block nesting, and the loop's own
   * CONTINUE is a single unconditional `br(0)` at the very end of the
   * loop body, once every other block opened that iteration has
   * already closed.
   *
   * isBackward/ignoreCase are RUNTIME i32 booleans (not TS-compile-
   * time — this ONE cached function serves all four REOP variants),
   * selecting which sub-operation the SAME loop body uses each
   * iteration via the linear default-then-override style rangeSearch's
   * own readPairAt already established for its is32 parameter: default
   * computations are forward-shaped (GET_CHAR-style, matching
   * REOP_back_reference), overridden to backward-shaped (GET_PREV_CHAR-
   * style, matching REOP_backward_back_reference) when isBackward
   * holds. GET_PREV_CHAR itself (libregexp.c:2680-2696) is exactly
   * peekPrevChar (compute the codepoint) + prevChar (compute the new
   * position) composed on the SAME starting cptr independently —
   * confirmed by reading both macro bodies side by side, not assumed
   * — so the backward override calls both already-proven primitives
   * rather than a fresh "get and move backward" one. */
  backRefCompare(): number {
    return this.cached("backRefCompare", () => {
      const SUBJECT = 0;
      const CPTR = 1;
      const CAP_START = 2;
      const CAP_END = 3;
      const IS_UNICODE = 4;
      const IS_BACKWARD = 5;
      const IGNORE_CASE = 6;
      const CPTR1 = 7;
      const C1 = 8;
      const C2 = 9;
      const NEW_CPTR1 = 10;
      const NEW_CPTR = 11;
      const STILL_MORE = 12;
      const EXHAUSTED = 13;
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRefType(), I32, I32, I32, I32, I32, I32], [I32, I32]),
        "%w.re.backRefCompare",
      );
      const c = new Code();
      // CPTR1 = isBackward ? capEnd : capStart
      c.localGet(CAP_START);
      c.localSet(CPTR1);
      c.localGet(IS_BACKWARD);
      c.ifVoid();
      c.localGet(CAP_END);
      c.localSet(CPTR1);
      c.end();

      c.loop();
      // still more to compare? default forward (cptr1 < capEnd), override backward (cptr1 > capStart)
      c.localGet(CPTR1);
      c.localGet(CAP_END);
      c.i32LtS();
      c.localSet(STILL_MORE);
      c.localGet(IS_BACKWARD);
      c.ifVoid();
      c.localGet(CPTR1);
      c.localGet(CAP_START);
      c.i32GtS();
      c.localSet(STILL_MORE);
      c.end();
      c.localGet(STILL_MORE);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(1);
      c.localGet(CPTR);
      c.return_();
      c.end();

      // subject exhausted? default forward (cptr>=subject.length), override backward (cptr==0)
      c.localGet(CPTR);
      this.emitEnd(c, SUBJECT);
      c.i32GeS();
      c.localSet(EXHAUSTED);
      c.localGet(IS_BACKWARD);
      c.ifVoid();
      c.localGet(CPTR);
      this.emitIsBegin(c);
      c.localSet(EXHAUSTED);
      c.end();
      c.localGet(EXHAUSTED);
      c.ifVoid();
      c.i32Const(0);
      c.localGet(CPTR);
      c.return_();
      c.end();

      // read c1 (from the capture range) and c2 (from the subject),
      // advancing BOTH — GENUINE if/else, NOT the file's own usual
      // linear-default-then-override style: getChar (the "default"
      // forward read) is NOT safe to call unconditionally here, unlike
      // rangeSearch's own is32-driven width selection (which never
      // risks an out-of-bounds read either way). For the backward
      // direction, CPTR1/CPTR start at capEnd/(at-or-past the
      // subject's own length) — positions ONLY valid for a BACKWARD
      // read, not a forward one; calling getChar(subject, CPTR, ...)
      // "as the default, to be overridden after" on such a position
      // reads PAST the subject's own bounds and traps. Caught by this
      // primitive's own backward-direction pins on their FIRST run
      // (an actual out-of-bounds RuntimeError, not a wrong value) —
      // the SAME class of mistake the anchor family's own OOB-
      // avoidance design (line_start_m/word_boundary) already
      // exists specifically to prevent, just not applied here the
      // first time through.
      c.localGet(IS_BACKWARD);
      c.ifVoid();
      c.localGet(SUBJECT);
      c.localGet(CPTR1);
      c.localGet(IS_UNICODE);
      c.call(this.peekPrevChar());
      c.localSet(C1);
      c.localGet(SUBJECT);
      c.localGet(CPTR1);
      c.localGet(IS_UNICODE);
      c.call(this.prevChar());
      c.localSet(NEW_CPTR1);
      c.localGet(SUBJECT);
      c.localGet(CPTR);
      c.localGet(IS_UNICODE);
      c.call(this.peekPrevChar());
      c.localSet(C2);
      c.localGet(SUBJECT);
      c.localGet(CPTR);
      c.localGet(IS_UNICODE);
      c.call(this.prevChar());
      c.localSet(NEW_CPTR);
      c.else_();
      c.localGet(SUBJECT);
      c.localGet(CPTR1);
      c.localGet(IS_UNICODE);
      c.call(this.getChar());
      c.localSet(NEW_CPTR1);
      c.localSet(C1);
      c.localGet(SUBJECT);
      c.localGet(CPTR);
      c.localGet(IS_UNICODE);
      c.call(this.getChar());
      c.localSet(NEW_CPTR);
      c.localSet(C2);
      c.end();
      c.localGet(NEW_CPTR1);
      c.localSet(CPTR1);
      c.localGet(NEW_CPTR);
      c.localSet(CPTR);

      c.localGet(IGNORE_CASE);
      c.ifVoid();
      c.localGet(C1);
      c.call(this.regexCanonicalize());
      c.localSet(C1);
      c.localGet(C2);
      c.call(this.regexCanonicalize());
      c.localSet(C2);
      c.end();

      // mismatch? return fail. Otherwise fall through to the
      // unconditional br(0) below — the loop's own continue, reached
      // ONLY once every block opened this iteration has already closed.
      c.localGet(C1);
      c.localGet(C2);
      c.i32Ne();
      c.ifVoid();
      c.i32Const(0);
      c.localGet(CPTR);
      c.return_();
      c.end();
      c.br(0);
      c.end(); // loop
      c.unreachable(); // every path above returns or continues; falling off is a bug

      this.mb.setBody(idx, [I32, I32, I32, I32, I32, I32, I32], c.bytes());
      return idx;
    });
  },

  /** regexCanonicalize(cp) -> i32 — the wasm-side port of regex-canon.
   * ts's own canonicalize() (§6.2's formula), for REOP_char_i/char32_i's
   * runtime half: libregexp.c:2949-2951 canonicalizes the CHARACTER
   * READ FROM THE SUBJECT at match time (a value only known once the
   * module runs) — the LITERAL operand embedded in the bytecode is
   * ALREADY canonicalized, at PARSE time, by the compiler — the retired regex-parser.ts's own
   * `st.ignoreCase ? canonicalize(c) : c` (matching the reference's own
   * compile-time `lre_canonicalize` call sites) — so exec() only ever
   * needs to canonicalize ONE side of the comparison, not both.
   *
   * Reuses casing.ts's caseConvCp(cp, convType), called here with
   * convType 0 — casing.ts's own convention for "upper", the ONLY
   * value this function ever passes — which returns (count, r0, r1,
   * r2); the SAME table-driven mapping String.prototype.toUpperCase()
   * itself compiles to (casing.ts's own header) — rather than porting a
   * fresh table: this is a REUSE of an already-measured primitive, not
   * a new one. Per
   * regex-canon.ts's own formula, transcribed directly (linear default-
   * then-conditionally-override, this file's own standing style):
   *   count !== 1            -> cp (identity; multi-codepoint mappings,
   *                              e.g. sharp-s, are excluded exactly like
   *                              regex-canon.ts's `chars.length !== 1`)
   *   cp >= 128 && r0 < 128  -> cp (regex-canon.ts's own ASCII-boundary
   *                              guard — default already covers this)
   *   else                   -> r0
   *
   * No isUnicode parameter, matching regex-canon.ts's own signature
   * exactly: §6.3(a)'s FENCED scope guard means /iu never reaches
   * character compilation at all (unicode-mode /i needs simple case
   * FOLDING, a genuinely different algorithm this port refuses, not a
   * variant of this one) — so exec() never calls this under isUnicode,
   * and this function has no way to be asked to. */
  regexCanonicalize(): number {
    return this.cached("regexCanonicalize", () => {
      const CP = 0;
      const COUNT = 1;
      const R0 = 2;
      const R1 = 3;
      const R2 = 4;
      const RESULT = 5;
      const idx = this.mb.declareFunc(this.mb.funcType([I32], [I32]), "%w.re.canonicalize");
      const c = new Code();
      c.localGet(CP);
      c.i32Const(0); // convType 0 = upper
      c.call(this.casing.caseConvCp());
      c.localSet(R2);
      c.localSet(R1);
      c.localSet(R0);
      c.localSet(COUNT);
      // default: identity
      c.localGet(CP);
      c.localSet(RESULT);
      c.localGet(COUNT);
      c.i32Const(1);
      c.i32Eq();
      c.ifVoid();
      // NOT(cp>=128 && r0<128) -> override with r0
      c.localGet(CP);
      c.i32Const(128);
      c.i32GeS();
      c.localGet(R0);
      c.i32Const(128);
      c.i32LtS();
      c.i32And();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(R0);
      c.localSet(RESULT);
      c.end();
      c.end();
      c.localGet(RESULT);
      this.mb.setBody(idx, [I32, I32, I32, I32, I32], c.bytes());
      return idx;
    });
  },

  /** rangeSearch(table, pos, n, is32, c) -> i32 (0/1) — the SHARED
   * binary-search-over-sorted-ranges core behind REOP_range/range32
   * (libregexp.c:3241-3319) AND REOP_space/not_space's fixed \s/\S
   * tables (buildFixedRangeTable's own doc comment): ONE function,
   * `is32` a RUNTIME boolean choosing between 4-byte (u16,u16) and
   * 8-byte (u32,u32) pair widths, rather than two near-duplicate
   * functions — a wasm function can't take a function VALUE as a
   * parameter to share code that way, but it CAN take a plain i32 and
   * branch on it internally (this file's own linear default-then-
   * override style, applied to CODE SELECTION rather than a single
   * result value this time: readPairAt's default reads ARE the 16-bit
   * form, its ifVoid override REDOES both reads as 32-bit — the second
   * read simply overwrites the first's result, no wasted branch-around
   * needed since both are cheap array reads, not side-effecting).
   * `table`/`pos` let the SAME search run against either the per-
   * pattern bytecode array at a computed offset (REOP_range/range32)
   * or a dedicated fixed table array at offset 0 (REOP_space/
   * not_space) — both share bcType (array i8), so no second array type
   * or second pair of reader functions is needed either.
   *
   * Transcribed 1:1 from the C reference, INCLUDING its two early-exit
   * checks before the O(log n) loop even starts (checking against
   * pair[0]'s low and pair[n-1]'s high) — these are a pure C
   * optimization with no semantic content EXCEPT for one thing that
   * makes them non-optional here too: the 16-bit form's own "0xffff in
   * the last pair's high position means +infinity" convention (an
   * ASTRAL codepoint can't be represented as a literal u16 upper bound,
   * so a range that should extend past 0xFFFF encodes that as the
   * sentinel instead) can ONLY be checked once pair[n-1]'s high is
   * already in hand — dropping the early check would mean re-deriving
   * where in the loop to test it instead, not simplifying anything.
   * This special case is is32-CONDITIONAL (`!is32`): the 32-bit form's
   * high field can represent the genuine upper bound directly (up to
   * 0x10FFFF), so it never needs a sentinel and the reference's own
   * REOP_range32 case has no equivalent check — confirmed by reading
   * both C case blocks side by side, not assumed symmetric. */
  rangeSearch(): number {
    return this.cached("rangeSearch", () => {
      const TABLE = 0;
      const POS = 1;
      const N = 2;
      const IS32 = 3;
      const CH = 4;
      const ELEM_SIZE = 5;
      const IDX = 6;
      const LOW = 7;
      const HIGH = 8;
      const OFF = 9;
      const IDX_MIN = 10;
      const IDX_MAX = 11;
      const idx = this.mb.declareFunc(this.mb.funcType([this.bcRefType(), I32, I32, I32, I32], [I32]), "%w.re.rangeSearch");
      const c = new Code();

      // elemSize = is32 ? 8 : 4 (bytes per (low,high) pair)
      c.i32Const(4);
      c.localSet(ELEM_SIZE);
      c.localGet(IS32);
      c.ifVoid();
      c.i32Const(8);
      c.localSet(ELEM_SIZE);
      c.end();

      // readPairAt(): OFF = pos + idx*elemSize; LOW/HIGH from IDX's
      // current value — default 16-bit reads, is32 overrides both.
      const readPairAt = (): void => {
        c.localGet(POS);
        c.localGet(IDX);
        c.localGet(ELEM_SIZE);
        c.i32Mul();
        c.i32Add();
        c.localSet(OFF);
        c.localGet(TABLE);
        c.localGet(OFF);
        c.call(this.readU16());
        c.localSet(LOW);
        c.localGet(TABLE);
        c.localGet(OFF);
        c.i32Const(2);
        c.i32Add();
        c.call(this.readU16());
        c.localSet(HIGH);
        c.localGet(IS32);
        c.ifVoid();
        c.localGet(TABLE);
        c.localGet(OFF);
        c.call(this.readU32());
        c.localSet(LOW);
        c.localGet(TABLE);
        c.localGet(OFF);
        c.i32Const(4);
        c.i32Add();
        c.call(this.readU32());
        c.localSet(HIGH);
        c.end();
      };

      // if (c < low[0]) return 0; UNSIGNED: an is32 table's own bound
      // values can exceed 0x7fffffff (caseCloseClass's astral-tail
      // preservation runs up to the 0xffffffff sentinel, emitRange
      // writes that sentinel's own high-1=0xfffffffe verbatim), which
      // reads back as NEGATIVE under a signed comparison.
      c.i32Const(0);
      c.localSet(IDX);
      readPairAt();
      c.localGet(CH);
      c.localGet(LOW);
      c.i32LtU();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();

      // idxMax = n - 1; read pair[n-1] to get high[n-1].
      c.localGet(N);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(IDX_MAX);
      c.localGet(IDX_MAX);
      c.localSet(IDX);
      readPairAt();

      // 16-bit-only infinity sentinel: c>=0xffff && high[n-1]==0xffff -> match.
      c.localGet(IS32);
      c.i32Eqz();
      c.localGet(CH);
      c.i32Const(0xffff);
      c.i32GeS();
      c.i32And();
      c.localGet(HIGH);
      c.i32Const(0xffff);
      c.i32Eq();
      c.i32And();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();

      // if (c > high[n-1]) return 0; UNSIGNED — see the c<low[0] check's
      // own comment above; the same overflow-into-negative risk applies
      // to every CH-vs-HIGH/LOW comparison in this function.
      c.localGet(CH);
      c.localGet(HIGH);
      c.i32GtU();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();

      // while (idxMin <= idxMax) { idx = (idxMin+idxMax)/2; ... }
      c.i32Const(0);
      c.localSet(IDX_MIN);
      c.loop();
      c.localGet(IDX_MIN);
      c.localGet(IDX_MAX);
      c.i32GtS();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(IDX_MIN);
      c.localGet(IDX_MAX);
      c.i32Add();
      c.i32Const(2);
      c.i32DivS();
      c.localSet(IDX);
      readPairAt();
      // UNSIGNED — same CH-vs-LOW/HIGH overflow risk as the two
      // early-exit checks above.
      c.localGet(CH);
      c.localGet(LOW);
      c.i32LtU();
      c.ifVoid();
      c.localGet(IDX);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(IDX_MAX);
      c.br(1); // continue the search loop
      c.end();
      c.localGet(CH);
      c.localGet(HIGH);
      c.i32GtU();
      c.ifVoid();
      c.localGet(IDX);
      c.i32Const(1);
      c.i32Add();
      c.localSet(IDX_MIN);
      c.br(1); // continue the search loop
      c.end();
      c.i32Const(1);
      c.return_();
      c.end(); // loop
      c.unreachable(); // every path above returns or continues — see this file's own "falling off is a bug" convention

      this.mb.setBody(idx, [I32, I32, I32, I32, I32, I32, I32], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<RegexInterpreterBuilder> & PartMethods;

declare module "../regex-interpreter.js" {
  interface RegexInterpreterBuilder {
    backRefCompare: (typeof reInterpBackrefClassesPart)["backRefCompare"];
    regexCanonicalize: (typeof reInterpBackrefClassesPart)["regexCanonicalize"];
    rangeSearch: (typeof reInterpBackrefClassesPart)["rangeSearch"];
  }
}
