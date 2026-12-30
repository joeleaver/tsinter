/* StreamBuilder part: what a module whose runtime calls are all checked needs
 * from the stream runtime (GH #1051, assembler/errors/runtime-calls.ts). A
 * module without those checks (ir/shared-checks.ts) has nothing of this.
 *
 * Installed on StreamBuilder.prototype by installPart (stream.ts). */
import { Code } from "../code.js";
import type { ValType } from "../module.js";
import type { StreamBuilder } from "../stream.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const sbHeldThrowPart = {
  /** `body` runs one of the program's callbacks, listeners or hooks, and
   * leaves nothing on the stack. Not with an exception pending from an earlier
   * one: Node's throw has left the stream's code by then, and the function's
   * own checks would take the exception for one of its calls. */
  unlessThrown(c: Code, body: () => void): void {
    if (!this.deps.checked) return body();
    c.globalGet(this.deps.excKind());
    c.i32Eqz();
    c.ifVoid();
    body();
    c.end();
  },

  /** If a callback that Node runs later has just thrown inside a call of the
   * program's, take the exception away from that call: it is raised on a tick of
   * its own behind those already waiting, where Node runs the callback. */
  holdThrown(c: Code): void {
    if (!this.deps.checked) return;
    c.globalGet(this.deps.excKind());
    c.ifVoid();
    c.call(this.holdThrownCore());
    c.end();
  },

  /** `() -> ()` — of several, the first one counts: Node ends with it. */
  holdThrownCore(): number {
    return this.cached("holdThrownCore", () => {
      const caught: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.caughtT() };
      const held = this.mb.addGlobal(caught, true, (w) => {
        w.u8(0xd0); // ref.null
        w.sleb(this.deps.caughtT());
      });
      const raise = this.mb.declareFunc(this.deps.rawFnType(), "%w.rs.raiseHeld");
      const r = new Code();
      this.deps.raiseThrown(r, (x) => x.globalGet(held));
      this.mb.setBody(raise, [], r.bytes());

      const idx = this.mb.declareFunc(this.mb.funcType([], []), "%w.rs.holdThrown");
      const c = new Code();
      const T = 0;
      this.deps.takeThrown(c);
      c.localSet(T);
      c.globalGet(held);
      c.refIsNull();
      c.ifVoid();
      c.localGet(T);
      c.globalSet(held);
      this.mb.declareFuncRef(raise);
      c.refFunc(raise);
      c.call(this.deps.enqueueRaw());
      c.end();
      this.mb.setBody(idx, [caught], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<StreamBuilder> & PartMethods;

declare module "../stream.js" {
  interface StreamBuilder {
    unlessThrown: (typeof sbHeldThrowPart)["unlessThrown"];
    holdThrown: (typeof sbHeldThrowPart)["holdThrown"];
    holdThrownCore: (typeof sbHeldThrowPart)["holdThrownCore"];
  }
}
