/* TimerBuilder part: immediates (Node's check phase): setImmediate,
 * clearImmediate, ref/unref and hasRef on an Immediate.
 *
 * Installed on TimerBuilder.prototype by installPart (timers.ts). */
import { Code } from "../code.js";
import { F64, I32, type ValType } from "../module.js";
import { I_CB, I_ID, I_REFFED, I_NEXT } from "./layout.js";
import type { TimerBuilder } from "../timers.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const timersImmediatesPart = {
  /* ── immediates (Node's check phase) ───────────────────────────────── */

  /** The queued, UNCLEARED immediate with this id, or null — a fired one
   * has already left the list, so every handle op on it no-ops. */
  immFind(): number {
    return this.cached("immFind", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([F64], [this.immRef()]), "%w.imm.find");
      const i = this.i();
      const c = new Code();
      const H = 0, N = 1;
      c.globalGet(i.head);
      c.localSet(N);
      c.block();
      c.loop();
      c.localGet(N);
      c.refIsNull();
      c.brIf(1);
      c.localGet(N);
      c.structGet(this.immT, I_ID);
      c.localGet(H);
      c.f64Eq();
      c.localGet(N);
      c.structGet(this.immT, I_CB);
      c.refIsNull();
      c.i32Eqz();
      c.i32And();
      c.ifVoid();
      c.localGet(N);
      c.return_();
      c.end();
      c.localGet(N);
      c.structGet(this.immT, I_NEXT);
      c.localSet(N);
      c.br(0);
      c.end();
      c.end();
      c.refNull(this.immT);
      this.mb.setBody(idx, [this.immRef()], c.bytes());
      return idx;
    });
  },

  setImmediate(): number {
    return this.cached("setImmediate", () => {
      const closRef: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.voidClos().clos };
      const idx = this.mb.declareFunc(this.mb.funcType([closRef], [F64]), "%w.timers.setImmediate");
      const i = this.i();
      const c = new Code();
      const CB = 0, ID = 1, N = 2;
      c.globalGet(i.nextId);
      c.f64Const(1);
      c.f64Add();
      c.localSet(ID);
      c.localGet(ID);
      c.globalSet(i.nextId);
      c.localGet(CB);
      c.localGet(ID);
      c.i32Const(1);
      c.refNull(this.immT);
      c.structNew(this.immT);
      c.localSet(N);
      c.globalGet(i.tail);
      c.refIsNull();
      c.ifVoid();
      c.localGet(N);
      c.globalSet(i.head);
      c.else_();
      c.globalGet(i.tail);
      c.localGet(N);
      c.structSet(this.immT, I_NEXT);
      c.end();
      c.localGet(N);
      c.globalSet(i.tail);
      c.globalGet(i.pending);
      c.i32Const(1);
      c.i32Add();
      c.globalSet(i.pending);
      c.globalGet(i.reffed);
      c.i32Const(1);
      c.i32Add();
      c.globalSet(i.reffed);
      c.localGet(ID);
      this.mb.setBody(idx, [F64, this.immRef()], c.bytes());
      return idx;
    });
  },

  clearImmediate(): number {
    return this.cached("clearImmediate", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([F64], []), "%w.timers.clearImmediate");
      const find = this.immFind();
      const i = this.i();
      const c = new Code();
      const H = 0, N = 1;
      this.emitHandleGuard(c, () => {});
      c.localGet(H);
      c.call(find);
      c.localSet(N);
      c.localGet(N);
      c.refIsNull();
      c.ifVoid();
      c.return_();
      c.end();
      // The node stays in the list with a NULL callback: ids and order
      // survive a clear that happens mid-phase.
      c.localGet(N);
      c.refNull(this.deps.voidClos().clos);
      c.structSet(this.immT, I_CB);
      this.emitUnreff(c, i.pending);
      c.localGet(N);
      c.structGet(this.immT, I_REFFED);
      c.ifVoid();
      c.localGet(N);
      c.i32Const(0);
      c.structSet(this.immT, I_REFFED);
      this.emitUnreff(c, i.reffed);
      c.end();
      this.mb.setBody(idx, [this.immRef()], c.bytes());
      return idx;
    });
  },

  /** The Immediate ref trio — the Timeout trio's story over the queue. */
  immRefOp(on: boolean): number {
    return this.cached(on ? "immRef" : "immUnref", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([F64], [F64]),
        `%w.timers.immediate${on ? "Ref" : "Unref"}`,
      );
      const find = this.immFind();
      const i = this.i();
      const c = new Code();
      const H = 0, N = 1;
      this.emitHandleGuard(c, () => c.localGet(H));
      c.localGet(H);
      c.call(find);
      c.localSet(N);
      c.localGet(N);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(N);
      c.structGet(this.immT, I_REFFED);
      if (on) c.i32Eqz();
      c.ifVoid();
      c.localGet(N);
      c.i32Const(on ? 1 : 0);
      c.structSet(this.immT, I_REFFED);
      if (on) {
        c.globalGet(i.reffed);
        c.i32Const(1);
        c.i32Add();
        c.globalSet(i.reffed);
      } else {
        this.emitUnreff(c, i.reffed);
      }
      c.end();
      c.end();
      c.localGet(H);
      this.mb.setBody(idx, [this.immRef()], c.bytes());
      return idx;
    });
  },

  immHasRef(): number {
    return this.cached("immHasRef", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([F64], [I32]), "%w.timers.immediateHasRef");
      const find = this.immFind();
      const c = new Code();
      const H = 0, N = 1;
      this.emitHandleGuard(c, () => c.i32Const(0));
      c.localGet(H);
      c.call(find);
      c.localSet(N);
      c.localGet(N);
      c.refIsNull();
      c.ifResult(I32);
      c.i32Const(0);
      c.else_();
      c.localGet(N);
      c.structGet(this.immT, I_REFFED);
      c.end();
      this.mb.setBody(idx, [this.immRef()], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<TimerBuilder> & PartMethods;

declare module "../timers.js" {
  interface TimerBuilder {
    immFind: (typeof timersImmediatesPart)["immFind"];
    setImmediate: (typeof timersImmediatesPart)["setImmediate"];
    clearImmediate: (typeof timersImmediatesPart)["clearImmediate"];
    immRefOp: (typeof timersImmediatesPart)["immRefOp"];
    immHasRef: (typeof timersImmediatesPart)["immHasRef"];
  }
}
