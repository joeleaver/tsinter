/* InspectBuilder part: the two leaf renderings that need no layout:
 * formatPrimitive's string arm (`insp.str`) and formatProperty's key
 * arm (`insp.key`).
 *
 * Installed on InspectBuilder.prototype by installPart (inspect.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { MAX_STRING_LENGTH, MIN_LINE_LENGTH, BREAK_LENGTH } from "./consts.js";
import type { InspectBuilder } from "../inspect.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const inspLeavesPart = {
  /* ── the leaf renderings ────────────────────────────────────────────── */

  /** `%w.insp.str(s)` → str — formatPrimitive's string arm under the
   * default options: the 10000-unit cap with its `... N more character(s)`
   * trailer, then the per-line ` +` continuation when the (truncated) text
   * is longer than 16 units AND longer than breakLength - indentation - 4,
   * split AFTER each newline with every chunk quoted on its own. */
  str(): number {
    return this.cached("str", [this.deps.strRef()], [this.deps.strRef()], (idx) => {
      const strT = this.deps.strType();
      const c = new Code();
      const S = 0;
      const MARK = 1;
      const N = 2;
      const REM = 3;
      const I = 4;
      const CS = 5; // chunk start
      const FIRST = 6;
      const END = 7;
      const SPLIT = 8;
      c.globalGet(this.len());
      c.localSet(MARK);
      c.localGet(S);
      c.arrayLen();
      c.localSet(N);
      c.i32Const(0);
      c.localSet(REM);
      // maxStringLength: a PLAIN unit slice. A pair split at the cap keeps
      // its high half, which the ladder below escapes as \udNNN — exactly
      // what `value.slice(0, 10000)` gives Node (measured).
      c.localGet(N);
      c.i32Const(MAX_STRING_LENGTH);
      c.i32GtS();
      c.ifVoid();
      c.localGet(N);
      c.i32Const(MAX_STRING_LENGTH);
      c.i32Sub();
      c.localSet(REM);
      c.i32Const(MAX_STRING_LENGTH);
      c.localSet(N);
      c.end();
      // The split gate, as nested ifs so neither scan runs needlessly.
      // The bound is SIGNED (see the header): Node computes it in JS
      // numbers, where indentation past 76 makes it negative.
      c.i32Const(0);
      c.localSet(SPLIT);
      c.localGet(N);
      c.i32Const(MIN_LINE_LENGTH);
      c.i32GtS();
      c.ifVoid();
      c.localGet(N);
      c.i32Const(BREAK_LENGTH - 4);
      c.globalGet(this.indentGlobal());
      c.i32Sub();
      c.i32GtS();
      c.ifVoid();
      c.localGet(S);
      c.i32Const(0);
      c.localGet(N);
      c.i32Const(0x0a);
      c.call(this.contains());
      c.localSet(SPLIT);
      c.end();
      c.end();
      c.localGet(SPLIT);
      c.ifVoid();
      c.i32Const(0);
      c.localSet(CS);
      c.i32Const(1);
      c.localSet(FIRST);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GtS();
      c.brIf(1);
      // A chunk ends after each newline, and the tail (if non-empty) at
      // the end. `i == n` must gate the read: n is the TRUNCATED length,
      // so s[n] can be in bounds and still not ours.
      c.i32Const(0);
      c.localSet(END);
      c.localGet(I);
      c.localGet(N);
      c.i32Eq();
      c.ifVoid();
      c.localGet(I);
      c.localGet(CS);
      c.i32GtS();
      c.ifVoid();
      c.localGet(I);
      c.localSet(END);
      c.end();
      c.else_();
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(strT);
      c.i32Const(0x0a);
      c.i32Eq();
      c.ifVoid();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(END);
      c.end();
      c.end();
      c.localGet(END);
      c.ifVoid();
      c.localGet(FIRST);
      c.i32Eqz();
      c.ifVoid();
      this.deps.lit(c, " +\n");
      c.call(this.ibPuts());
      c.globalGet(this.indentGlobal());
      c.i32Const(2);
      c.i32Add();
      c.call(this.ibSpaces());
      c.end();
      c.localGet(S);
      c.localGet(CS);
      c.localGet(END);
      c.call(this.quoteInto());
      c.localGet(END);
      c.localSet(CS);
      c.i32Const(0);
      c.localSet(FIRST);
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.else_();
      c.localGet(S);
      c.i32Const(0);
      c.localGet(N);
      c.call(this.quoteInto());
      c.end();
      // remainingText: `... N more character` + the plural 's'.
      c.localGet(REM);
      c.ifVoid();
      this.deps.lit(c, "... ");
      c.call(this.ibPuts());
      c.localGet(REM);
      c.f64ConvertI32S();
      c.call(this.deps.f64ToStr());
      c.call(this.ibPuts());
      this.deps.lit(c, " more character");
      c.call(this.ibPuts());
      c.localGet(REM);
      c.i32Const(1);
      c.i32GtS();
      c.ifVoid();
      c.i32Const(0x73); // 's'
      c.call(this.ibPutc());
      c.end();
      c.end();
      c.localGet(MARK);
      c.call(this.ibTake());
      this.mb.setBody(idx, [I32, I32, I32, I32, I32, I32, I32, I32], c.bytes());
    });
  },

  /** `%w.insp.key(k)` → str — formatProperty's key arm over a RUNTIME
   * string (the synthesized index-signature record helpers): bare when it
   * matches Node's keyStrRegExp `/^[a-zA-Z_][a-zA-Z_0-9]*$/` — an
   * ASCII-only test, and the empty string is NOT bare — `['__proto__']`
   * for the one exception, the quote ladder otherwise. */
  key(): number {
    return this.cached("key", [this.deps.strRef()], [this.deps.strRef()], (idx) => {
      const strT = this.deps.strType();
      const c = new Code();
      const K = 0;
      const MARK = 1;
      const N = 2;
      const I = 3;
      const BARE = 4;
      const U = 5;
      const HEAD = 6;
      c.globalGet(this.len());
      c.localSet(MARK);
      c.localGet(K);
      c.arrayLen();
      c.localSet(N);
      // '__proto__' renders as a computed key. The nine unit compares are
      // ANDed without short-circuiting, which is safe BECAUSE the length
      // test is the enclosing if — every index is known in bounds.
      c.localGet(N);
      c.i32Const(9);
      c.i32Eq();
      c.ifVoid();
      const proto = "__proto__";
      for (let i = 0; i < proto.length; i++) {
        c.localGet(K);
        c.i32Const(i);
        c.arrayGetU(strT);
        c.i32Const(proto.charCodeAt(i));
        c.i32Eq();
        if (i > 0) c.i32And();
      }
      c.ifVoid();
      this.deps.lit(c, "['__proto__']");
      c.call(this.ibPuts());
      c.localGet(MARK);
      c.call(this.ibTake());
      c.return_();
      c.end();
      c.end();
      c.localGet(N);
      c.i32Const(0);
      c.i32GtS();
      c.localSet(BARE);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(BARE);
      c.i32Eqz();
      c.brIf(1);
      c.localGet(I);
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      c.localGet(K);
      c.localGet(I);
      c.arrayGetU(strT);
      c.localSet(U);
      // head: [a-zA-Z_]; tail adds [0-9].
      c.localGet(U);
      c.i32Const(0x61);
      c.i32GeS();
      c.localGet(U);
      c.i32Const(0x7a);
      c.i32LeS();
      c.i32And();
      c.localGet(U);
      c.i32Const(0x41);
      c.i32GeS();
      c.localGet(U);
      c.i32Const(0x5a);
      c.i32LeS();
      c.i32And();
      c.i32Or();
      c.localGet(U);
      c.i32Const(0x5f);
      c.i32Eq();
      c.i32Or();
      c.localSet(HEAD);
      c.localGet(I);
      c.i32Eqz();
      c.ifResult(I32);
      c.localGet(HEAD);
      c.else_();
      c.localGet(HEAD);
      c.localGet(U);
      c.i32Const(0x30);
      c.i32GeS();
      c.localGet(U);
      c.i32Const(0x39);
      c.i32LeS();
      c.i32And();
      c.i32Or();
      c.end();
      c.localSet(BARE);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(BARE);
      c.ifVoid();
      c.localGet(K);
      c.call(this.ibPuts());
      c.else_();
      c.localGet(K);
      c.i32Const(0);
      c.localGet(N);
      c.call(this.quoteInto());
      c.end();
      c.localGet(MARK);
      c.call(this.ibTake());
      this.mb.setBody(idx, [I32, I32, I32, I32, I32, I32], c.bytes());
    });
  },
} satisfies ThisType<InspectBuilder> & PartMethods;

declare module "../inspect.js" {
  interface InspectBuilder {
    str: (typeof inspLeavesPart)["str"];
    key: (typeof inspLeavesPart)["key"];
  }
}
