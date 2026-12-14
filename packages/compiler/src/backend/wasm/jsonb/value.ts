/* JsonBuilder part: the keywords, a value, an array and an object, and
 * the parse entry (parse) that runs them over a source and releases it.
 *
 * Installed on JsonBuilder.prototype by installPart (json.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { MAX_DEPTH } from "./layout.js";
import type { JsonBuilder } from "../json.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const jbValuePart = {
  /** Match the keyword at `pos`, or fail the way V8 does: running out of
   * input is "Unexpected end of JSON input", while a MISMATCH names the
   * offending unit at its own position (`truX` → 'X', `nan` → 'a'). */
  emitKeyword(c: Code, word: string, dynT: number): void {
    for (let i = 0; i < word.length; i++) {
      c.globalGet(this.pos());
      c.i32Const(i);
      c.i32Add();
      this.pushLen(c);
      c.i32GeU();
      c.ifVoid();
      c.call(this.throwEnd());
      c.refNull(dynT);
      c.return_();
      c.end();
      this.pushAt(c, (x) => {
        x.globalGet(this.pos());
        x.i32Const(i);
        x.i32Add();
      });
      c.i32Const(word.charCodeAt(i));
      c.i32Ne();
      c.ifVoid();
      c.globalGet(this.pos());
      c.i32Const(i);
      c.i32Add();
      c.call(this.throwToken());
      c.refNull(dynT);
      c.return_();
      c.end();
    }
    this.bump(c, word.length);
  },

  /** `%w.json.value()` — one JSON value at `pos`. */
  jvalue(): number {
    return this.cached("value", [], [this.deps.dyn().dynRef()], (idx) => {
      const dyn = this.deps.dyn();
      const dynT = dyn.dynT();
      const c = new Code();
      const U = 0;
      const S = 1;
      c.call(this.ws());
      this.pushHasMore(c);
      c.i32Eqz();
      c.ifVoid();
      c.call(this.throwEnd());
      c.refNull(dynT);
      c.return_();
      c.end();
      this.pushCur(c);
      c.localSet(U);
      // Containers: the depth cap guards the recursion (S013).
      c.localGet(U);
      c.i32Const(0x7b); // '{'
      c.i32Eq();
      c.localGet(U);
      c.i32Const(0x5b); // '['
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      c.globalGet(this.depth());
      c.i32Const(1);
      c.i32Add();
      c.globalSet(this.depth());
      c.globalGet(this.depth());
      c.i32Const(MAX_DEPTH);
      c.i32GtS();
      c.ifVoid();
      this.deps.throwError(c, "%RangeError", "RangeError", (x) =>
        this.deps.lit(x, "Maximum call stack size exceeded"),
      );
      c.refNull(dynT);
      c.return_();
      c.end();
      c.localGet(U);
      c.i32Const(0x7b);
      c.i32Eq();
      c.ifResult(dyn.dynRef());
      c.call(this.jobject());
      c.else_();
      c.call(this.jarray());
      c.end();
      c.globalGet(this.depth());
      c.i32Const(1);
      c.i32Sub();
      c.globalSet(this.depth());
      c.return_();
      c.end();
      c.localGet(U);
      c.i32Const(0x22); // '"'
      c.i32Eq();
      c.ifVoid();
      c.call(this.jstring());
      c.localSet(S);
      this.emitPending(c, dyn.dynRef());
      dyn.boxStr(c, (x) => x.localGet(S));
      c.return_();
      c.end();
      c.localGet(U);
      c.i32Const(0x74); // 't'
      c.i32Eq();
      c.ifVoid();
      this.emitKeyword(c, "true", dynT);
      c.globalGet(dyn.boolGlobal(true));
      c.return_();
      c.end();
      c.localGet(U);
      c.i32Const(0x66); // 'f'
      c.i32Eq();
      c.ifVoid();
      this.emitKeyword(c, "false", dynT);
      c.globalGet(dyn.boolGlobal(false));
      c.return_();
      c.end();
      c.localGet(U);
      c.i32Const(0x6e); // 'n'
      c.i32Eq();
      c.ifVoid();
      this.emitKeyword(c, "null", dynT);
      c.globalGet(dyn.nullGlobal());
      c.return_();
      c.end();
      c.localGet(U);
      c.i32Const(0x2d); // '-'
      c.i32Eq();
      this.pushIsDigit(c, (x) => x.localGet(U));
      c.i32Or();
      c.ifVoid();
      c.call(this.jnumber());
      c.return_();
      c.end();
      c.globalGet(this.pos());
      c.call(this.throwToken());
      c.refNull(dynT);
      this.mb.setBody(idx, [I32, this.deps.strRef()], c.bytes());
    });
  },

  /** `%w.json.array()` — `pos` is at '['. */
  jarray(): number {
    return this.cached("array", [], [this.deps.dyn().dynRef()], (idx) => {
      const dyn = this.deps.dyn();
      const dynT = dyn.dynT();
      const c = new Code();
      const A = 0;
      const V = 1;
      this.bump(c, 1);
      this.deps.newDynVec(c);
      c.localSet(A);
      c.call(this.ws());
      this.pushCurOr0(c);
      c.i32Const(0x5d); // ']'
      c.i32Eq();
      c.ifVoid();
      this.bump(c, 1);
      dyn.boxArr(c, (x) => x.localGet(A));
      c.return_();
      c.end();
      c.block();
      c.loop();
      c.call(this.jvalue());
      c.localSet(V);
      this.emitPending(c, dyn.dynRef());
      c.localGet(A);
      c.localGet(V);
      c.call(dyn.arrPush());
      c.call(this.ws());
      // The structural expectation fires even at end of input — V8 says
      // "Expected ',' or ']'" for `[1`, not "Unexpected end of JSON input"
      // (which it reserves for a missing VALUE, as after `[1,`).
      this.pushCurOr0(c);
      c.i32Const(0x2c); // ','
      c.i32Eq();
      this.pushCurOr0(c);
      c.i32Const(0x5d);
      c.i32Eq();
      c.i32Or();
      c.i32Eqz();
      c.ifVoid();
      this.emitThrowAtLit(c, "Expected ',' or ']' after array element", (x) =>
        x.globalGet(this.pos()),
      );
      c.refNull(dynT);
      c.return_();
      c.end();
      this.pushCurOr0(c);
      c.i32Const(0x5d);
      c.i32Eq();
      c.ifVoid();
      this.bump(c, 1);
      dyn.boxArr(c, (x) => x.localGet(A));
      c.return_();
      c.end();
      this.bump(c, 1); // ','
      c.br(0);
      c.end();
      c.end();
      c.refNull(dynT);
      this.mb.setBody(idx, [dyn.arrRef(), dyn.dynRef()], c.bytes());
    });
  },

  /** `%w.json.object()` — `pos` is at '{'. Later duplicate keys win, which
   * is objPut's own rule and JS's. */
  jobject(): number {
    return this.cached("object", [], [this.deps.dyn().dynRef()], (idx) => {
      const dyn = this.deps.dyn();
      const dynT = dyn.dynT();
      const c = new Code();
      const O = 0;
      const K = 1;
      const V = 2;
      const FIRST = 3;
      c.i32Const(1);
      c.localSet(FIRST);
      this.bump(c, 1);
      dyn.pushNewObj(c, false);
      c.localSet(O);
      c.call(this.ws());
      this.pushCurOr0(c);
      c.i32Const(0x7d); // '}'
      c.i32Eq();
      c.ifVoid();
      this.bump(c, 1);
      dyn.boxObj(c, (x) => x.localGet(O));
      c.return_();
      c.end();
      c.block();
      c.loop();
      c.call(this.ws());
      this.pushCurOr0(c);
      c.i32Const(0x22); // '"'
      c.i32Eq();
      c.i32Eqz();
      c.ifVoid();
      // V8 splits these: the FIRST key names the alternative that would
      // have closed the object, while every post-comma key names only what
      // it wanted. Same position, same suffix — different sentence.
      c.localGet(FIRST);
      c.ifVoid();
      this.emitThrowAtLit(c, "Expected property name or '}'", (x) => x.globalGet(this.pos()));
      c.else_();
      this.emitThrowAtLit(c, "Expected double-quoted property name", (x) => x.globalGet(this.pos()));
      c.end();
      c.refNull(dynT);
      c.return_();
      c.end();
      c.call(this.jstring());
      c.localSet(K);
      this.emitPending(c, dyn.dynRef());
      c.call(this.ws());
      this.pushCurOr0(c);
      c.i32Const(0x3a); // ':'
      c.i32Eq();
      c.i32Eqz();
      c.ifVoid();
      this.emitThrowAtLit(c, "Expected ':' after property name", (x) => x.globalGet(this.pos()));
      c.refNull(dynT);
      c.return_();
      c.end();
      this.bump(c, 1);
      c.call(this.jvalue());
      c.localSet(V);
      this.emitPending(c, dyn.dynRef());
      c.localGet(O);
      c.localGet(K);
      c.localGet(V);
      c.call(dyn.objPut());
      c.call(this.ws());
      this.pushCurOr0(c);
      c.i32Const(0x2c);
      c.i32Eq();
      this.pushCurOr0(c);
      c.i32Const(0x7d);
      c.i32Eq();
      c.i32Or();
      c.i32Eqz();
      c.ifVoid();
      this.emitThrowAtLit(c, "Expected ',' or '}' after property value", (x) =>
        x.globalGet(this.pos()),
      );
      c.refNull(dynT);
      c.return_();
      c.end();
      this.pushCurOr0(c);
      c.i32Const(0x7d);
      c.i32Eq();
      c.ifVoid();
      this.bump(c, 1);
      dyn.boxObj(c, (x) => x.localGet(O));
      c.return_();
      c.end();
      this.bump(c, 1); // ','
      c.i32Const(0);
      c.localSet(FIRST);
      c.br(0);
      c.end();
      c.end();
      c.refNull(dynT);
      this.mb.setBody(idx, [dyn.objRef(), this.deps.strRef(), dyn.dynRef(), I32], c.bytes());
    });
  },

  /** Drop the source reference on the way out. The parser holds it in a
   * global, so without this the LAST string ever parsed stays reachable
   * for the module's lifetime — a JSON config read once at startup would
   * be pinned forever. Every exit path clears it, the throwing ones
   * included. */
  emitReleaseSrc(c: Code): void {
    c.refNull(this.deps.strType());
    c.globalSet(this.src());
  },

  /** `%w.json.parse(text)` → the dyn tree, or a pending SyntaxError. THE
   * entry point the `json.parse` libCall lowers to. */
  parse(): number {
    return this.cached("parse", [this.deps.strRef()], [this.deps.dyn().dynRef()], (idx) => {
      const dyn = this.deps.dyn();
      const dynT = dyn.dynT();
      const c = new Code();
      const D = 1;
      c.localGet(0);
      c.globalSet(this.src());
      c.i32Const(0);
      c.globalSet(this.pos());
      c.i32Const(0);
      c.globalSet(this.depth());
      c.call(this.ws());
      this.pushHasMore(c);
      c.i32Eqz();
      c.ifVoid();
      c.call(this.throwEnd());
      this.emitReleaseSrc(c);
      c.refNull(dynT);
      c.return_();
      c.end();
      c.call(this.jvalue());
      c.localSet(D);
      c.globalGet(this.deps.excKind());
      c.ifVoid();
      this.emitReleaseSrc(c);
      c.refNull(dynT);
      c.return_();
      c.end();
      c.call(this.ws());
      this.pushHasMore(c);
      c.ifVoid();
      this.emitThrowAtLit(c, "Unexpected non-whitespace character after JSON", (x) =>
        x.globalGet(this.pos()), false,
      );
      this.emitReleaseSrc(c);
      c.refNull(dynT);
      c.return_();
      c.end();
      this.emitReleaseSrc(c);
      c.localGet(D);
      this.mb.setBody(idx, [dyn.dynRef()], c.bytes());
    });
  },
} satisfies ThisType<JsonBuilder> & PartMethods;

declare module "../json.js" {
  interface JsonBuilder {
    emitKeyword: (typeof jbValuePart)["emitKeyword"];
    jvalue: (typeof jbValuePart)["jvalue"];
    jarray: (typeof jbValuePart)["jarray"];
    jobject: (typeof jbValuePart)["jobject"];
    emitReleaseSrc: (typeof jbValuePart)["emitReleaseSrc"];
    parse: (typeof jbValuePart)["parse"];
  }
}
