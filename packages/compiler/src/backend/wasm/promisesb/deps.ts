/* What promises.ts's PromiseBuilder needs from the emitter that owns
 * it: PromiseDeps. */
import { Code } from "../code.js";
import type { ValType } from "../module.js";

/** What the runtime needs from the emitter that owns it. Everything here
 * is resolved LAZILY (the first helper that needs it interns it), so a
 * module that mints a promise but never rejects one still pays for the
 * number formatter — the report is the only reader, and it is emitted
 * with the rest of the runtime. */
export interface PromiseDeps {
  /** The open struct every `%frame.<fn>` subtypes — what a waiter carries.
   * (The runtime never reads a frame; it hands it back to its resume.) */
  frameBase: () => number;
  /** The ONE resume signature's (closure struct, func type) pair. */
  resumeClos: () => { clos: number; fn: number };
  /** The exception cell's payload tags — the promise payload uses the
   * identical encoding, so a caught snapshot copies across field-wise. */
  tags: { f64: number; bool: number; str: number; obj: number };
  /** `(ref null any)` — the one slot every ref payload shares. */
  anyRef: ValType;
  /** The builtin-error struct: an OBJ payload's only shape. */
  errT: () => number;
  /** Consumes an i32 interval position, leaves 1 when it falls inside the
   * builtin Error hierarchy. The emitter owns it because the bounds are
   * its class graph's. */
  errInterval: (c: Code) => void;
  f64ToStr: () => number;
  errToStr: () => number;
  /** `(anyref) -> ()`: stages the text of a value of the dynamic world, as
   * an uncaught throw's report does (errors/uncaught.ts). */
  stageUncaughtRef: () => number;
  /** The output staging trio (stage/putc/flush) the report writes with. */
  out: () => { stage: number; putc: number; flush: number };
  lit: (c: Code, s: string) => void;
  /** INC-26 P1 drain site 6/6 (design §4.4): pushes code 1 and drains the
   * 'exit' listeners — emitter.ts's `%w.proc.exitDrain`, composed into one
   * zero-argument closure (the code is always 1 here, unlike
   * timers.ts's `drainAtQuiescence`, which needs 0-or-13) so this file
   * never needs to know the drain helper exists. A no-op for a module
   * that never reaches process.exit/onExit/offExit (emitter.ts's static
   * `needsExitDrain` prescan gates it, not this file). */
  exitDrainFatal: (c: Code) => void;
  /** INC-26 P1 (§3.2, process.onUnhandledRejection): the DEFAULT report
   * (`fallback`, a JS closure that emits `emitReport`'s OWN bytecode when
   * invoked during code generation — never a runtime call) is what this
   * file did unconditionally before P1; now it is what happens ONLY when
   * no listener is registered. `p`/`k` are the SAME locals `emitReport`
   * itself would use, so `fallback` can reference them directly. A no-op
   * wrapper (calls `fallback()` immediately) for a module that never
   * reaches process.onUnhandledRejection (emitter.ts's static
   * `needsUnhandledRejectionDispatch` prescan gates the real branch). */
  dispatchOrReport: (c: Code, p: number, k: number, fallback: () => void) => void;
  /** RULING P1-R5 (supersedes P1-R3's inline-at-attach shape): fire every
   * registered `process.on("rejectionHandled", ...)` listener with a
   * boxed dyn value — called from `drainPendingHandled` ONCE PER QUEUED
   * PROMISE, never from `subscribe`/`subscribeHandled` directly anymore
   * (the read-and-clear of `PROM_REPORTED_UNHANDLED` and the enqueue onto
   * the FIFO both live in THIS file now, needing no DI hook — they touch
   * only `promT` fields this file already owns). `promiseLocal` is the
   * CALLER's own local holding the promise ref (board #140, INC-26 B1: S076
   * RETIRED — the dyn boxing is now a DK.PROMISE-kind box over THIS ref,
   * never a fresh generic object, so identity survives; this file passes
   * its own `CUR` node's field-0 promise ref, never the node itself). A
   * no-op for a module that never reaches `process.onRejectionHandled`
   * (emitter.ts's static `needsRejectionHandledDispatch` prescan gates the
   * real branch). */
  fireRejectionHandled: (c: Code, promiseLocal: number) => void;
  /** RULING P1-R5: a plain TypeScript-level boolean (not a wasm value) —
   * emitter.ts's static `needsRejectionHandledDispatch` prescan, threaded
   * through so `subscribe`'s rejected branch can skip emitting the
   * check-and-clear-and-enqueue machinery ENTIRELY for a module that
   * never reaches `process.onRejectionHandled` (pays nothing for it,
   * same discipline as every other static gate in this pass), rather
   * than emitting always-false dead code. */
  needsRejectionHandled: () => boolean;
  /** Board #139 (INC-26 B1): the SAME TypeScript-level-boolean discipline
   * as needsRejectionHandled above, for settle()'s rejection branch — the
   * ledger-generation-counter increment (design-139-v2 §B term (ii)) must
   * NOT be emitted into settle() for a module where
   * emitCheckpointCore.needsListenerLoopTerm is false, or settle()'s own
   * bytecode (called by EVERY rejection, listener or not) would move for
   * every module that ever rejects a promise — breaking §C's byte-
   * identity guarantee for the common (no listener) case. */
  needsListenerLoopTerm: () => boolean;
  /** Unit B (AsyncLocalStorage — dc.ts): the global holding the current
   * AsyncContextFrame (anyref) in a module that reaches
   * AsyncLocalStorage, else null. When set, every waiter carries the frame
   * current when it was CREATED (hop/subscribe: an await, a `.then`, a
   * reaction, queueMicrotask — Node captures the frame when the job is
   * scheduled) and `drain` installs it around the job. Null keeps the
   * waiter type and those three functions byte-identical. Decided by a
   * static prescan, so it is stable before waiterT is interned. */
  alsCtx?: () => number | null;
}
