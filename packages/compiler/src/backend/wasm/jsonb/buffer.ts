/* JsonBuilder part: JSON.stringify's output buffer: its globals, begin,
 * growth, the unit, string, number and escaped-string writes, finish,
 * and a compile-time string quoted at run time (quoteStr).
 *
 * Installed on JsonBuilder.prototype by installPart (json.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import type { JsonBuilder } from "../json.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const jbBufferPart = {
  jbBuf(): number {
    this.jbBufG ??= this.mb.addGlobal(this.deps.strRef(), true, (w) => {
      w.u8(0xd0);
      w.sleb(this.deps.strType());
    });
    return this.jbBufG;
  },

  jbLen(): number {
    this.jbLenG ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
    return this.jbLenG;
  },

  /** `%w.json.jbBegin()` — the serializer prologue: an empty buffer. The
   * grown array stays for reuse. Every stringify SITE calls this rather
   * than trusting the previous finish, because a walk that unwinds
   * mid-way (the circular-structure throw, once cycle-capable roots
   * land) never reaches its finish. */
  jbBegin(): number {
    return this.cached("jbBegin", [], [], (idx) => {
      const c = new Code();
      c.i32Const(0);
      c.globalSet(this.jbLen());
      c.i32Const(0);
      c.globalSet(this.seenLen());
      c.i32Const(0);
      c.globalSet(this.jbDepth());
      c.i32Const(0);
      c.globalSet(this.circHit());
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** `%w.json.jbEnsure(need)` — room for `need` more units, growing by
   * doubling from a 64-unit floor. */
  jbEnsure(): number {
    return this.cached("jbEnsure", [I32], [], (idx) => {
      const strT = this.deps.strType();
      const c = new Code();
      const NEED = 0;
      const WANT = 1;
      const CAP = 2;
      const NB = 3;
      // First fill: max(64, need) — the floor is C's initial hint.
      c.globalGet(this.jbBuf());
      c.refIsNull();
      c.ifVoid();
      c.i32Const(64);
      c.localGet(NEED);
      c.i32LtU();
      c.ifResult(I32);
      c.localGet(NEED);
      c.else_();
      c.i32Const(64);
      c.end();
      c.arrayNewDefault(strT);
      c.globalSet(this.jbBuf());
      c.return_();
      c.end();
      c.globalGet(this.jbLen());
      c.localGet(NEED);
      c.i32Add();
      c.localSet(WANT);
      c.localGet(WANT);
      c.globalGet(this.jbBuf());
      c.arrayLen();
      c.i32LeU();
      c.ifVoid();
      c.return_();
      c.end();
      c.globalGet(this.jbBuf());
      c.arrayLen();
      c.localSet(CAP);
      c.block();
      c.loop();
      c.localGet(CAP);
      c.i32Const(1);
      c.i32Shl();
      c.localSet(CAP);
      c.localGet(CAP);
      c.localGet(WANT);
      c.i32GeU();
      c.brIf(1);
      c.br(0);
      c.end();
      c.end();
      c.localGet(CAP);
      c.arrayNewDefault(strT);
      c.localSet(NB);
      c.localGet(NB);
      c.i32Const(0);
      c.globalGet(this.jbBuf());
      c.i32Const(0);
      c.globalGet(this.jbLen());
      c.arrayCopy(strT, strT);
      c.localGet(NB);
      c.globalSet(this.jbBuf());
      this.mb.setBody(idx, [I32, I32, this.deps.strRef()], c.bytes());
    });
  },

  /** `%w.json.jbPutc(unit)` — one code unit. */
  jbPutc(): number {
    return this.cached("jbPutc", [I32], [], (idx) => {
      const c = new Code();
      c.i32Const(1);
      c.call(this.jbEnsure());
      c.globalGet(this.jbBuf());
      c.globalGet(this.jbLen());
      c.localGet(0);
      c.arraySet(this.deps.strType());
      c.globalGet(this.jbLen());
      c.i32Const(1);
      c.i32Add();
      c.globalSet(this.jbLen());
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** `%w.json.jbPuts(s)` — a whole string, VERBATIM (no escaping): the
   * literal syntax the serializers emit around their values, and the
   * digits `jbPutF64` produces. */
  jbPuts(): number {
    return this.cached("jbPuts", [this.deps.strRef()], [], (idx) => {
      const strT = this.deps.strType();
      const c = new Code();
      const N = 1;
      c.localGet(0);
      c.arrayLen();
      c.localSet(N);
      // array.copy null-traps on either side whatever the length, and an
      // empty literal would otherwise force a first allocation.
      c.localGet(N);
      c.i32Eqz();
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(N);
      c.call(this.jbEnsure());
      c.globalGet(this.jbBuf());
      c.globalGet(this.jbLen());
      c.localGet(0);
      c.i32Const(0);
      c.localGet(N);
      c.arrayCopy(strT, strT);
      c.globalGet(this.jbLen());
      c.localGet(N);
      c.i32Add();
      c.globalSet(this.jbLen());
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },

  /** `%w.json.jbPutF64(v)` — JSON's number rule: non-finite serializes as
   * `null` (JSON has no NaN or Infinity), zero as `0` (which is where -0
   * loses its sign, exactly like Node), everything else as the shortest
   * round-trip digits `String(v)` would give. */
  jbPutF64(): number {
    return this.cached("jbPutF64", [F64], [], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.localGet(0);
      c.f64Ne(); // NaN
      c.localGet(0);
      c.f64Const(Infinity);
      c.f64Eq();
      c.i32Or();
      c.localGet(0);
      c.f64Const(-Infinity);
      c.f64Eq();
      c.i32Or();
      c.ifVoid();
      this.deps.lit(c, "null");
      c.call(this.jbPuts());
      c.return_();
      c.end();
      c.localGet(0);
      c.f64Const(0);
      c.f64Eq();
      c.ifVoid();
      c.i32Const(0x30);
      c.call(this.jbPutc());
      c.return_();
      c.end();
      c.localGet(0);
      c.call(this.deps.f64ToStr());
      c.call(this.jbPuts());
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** `%w.json.jbHex4(unit)` — `\uXXXX`, four LOWERCASE hex digits, which
   * is the case V8 emits (verified against Node 24.18, not assumed). */
  jbHex4(): number {
    return this.cached("jbHex4", [I32], [], (idx) => {
      const c = new Code();
      const D = 1;
      c.i32Const(0x5c);
      c.call(this.jbPutc());
      c.i32Const(0x75);
      c.call(this.jbPutc());
      for (const shift of [12, 8, 4, 0]) {
        c.localGet(0);
        if (shift !== 0) {
          c.i32Const(shift);
          c.i32ShrU();
        }
        c.i32Const(0xf);
        c.i32And();
        c.localSet(D);
        c.localGet(D);
        c.i32Const(10);
        c.i32LtU();
        c.ifResult(I32);
        c.localGet(D);
        c.i32Const(0x30); // '0'
        c.i32Add();
        c.else_();
        c.localGet(D);
        c.i32Const(0x57); // 10 + 0x57 == 'a'
        c.i32Add();
        c.end();
        c.call(this.jbPutc());
      }
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },

  /** `%w.json.jbPutStr(s)` — a quoted, escaped JSON string.
   *
   * THIS IS NODE'S WELL-FORMED JSON.stringify (ES2019), NOT THE C
   * RUNTIME'S RULE, and the difference is the same one S002 draws for the
   * parse side. C walks UTF-8 BYTES whose storage already substituted
   * U+FFFD for anything unpaired, so it never has a surrogate to decide
   * about; this tier stores real UTF-16 units, so a lone surrogate
   * reaches here intact and must escape — `JSON.stringify("\ud800")` is
   * `"\ud800"` in Node, and the result is well-formed UTF-8 wherever it
   * is written. A surrogate PAIR passes through as its two units, since
   * together they encode a real character.
   *
   * Per unit: `"` and `\` take their two-character escape; \b \f \n \r \t
   * take theirs; anything else below 0x20 takes `\u00xx`; an UNPAIRED
   * surrogate half takes `\uXXXX`; everything else — DEL and every
   * non-ASCII character included — passes verbatim. */
  jbPutStr(): number {
    return this.cached("jbPutStr", [this.deps.strRef()], [], (idx) => {
      const strT = this.deps.strType();
      const c = new Code();
      const N = 1;
      const I = 2;
      const U = 3;
      const V = 4;
      const P = 5;
      c.i32Const(0x22);
      c.call(this.jbPutc());
      c.localGet(0);
      c.arrayLen();
      c.localSet(N);
      c.i32Const(0);
      c.localSet(I);
      c.block(); // OUTER
      c.loop(); // LOOP
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      c.localGet(0);
      c.localGet(I);
      c.arrayGetU(strT);
      c.localSet(U);
      c.block(); // UNIT — every arm leaves through this block's end
      // '"' and '\': a backslash, then the unit itself.
      c.localGet(U);
      c.i32Const(0x22);
      c.i32Eq();
      c.localGet(U);
      c.i32Const(0x5c);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      c.i32Const(0x5c);
      c.call(this.jbPutc());
      c.localGet(U);
      c.call(this.jbPutc());
      c.br(1);
      c.end();
      // Control characters: five have a named escape, the rest go hex.
      c.localGet(U);
      c.i32Const(0x20);
      c.i32LtU();
      c.ifVoid();
      for (const [ctrl, letter] of [
        [0x08, 0x62], // \b
        [0x0c, 0x66], // \f
        [0x0a, 0x6e], // \n
        [0x0d, 0x72], // \r
        [0x09, 0x74], // \t
      ]) {
        c.localGet(U);
        c.i32Const(ctrl!);
        c.i32Eq();
        c.ifVoid();
        c.i32Const(0x5c);
        c.call(this.jbPutc());
        c.i32Const(letter!);
        c.call(this.jbPutc());
        c.br(2);
        c.end();
      }
      c.localGet(U);
      c.call(this.jbHex4());
      c.br(1);
      c.end();
      // A surrogate half (0xD800-0xDFFF): verbatim only if it is half of
      // a PAIR. A high half pairs with the unit after it, a low half with
      // the unit before it — and because a high half consumes exactly the
      // low that follows it, "the previous unit is a high half" is an
      // exact test for the low side, not an approximation.
      c.localGet(U);
      c.i32Const(0xf800);
      c.i32And();
      c.i32Const(0xd800);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(0);
      c.localSet(P);
      c.localGet(U);
      c.i32Const(0x0400);
      c.i32And();
      c.i32Eqz(); // high half
      c.ifVoid();
      // The bounds test and the peek CANNOT be one i32.and: wasm
      // evaluates both operands, and the peek reads the array — at the
      // last unit that is an out-of-bounds trap. Hence the if-chain.
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localGet(N);
      c.i32LtU();
      c.ifVoid();
      c.localGet(0);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.arrayGetU(strT);
      c.localSet(V);
      c.localGet(V);
      c.i32Const(0xfc00);
      c.i32And();
      c.i32Const(0xdc00);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(1);
      c.localSet(P);
      c.end();
      c.end();
      c.else_();
      // Low half: the same if-chain backwards (index 0 has no previous).
      c.localGet(I);
      c.i32Const(0);
      c.i32GtU();
      c.ifVoid();
      c.localGet(0);
      c.localGet(I);
      c.i32Const(1);
      c.i32Sub();
      c.arrayGetU(strT);
      c.localSet(V);
      c.localGet(V);
      c.i32Const(0xfc00);
      c.i32And();
      c.i32Const(0xd800);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(1);
      c.localSet(P);
      c.end();
      c.end();
      c.end();
      c.localGet(P);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(U);
      c.call(this.jbHex4());
      c.br(2);
      c.end();
      c.end();
      c.localGet(U);
      c.call(this.jbPutc());
      c.end(); // UNIT
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end(); // LOOP
      c.end(); // OUTER
      c.i32Const(0x22);
      c.call(this.jbPutc());
      this.mb.setBody(idx, [I32, I32, I32, I32, I32], c.bytes());
    });
  },

  /** `%w.json.jbFinish()` → the buffered text as a fresh string, with the
   * buffer emptied for the next document. */
  jbFinish(): number {
    return this.cached("jbFinish", [], [this.deps.strRef()], (idx) => {
      const strT = this.deps.strType();
      const c = new Code();
      const L = 0;
      const R = 1;
      c.globalGet(this.jbLen());
      c.localSet(L);
      c.localGet(L);
      c.arrayNewDefault(strT);
      c.localSet(R);
      // array.copy traps on a null side regardless of length, and an
      // untouched buffer IS null — so the empty document skips the copy.
      c.localGet(L);
      c.ifVoid();
      c.localGet(R);
      c.i32Const(0);
      c.globalGet(this.jbBuf());
      c.i32Const(0);
      c.localGet(L);
      c.arrayCopy(strT, strT);
      c.end();
      c.i32Const(0);
      c.globalSet(this.jbLen());
      // The hint bound: keep an ordinary buffer for the next document,
      // drop one that a giant document grew (the null test and the length
      // read are an if-chain for the usual reason — array.len null-traps).
      c.globalGet(this.jbBuf());
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.globalGet(this.jbBuf());
      c.arrayLen();
      c.i32Const(1 << 16);
      c.i32GtU();
      c.ifVoid();
      c.refNull(strT);
      c.globalSet(this.jbBuf());
      c.end();
      c.end();
      c.localGet(R);
      this.mb.setBody(idx, [I32, this.deps.strRef()], c.bytes());
    });
  },

  /** `%w.json.quoteStr(s)` → `s` rendered as a JSON string LITERAL —
   * `JSON.stringify(s)` for a value ALREADY a plain string, which is
   * exactly `jbPutStr`'s own escaping bracketed by a throwaway buffer
   * session rather than a second escaper. `determineSpecificType`'s
   * truncated-string fallback (board #26) is the only caller: none of
   * `error.argTypeThrow`'s three call sites (stream-arg validation,
   * EventEmitter target validation, net.createServer's option bag) runs
   * from inside an in-progress `JSON.stringify` walk, so this throwaway
   * session never collides with `stringifyDyn`'s own use of the SAME
   * globals — but it is NOT reentrant, and a future caller reached from
   * mid-walk would need its own buffer rather than this one. */
  quoteStr(): number {
    return this.cached("quoteStr", [this.deps.strRef()], [this.deps.strRef()], (idx) => {
      const c = new Code();
      c.call(this.jbBegin());
      c.localGet(0);
      c.call(this.jbPutStr());
      c.call(this.jbFinish());
      this.mb.setBody(idx, [], c.bytes());
    });
  },
} satisfies ThisType<JsonBuilder> & PartMethods;

declare module "../json.js" {
  interface JsonBuilder {
    jbBuf: (typeof jbBufferPart)["jbBuf"];
    jbLen: (typeof jbBufferPart)["jbLen"];
    jbBegin: (typeof jbBufferPart)["jbBegin"];
    jbEnsure: (typeof jbBufferPart)["jbEnsure"];
    jbPutc: (typeof jbBufferPart)["jbPutc"];
    jbPuts: (typeof jbBufferPart)["jbPuts"];
    jbPutF64: (typeof jbBufferPart)["jbPutF64"];
    jbHex4: (typeof jbBufferPart)["jbHex4"];
    jbPutStr: (typeof jbBufferPart)["jbPutStr"];
    jbFinish: (typeof jbBufferPart)["jbFinish"];
    quoteStr: (typeof jbBufferPart)["quoteStr"];
  }
}
