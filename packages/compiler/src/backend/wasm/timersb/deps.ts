/* What timers.ts's TimerBuilder needs from the emitter that owns it:
 * TimerDeps. */
import { Code } from "../code.js";

/** What the runtime needs from the emitter that owns it. */
export interface TimerDeps {
  /** The `() => void` closure pair EVERY timer callback arrives as — the
   * frontend adapts parameterized callbacks through its own wrappers
   * before the libCall, so this runtime only ever calls zero-argument
   * void closures. */
  voidClos: () => { clos: number; fn: number };
  /** `tsinter.now`'s import index (milliseconds, f64). */
  now: () => number;
  /** The exception cell's kind tag: nonzero after a callback means the
   * throw was UNCAUGHT and the program is over (SEMANTICS.md S007). */
  excKind: () => number;
  /** %w.err.reportUncaught() — prints "Uncaught <rendered cell>" to fd 2
   * then traps; never returns. GATE FIX C5's shared reporter (emitter.ts),
   * the same one `_start`'s post-entry check calls — S007's macrotask
   * half gets the identical treatment as its synchronous half. */
  reportUncaught: () => number;
  /** Right before the callback is called: nobody above it is left to handle
   * its error, which is reported (errors/unwound.ts, emitHeard). */
  beforeCallback: (c: Code) => void;
  /** One microtask checkpoint — drain, then the unhandled-rejection
   * report — emitted inline. A module with no promise surface emits
   * nothing here, which is what keeps a timer-only program free of the
   * promise runtime. */
  checkpoint: (c: Code) => void;
  /** INC-26 P1 (design §4.3(b)/§4.2): pushes `_status`'s own 0/13 verdict
   * then drains the 'exit' listeners with it — assembler/loop/exit-status.ts's
   * `emitCurrentStatusCode` + `%w.proc.exitDrain` composed into ONE
   * closure so this file never needs to know either exists. Called at
   * BOTH of `%w.tick`'s -1 (quiescent) return sites below — they are
   * structurally different (an early `return` inside a nested `if` vs.
   * the function's own implicit tail value), which is exactly why this
   * is a closure invoked at each site rather than one shared code path:
   * getting the surrounding control flow right at each site is this
   * file's job, not the drain's. A module that never reaches
   * `process.exit`/`onExit`/`offExit` gets a no-op here (emitter.ts
   * gates the whole call away for such a module). */
  drainAtQuiescence: (c: Code) => void;
  /** INC-28 U2, event modules only (read only when `loop()` is built):
   * emits the POLL phase — every queued host event delivered, each
   * followed by its own listeners' death check and checkpoint. */
  poll?: (c: Code) => void;
  /** INC-28 U2, event modules only: the i32 global counting ref'd
   * children whose exit has not been delivered — liveness's third term. */
  childRefLive?: () => number;
  /** INC-29 U1, net modules only (instead of childRefLive): pushes an i32,
   * nonzero while an active handle or request holds the loop (netb/loop.ts's
   * alive). */
  netAlive?: (c: Code) => void;
  /** INC-29 U1, net modules only: libuv's closing-handles phase, run after
   * the check phase (netb/loop.ts's closing). */
  closing?: (c: Code) => void;
  /** INC-29 U1, net modules only: pushes an i32, nonzero while a closed
   * handle's callback is still to run (uv__backend_timeout answers 0). */
  closingPending?: (c: Code) => void;
  /** INC-29 U1 (review), net modules only: one uv__run_pending pass
   * (netb/loop.ts's pending; leaves an i32 on the stack, dropped here). */
  pending?: (c: Code) => void;
  /** INC-29 U1 (review), net modules only: pushes an i32, nonzero while the
   * pending queue holds a fed handle (uv__backend_timeout answers 0). */
  pendingQueued?: (c: Code) => void;
  /** Units G1-G3 (hostev.ts), in a child_process or net module that also
   * reaches a host-event surface: pushes an i32, nonzero while one of those
   * surfaces holds the loop — OR'd into the third liveness term. */
  extraAlive?: (c: Code) => void;
}
