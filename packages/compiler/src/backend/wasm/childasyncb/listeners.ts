/* ChildAsyncBuilder part: a child's 'exit' and 'error' listeners: their
 * append, and the 'error' event's dispatch (an unhandled 'error' is the
 * program's death).
 *
 * Installed on ChildAsyncBuilder.prototype by installPart (childasync.ts). */
import { Code } from "../code.js";
import { I32, type ValType } from "../module.js";
import { CH_EXIT_LIST, CH_EXIT_N, CH_ERR_LIST, CH_ERR_N } from "./layout.js";
import type { ChildAsyncBuilder } from "../childasync.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const cpaListenersPart = {
  /* ── listeners ─────────────────────────────────────────────────────── */

  /** `%w.cpa.addExit(child, listener)` / `%w.cpa.addError(child, listener)`
   * — append in registration order (the list grows by copy). */
  addHelper(name: string, arrT: number, closT: number, listField: number, nField: number): number {
    const closRef: ValType = { kind: "ref", nullable: true, typeIndex: closT };
    return this.cached(name, [this.childRef(), closRef], [], (idx) => {
      const c = new Code();
      const CH = 0;
      const L = 1;
      const NA = 2;
      const childT = this.childType();
      c.localGet(CH);
      c.structGet(childT, listField);
      c.refIsNull();
      c.ifVoid();
      c.localGet(CH);
      c.i32Const(2);
      c.arrayNewDefault(arrT);
      c.structSet(childT, listField);
      c.end();
      c.localGet(CH);
      c.structGet(childT, nField);
      c.localGet(CH);
      c.structGet(childT, listField);
      c.arrayLen();
      c.i32GeU();
      c.ifVoid();
      c.localGet(CH);
      c.structGet(childT, listField);
      c.arrayLen();
      c.i32Const(1);
      c.i32Shl();
      c.arrayNewDefault(arrT);
      c.localSet(NA);
      c.localGet(NA);
      c.i32Const(0);
      c.localGet(CH);
      c.structGet(childT, listField);
      c.i32Const(0);
      c.localGet(CH);
      c.structGet(childT, nField);
      c.arrayCopy(arrT, arrT);
      c.localGet(CH);
      c.localGet(NA);
      c.structSet(childT, listField);
      c.end();
      c.localGet(CH);
      c.structGet(childT, listField);
      c.localGet(CH);
      c.structGet(childT, nField);
      c.localGet(L);
      c.arraySet(arrT);
      c.localGet(CH);
      c.localGet(CH);
      c.structGet(childT, nField);
      c.i32Const(1);
      c.i32Add();
      c.structSet(childT, nField);
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: arrT }], c.bytes());
    });
  },

  addExitHelper(): number {
    return this.addHelper("addExit", this.exitArrT, this.deps.exitClos().clos, CH_EXIT_LIST, CH_EXIT_N);
  },

  addErrorHelper(): number {
    return this.addHelper("addError", this.errArrT, this.deps.errorClos().clos, CH_ERR_LIST, CH_ERR_N);
  },

  /** `%w.cpa.emitError(child, head, CODE)` — emit 'error' with a fresh
   * Error (message head + CODE, code CODE) to every error listener in
   * registration order, stopping at the first that leaves an exception
   * pending; with no listener, the Error goes into the pending cell
   * (Node's unhandled 'error'). The caller's own check unwinds. */
  errorEventHelper(): number {
    const s = this.deps.strRef();
    return this.cached("emitError", [this.childRef(), s, s], [], (idx) => {
      const c = new Code();
      const CH = 0;
      const HEAD = 1;
      const CODE = 2;
      const I = 3;
      const N = 4;
      const LIST = 5;
      const childT = this.childType();
      const pair = this.deps.errorClos();
      const message = (c2: Code): void => {
        c2.localGet(HEAD);
        c2.localGet(CODE);
        c2.call(this.deps.concat());
      };
      const code = (c2: Code): void => c2.localGet(CODE);
      c.localGet(CH);
      c.structGet(childT, CH_ERR_N);
      c.i32Eqz();
      c.ifVoid();
      this.deps.throwCoded(c, "%Error", "Error", message, code);
      c.return_();
      c.end();
      // The listeners as registered when the emission starts: the array and
      // its count are read ONCE (Node's emit copies its listener list, so a
      // listener added during the emission is not called for it; an add
      // never moves the entries below the old count).
      c.localGet(CH);
      c.structGet(childT, CH_ERR_N);
      c.localSet(N);
      c.localGet(CH);
      c.structGet(childT, CH_ERR_LIST);
      c.localSet(LIST);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      // The listener closure, its Error, then call_ref through its code.
      c.localGet(LIST);
      c.localGet(I);
      c.arrayGet(this.errArrT);
      this.deps.newErrorCoded(c, message, code);
      c.localGet(LIST);
      c.localGet(I);
      c.arrayGet(this.errArrT);
      c.structGet(pair.clos, 0);
      c.callRef(pair.fn);
      c.globalGet(this.deps.excKind());
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      this.mb.setBody(idx, [I32, I32, { kind: "ref", nullable: true, typeIndex: this.errArrT }], c.bytes());
    });
  },
} satisfies ThisType<ChildAsyncBuilder> & PartMethods;

declare module "../childasync.js" {
  interface ChildAsyncBuilder {
    addHelper: (typeof cpaListenersPart)["addHelper"];
    addExitHelper: (typeof cpaListenersPart)["addExitHelper"];
    addErrorHelper: (typeof cpaListenersPart)["addErrorHelper"];
    errorEventHelper: (typeof cpaListenersPart)["errorEventHelper"];
  }
}
