/* TimerBuilder part: the libCall surface of Timeouts: setTimeout (bare
 * and with a handle), setInterval, clearTimeout, ref/unref, hasRef
 * and refresh.
 *
 * Installed on TimerBuilder.prototype by installPart (timers.ts). */
import { Code } from "../code.js";
import { F64, I32, type ValType } from "../module.js";
import { T_DEADLINE, T_SEQ, T_REFFED, T_DELAY } from "./layout.js";
import type { TimerBuilder } from "../timers.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const timersTimeoutsPart = {
  /* ── the libCall surface ───────────────────────────────────────────── */

  /** setTimeout in statement position: no handle, so nothing can clear or
   * unref it (id 0). */
  setTimeout(): number {
    return this.cached("setTimeout", () => {
      const closRef: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.voidClos().clos };
      const idx = this.mb.declareFunc(this.mb.funcType([closRef, F64], []), "%w.timers.setTimeout");
      const arm = this.arm();
      const c = new Code();
      c.localGet(0);
      c.localGet(1);
      c.i32Const(0);
      c.f64Const(0);
      c.call(arm);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** setTimeout / setInterval WITH a handle. */
  handleArm(name: string, repeating: boolean): number {
    return this.cached(name, () => {
      const closRef: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.voidClos().clos };
      const idx = this.mb.declareFunc(this.mb.funcType([closRef, F64], [F64]), `%w.timers.${name}`);
      const arm = this.arm();
      const c = new Code();
      const CB = 0, MS = 1, ID = 2;
      this.emitMintId(c);
      c.localSet(ID);
      c.localGet(CB);
      c.localGet(MS);
      c.i32Const(repeating ? 1 : 0);
      c.localGet(ID);
      c.call(arm);
      c.localGet(ID);
      this.mb.setBody(idx, [F64], c.bytes());
      return idx;
    });
  },

  setTimeoutHandle(): number {
    return this.handleArm("setTimeoutHandle", false);
  },

  setInterval(): number {
    return this.handleArm("setInterval", true);
  },

  /** The guard every handle op opens with: `!(handle >= 1)` is never a
   * live handle, and Node tolerates those silently. Leaves nothing on the
   * stack; `onBad` emits the early return. */
  emitHandleGuard(c: Code, onBad: () => void): void {
    c.localGet(0);
    c.f64Const(1);
    c.f64Ge();
    c.i32Eqz();
    c.ifVoid();
    onBad();
    c.return_();
    c.end();
  },

  /** clearTimeout and clearInterval — one function, one id space. */
  clear(): number {
    return this.cached("clear", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([F64], []), "%w.timers.clear");
      const find = this.find();
      const removeAt = this.removeAt();
      const g = this.g();
      const c = new Code();
      const H = 0, I = 1;
      this.emitHandleGuard(c, () => {});
      // Clearing the timer whose callback is RUNNING: it is out of the
      // heap, so the flag carries the decision to the re-arm.
      c.localGet(H);
      c.globalGet(g.firingId);
      c.f64Eq();
      c.ifVoid();
      c.i32Const(1);
      c.globalSet(g.firingCleared);
      c.return_();
      c.end();
      c.localGet(H);
      c.call(find);
      c.localSet(I);
      c.localGet(I);
      c.i32Const(0);
      c.i32GeS();
      c.ifVoid();
      c.localGet(I);
      c.call(removeAt);
      c.end();
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  },

  /** unref()/ref() — loop-liveness bookkeeping; both RETURN the handle so
   * `t.ref().unref()` chains, like Node's Timeout methods. */
  refOp(on: boolean): number {
    return this.cached(on ? "ref" : "unref", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([F64], [F64]), `%w.timers.${on ? "ref" : "unref"}`);
      const find = this.find();
      const g = this.g();
      const c = new Code();
      const H = 0, I = 1;
      this.emitHandleGuard(c, () => c.localGet(H));
      c.localGet(H);
      c.globalGet(g.firingId);
      c.f64Eq();
      c.ifVoid();
      c.i32Const(on ? 1 : 0);
      c.globalSet(g.firingReffed);
      c.localGet(H);
      c.return_();
      c.end();
      c.localGet(H);
      c.call(find);
      c.localSet(I);
      c.localGet(I);
      c.i32Const(0);
      c.i32GeS();
      c.ifVoid();
      this.slot(c, () => c.localGet(I));
      c.structGet(this.timerT, T_REFFED);
      if (on) c.i32Eqz();
      c.ifVoid();
      this.slot(c, () => c.localGet(I));
      c.i32Const(on ? 1 : 0);
      c.structSet(this.timerT, T_REFFED);
      if (on) {
        c.globalGet(g.reffed);
        c.i32Const(1);
        c.i32Add();
        c.globalSet(g.reffed);
      } else {
        this.emitUnreff(c, g.reffed);
      }
      c.end();
      c.end();
      c.localGet(H);
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  },

  hasRef(): number {
    return this.cached("hasRef", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([F64], [I32]), "%w.timers.hasRef");
      const find = this.find();
      const g = this.g();
      const c = new Code();
      const H = 0, I = 1;
      this.emitHandleGuard(c, () => c.i32Const(0));
      c.localGet(H);
      c.globalGet(g.firingId);
      c.f64Eq();
      c.ifVoid();
      c.globalGet(g.firingReffed);
      c.return_();
      c.end();
      c.localGet(H);
      c.call(find);
      c.localSet(I);
      c.localGet(I);
      c.i32Const(0);
      c.i32GeS();
      c.ifResult(I32);
      this.slot(c, () => c.localGet(I));
      c.structGet(this.timerT, T_REFFED);
      c.else_();
      c.i32Const(0);
      c.end();
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  },

  /** refresh(): re-arm to now + the ORIGINAL delay. A heap entry leaves
   * and re-enters with a fresh seq (so it queues behind same-deadline
   * timers armed earlier, exactly like a brand-new one); the RUNNING
   * timer sets the flag and `_tick` re-arms after the callback. A
   * one-shot that already fired is gone, and refreshing it is a tolerated
   * no-op where Node would revive it (SEMANTICS.md S011). */
  refresh(): number {
    return this.cached("refresh", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([F64], [F64]), "%w.timers.refresh");
      const find = this.find();
      const removeAt = this.removeAt();
      const push = this.push();
      const g = this.g();
      const c = new Code();
      const H = 0, I = 1, T = 2;
      this.emitHandleGuard(c, () => c.localGet(H));
      c.localGet(H);
      c.globalGet(g.firingId);
      c.f64Eq();
      c.ifVoid();
      c.i32Const(1);
      c.globalSet(g.firingRefresh);
      c.localGet(H);
      c.return_();
      c.end();
      c.localGet(H);
      c.call(find);
      c.localSet(I);
      c.localGet(I);
      c.i32Const(0);
      c.i32GeS();
      c.ifVoid();
      this.slot(c, () => c.localGet(I));
      c.localSet(T);
      c.localGet(I);
      c.call(removeAt);
      c.localGet(T);
      c.call(this.deps.now());
      c.localGet(T);
      c.structGet(this.timerT, T_DELAY);
      c.f64Add();
      c.structSet(this.timerT, T_DEADLINE);
      c.localGet(T);
      c.globalGet(g.seq);
      c.structSet(this.timerT, T_SEQ);
      c.globalGet(g.seq);
      c.f64Const(1);
      c.f64Add();
      c.globalSet(g.seq);
      c.localGet(T);
      c.call(push);
      c.end();
      c.localGet(H);
      this.mb.setBody(idx, [I32, this.timerRef()], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<TimerBuilder> & PartMethods;

declare module "../timers.js" {
  interface TimerBuilder {
    setTimeout: (typeof timersTimeoutsPart)["setTimeout"];
    handleArm: (typeof timersTimeoutsPart)["handleArm"];
    setTimeoutHandle: (typeof timersTimeoutsPart)["setTimeoutHandle"];
    setInterval: (typeof timersTimeoutsPart)["setInterval"];
    emitHandleGuard: (typeof timersTimeoutsPart)["emitHandleGuard"];
    clear: (typeof timersTimeoutsPart)["clear"];
    refOp: (typeof timersTimeoutsPart)["refOp"];
    hasRef: (typeof timersTimeoutsPart)["hasRef"];
    refresh: (typeof timersTimeoutsPart)["refresh"];
  }
}
