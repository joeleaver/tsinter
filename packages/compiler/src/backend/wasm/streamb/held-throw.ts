/* StreamBuilder part: a value that is no Error, thrown by the program's own
 * `_read`, `_final` or `_destroy` (GH #1051).
 *
 * Node catches it inside the call and hands it to a later 'error' event, so
 * nothing is raised where the program called read(), end() or destroy().
 * The stream's error slot holds Errors only (SEMANTICS.md S051), so the value
 * is held beside it until the tick on which Node emits 'error': a true value
 * that nothing listens for ends the program there. A listener is not called:
 * the event has no way yet to carry the value.
 *
 * Installed on StreamBuilder.prototype by installPart (stream.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { EQ_HEAP, OP_ERROR } from "./layout.js";
import { RS_AUTO_DESTROY, RS_THROWN } from "./state.js";
import type { StreamBuilder } from "../stream.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const sbHeldThrowPart = {
  /** `(root) -> i32`: take what tryCatchAsError left in the exception cell off
   * the call that is running. Answers whether there was anything. */
  holdThrownCore(): number {
    return this.cached("holdThrownCore", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.rootRef()], [I32]), "%w.rs.holdThrown");
      const c = new Code();
      const ROOT = 0, ST = 1;
      c.globalGet(this.deps.excKind());
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      this.deps.takeThrown(c);
      c.structSet(this.stateT(), RS_THROWN);
      // Node emits no 'error' for a false value.
      c.localGet(ST);
      c.structGet(this.stateT(), RS_THROWN);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(ROOT);
      c.i32Const(OP_ERROR);
      c.call(this.scheduleTick());
      c.end();
      c.i32Const(1);
      this.mb.setBody(idx, [this.stateRef()], c.bytes());
      return idx;
    });
  },

  /** Node's errorOrDestroy after a held value: the stream destroys itself if
   * it is one that does. 'close' then comes after the 'error' tick. */
  emitDestroyAfterThrown(c: Code, root: number): void {
    c.localGet(root);
    c.call(this.stateEnsure());
    c.structGet(this.stateT(), RS_AUTO_DESTROY);
    c.ifVoid();
    c.localGet(root);
    c.call(this.destroyCore());
    c.end();
  },

  /** opError's start: is this the tick of a held value? Then raise it if
   * `handled` (an i32) says that nobody listens, and end the tick. */
  emitHeldThrownTick(c: Code, st: number, handled: (c: Code) => void): void {
    c.localGet(st);
    c.structGet(this.stateT(), RS_THROWN);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    handled(c);
    c.i32Eqz();
    c.ifVoid();
    this.deps.raiseThrown(c, (x) => {
      x.localGet(st);
      x.structGet(this.stateT(), RS_THROWN);
    });
    c.end();
    c.localGet(st);
    c.refNull(EQ_HEAP);
    c.structSet(this.stateT(), RS_THROWN);
    c.return_();
    c.end();
  },
} satisfies ThisType<StreamBuilder> & PartMethods;

declare module "../stream.js" {
  interface StreamBuilder {
    holdThrownCore: (typeof sbHeldThrowPart)["holdThrownCore"];
    emitDestroyAfterThrown: (typeof sbHeldThrowPart)["emitDestroyAfterThrown"];
    emitHeldThrownTick: (typeof sbHeldThrowPart)["emitHeldThrownTick"];
  }
}
