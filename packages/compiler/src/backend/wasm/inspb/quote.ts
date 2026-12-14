/* InspectBuilder part: the quoting ladder (Node's strEscape): the quote
 * choice, the escapes of C0 controls and lone surrogates, and
 * quoteInto, which appends into its caller's region.
 *
 * Installed on InspectBuilder.prototype by installPart (inspect.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import type { InspectBuilder } from "../inspect.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const inspQuotePart = {
  /* ── the quoting ladder (strEscape) ─────────────────────────────────── */

  /** `%w.insp.contains(s, from, to, unit)` → i32. */
  contains(): number {
    return this.cached("contains", [this.deps.strRef(), I32, I32, I32], [I32], (idx) => {
      const c = new Code();
      const S = 0;
      const FROM = 1;
      const TO = 2;
      const U = 3;
      const I = 4;
      c.localGet(FROM);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(TO);
      c.i32GeS();
      c.brIf(1);
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(this.deps.strType());
      c.localGet(U);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.i32Const(0);
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },

  /** `%w.insp.hasDollarBrace(s, from, to)` → i32 — a literal `${`, the one
   * thing that disqualifies backtick quoting. */
  hasDollarBrace(): number {
    return this.cached("hasDollarBrace", [this.deps.strRef(), I32, I32], [I32], (idx) => {
      const strT = this.deps.strType();
      const c = new Code();
      const S = 0;
      const FROM = 1;
      const TO = 2;
      const I = 3;
      const A = 4;
      const B = 5;
      c.localGet(FROM);
      c.localSet(I);
      c.block();
      c.loop();
      // `i + 1 < to` is the guard, so BOTH reads below are in bounds; the
      // units go into locals before the compare rather than relying on an
      // i32.and to skip one (increment-14's rule).
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localGet(TO);
      c.i32GeS();
      c.brIf(1);
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(strT);
      c.localSet(A);
      c.localGet(S);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.arrayGetU(strT);
      c.localSet(B);
      c.localGet(A);
      c.i32Const(0x24); // '$'
      c.i32Eq();
      c.localGet(B);
      c.i32Const(0x7b); // '{'
      c.i32Eq();
      c.i32And();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.i32Const(0);
      this.mb.setBody(idx, [I32, I32, I32], c.bytes());
    });
  },

  /** `%w.insp.pickQuote(s, from, to)` → the quote UNIT. Node's ladder:
   * single quotes; double when the text has a `'` but no `"`; backtick
   * when it has both but no backtick and no `${`; single otherwise (with
   * the `'`s escaped). C returns 39/-1/-2 sentinels and maps them — the
   * unit itself carries the same information. */
  pickQuote(): number {
    return this.cached("pickQuote", [this.deps.strRef(), I32, I32], [I32], (idx) => {
      const c = new Code();
      const S = 0;
      const FROM = 1;
      const TO = 2;
      const has = (unit: number): void => {
        c.localGet(S);
        c.localGet(FROM);
        c.localGet(TO);
        c.i32Const(unit);
        c.call(this.contains());
      };
      has(0x27);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0x27);
      c.return_();
      c.end();
      has(0x22);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0x22);
      c.return_();
      c.end();
      // Nested ifs, not an i32.and: the second scan is pure work the
      // short-circuit would skip.
      has(0x60);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(S);
      c.localGet(FROM);
      c.localGet(TO);
      c.call(this.hasDollarBrace());
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0x60);
      c.return_();
      c.end();
      c.end();
      c.i32Const(0x27);
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** `%w.insp.putHex(v, digits, upper)` — `digits` hex digits of `v`, most
   * significant first. Node's two cases: `\xNN` goes through
   * `toUpperCase()` and `\udNNN` through a bare `toString(16)`, so the
   * case flag is the whole difference. */
  putHex(): number {
    return this.cached("putHex", [I32, I32, I32], [], (idx) => {
      const c = new Code();
      const V = 0;
      const DIGITS = 1;
      const UPPER = 2;
      const SH = 3;
      const D = 4;
      c.localGet(DIGITS);
      c.i32Const(1);
      c.i32Sub();
      c.i32Const(2);
      c.i32Shl();
      c.localSet(SH);
      c.block();
      c.loop();
      c.localGet(SH);
      c.i32Const(0);
      c.i32LtS();
      c.brIf(1);
      c.localGet(V);
      c.localGet(SH);
      c.i32ShrU();
      c.i32Const(0xf);
      c.i32And();
      c.localSet(D);
      c.localGet(D);
      c.i32Const(10);
      c.i32LtS();
      c.ifVoid();
      c.i32Const(0x30);
      c.localGet(D);
      c.i32Add();
      c.call(this.ibPutc());
      c.else_();
      // 0x37 + 10 = 'A', 0x57 + 10 = 'a'.
      c.localGet(UPPER);
      c.ifResult(I32);
      c.i32Const(0x37);
      c.else_();
      c.i32Const(0x57);
      c.end();
      c.localGet(D);
      c.i32Add();
      c.call(this.ibPutc());
      c.end();
      c.localGet(SH);
      c.i32Const(4);
      c.i32Sub();
      c.localSet(SH);
      c.br(0);
      c.end();
      c.end();
      this.mb.setBody(idx, [I32, I32], c.bytes());
    });
  },

  /** `%w.insp.putC0(unit)` — inspect.js's `meta` table for 0x00-0x1f: the
   * five named escapes, `\xNN` (uppercase) for the rest. */
  putC0(): number {
    return this.cached("putC0", [I32], [], (idx) => {
      const c = new Code();
      const U = 0;
      const named: [number, string][] = [
        [0x08, "\\b"],
        [0x09, "\\t"],
        [0x0a, "\\n"],
        [0x0c, "\\f"],
        [0x0d, "\\r"],
      ];
      for (const [unit, text] of named) {
        c.localGet(U);
        c.i32Const(unit);
        c.i32Eq();
        c.ifVoid();
        this.deps.lit(c, text);
        c.call(this.ibPuts());
        c.return_();
        c.end();
      }
      this.deps.lit(c, "\\x");
      c.call(this.ibPuts());
      c.localGet(U);
      c.i32Const(2);
      c.i32Const(1);
      c.call(this.putHex());
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** `%w.insp.escapeInto(s, from, to, quote)` — strEscape's body between
   * the quotes, appended to the open region: backslash doubled, C0 through
   * the meta table, DEL and C1 as `\xNN` (uppercase), UNPAIRED surrogates
   * as `\udNNN` (lowercase), and the single quote escaped only when
   * quoting with one. A paired surrogate is copied as its two units. */
  escapeInto(): number {
    return this.cached("escapeInto", [this.deps.strRef(), I32, I32, I32], [], (idx) => {
      const strT = this.deps.strType();
      const c = new Code();
      const S = 0;
      const FROM = 1;
      const TO = 2;
      const Q = 3;
      const I = 4;
      const U = 5;
      const U2 = 6;
      c.localGet(FROM);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(TO);
      c.i32GeS();
      c.brIf(1);
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(strT);
      c.localSet(U);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.localGet(U);
      c.i32Const(0x20);
      c.i32LtS();
      c.ifVoid();
      c.localGet(U);
      c.call(this.putC0());
      c.else_();
      c.localGet(U);
      c.i32Const(0x27);
      c.i32Eq();
      c.localGet(Q);
      c.i32Const(0x27);
      c.i32Eq();
      c.i32And();
      c.ifVoid();
      this.deps.lit(c, "\\'");
      c.call(this.ibPuts());
      c.else_();
      c.localGet(U);
      c.i32Const(0x5c);
      c.i32Eq();
      c.ifVoid();
      this.deps.lit(c, "\\\\");
      c.call(this.ibPuts());
      c.else_();
      c.localGet(U);
      c.i32Const(0x7f);
      c.i32GeS();
      c.localGet(U);
      c.i32Const(0x9f);
      c.i32LeS();
      c.i32And();
      c.ifVoid();
      this.deps.lit(c, "\\x");
      c.call(this.ibPuts());
      c.localGet(U);
      c.i32Const(2);
      c.i32Const(1);
      c.call(this.putHex());
      c.else_();
      c.localGet(U);
      c.i32Const(0xd800);
      c.i32GeS();
      c.localGet(U);
      c.i32Const(0xdfff);
      c.i32LeS();
      c.i32And();
      c.ifVoid();
      // A surrogate. Paired with a following low half INSIDE the range?
      // Then it is an ordinary astral character and both units pass
      // through. The bounds test guards the read, which sits in the body.
      c.i32Const(0);
      c.localSet(U2);
      c.localGet(U);
      c.i32Const(0xdbff);
      c.i32LeS();
      c.localGet(I);
      c.localGet(TO);
      c.i32LtS();
      c.i32And();
      c.ifVoid();
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(strT);
      c.localSet(U2);
      c.localGet(U2);
      c.i32Const(0xdc00);
      c.i32GeS();
      c.localGet(U2);
      c.i32Const(0xdfff);
      c.i32LeS();
      c.i32And();
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.localSet(U2);
      c.end();
      c.end();
      c.localGet(U2);
      c.ifVoid();
      c.localGet(U);
      c.call(this.ibPutc());
      c.localGet(U2);
      c.call(this.ibPutc());
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.else_();
      this.deps.lit(c, "\\u");
      c.call(this.ibPuts());
      c.localGet(U);
      c.i32Const(4);
      c.i32Const(0);
      c.call(this.putHex());
      c.end();
      c.else_();
      c.localGet(U);
      c.call(this.ibPutc());
      c.end();
      c.end();
      c.end();
      c.end();
      c.end();
      c.br(0);
      c.end();
      c.end();
      this.mb.setBody(idx, [I32, I32, I32], c.bytes());
    });
  },

  /** `%w.insp.quoteInto(s, from, to)` — the picked quote, the escaped
   * body, the quote again, appended to the open region (C's
   * `insp_quote_into`, which the layout engine also calls directly). */
  quoteInto(): number {
    return this.cached("quoteInto", [this.deps.strRef(), I32, I32], [], (idx) => {
      const c = new Code();
      const S = 0;
      const FROM = 1;
      const TO = 2;
      const Q = 3;
      c.localGet(S);
      c.localGet(FROM);
      c.localGet(TO);
      c.call(this.pickQuote());
      c.localSet(Q);
      c.localGet(Q);
      c.call(this.ibPutc());
      c.localGet(S);
      c.localGet(FROM);
      c.localGet(TO);
      c.localGet(Q);
      c.call(this.escapeInto());
      c.localGet(Q);
      c.call(this.ibPutc());
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },
} satisfies ThisType<InspectBuilder> & PartMethods;

declare module "../inspect.js" {
  interface InspectBuilder {
    contains: (typeof inspQuotePart)["contains"];
    hasDollarBrace: (typeof inspQuotePart)["hasDollarBrace"];
    pickQuote: (typeof inspQuotePart)["pickQuote"];
    putHex: (typeof inspQuotePart)["putHex"];
    putC0: (typeof inspQuotePart)["putC0"];
    escapeInto: (typeof inspQuotePart)["escapeInto"];
    quoteInto: (typeof inspQuotePart)["quoteInto"];
  }
}
