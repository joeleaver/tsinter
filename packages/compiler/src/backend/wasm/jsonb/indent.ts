/* JsonBuilder part: JSON.stringify's pretty-print re-indenter (indent).
 *
 * Installed on JsonBuilder.prototype by installPart (json.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import type { JsonBuilder } from "../json.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const jbIndentPart = {
  /* ── JSON.stringify: the pretty-print re-indenter ───────────────────────
   * `JSON.stringify(v, null, space)` as a REWRITE of the compact text —
   * C's sc_ji (emit-walkers.ts jsonIndentHelper) ported unit for unit,
   * which is Node's gap algorithm. Structural '{' / '[' open a newline
   * and one more level of indent unless immediately closed (`{}` and `[]`
   * stay inline, like Node), '}' / ']' close onto their own line at the
   * outer depth, ',' breaks the line, and the key ':' gains one space.
   * String state (with escape skipping) keeps braces, commas and colons
   * that live INSIDE a JSON string untouched.
   *
   * The input is this module's own compact output, so it is well-formed
   * by construction and the state machine needs no error paths. An empty
   * indent never reaches here — the frontend drops the property. */

  /** `%w.json.jbNewline(indent, depth)` — a line break and `depth`
   * copies of the indent unit string. */
  jbNewline(): number {
    return this.cached("jbNewline", [this.deps.strRef(), I32], [], (idx) => {
      const c = new Code();
      const T = 2;
      c.i32Const(0x0a);
      c.call(this.jbPutc());
      c.i32Const(0);
      c.localSet(T);
      c.block();
      c.loop();
      c.localGet(T);
      c.localGet(1);
      c.i32GeU();
      c.brIf(1);
      c.localGet(0);
      c.call(this.jbPuts());
      c.localGet(T);
      c.i32Const(1);
      c.i32Add();
      c.localSet(T);
      c.br(0);
      c.end();
      c.end();
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },

  /** `%w.json.indent(compact, indent)` → the pretty-printed text. */
  indent(): number {
    const strRef = this.deps.strRef();
    return this.cached("indent", [strRef, strRef], [strRef], (idx) => {
      const strT = this.deps.strType();
      const c = new Code();
      const N = 2;
      const I = 3;
      const U = 4;
      const V = 5;
      const D = 6;
      const INSTR = 7;
      c.call(this.jbBegin());
      c.localGet(0);
      c.arrayLen();
      c.localSet(N);
      c.i32Const(0);
      c.localSet(I);
      c.i32Const(0);
      c.localSet(D);
      c.i32Const(0);
      c.localSet(INSTR);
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
      c.block(); // UNIT
      // Inside a string: copy verbatim, and copy the unit after a
      // backslash with it so an escaped quote cannot end the string.
      c.localGet(INSTR);
      c.ifVoid();
      c.localGet(U);
      c.call(this.jbPutc());
      c.localGet(U);
      c.i32Const(0x5c);
      c.i32Eq();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localGet(N);
      c.i32LtU();
      c.i32And(); // both operands are pure compares — no array read
      c.ifVoid();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.localGet(0);
      c.localGet(I);
      c.arrayGetU(strT);
      c.call(this.jbPutc());
      c.br(2);
      c.end();
      c.localGet(U);
      c.i32Const(0x22);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(0);
      c.localSet(INSTR);
      c.end();
      c.br(1);
      c.end();
      // An opening quote.
      c.localGet(U);
      c.i32Const(0x22);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(1);
      c.localSet(INSTR);
      c.localGet(U);
      c.call(this.jbPutc());
      c.br(1);
      c.end();
      // '{' or '[' — an empty container stays on one line.
      c.localGet(U);
      c.i32Const(0x7b);
      c.i32Eq();
      c.localGet(U);
      c.i32Const(0x5b);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      c.localGet(U);
      c.call(this.jbPutc());
      // The peek reads the array, so bounds and content are an if-chain.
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
      // '}' is '{' + 2 and ']' is '[' + 2, so one compare closes both.
      c.localGet(V);
      c.localGet(U);
      c.i32Const(2);
      c.i32Add();
      c.i32Eq();
      c.ifVoid();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.localGet(V);
      c.call(this.jbPutc());
      c.br(3);
      c.end();
      c.end();
      c.localGet(D);
      c.i32Const(1);
      c.i32Add();
      c.localSet(D);
      c.localGet(1);
      c.localGet(D);
      c.call(this.jbNewline());
      c.br(1);
      c.end();
      // '}' or ']' — close at the OUTER depth.
      c.localGet(U);
      c.i32Const(0x7d);
      c.i32Eq();
      c.localGet(U);
      c.i32Const(0x5d);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      c.localGet(D);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(D);
      c.localGet(1);
      c.localGet(D);
      c.call(this.jbNewline());
      c.localGet(U);
      c.call(this.jbPutc());
      c.br(1);
      c.end();
      // ',' breaks the line at the current depth.
      c.localGet(U);
      c.i32Const(0x2c);
      c.i32Eq();
      c.ifVoid();
      c.localGet(U);
      c.call(this.jbPutc());
      c.localGet(1);
      c.localGet(D);
      c.call(this.jbNewline());
      c.br(1);
      c.end();
      // The key ':' gains one space.
      c.localGet(U);
      c.i32Const(0x3a);
      c.i32Eq();
      c.ifVoid();
      c.localGet(U);
      c.call(this.jbPutc());
      c.i32Const(0x20);
      c.call(this.jbPutc());
      c.br(1);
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
      c.call(this.jbFinish());
      this.mb.setBody(idx, [I32, I32, I32, I32, I32, I32], c.bytes());
    });
  },
} satisfies ThisType<JsonBuilder> & PartMethods;

declare module "../json.js" {
  interface JsonBuilder {
    jbNewline: (typeof jbIndentPart)["jbNewline"];
    indent: (typeof jbIndentPart)["indent"];
  }
}
