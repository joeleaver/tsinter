/* StreamBuilder part: a stream's errors as its for-await loops see them.
 *
 * Node keeps two things this tier's stream does not: the first error from the
 * moment it is given (RS_ERRORED), and a stream that failed by itself with
 * `autoDestroy: false`, which emits 'error' at once and stays open. This tier
 * destroys that stream and emits 'error' only when `_destroy` has called back
 * (OP_ERROR), with or without a loop. RS_FAILED keeps what the loops need to
 * know of Node's stream meanwhile: that its chunks can still be read, and
 * whether anybody listened when it failed. Programs without a loop have
 * neither: every function here is destroyErrCore, or nothing, for them.
 *
 * Installed on StreamBuilder.prototype by installPart (stream.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { RS_AUTO_DESTROY, RS_DESTROYED, RS_ERRORED, RS_FAILED, RS_LOOP_LISTENERS } from "./state.js";
import {
  FAIL_ANY,
  FAIL_ASKED,
  FAIL_HEARD,
  FAIL_IN_FINAL,
  FAIL_OPEN,
  LOOP_DONE,
  LOOP_LISTENS,
  LOOP_ON_ERROR,
  OP_FAILED,
} from "./layout.js";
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
        this.emitFailBits(c, ST, FAIL_ASKED, FAIL_OPEN | FAIL_ANY);
        c.localGet(LATER);
        c.ifVoid();
        c.localGet(ROOT);
        c.i32Const(OP_FAILED);
        c.call(this.scheduleTick());
        c.else_();
        this.emitSetErrored(c, ST, ERR);
        c.localGet(ROOT);
        c.call(this.failedCore());
        c.end();
        c.localGet(ROOT);
        c.localGet(ERR);
        c.call(this.destroyErrCore());
        this.mb.setBody(idx, [this.stateRef()], c.bytes());
      },
    );
  },

  /** `(root) -> void` — the moment Node emits 'error' on a stream that failed
   * with `autoDestroy: false`. Nothing is emitted here (OP_ERROR does that),
   * but this moment decides two things: whether the error is handled
   * (FAIL_HEARD), and which loops it ends. Such a loop still gets what is
   * buffered, and then its next read throws without waiting for `_destroy`,
   * which may never call back. A read that waited already when the stream
   * failed is answered by OP_ERROR, after the program's 'error' listeners;
   * one made between the failure and this tick (FAIL_ASKED) is answered now. */
  failedCore(): number {
    return this.cachedRecursive(
      "failedCore",
      () => this.mb.declareFunc(this.mb.funcType([this.deps.rootRef()], []), "%w.rs.failed"),
      (idx) => {
        const c = new Code();
        const ROOT = 0, ST = 1, LP = 2;
        c.localGet(ROOT);
        c.call(this.stateEnsure());
        c.localSet(ST);
        c.localGet(ST);
        c.structGet(this.stateT(), RS_LOOP_LISTENERS);
        c.localGet(ROOT);
        c.call(this.deps.hasErrorListeners());
        c.i32Or();
        c.ifVoid();
        this.emitFailBits(c, ST, 0, FAIL_HEARD);
        c.end();
        this.emitEachLoop(c, ST, LP, () => {
          this.emitLoopHas(c, LP, LOOP_LISTENS | LOOP_DONE);
          c.i32Const(LOOP_LISTENS);
          c.i32Ne();
          c.brIf(0);
          c.localGet(ST);
          c.localGet(LP);
          c.i32Const(LOOP_ON_ERROR);
          c.call(this.loopOutcomeCore());
        });
        c.localGet(ST);
        c.structGet(this.stateT(), RS_FAILED);
        c.i32Const(FAIL_ASKED);
        c.i32And();
        c.ifVoid();
        c.localGet(ROOT);
        c.call(this.checkWaiterCore());
        c.end();
        this.mb.setBody(idx, [this.stateRef(), this.loopRef()], c.bytes());
      },
    );
  },

  /** `[] -> [i32]` — not 0 if a for-await loop handles the 'error' event of
   * OP_ERROR. For a stream that failed by itself, whoever listened when it
   * failed does (failedCore): a loop that started later does not, and one
   * that has ended since does. */
  emitLoopHandlesError(c: Code, st: number): void {
    if (this.deps.hasLoop()) {
      c.localGet(st);
      c.structGet(this.stateT(), RS_FAILED);
      c.i32Const(FAIL_ANY);
      c.i32And();
      c.ifResult(I32);
      c.localGet(st);
      c.structGet(this.stateT(), RS_FAILED);
      c.i32Const(FAIL_HEARD);
      c.i32And();
      c.else_();
    }
    c.localGet(st);
    c.structGet(this.stateT(), RS_LOOP_LISTENERS);
    if (this.deps.hasLoop()) c.end();
  },
} satisfies ThisType<StreamBuilder> & PartMethods;

declare module "../stream.js" {
  interface StreamBuilder {
    emitSetErrored: (typeof sbLoopFailPart)["emitSetErrored"];
    emitFailBits: (typeof sbLoopFailPart)["emitFailBits"];
    emitErrorOrDestroy: (typeof sbLoopFailPart)["emitErrorOrDestroy"];
    errorOrDestroyCore: (typeof sbLoopFailPart)["errorOrDestroyCore"];
    failedCore: (typeof sbLoopFailPart)["failedCore"];
    emitLoopHandlesError: (typeof sbLoopFailPart)["emitLoopHandlesError"];
  }
}
