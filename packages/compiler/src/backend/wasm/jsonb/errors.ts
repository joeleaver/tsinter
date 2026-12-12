/* JsonBuilder part: JSON.parse's errors in V8's texts: line and column,
 * the throws at a position and at the end, the quoted snippet, the
 * unexpected-token message, and the small emit helpers they share
 * (the slice copy, the pending-exception return, the dummy value).
 *
 * Installed on JsonBuilder.prototype by installPart (json.ts). */
import { Code } from "../code.js";
import { I32, type ValType } from "../module.js";
import { SNIPPET_WHOLE_MAX, SNIPPET_RADIUS } from "./layout.js";
import type { JsonBuilder } from "../json.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const jbErrorsPart = {
  /* ── errors: V8's texts exactly ─────────────────────────────────────── */

  /** `%w.json.lineCol(pos)` → " (line L column C)". V8 appends this to
   * every POSITIONED message. Lines are 1-based and split on '\n'; the
   * column is the 1-based offset from the last newline. */
  lineCol(): number {
    return this.cached("lineCol", [I32], [this.deps.strRef()], (idx) => {
      const c = new Code();
      const I = 1;
      const LINE = 2;
      const LAST = 3;
      c.i32Const(1);
      c.localSet(LINE);
      c.i32Const(0);
      c.localSet(LAST);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(0);
      c.i32GeU();
      c.brIf(1);
      this.pushAt(c, (x) => x.localGet(I));
      c.i32Const(10); // '\n'
      c.i32Eq();
      c.ifVoid();
      c.localGet(LINE);
      c.i32Const(1);
      c.i32Add();
      c.localSet(LINE);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(LAST);
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      this.deps.lit(c, " (line ");
      c.localGet(LINE);
      c.f64ConvertI32U();
      c.call(this.deps.f64ToStr());
      c.call(this.deps.concat());
      this.deps.lit(c, " column ");
      c.call(this.deps.concat());
      c.localGet(0);
      c.localGet(LAST);
      c.i32Sub();
      c.i32Const(1);
      c.i32Add();
      c.f64ConvertI32U();
      c.call(this.deps.f64ToStr());
      c.call(this.deps.concat());
      this.deps.lit(c, ")");
      c.call(this.deps.concat());
      this.mb.setBody(idx, [I32, I32, I32], c.bytes());
    });
  },

  /** `%w.json.throwAt(msg, pos)` — "<msg> in JSON at position N (line L
   * column C)", V8's positioned form. */
  throwAt(infix: boolean = true): number {
    return this.cached(infix ? "throwAt" : "throwAtBare", [this.deps.strRef(), I32], [], (idx) => {
      const c = new Code();
      const M = 2;
      c.localGet(0);
      this.deps.lit(c, infix ? " in JSON at position " : " at position ");
      c.call(this.deps.concat());
      c.localGet(1);
      c.f64ConvertI32U();
      c.call(this.deps.f64ToStr());
      c.call(this.deps.concat());
      c.localGet(1);
      c.call(this.lineCol());
      c.call(this.deps.concat());
      c.localSet(M);
      this.deps.throwError(c, "%SyntaxError", "SyntaxError", (x) => x.localGet(M));
      this.mb.setBody(idx, [this.deps.strRef()], c.bytes());
    });
  },

  /** `%w.json.throwEnd()` — the unpositioned "Unexpected end of JSON
   * input", which V8 uses whenever the input simply ran out. */
  throwEnd(): number {
    return this.cached("throwEnd", [], [], (idx) => {
      const c = new Code();
      this.deps.throwError(c, "%SyntaxError", "SyntaxError", (x) =>
        this.deps.lit(x, "Unexpected end of JSON input"),
      );
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** `%w.json.snippet()` → the quoted excerpt V8 shows after a bad token:
   * the whole input when it is at most 20 units, otherwise a window of
   * radius 10 around `pos` with `...` on whichever side was truncated. */
  snippet(): number {
    return this.cached("snippet", [I32], [this.deps.strRef()], (idx) => {
      const c = new Code();
      const START = 1;
      const END = 2;
      const OUT = 3;
      const LEN = 4;
      const TMP = 5;
      this.pushLen(c);
      c.localSet(LEN);
      // Short inputs print whole, ellipsis-free.
      c.localGet(LEN);
      c.i32Const(SNIPPET_WHOLE_MAX);
      c.i32LeU();
      c.ifVoid();
      this.deps.lit(c, '"');
      c.globalGet(this.src());
      c.call(this.deps.concat());
      this.deps.lit(c, '"');
      c.call(this.deps.concat());
      c.return_();
      c.end();
      // start = max(0, pos - 10); end = min(len, pos + 10)
      c.localGet(0);
      c.i32Const(SNIPPET_RADIUS);
      c.i32GtU();
      c.ifResult(I32);
      c.localGet(0);
      c.i32Const(SNIPPET_RADIUS);
      c.i32Sub();
      c.else_();
      c.i32Const(0);
      c.end();
      c.localSet(START);
      c.localGet(0);
      c.i32Const(SNIPPET_RADIUS);
      c.i32Add();
      c.localTee(END);
      c.localGet(LEN);
      c.i32GtU();
      c.ifVoid();
      c.localGet(LEN);
      c.localSet(END);
      c.end();
      // The LEADING ellipsis is gated on the POSITION, not on the clamped
      // window start: at exactly pos == RADIUS the window still begins at
      // 0, and V8 prints "..." there regardless. (The trailing one below
      // really is a "did we lose text" test.)
      c.localGet(0);
      c.i32Const(SNIPPET_RADIUS);
      c.i32GeU();
      c.ifResult(this.deps.strRef());
      this.deps.lit(c, '..."');
      c.else_();
      this.deps.lit(c, '"');
      c.end();
      c.localSet(OUT);
      c.localGet(OUT);
      this.emitSlice(c, TMP, (x) => x.localGet(START), (x) => {
        x.localGet(END);
        x.localGet(START);
        x.i32Sub();
      });
      c.call(this.deps.concat());
      c.localSet(OUT);
      c.localGet(OUT);
      c.localGet(END);
      c.localGet(LEN);
      c.i32LtU();
      c.ifResult(this.deps.strRef());
      this.deps.lit(c, '"...');
      c.else_();
      this.deps.lit(c, '"');
      c.end();
      c.call(this.deps.concat());
      this.mb.setBody(idx, [I32, I32, this.deps.strRef(), I32, this.deps.strRef()], c.bytes());
    });
  },

  /** `%w.json.throwToken(pos)` — "Unexpected token 'C', <snippet> is not
   * valid JSON". V8 replaces the whole form with `"<input>" is not valid
   * JSON` when the ENTIRE input is one of the three JS literals that look
   * like values but are not JSON; anything else, including the same words
   * with surrounding whitespace or trailing text, takes the general form. */
  throwToken(): number {
    return this.cached("throwToken", [I32], [], (idx) => {
      const c = new Code();
      const M = 1;
      const T = 2;
      for (const word of ["NaN", "undefined", "Infinity"]) {
        this.pushWholeInputIs(c, word);
        c.ifVoid();
        this.deps.lit(c, `"${word}" is not valid JSON`);
        c.localSet(M);
        this.deps.throwError(c, "%SyntaxError", "SyntaxError", (x) => x.localGet(M));
        c.return_();
        c.end();
      }
      this.deps.lit(c, "Unexpected token '");
      this.emitSlice(c, T, (x) => x.localGet(0), (x) => x.i32Const(1));
      c.call(this.deps.concat());
      this.deps.lit(c, "', ");
      c.call(this.deps.concat());
      c.localGet(0);
      c.call(this.snippet());
      c.call(this.deps.concat());
      this.deps.lit(c, " is not valid JSON");
      c.call(this.deps.concat());
      c.localSet(M);
      this.deps.throwError(c, "%SyntaxError", "SyntaxError", (x) => x.localGet(M));
      this.mb.setBody(idx, [this.deps.strRef(), this.deps.strRef()], c.bytes());
    });
  },

  /** Is the ENTIRE source exactly `word`? (length equal and units equal —
   * no whitespace tolerance, which is V8's rule.) The unit reads are
   * bounds-guarded for the same reason pushCurOr0 exists: `i32.and` does
   * not short-circuit, so a shorter input would otherwise be indexed past
   * its end while evaluating a comparison already known to be false. */
  pushWholeInputIs(c: Code, word: string): void {
    this.pushLen(c);
    c.i32Const(word.length);
    c.i32Eq();
    for (let i = 0; i < word.length; i++) {
      this.pushAtOr0(c, i);
      c.i32Const(word.charCodeAt(i));
      c.i32Eq();
      c.i32And();
    }
  },

  /** src[i], or 0 when i is past the end. */
  pushAtOr0(c: Code, i: number): void {
    c.i32Const(i);
    this.pushLen(c);
    c.i32LtU();
    c.ifResult(I32);
    this.pushAt(c, (x) => x.i32Const(i));
    c.else_();
    c.i32Const(0);
    c.end();
  },

  /** A fresh string holding src[start, start+len) — the span copy every
   * message and every parsed literal is built from. `r` is a caller-owned
   * `(ref null $str)` scratch local. Leaves the new string on the stack. */
  emitSlice(c: Code, r: number, pushStart: (c: Code) => void, pushLen: (c: Code) => void): void {
    pushLen(c);
    c.arrayNewDefault(this.deps.strType());
    c.localSet(r);
    c.localGet(r);
    c.i32Const(0);
    c.globalGet(this.src());
    pushStart(c);
    pushLen(c);
    c.arrayCopy(this.deps.strType(), this.deps.strType());
    c.localGet(r);
  },

  /** Throw a positioned message with a compile-time text. `infix` is
   * false for the one V8 message that already names JSON itself
   * ("Unexpected non-whitespace character after JSON at position N"). */
  emitThrowAtLit(c: Code, message: string, pushPos: (c: Code) => void, infix = true): void {
    this.deps.lit(c, message);
    pushPos(c);
    c.call(this.throwAt(infix));
  },

  /** Bail out of a parser function when the cell is set: these return a
   * dummy and the CALLER's own check fires (the walkers' discipline). */
  emitPending(c: Code, result: ValType | null): void {
    c.globalGet(this.deps.excKind());
    c.ifVoid();
    this.emitDummy(c, result);
    c.return_();
    c.end();
  },

  emitDummy(c: Code, result: ValType | null): void {
    if (result === null) return;
    if (result.kind === "ref") c.refNull(result.typeIndex);
    else if (result.kind === "f64") c.f64Const(0);
    else c.i32Const(0);
  },
} satisfies ThisType<JsonBuilder> & PartMethods;

declare module "../json.js" {
  interface JsonBuilder {
    lineCol: (typeof jbErrorsPart)["lineCol"];
    throwAt: (typeof jbErrorsPart)["throwAt"];
    throwEnd: (typeof jbErrorsPart)["throwEnd"];
    snippet: (typeof jbErrorsPart)["snippet"];
    throwToken: (typeof jbErrorsPart)["throwToken"];
    pushWholeInputIs: (typeof jbErrorsPart)["pushWholeInputIs"];
    pushAtOr0: (typeof jbErrorsPart)["pushAtOr0"];
    emitSlice: (typeof jbErrorsPart)["emitSlice"];
    emitThrowAtLit: (typeof jbErrorsPart)["emitThrowAtLit"];
    emitPending: (typeof jbErrorsPart)["emitPending"];
    emitDummy: (typeof jbErrorsPart)["emitDummy"];
  }
}
