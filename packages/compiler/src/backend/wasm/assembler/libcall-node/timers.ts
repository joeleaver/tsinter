/* Assembler part: node:timers' libCalls (timers.ts).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr } from "../../../../ir/nodes.js";
import { F64, type ValType } from "../../module.js";
import { TIMER_SCHEDULE_FNS } from "../consts/surfaces.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const libcallTimersPart = {
  /* ── the timer surface (timers.ts) ────────────────────────────────────
   *
   * Each of these is one call into the emitted runtime with the IR's own
   * arguments: callbacks arrive as `() => void` closures (the frontend
   * adapts parameterized ones through its %timer.dropret and
   * checked-dynamic wrappers BEFORE the libCall, so this side never sees
   * another shape) and handles are f64 ids. Statement-position setTimeout
   * is the one with no handle at all — nothing can clear or unref it.
   *
   * `timers.queueMicrotask` is deliberately absent: the microtask queue's
   * nodes are typed for (resume, frame) pairs, and admitting a plain
   * closure would widen that type for every async program to serve the
   * one corpus program that asks — which asks in the `dyn` spelling
   * anyway. It keeps refusing by name. */
  emitTimerCall(e: Extract<IrExpr, { kind: "libCall" }>): boolean {
    const code = this.fn.code;
    // Unit B: in a module that reaches AsyncLocalStorage, a scheduled
    // callback runs in the AsyncContextFrame current when it was
    // scheduled (Node's Timeout / Immediate / nextTick capture) — the
    // closure is wrapped right after it is evaluated.
    const scheduled = this.alsLive && TIMER_SCHEDULE_FNS.has(e.fn);
    const call1 = (idx: number): void => {
      this.walkExpr(e.args[0]!);
      if (scheduled) code.call(this.dc.wrapVoid());
      code.call(idx);
    };
    const call2 = (idx: number): void => {
      if (!scheduled) {
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        code.call(idx);
        return;
      }
      // The frame is captured AFTER every argument is evaluated (Node's
      // Timeout is constructed once setTimeout has its arguments).
      const closRef: ValType = { kind: "ref", nullable: true, typeIndex: this.closPairFor([], []).clos };
      const cl = this.acquireScratch(closRef);
      const ms = this.acquireScratch(F64);
      this.walkExpr(e.args[0]!);
      code.localSet(cl);
      this.walkExpr(e.args[1]!);
      code.localSet(ms);
      code.localGet(cl);
      code.call(this.dc.wrapVoid());
      code.localGet(ms);
      code.call(idx);
      this.releaseScratch(F64, ms);
      this.releaseScratch(closRef, cl);
    };
    switch (e.fn) {
      case "timers.clearNoop":
        // Node silently ignores a clear of anything that is not a live
        // handle; the frontend routes only SYNTACTICALLY effect-free
        // arguments here, so the whole call is nothing at all.
        return true;
      case "timers.setTimeout":
        call2(this.timers.setTimeout());
        return true;
      case "timers.setTimeoutHandle":
        call2(this.timers.setTimeoutHandle());
        return true;
      case "timers.setInterval":
        call2(this.timers.setInterval());
        return true;
      // One id space, one removal (scr_clear_interval serves both).
      case "timers.clearTimeout":
      case "timers.clearInterval":
        call1(this.timers.clear());
        return true;
      case "timers.unref":
        call1(this.timers.refOp(false));
        return true;
      case "timers.ref":
        call1(this.timers.refOp(true));
        return true;
      case "timers.hasRef":
        call1(this.timers.hasRef());
        return true;
      case "timers.queueMicrotask":
        call1(this.mtEnqueueHelper());
        return true;
      case "timers.queueMicrotaskDyn":
        this.walkExpr(e.args[0]!);
        code.call(this.mtEnqueueDynHelper());
        this.emitPendingCheck();
        return true;
      case "timers.refresh":
        call1(this.timers.refresh());
        return true;
      case "timers.setImmediate":
        call1(this.timers.setImmediate());
        return true;
      case "timers.clearImmediate":
        call1(this.timers.clearImmediate());
        return true;
      case "timers.immediateUnref":
        call1(this.timers.immRefOp(false));
        return true;
      case "timers.immediateRef":
        call1(this.timers.immRefOp(true));
        return true;
      case "timers.immediateHasRef":
        call1(this.timers.immHasRef());
        return true;
      // Not a "timers.*" name (it isn't node:timers surface), but the
      // SAME call1-a-queue-target shape, so it lives in this cluster
      // rather than growing its own dispatcher (nexttick.ts).
      case "process.nextTick":
        call1(this.nextTick.enqueue());
        return true;
      default:
        return false;
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitTimerCall: (typeof libcallTimersPart)["emitTimerCall"];
  }
}
