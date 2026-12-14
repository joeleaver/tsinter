/* Assembler part: the event-loop checkpoints: the first one after the
 * entry returns, every steady-state one, their shared core, and the
 * top-level-await root's stop.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { PROM_STATE } from "../../promisesb/fields.js";
import { Code } from "../../code.js";
import { I32 } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const loopCheckpointPart = {
  rootGlobal(): number | null {
    if (!this.asyncEntry) return null;
    this.rootField ??= this.mb.addGlobal(this.proms.promRef(), true, (w) => {
      w.u8(0xd0); // ref.null $promise
      w.sleb(this.proms.promT);
    });
    return this.rootField;
  },

  /** One STEADY-STATE checkpoint — every later one: `_tick` after every
   * macrotask callback, and any nextTick or microtask job settled from
   * within one. `timers.ts`'s checkpoint dep routes here. See
   * emitCheckpointCore for the two-queue fixpoint; `_start`'s own first
   * checkpoint is emitFirstCheckpoint, below. */
  emitCheckpoint(c: Code): void {
    this.emitCheckpointCore(c, false);
    this.emitIslandCheckpoint(c);
  },

  /** The FIRST checkpoint only — `_start`, once, right after the entry
   * returns. See emitCheckpointCore's header for why this one differs. */
  emitFirstCheckpoint(c: Code): void {
    this.emitCheckpointCore(c, true);
    this.emitIslandCheckpoint(c);
  },

  invokedFlagGlobal(): number {
    this.invokedFlagField ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41); // i32.const 0
      w.sleb(0);
    });
    return this.invokedFlagField;
  },

  emitCheckpointCore(c: Code, isFirst: boolean): void {
    const hasProms = this.promsField !== null;
    const hasTicks = this.nextTickField !== null;
    if (!hasProms && !hasTicks) return;
    // Board #139 call sites, cited by SYMBOL (this function's own two
    // branches), never by worktree line number (N-6): four total, two
    // per branch below — this IS the complete, closed set (grep-verified;
    // rootReport() is a separate function for the TLA module root, which
    // is marked observed at birth and never reaches report()'s walk).
    if (!hasTicks) {
      if (!this.needsListenerLoopTerm) {
        // UNCHANGED from before this pass — byte-identical for a
        // listener-free hasProms module (design-139-v2 §C).
        // That holds only without a module root: a top-level-await root
        // now checks right after the drain (board #196, the header above).
        c.call(this.proms.drain());
        this.emitRootCheck(c);
        if (this.needsRejectionHandledDispatch) c.call(this.proms.drainPendingHandled());
        c.call(this.proms.report());
        return;
      }
      // Board #139: the no-ticks branch becomes a fixed-point loop on
      // INVOKED alone — Node's `while (!queue.isEmpty() || (hasRejection
      // ToWarn() && processPromiseRejections()))` with the tick-queue
      // disjunct dropped (there is no tick queue in this branch) and the
      // guard dropped (sound — see nexttick.ts's header). ORDER unchanged:
      // microtasks → handled-dispatch → report (P1-R5).
      c.loop();
      c.call(this.proms.drain());
      this.emitRootCheck(c);
      c.i32Const(0);
      c.globalSet(this.invokedFlagGlobal());
      if (this.needsRejectionHandledDispatch) {
        c.call(this.proms.drainPendingHandledInvoked());
        c.globalGet(this.invokedFlagGlobal());
        c.i32Or();
        c.globalSet(this.invokedFlagGlobal());
      }
      c.call(this.proms.reportInvoked());
      c.globalGet(this.invokedFlagGlobal());
      c.i32Or();
      c.globalSet(this.invokedFlagGlobal());
      c.globalGet(this.invokedFlagGlobal());
      c.brIf(0);
      c.end();
      return;
    }
    if (isFirst && hasProms) {
      c.call(this.proms.drain());
      this.emitRootCheck(c);
    }
    if (!this.needsListenerLoopTerm) {
      // UNCHANGED from before this pass — byte-identical for a
      // listener-free module that only reaches nextTick directly
      // (design-139-v2 §C).
      // That holds only without a module root: a top-level-await root
      // now checks right after each drain (board #196, the header above).
      c.loop();
      c.call(this.nextTick.drain());
      if (hasProms) {
        c.call(this.proms.drain());
        this.emitRootCheck(c);
      }
      c.globalGet(this.nextTick.headGlobal());
      c.refIsNull();
      c.i32Eqz();
      c.brIf(0);
      c.end();
      if (hasProms) {
        if (this.needsRejectionHandledDispatch) c.call(this.proms.drainPendingHandled());
        c.call(this.proms.report());
      }
      return;
    }
    // Board #139: handled-dispatch + report move FROM AFTER this loop TO
    // INSIDE it (ORDER unchanged: ticks → microtasks → handled → report,
    // P1-R5), and the loop's own condition widens from "tick queue
    // non-empty" alone to "tick queue non-empty OR INVOKED" — Node's own
    // loop, verbatim (nexttick.ts's header).
    c.loop();
    c.call(this.nextTick.drain());
    if (hasProms) {
      c.call(this.proms.drain());
      this.emitRootCheck(c);
    }
    c.i32Const(0);
    c.globalSet(this.invokedFlagGlobal());
    if (hasProms) {
      if (this.needsRejectionHandledDispatch) {
        c.call(this.proms.drainPendingHandledInvoked());
        c.globalGet(this.invokedFlagGlobal());
        c.i32Or();
        c.globalSet(this.invokedFlagGlobal());
      }
      c.call(this.proms.reportInvoked());
      c.globalGet(this.invokedFlagGlobal());
      c.i32Or();
      c.globalSet(this.invokedFlagGlobal());
    }
    c.globalGet(this.nextTick.headGlobal());
    c.refIsNull();
    c.i32Eqz();
    c.globalGet(this.invokedFlagGlobal());
    c.i32Or();
    c.brIf(0);
    c.end();
  },

  /** The top-level-await root's own stop, factored out of
   * emitCheckpointCore so both the single-queue and two-queue paths share
   * it verbatim. A no-op program with no module root (rootGlobal() null)
   * emits nothing at all, as before. */
  emitRootCheck(c: Code): void {
    const root = this.rootGlobal();
    if (root === null) return;
    c.globalGet(root);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.globalGet(root);
    c.structGet(this.proms.promT, PROM_STATE);
    c.i32Const(2);
    c.i32Eq();
    c.ifVoid();
    c.globalGet(root);
    c.call(this.proms.rootReport()); // renders, then traps
    c.end();
    c.end();
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    rootGlobal: (typeof loopCheckpointPart)["rootGlobal"];
    emitCheckpoint: (typeof loopCheckpointPart)["emitCheckpoint"];
    emitFirstCheckpoint: (typeof loopCheckpointPart)["emitFirstCheckpoint"];
    invokedFlagGlobal: (typeof loopCheckpointPart)["invokedFlagGlobal"];
    emitCheckpointCore: (typeof loopCheckpointPart)["emitCheckpointCore"];
    emitRootCheck: (typeof loopCheckpointPart)["emitRootCheck"];
  }
}
