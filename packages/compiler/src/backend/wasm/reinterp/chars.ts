/* RegexInterpreterBuilder part: reading the subject a character at a
 * time (libregexp.c's GET_CHAR, PEEK_CHAR, PEEK_PREV_CHAR, PREV_CHAR)
 * and the surrogate-pair midpoint test (isMidPair).
 *
 * Installed on RegexInterpreterBuilder.prototype by installPart (regex-interpreter.ts). */
import { I32 } from "../module.js";
import { Code } from "../code.js";
import type { RegexInterpreterBuilder } from "../regex-interpreter.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const reInterpCharsPart = {
  /** getChar(subject, idx, isUnicode) -> (codePoint, newIdx), a TWO-
   * RESULT function — GET_CHAR (libregexp.c:2631-2648) ADVANCING idx:
   * reads subject[idx]; under isUnicode, if it's a high surrogate AND
   * idx+1 is a valid low surrogate, combines them into one astral code
   * point and advances idx by 2; otherwise advances by 1 with no
   * combination. This is this port's cbuf_type collapse (file header,
   * translation 1): the ONLY cbuf_type distinction that survives is
   * isUnicode, since the subject array is ALWAYS i16-per-code-unit
   * (never byte-packed). Written as a LINEAR default-then-conditionally-
   * override sequence (compute (cp=hi, newIdx=idx+1) as the default,
   * THEN one `ifVoid` overwrites both locals if the combine condition
   * holds) rather than nested `ifResult` expressions — far easier to
   * get right and to verify by inspection; the nested-expression
   * version of this function was written first, found to be an
   * unreadable mess with an inconsistent final comment about its own
   * stack order, and thrown away rather than debugged in place. */
  getChar(): number {
    return this.cached("getChar", () => {
      const SUBJECT = 0;
      const IDX = 1;
      const IS_UNICODE = 2;
      const HI = 3;
      const LO = 4;
      const CP = 5;
      const NEW_IDX = 6;
      const idx = this.mb.declareFunc(this.mb.funcType([this.strRefType(), I32, I32], [I32, I32]), "%w.re.getChar");
      const c = new Code();
      c.localGet(SUBJECT);
      c.localGet(IDX);
      c.arrayGetU(this.strType);
      c.localSet(HI);
      // Defaults: no combination.
      c.localGet(HI);
      c.localSet(CP);
      c.localGet(IDX);
      c.i32Const(1);
      c.i32Add();
      c.localSet(NEW_IDX);
      // Guard: isUnicode && isHiSurrogate(hi) && (idx+1 < subject.len)
      c.localGet(IS_UNICODE);
      c.localGet(HI);
      c.i32Const(0xd800);
      c.i32GeU();
      c.localGet(HI);
      c.i32Const(0xdc00);
      c.i32LtU();
      c.i32And();
      c.i32And();
      c.localGet(IDX);
      c.i32Const(1);
      c.i32Add();
      this.emitEnd(c, SUBJECT);
      c.i32LtS();
      c.i32And();
      c.ifVoid();
      c.localGet(SUBJECT);
      c.localGet(IDX);
      c.i32Const(1);
      c.i32Add();
      c.arrayGetU(this.strType);
      c.localSet(LO);
      // Inner guard: isLoSurrogate(lo)
      c.localGet(LO);
      c.i32Const(0xdc00);
      c.i32GeU();
      c.localGet(LO);
      c.i32Const(0xe000);
      c.i32LtU();
      c.i32And();
      c.ifVoid();
      // Overwrite the defaults: combine, advance by 2.
      c.localGet(HI);
      c.i32Const(0xd800);
      c.i32Sub();
      c.i32Const(0x400);
      c.i32Mul();
      c.localGet(LO);
      c.i32Const(0xdc00);
      c.i32Sub();
      c.i32Add();
      c.i32Const(0x10000);
      c.i32Add();
      c.localSet(CP);
      c.localGet(IDX);
      c.i32Const(2);
      c.i32Add();
      c.localSet(NEW_IDX);
      c.end(); // inner ifVoid
      c.end(); // outer ifVoid
      // Results are popped by the caller in REVERSE declaration order
      // (casing.ts's own convention, per the module survey): funcType
      // declares [codePoint, newIdx], so the LAST value pushed here
      // (newIdx) is what the caller's FIRST localSet reads.
      c.localGet(CP);
      c.localGet(NEW_IDX);
      this.mb.setBody(idx, [I32, I32, I32, I32], c.bytes());
      return idx;
    });
  },

  /** peekChar(subject, idx, isUnicode) -> codePoint — PEEK_CHAR
   * (libregexp.c:2648-2662): the SAME combine logic as getChar, but
   * does NOT advance/return idx (used where the reference reads a
   * character to TEST without consuming it — REOP_dot/REOP_line_end's
   * own "what's at cptr" checks that don't move cptr on their own,
   * REOP_word_boundary's "current char" half). Literally getChar's own
   * body with the newIdx half removed — kept as a SEPARATE function
   * (not getChar-plus-discard-the-second-result) because a caller that
   * only wants the codepoint shouldn't have to thread an unused idx
   * result through localSets it never reads. */
  peekChar(): number {
    return this.cached("peekChar", () => {
      const SUBJECT = 0;
      const IDX = 1;
      const IS_UNICODE = 2;
      const HI = 3;
      const LO = 4;
      const CP = 5;
      const idx = this.mb.declareFunc(this.mb.funcType([this.strRefType(), I32, I32], [I32]), "%w.re.peekChar");
      const c = new Code();
      c.localGet(SUBJECT);
      c.localGet(IDX);
      c.arrayGetU(this.strType);
      c.localSet(HI);
      c.localGet(HI);
      c.localSet(CP); // default: no combination
      c.localGet(IS_UNICODE);
      c.localGet(HI);
      c.i32Const(0xd800);
      c.i32GeU();
      c.localGet(HI);
      c.i32Const(0xdc00);
      c.i32LtU();
      c.i32And();
      c.i32And();
      c.localGet(IDX);
      c.i32Const(1);
      c.i32Add();
      this.emitEnd(c, SUBJECT);
      c.i32LtS();
      c.i32And();
      c.ifVoid();
      c.localGet(SUBJECT);
      c.localGet(IDX);
      c.i32Const(1);
      c.i32Add();
      c.arrayGetU(this.strType);
      c.localSet(LO);
      c.localGet(LO);
      c.i32Const(0xdc00);
      c.i32GeU();
      c.localGet(LO);
      c.i32Const(0xe000);
      c.i32LtU();
      c.i32And();
      c.ifVoid();
      c.localGet(HI);
      c.i32Const(0xd800);
      c.i32Sub();
      c.i32Const(0x400);
      c.i32Mul();
      c.localGet(LO);
      c.i32Const(0xdc00);
      c.i32Sub();
      c.i32Add();
      c.i32Const(0x10000);
      c.i32Add();
      c.localSet(CP);
      c.end();
      c.end();
      c.localGet(CP);
      this.mb.setBody(idx, [I32, I32, I32], c.bytes());
      return idx;
    });
  },

  /** peekPrevChar(subject, idx, isUnicode) -> codePoint — PEEK_PREV_CHAR
   * (libregexp.c:2664-2678): reads the char immediately BEFORE idx
   * (idx-1), combining BACKWARD with idx-2 as the high surrogate under
   * isUnicode, WITHOUT moving idx. Used by REOP_line_start_m and
   * REOP_word_boundary's own "char before cptr" half. */
  peekPrevChar(): number {
    return this.cached("peekPrevChar", () => {
      const SUBJECT = 0;
      const IDX = 1;
      const IS_UNICODE = 2;
      const LO = 3;
      const HI = 4;
      const CP = 5;
      const idx = this.mb.declareFunc(this.mb.funcType([this.strRefType(), I32, I32], [I32]), "%w.re.peekPrevChar");
      const c = new Code();
      c.localGet(SUBJECT);
      c.localGet(IDX);
      c.i32Const(1);
      c.i32Sub();
      c.arrayGetU(this.strType);
      c.localSet(LO);
      c.localGet(LO);
      c.localSet(CP); // default: no combination
      // Guard: isUnicode && isLoSurrogate(lo) && (idx-2 >= 0)
      c.localGet(IS_UNICODE);
      c.localGet(LO);
      c.i32Const(0xdc00);
      c.i32GeU();
      c.localGet(LO);
      c.i32Const(0xe000);
      c.i32LtU();
      c.i32And();
      c.i32And();
      c.localGet(IDX);
      c.i32Const(2);
      c.i32Sub();
      this.emitBegin(c);
      c.i32GeS();
      c.i32And();
      c.ifVoid();
      c.localGet(SUBJECT);
      c.localGet(IDX);
      c.i32Const(2);
      c.i32Sub();
      c.arrayGetU(this.strType);
      c.localSet(HI);
      c.localGet(HI);
      c.i32Const(0xd800);
      c.i32GeU();
      c.localGet(HI);
      c.i32Const(0xdc00);
      c.i32LtU();
      c.i32And();
      c.ifVoid();
      c.localGet(HI);
      c.i32Const(0xd800);
      c.i32Sub();
      c.i32Const(0x400);
      c.i32Mul();
      c.localGet(LO);
      c.i32Const(0xdc00);
      c.i32Sub();
      c.i32Add();
      c.i32Const(0x10000);
      c.i32Add();
      c.localSet(CP);
      c.end();
      c.end();
      c.localGet(CP);
      this.mb.setBody(idx, [I32, I32, I32], c.bytes());
      return idx;
    });
  },

  /** prevChar(subject, idx, isUnicode) -> newIdx — PREV_CHAR
   * (libregexp.c:2698-2712): moves idx BACKWARD by one character,
   * combining with idx-2 as the high surrogate under isUnicode (SAME
   * backward-combine condition as peekPrevChar, just returning the new
   * position instead of the codepoint at it). Used by REOP_prev
   * directly, and — once lookbehind lands — by the backward-direction
   * body-walking machinery generally. */
  prevChar(): number {
    return this.cached("prevChar", () => {
      const SUBJECT = 0;
      const IDX = 1;
      const IS_UNICODE = 2;
      const LO = 3;
      const HI = 4;
      const NEW_IDX = 5;
      const idx = this.mb.declareFunc(this.mb.funcType([this.strRefType(), I32, I32], [I32]), "%w.re.prevChar");
      const c = new Code();
      c.localGet(SUBJECT);
      c.localGet(IDX);
      c.i32Const(1);
      c.i32Sub();
      c.arrayGetU(this.strType);
      c.localSet(LO);
      c.localGet(IDX);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(NEW_IDX); // default: back up by one code unit
      c.localGet(IS_UNICODE);
      c.localGet(LO);
      c.i32Const(0xdc00);
      c.i32GeU();
      c.localGet(LO);
      c.i32Const(0xe000);
      c.i32LtU();
      c.i32And();
      c.i32And();
      c.localGet(IDX);
      c.i32Const(2);
      c.i32Sub();
      this.emitBegin(c);
      c.i32GeS();
      c.i32And();
      c.ifVoid();
      c.localGet(SUBJECT);
      c.localGet(IDX);
      c.i32Const(2);
      c.i32Sub();
      c.arrayGetU(this.strType);
      c.localSet(HI);
      c.localGet(HI);
      c.i32Const(0xd800);
      c.i32GeU();
      c.localGet(HI);
      c.i32Const(0xdc00);
      c.i32LtU();
      c.i32And();
      c.ifVoid();
      c.localGet(IDX);
      c.i32Const(2);
      c.i32Sub();
      c.localSet(NEW_IDX);
      c.end();
      c.end();
      c.localGet(NEW_IDX);
      this.mb.setBody(idx, [I32, I32, I32], c.bytes());
      return idx;
    });
  },

  /** isMidPair(subject, idx, isUnicode) -> i32 — under /u, whether idx
   * falls BETWEEN the two halves of a surrogate pair (subject[idx] a
   * trail, subject[idx-1] a lead). V8 (irregexp) tries a /u search at
   * every code unit, and its /u character matchers refuse to consume
   * half of a pair from either side (regexp-compiler-tonode.cc:
   * AddLoneTrailSurrogates' "not preceded by a lead" lookbehind,
   * AddLoneLeadSurrogates' "not followed by a trail" lookahead, both
   * directions); zero-width assertions (\b \B ^ $, empty lookarounds)
   * do match there. exec() fails every forward read and every backward
   * step (REOP_prev) at such a position, which is what V8's matchers
   * amount to (#269). Every load is guarded (wasm `and` does not
   * short-circuit). */
  isMidPair(): number {
    return this.cached("isMidPair", () => {
      const SUBJECT = 0;
      const IDX = 1;
      const IS_UNICODE = 2;
      const idx = this.mb.declareFunc(this.mb.funcType([this.strRefType(), I32, I32], [I32]), "%w.re.isMidPair");
      const c = new Code();
      const retIf0 = (cond: () => void): void => {
        cond();
        c.ifVoid();
        c.i32Const(0);
        c.return_();
        c.end();
      };
      retIf0(() => {
        c.localGet(IS_UNICODE);
        c.i32Eqz();
      });
      retIf0(() => {
        c.localGet(IDX);
        this.emitBegin(c);
        c.i32LeS();
      });
      retIf0(() => {
        c.localGet(IDX);
        this.emitEnd(c, SUBJECT);
        c.i32GeS();
      });
      retIf0(() => {
        c.localGet(SUBJECT);
        c.localGet(IDX);
        c.arrayGetU(this.strType);
        c.i32Const(0xfc00);
        c.i32And();
        c.i32Const(0xdc00);
        c.i32Ne();
      });
      c.localGet(SUBJECT);
      c.localGet(IDX);
      c.i32Const(1);
      c.i32Sub();
      c.arrayGetU(this.strType);
      c.i32Const(0xfc00);
      c.i32And();
      c.i32Const(0xd800);
      c.i32Eq();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<RegexInterpreterBuilder> & PartMethods;

declare module "../regex-interpreter.js" {
  interface RegexInterpreterBuilder {
    getChar: (typeof reInterpCharsPart)["getChar"];
    peekChar: (typeof reInterpCharsPart)["peekChar"];
    peekPrevChar: (typeof reInterpCharsPart)["peekPrevChar"];
    prevChar: (typeof reInterpCharsPart)["prevChar"];
    isMidPair: (typeof reInterpCharsPart)["isMidPair"];
  }
}
