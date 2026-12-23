/* StreamBuilder part: a stream's errors as its for-await loops see them.
 *
 * Node keeps two things this tier's stream does not: the first error from the
 * moment it is given (RS_ERRORED, also what `stream.errored` answers), and a
 * stream that failed by itself with `autoDestroy: false`, which emits 'error'
 * and stays open (RS_FAILED). eos() asks for both. Programs without a loop have neither: every function
 * here is destroyErrCore, or nothing, for them.
 *
 * Installed on StreamBuilder.prototype by installPart (stream.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { RS_AUTO_DESTROY, RS_DESTROYED, RS_ERRORED, RS_FAILED, RS_LOOP_LISTENERS, RS_LOOPS } from "./state.js";
import { FAIL_ANY, FAIL_HEARD, FAIL_IN_FINAL, FAIL_OPEN, LOOP_ON_ERROR, OP_FAILED } from "./layout.js";
import type { StreamBuilder } from "../stream.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const sbLoopFailPart = {
  /** Node's `checkError`: the error in local `err` (or null) is the stream's
   * `errored`, unless it has one. */
  emitSetErrored(c: Code, st: number, err: number): void {
    if (!this.deps.hasLoop()) return;
    c.localGet(st);
    c.structGet(this.stateT(), RS_ERRORED);
    c.refIsNull();
    c.ifVoid();
    c.localGet(st);
    c.localGet(err);
    c.structSet(this.stateT(), RS_ERRORED);
    c.end();
  },

  /** Clears the stream's `clear` bits of RS_FAILED, then sets `set`. */
  emitFailBits(c: Code, st: number, clear: number, set: number): void {
    if (!this.deps.hasLoop()) return;
    c.localGet(st);
    c.localGet(st);
    c.structGet(this.stateT(), RS_FAILED);
    c.i32Const(~clear);
    c.i32And();
    c.i32Const(set);
    c.i32Or();
    c.structSet(this.stateT(), RS_FAILED);
  },

  /** `[root, err] -> []` — Node's `errorOrDestroy(stream, err, sync)`: the
   * stream fails by itself. `emits`: when Node emits 'error' with
   * `autoDestroy: false`: at once, a tick later, or, for `_final`, a tick
   * later only while it is running (FAIL_IN_FINAL on the state `st`). */
  emitErrorOrDestroy(c: Code, emits: "now" | "tick" | { finalOf: number }): void {
    if (!this.deps.hasLoop()) {
      c.call(this.destroyErrCore());
      return;
    }
    if (typeof emits === "string") c.i32Const(emits === "tick" ? 1 : 0);
    else {
      c.localGet(emits.finalOf);
      c.structGet(this.stateT(), RS_FAILED);
      c.i32Const(FAIL_IN_FINAL);
      c.i32And();
    }
    c.call(this.errorOrDestroyCore());
  },

  /** `(root, err, later: i32) -> void` — emitErrorOrDestroy's body. */
  errorOrDestroyCore(): number {
    return this.cachedRecursive(
      "errorOrDestroyCore",
      () => this.mb.declareFunc(this.mb.funcType([this.deps.rootRef(), this.deps.errRef(), I32], []), "%w.rs.errorOrDestroy"),
      (idx) => {
        const c = new Code();
        const ROOT = 0, ERR = 1, LATER = 2, ST = 3;
        c.localGet(ROOT);
        c.call(this.stateEnsure());
        c.localSet(ST);
        c.localGet(ST);
        c.structGet(this.stateT(), RS_DESTROYED);
        c.ifVoid();
        c.return_();
        c.end();
        c.localGet(ST);
        c.structGet(this.stateT(), RS_AUTO_DESTROY);
        c.ifVoid();
        c.localGet(ROOT);
        c.localGet(ERR);
        c.call(this.destroyErrCore());
        c.return_();
        c.end();
        this.emitFailBits(c, ST, 0, FAIL_OPEN | FAIL_ANY);
        c.localGet(LATER);
        c.ifVoid();
        c.localGet(ROOT);
        c.i32Const(OP_FAILED);
        c.call(this.scheduleTick());
        c.end();
        c.localGet(ROOT);
        c.localGet(ERR);
        c.call(this.destroyErrCore());
        c.localGet(LATER);
        c.i32Eqz();
        c.ifVoid();
        c.localGet(ROOT);
        c.call(this.failedCore());
        c.end();
        this.mb.setBody(idx, [this.stateRef()], c.bytes());
      },
    );
  },

  /** `(root) -> void` — the moment Node emits 'error' on a stream that failed
   * with `autoDestroy: false`: the listeners and the loops hear of it now.
   * This tier's OP_ERROR comes only when `_destroy`, which Node does not
   * call, has called back; it is left with an error nobody heard. A stream
   * nobody loops over just now leaves all of it to OP_ERROR, as in a program
   * without a loop: what else this tier emits around the error (the
   * callbacks of dropped writes) is ordered for that moment. */
  failedCore(): number {
    return this.cachedRecursive(
      "failedCore",
      () => this.mb.declareFunc(this.mb.funcType([this.deps.rootRef()], []), "%w.rs.failed"),
      (idx) => {
        const c = new Code();
        const ROOT = 0, ST = 1, UPTO = 2;
        c.localGet(ROOT);
        c.call(this.stateEnsure());
        c.localSet(ST);
        c.localGet(ST);
        c.structGet(this.stateT(), RS_LOOPS);
        c.refIsNull();
        c.ifVoid();
        c.return_();
        c.end();
        this.emitLoopLast(c, ROOT, UPTO);
        c.localGet(ST);
        c.structGet(this.stateT(), RS_LOOP_LISTENERS);
        c.ifVoid();
        this.emitFailBits(c, ST, 0, FAIL_HEARD);
        c.end();
        c.localGet(ROOT);
        c.call(this.deps.hasErrorListeners());
        c.ifVoid();
        this.emitFailBits(c, ST, 0, FAIL_HEARD);
        c.localGet(ROOT);
        c.localGet(ST);
        c.structGet(this.stateT(), RS_ERRORED);
        c.call(this.deps.errDispatch());
        c.end();
        this.emitLoopsDone(c, ROOT, LOOP_ON_ERROR, UPTO);
        this.mb.setBody(idx, [this.stateRef(), this.loopRef()], c.bytes());
      },
    );
  },

  /** `[] -> [i32]` — not 0 if the 'error' of OP_ERROR was already heard. */
  emitErrorWasHeard(c: Code, st: number): void {
    c.localGet(st);
    c.structGet(this.stateT(), RS_FAILED);
    c.i32Const(FAIL_HEARD);
    c.i32And();
  },

  /** `[] -> [i32]` — not 0 if a for-await loop handles the 'error' event of
   * OP_ERROR. A stream that failed by itself was not heard by any loop then:
   * those that listen now started after it. */
  emitLoopHandlesError(c: Code, st: number): void {
    c.localGet(st);
    c.structGet(this.stateT(), RS_LOOP_LISTENERS);
    if (!this.deps.hasLoop()) return;
    c.i32Const(0);
    c.i32Ne();
    c.localGet(st);
    c.structGet(this.stateT(), RS_FAILED);
    c.i32Const(FAIL_ANY);
    c.i32And();
    c.i32Eqz();
    c.i32And();
  },
} satisfies ThisType<StreamBuilder> & PartMethods;

declare module "../stream.js" {
  interface StreamBuilder {
    emitSetErrored: (typeof sbLoopFailPart)["emitSetErrored"];
    emitFailBits: (typeof sbLoopFailPart)["emitFailBits"];
    emitErrorOrDestroy: (typeof sbLoopFailPart)["emitErrorOrDestroy"];
    errorOrDestroyCore: (typeof sbLoopFailPart)["errorOrDestroyCore"];
    failedCore: (typeof sbLoopFailPart)["failedCore"];
    emitErrorWasHeard: (typeof sbLoopFailPart)["emitErrorWasHeard"];
    emitLoopHandlesError: (typeof sbLoopFailPart)["emitLoopHandlesError"];
  }
}
