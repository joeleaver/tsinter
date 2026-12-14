/* JsonBuilder part: the grammar's whitespace skip and string literals:
 * `\uXXXX` (hex4), the string itself (jstring), and the growing
 * output it appends to.
 *
 * Installed on JsonBuilder.prototype by installPart (json.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import type { JsonBuilder } from "../json.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const jbStringPart = {
  /* ── the grammar ────────────────────────────────────────────────────── */

  /** `%w.json.ws()` — JSON's whitespace set is exactly space, tab, LF, CR
   * (NOT ECMA's WhiteSpace: no NBSP, no BOM, no U+2028). */
  ws(): number {
    return this.cached("ws", [], [], (idx) => {
      const c = new Code();
      const U = 0;
      c.block();
      c.loop();
      this.pushHasMore(c);
      c.i32Eqz();
      c.brIf(1);
      this.pushCur(c);
      c.localSet(U);
      c.localGet(U);
      c.i32Const(0x20);
      c.i32Eq();
      c.localGet(U);
      c.i32Const(0x09);
      c.i32Eq();
      c.i32Or();
      c.localGet(U);
      c.i32Const(0x0a);
      c.i32Eq();
      c.i32Or();
      c.localGet(U);
      c.i32Const(0x0d);
      c.i32Eq();
      c.i32Or();
      c.i32Eqz();
      c.brIf(1);
      this.bump(c, 1);
      c.br(0);
      c.end();
      c.end();
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },

  /** `%w.json.hex4()` → the code unit four hex digits spell, consuming
   * them. V8 reports the FIRST non-hex position, and treats running out
   * of input as exactly that (the position is then the length). */
  hex4(): number {
    return this.cached("hex4", [], [I32], (idx) => {
      const c = new Code();
      const V = 0;
      const I = 1;
      const D = 2;
      c.i32Const(0);
      c.localSet(V);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.i32Const(4);
      c.i32GeU();
      c.brIf(1);
      // Out of input counts as a bad digit at the length.
      c.globalGet(this.pos());
      c.localGet(I);
      c.i32Add();
      this.pushLen(c);
      c.i32GeU();
      c.ifVoid();
      this.emitThrowAtLit(c, "Bad Unicode escape", (x) => this.pushLen(x));
      c.i32Const(0);
      c.return_();
      c.end();
      this.pushAt(c, (x) => {
        x.globalGet(this.pos());
        x.localGet(I);
        x.i32Add();
      });
      c.localSet(D);
      // '0'-'9' | 'a'-'f' | 'A'-'F', else the positioned failure.
      c.localGet(D);
      c.i32Const(0x30);
      c.i32Sub();
      c.localTee(D);
      c.i32Const(9);
      c.i32LeU();
      c.ifVoid();
      c.localGet(V);
      c.i32Const(16);
      c.i32Mul();
      c.localGet(D);
      c.i32Add();
      c.localSet(V);
      c.else_();
      c.localGet(D);
      c.i32Const(0x61 - 0x30);
      c.i32Sub();
      c.localTee(D);
      c.i32Const(5);
      c.i32LeU();
      c.ifVoid();
      c.localGet(V);
      c.i32Const(16);
      c.i32Mul();
      c.localGet(D);
      c.i32Const(10);
      c.i32Add();
      c.i32Add();
      c.localSet(V);
      c.else_();
      c.localGet(D);
      c.i32Const(0x41 - 0x61);
      c.i32Sub();
      c.localTee(D);
      c.i32Const(5);
      c.i32LeU();
      c.ifVoid();
      c.localGet(V);
      c.i32Const(16);
      c.i32Mul();
      c.localGet(D);
      c.i32Const(10);
      c.i32Add();
      c.i32Add();
      c.localSet(V);
      c.else_();
      this.emitThrowAtLit(c, "Bad Unicode escape", (x) => {
        x.globalGet(this.pos());
        x.localGet(I);
        x.i32Add();
      });
      c.i32Const(0);
      c.return_();
      c.end();
      c.end();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      this.bump(c, 4);
      c.localGet(V);
      this.mb.setBody(idx, [I32, I32, I32], c.bytes());
    });
  },

  /** `%w.json.string()` → the string literal at `pos` (which is its
   * opening quote). Escapes append CODE UNITS verbatim — a `😀`
   * pair combines for free and a lone `\uD800` survives, which is Node's
   * answer and S002's stance (C substitutes U+FFFD here; not inherited).
   *
   * SCAN FIRST (board #317). A pre-pass finds the token's extent: it stops
   * at the first quote not consumed by an escape pair, or at the first
   * control character, or at the end of input, and notes whether it saw a
   * backslash. A token with neither escapes nor control characters that
   * the scan saw close is the common case, and it is ONE exact span copy.
   * Anything else runs the decoding loop below over a buffer sized at the
   * scanned extent — never at the remaining input, which made every
   * string token allocate (and zero) the rest of the document: quadratic
   * in document size (b4: ~1M tokens averaging 320 KB of scratch each).
   *
   * The extent bounds the decoded length: the decoder pairs a backslash
   * with the unit after it exactly as the scan does (a `\u`'s four digits
   * are scanned as plain units, and any digit that is a quote, backslash
   * or control unit makes hex4 throw at or before it), every escape
   * shrinks, and no output unit comes from fewer than one input unit — so
   * the decoder stops, or throws, having written at most extent units.
   * Every error therefore comes from the decoder, at the position and
   * with the text it always had. */
  jstring(): number {
    return this.cached("string", [], [this.deps.strRef()], (idx) => {
      const strRef = this.deps.strRef();
      const c = new Code();
      const OUT = 0;
      const N = 1;
      const U = 2;
      const R = 3;
      const J = 4;
      const SLOW = 5;
      this.bump(c, 1); // the opening quote
      // The scan: J walks from pos; SLOW records a backslash or a control
      // unit (which stops the scan — the decoder throws there).
      c.globalGet(this.pos());
      c.localSet(J);
      c.i32Const(0);
      c.localSet(SLOW);
      c.block();
      c.loop();
      c.localGet(J);
      this.pushLen(c);
      c.i32GeU();
      c.brIf(1);
      this.pushAt(c, (x) => x.localGet(J));
      c.localTee(U);
      c.i32Const(0x22); // '"'
      c.i32Eq();
      c.brIf(1);
      c.localGet(U);
      c.i32Const(0x20);
      c.i32LtU();
      c.ifVoid();
      c.i32Const(1);
      c.localSet(SLOW);
      c.br(2);
      c.end();
      c.localGet(U);
      c.i32Const(0x5c); // '\\' — it and the unit after it are one pair
      c.i32Eq();
      c.ifVoid();
      c.i32Const(1);
      c.localSet(SLOW);
      c.localGet(J);
      c.i32Const(1);
      c.i32Add();
      c.localSet(J);
      c.end();
      c.localGet(J);
      c.i32Const(1);
      c.i32Add();
      c.localSet(J);
      c.br(0);
      c.end();
      c.end();
      // A pair at the very end can carry J one past the length.
      c.localGet(J);
      this.pushLen(c);
      c.i32GtU();
      c.ifVoid();
      this.pushLen(c);
      c.localSet(J);
      c.end();
      // The fast path: no escapes, no control units, and closed (the scan
      // only stops short of the end at a quote when SLOW is clear).
      c.localGet(SLOW);
      c.i32Eqz();
      c.localGet(J);
      this.pushLen(c);
      c.i32LtU();
      c.i32And();
      c.ifVoid();
      this.emitSlice(
        c,
        R,
        (x) => x.globalGet(this.pos()),
        (x) => {
          x.localGet(J);
          x.globalGet(this.pos());
          x.i32Sub();
        },
      );
      c.localGet(J);
      c.i32Const(1);
      c.i32Add();
      c.globalSet(this.pos());
      c.return_();
      c.end();
      c.localGet(J);
      c.globalGet(this.pos());
      c.i32Sub();
      c.arrayNewDefault(this.deps.strType());
      c.localSet(OUT);
      c.i32Const(0);
      c.localSet(N);
      c.block();
      c.loop();
      this.pushHasMore(c);
      c.i32Eqz();
      c.ifVoid();
      // V8 reports the END of input, not the opening quote (C reports the
      // quote — one of the four systematic text differences).
      this.emitThrowAtLit(c, "Unterminated string", (x) => this.pushLen(x));
      c.refNull(this.deps.strType());
      c.return_();
      c.end();
      this.pushCur(c);
      c.localSet(U);
      c.localGet(U);
      c.i32Const(0x22); // '"'
      c.i32Eq();
      c.ifVoid();
      this.bump(c, 1);
      c.localGet(N);
      c.arrayNewDefault(this.deps.strType());
      c.localSet(R);
      c.localGet(R);
      c.i32Const(0);
      c.localGet(OUT);
      c.i32Const(0);
      c.localGet(N);
      c.arrayCopy(this.deps.strType(), this.deps.strType());
      c.localGet(R);
      c.return_();
      c.end();
      c.localGet(U);
      c.i32Const(0x20);
      c.i32LtU();
      c.ifVoid();
      this.emitThrowAtLit(c, "Bad control character in string literal", (x) =>
        x.globalGet(this.pos()),
      );
      c.refNull(this.deps.strType());
      c.return_();
      c.end();
      c.localGet(U);
      c.i32Const(0x5c); // '\\'
      c.i32Ne();
      c.ifVoid();
      this.emitAppend(c, OUT, N, (x) => x.localGet(U));
      this.bump(c, 1);
      c.br(1); // continue: if(0), loop(1), block(2)
      c.end();
      this.bump(c, 1); // the backslash
      this.pushHasMore(c);
      c.i32Eqz();
      c.ifVoid();
      c.call(this.throwEnd());
      c.refNull(this.deps.strType());
      c.return_();
      c.end();
      this.pushCur(c);
      c.localSet(U);
      const simple: [number, number][] = [
        [0x22, 0x22],
        [0x5c, 0x5c],
        [0x2f, 0x2f],
        [0x62, 0x08],
        [0x66, 0x0c],
        [0x6e, 0x0a],
        [0x72, 0x0d],
        [0x74, 0x09],
      ];
      for (const [esc, out] of simple) {
        c.localGet(U);
        c.i32Const(esc);
        c.i32Eq();
        c.ifVoid();
        this.emitAppend(c, OUT, N, (x) => x.i32Const(out));
        this.bump(c, 1);
        c.br(1);
        c.end();
      }
      c.localGet(U);
      c.i32Const(0x75); // 'u'
      c.i32Eq();
      c.ifVoid();
      this.bump(c, 1);
      c.call(this.hex4());
      c.localSet(U);
      this.emitPendingStr(c);
      this.emitAppend(c, OUT, N, (x) => x.localGet(U));
      c.br(1);
      c.end();
      this.emitThrowAtLit(c, "Bad escaped character", (x) => x.globalGet(this.pos()));
      c.refNull(this.deps.strType());
      c.return_();
      c.end();
      c.end();
      c.refNull(this.deps.strType());
      this.mb.setBody(idx, [strRef, I32, I32, strRef, I32, I32], c.bytes());
    });
  },

  /** out[n++] = unit. */
  emitAppend(c: Code, out: number, n: number, pushUnit: (c: Code) => void): void {
    c.localGet(out);
    c.localGet(n);
    pushUnit(c);
    c.arraySet(this.deps.strType());
    c.localGet(n);
    c.i32Const(1);
    c.i32Add();
    c.localSet(n);
  },

  /** The string-returning pending bail. */
  emitPendingStr(c: Code): void {
    c.globalGet(this.deps.excKind());
    c.ifVoid();
    c.refNull(this.deps.strType());
    c.return_();
    c.end();
  },
} satisfies ThisType<JsonBuilder> & PartMethods;

declare module "../json.js" {
  interface JsonBuilder {
    ws: (typeof jbStringPart)["ws"];
    hex4: (typeof jbStringPart)["hex4"];
    jstring: (typeof jbStringPart)["jstring"];
    emitAppend: (typeof jbStringPart)["emitAppend"];
    emitPendingStr: (typeof jbStringPart)["emitPendingStr"];
  }
}
