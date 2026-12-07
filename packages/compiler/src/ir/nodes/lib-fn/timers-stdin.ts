/* Timers, process events and exit, and stdin: the IrLibFn members from
 * "timers.setTimeout" to "stdin.nextChunk". One family of the IrLibFn union
 * (../lib-fn.ts), which is the union of its families, each a contiguous run
 * of the members in their original order. Internal: the ir barrel does not
 * re-export this module, so the family's name is not part of the public `ir`
 * namespace. Member prefixes, in order of first appearance: timers, process,
 * perf, stdin. */

export type IrLibFnTimersStdin =
  | "timers.setTimeout"
  /** The repeating timer pair. setInterval takes (callback, ms) like
   * setTimeout and RETURNS the f64 handle the fallback declarations
   * promise (ids start at 1, so truthiness narrowing works); the loop
   * owns the callback until clearInterval removes the entry (eagerly — a
   * live interval keeps the loop alive, a cleared one releases it, like
   * Node). Neither throws; a throw ESCAPING an interval callback ends the
   * program like a setTimeout throw. */
  | "timers.setInterval"
  | "timers.clearInterval"
  /** setTimeout WITH a clear handle (the f64 id) — the clearable/unref-able
   * one-shot; clearTimeout cancels it, .unref() drops it from loop
   * liveness. The plain timers.setTimeout stays the handle-less
   * fire-and-forget. */
  | "timers.setTimeoutHandle"
  | "timers.clearTimeout"
  /** Timeout.unref()/ref()/hasRef() — loop-liveness bookkeeping over the
   * handle id. unref/ref RETURN the handle (f64) for chaining; hasRef
   * returns bool. */
  | "timers.unref"
  | "timers.ref"
  | "timers.hasRef"
  /** Timeout.refresh() — re-arm to now + the original delay (from the
   * heap or from inside the firing callback; a one-shot that fired on an
   * earlier turn is gone and no-ops — documented divergence). Returns
   * the handle for chaining like unref/ref. */
  | "timers.refresh"
  /** setImmediate/clearImmediate — Node's check phase: callbacks run
   * once per loop turn AFTER due timers, FIFO, and immediates queued
   * mid-phase wait for the next turn. setImmediate returns the f64
   * handle (its own id space — clearTimeout of an Immediate no-ops,
   * like Node); the Immediate ref trio mirrors the Timeout one (an
   * unref'd pending immediate neither keeps the loop alive nor fires
   * once nothing reffed remains). */
  | "timers.setImmediate"
  | "timers.clearImmediate"
  | "timers.immediateUnref"
  | "timers.immediateRef"
  | "timers.immediateHasRef"
  /** queueMicrotask (scr_async.c): the callback enters the SAME FIFO
   * promise continuations ride — one microtask order, like V8's queue —
   * and a throw is an UNCAUGHT exception (never a rejection).
   * timers.queueMicrotask takes an owned zero-param closure and never
   * throws; the Dyn form (checked-dynamic arguments — the mustCall
   * wrapper, the suite's invalid-input probes) throws Node's
   * ERR_INVALID_ARG_TYPE synchronously on a non-function value and calls
   * the function with zero arguments at drain. */
  | "timers.queueMicrotask"
  | "timers.queueMicrotaskDyn"
  /** The tolerated non-handle clear (`clearTimeout(null)`,
   * `clearInterval({})`, zero-argument forms): Node silently ignores
   * anything that is not a live handle — a VOID no-op the emitter drops
   * (only syntactically side-effect-free arguments take this path). */
  | "timers.clearNoop"
  /** process.nextTick(cb, ...args) — the user tick queue. args: [cb
   * (() => void; trailing call arguments ride the timer surface's
   * interned dyn thunk)]. Ticks drain BEFORE promise jobs at every loop
   * checkpoint, to joint exhaustion with them (Node's tick-then-
   * microtask order); ticks enqueued by station listeners run at the
   * NEXT checkpoint (the stream-tick station divergence, SEMANTICS.md).
   * Pending ticks are always-ready work — the loop neither sleeps nor
   * exits while any exist; ticks scheduled from 'exit' listeners never
   * run (Node). The enqueue itself never throws. */
  | "process.nextTick"
  /** The process introspection statics. uptime: seconds since the
   * binary's own start (fractional — a load-time monotonic anchor).
   * availableMemory/constrainedMemory: libuv's numbers (free-ish bytes;
   * the cgroup cap or 0). cpuUser/cpuSystem (+ threadCpu twins): the
   * process/thread CPU clocks in microseconds — the frontend composes
   * the {user, system} records. The *Diff forms answer current − prev
   * for one field; cpuPrevValidate throws Node's ERR_INVALID_ARG_VALUE
   * RangeError for negative/non-finite prev fields (user first, then
   * system — Node's order; MAY THROW). rusage(idx): one
   * process.resourceUsage() field by canonical index (Node's units).
   * activeResources: the loop's own bookkeeping — 'Timeout' per armed
   * (or firing, uncleared) timer, 'Immediate' per queued unfired
   * immediate; unmodeled resource kinds are absent (SEMANTICS.md). */
  | "process.uptime"
  /** perf_hooks performance.now(): fractional ms since process start. */
  | "perf.now"
  | "process.availableMemory"
  | "process.constrainedMemory"
  | "process.cpuUser"
  | "process.cpuSystem"
  | "process.cpuUserDiff"
  | "process.cpuSystemDiff"
  | "process.threadCpuUser"
  | "process.threadCpuSystem"
  | "process.threadCpuUserDiff"
  | "process.threadCpuSystemDiff"
  | "process.cpuPrevValidate"
  | "process.rusage"
  | "process.activeResources"
  /** Process signal events — process.on/once/off("SIGINT" | "SIGTERM").
   * args: [signo f64 (the frontend bakes the POSIX number), cb, once
   * bool] for on; [signo, cb] for off (cb borrowed, removed by pointer
   * identity — Node's removeListener contract). Handlers run as
   * macrotasks at loop turns; watching replaces the default disposition
   * and removing the last listener restores it; signal listeners never
   * keep the loop alive (Node). Zero-param callbacks only (the ambient
   * shape). Never throw. */
  | "process.onSignal"
  | "process.offSignal"
  /** The process 'exit' event — process.on/once/off("exit"). args: [cb,
   * once bool] / [cb]. Listeners run SYNCHRONOUSLY at termination
   * (normal exit, process.exit(), the uncaught/unhandled exit-1 paths)
   * with the exit code; anything they schedule never runs, like Node.
   * Callback shapes: () => void or (code: number) => void — the emitter
   * picks the runtime adapter. Never throw. */
  | "process.onExit"
  | "process.offExit"
  /** process.stdin listener registration — stdin.on/once("data" | "end" |
   * "error", cb). args: [cb, once bool]. data callbacks: () => void or
   * (chunk: Uint8Array) => void; end: () => void; error: () => void or
   * (err: Error) => void (the child error adapters are reused). While a
   * data listener (or a parked for-await chunk promise) exists, stdin
   * keeps the loop alive — Node's flowing-stdin keep-alive. Never
   * throw. */
  | "stdin.onData"
  | "stdin.onEnd"
  | "stdin.onError"
  /** The for-await chunk source over process.stdin: no args, result
   * Promise<Uint8Array> (+1). Fulfills with the next arrived chunk; the
   * EMPTY bytes value is the done sentinel (POSIX reads never deliver
   * empty data chunks), which the for-await desugar turns into loop
   * exit. Never throws itself; awaiting it re-throws nothing (stdin
   * errors surface through 'error' listeners, not the iterator). */
  | "stdin.nextChunk";
