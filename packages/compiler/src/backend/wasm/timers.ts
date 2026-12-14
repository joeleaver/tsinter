/* The timer runtime and the event loop the host pumps: a min-heap of
 * armed timers, a FIFO of immediates, and `%w.tick` — one turn of the
 * deleted C runtime's event loop with the sleep taken OUT and handed to the
 * embedder (abi.ts's `_tick` contract). Emitted lazily, like every other
 * helper family here: a module that neither arms a timer nor starts an
 * asynchronous child gets none of this, and exports neither `_tick` nor
 * `_loop`.
 *
 * EVENT MODULES. A module that reaches child_process's asynchronous spawn
 * (an EVENT MODULE, abi.ts) always gets this machinery, whether or not it
 * arms a timer, and exports `_loop` INSTEAD of `_tick`: `%w.loop` (loop()
 * below) is a transcription of libuv's uv_run with a POLL phase that
 * delivers the host's queued child events before the check and timers
 * phases. Every other timer module keeps `%w.tick` and `_tick` unchanged.
 *
 * WHY THE LOOP INVERTS. The native runtime owns its own clock: it sleeps
 * to the next deadline and runs what came due. A .wasm module cannot sleep
 * — it has no thread to block and no clock but what the host hands it — so
 * the loop turns inside out. `_tick(now)` runs everything that is due AT
 * `now` and RETURNS the next deadline; the host does the waiting and calls
 * back. The phases inside one call are Node's, in Node's order (microtask
 * checkpoint → due timers → check phase), and the return value is exactly
 * the `due` the C loop would have slept until.
 *
 * PORTED EXACTLY (the deleted C runtime's loop, and Node's
 * lib/internal/timers.js behind it), because these are the observable rules:
 *
 *   - DELAY COERCION. `!(ms >= 1)` (NaN, negative, sub-millisecond) and
 *     anything past TIMEOUT_MAX (2^31-1, +Infinity included) become 1;
 *     everything else TRUNCATES to integer milliseconds. So 1, 1.8, 1.1
 *     and 0.5 all land in the 1ms bucket and fire in REGISTRATION order.
 *   - ORDER. The heap is keyed on (deadline, seq) with a monotonic seq, so
 *     equal deadlines are FIFO by arm time — including re-armed intervals,
 *     which take a FRESH seq and therefore queue behind timers armed
 *     earlier for the same instant.
 *   - CLEAR IS EAGER. clearTimeout/clearInterval remove the entry from the
 *     heap immediately: a cleared one-hour interval must let the program
 *     exit NOW, not at its next deadline. The reffed COUNT moves with it.
 *   - LIVENESS COUNTS ONLY REF'D WORK. `unref()` drops a timer from the
 *     count that keeps the loop alive; the timer stays ARMED and still
 *     fires if the loop runs on for other reasons. That is why the next
 *     deadline is the earliest of ANY armed timer while the exit decision
 *     reads the reffed counts alone.
 *   - FIRING FLAGS. A timer is OUT of the heap while its callback runs, so
 *     clear/ref/unref/refresh naming the RUNNING timer cannot find it in
 *     the heap; four globals carry those calls to the re-arm that follows
 *     the callback. An interval re-arms to POST-CALLBACK now + period (no
 *     catch-up bursts); `refresh()` re-arms a one-shot to now + its
 *     ORIGINAL delay, which is why the entry stores that delay.
 *   - A THROW KILLS THE PROGRAM. An uncaught exception out of a timer or
 *     immediate callback traps (SEMANTICS.md S007) — and a repeating
 *     interval does NOT re-arm, because the process is already dead.
 *   - THE CHECK PHASE SNAPSHOTS ITS END. Immediates queued BEFORE the
 *     phase run FIFO; ones a callback queues wait for the next turn, so a
 *     setImmediate chain cannot starve timers. Microtasks drain fully
 *     between callbacks.
 *
 * ONE PLACE THIS FOLLOWS NODE AND NOT THE C RUNTIME. The C loop decided
 * unhandled rejections at the top of a checkpoint, and its timers phase
 * only returned there when a callback left MICROTASKS ready — so a
 * rejection raised by a timer with no waiters let the next same-deadline
 * timer run first. Node's `runNextTicks` runs after EVERY timer callback
 * and processes rejections there, so the program dies before that second
 * callback. `_tick` checkpoints after every callback, which is Node's
 * answer; Node is the oracle.
 *
 * THE CLOCK. Arming reads the host's `tsinter.now` import — scr_now_ms()'s
 * place — never `_tick`'s parameter, so a timer armed during `_start` (no
 * tick is running) and one armed inside a callback agree on what time it
 * is. The DUE comparison uses the parameter, exactly as the C loop
 * compares against the `now` it took after its sleep. */
import { F64, I32, ModuleBuilder, type ValType } from "./module.js";
import type { TimerDeps } from "./timersb/deps.js";
import {
  initI32,
  initF64,
  initNull,
} from "./timersb/layout.js";
import { installPart } from "../../partial-class/install-part.js";
import { timersHeapPart } from "./timersb/heap.js";
import { timersTimeoutsPart } from "./timersb/timeouts.js";
import { timersImmediatesPart } from "./timersb/immediates.js";
import { timersPumpPart } from "./timersb/pump.js";

export class TimerBuilder {
  readonly fns = new Map<string, number>();
  timerTField: number | null = null;
  heapTField: number | null = null;
  immTField: number | null = null;
  heapG: {
    arr: number;
    len: number;
    seq: number;
    nextId: number;
    reffed: number;
    firingId: number;
    firingCleared: number;
    firingReffed: number;
    firingRefresh: number;
  } | null = null;
  immG: { head: number; tail: number; nextId: number; pending: number; reffed: number } | null = null;
  loopStartedG: number | null = null;

  constructor(
    readonly mb: ModuleBuilder,
    readonly deps: TimerDeps,
  ) {}

  cached(name: string, build: () => number): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = build();
    this.fns.set(name, idx);
    return idx;
  }

  /* ── types ─────────────────────────────────────────────────────────── */

  get timerT(): number {
    if (this.timerTField === null) {
      // The closure pair is resolved BEFORE the entry is reserved: a
      // selfStructType's `make` may not intern a type (module.ts).
      const cb: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.voidClos().clos };
      this.timerTField = this.mb.selfStructType("%w.timer", () => [
        { storage: F64, mutable: true }, // deadline
        { storage: F64, mutable: true }, // seq
        { storage: cb, mutable: false },
        { storage: F64, mutable: false }, // repeat
        { storage: F64, mutable: false }, // id
        { storage: I32, mutable: true }, // reffed
        { storage: F64, mutable: false }, // delay
      ]);
    }
    return this.timerTField;
  }

  timerRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.timerT };
  }

  /** The heap's backing store — grown by copy, like the vector runtime. */
  get heapT(): number {
    this.heapTField ??= this.mb.arrayType(this.timerRef(), true);
    return this.heapTField;
  }

  heapRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.heapT };
  }

  get immT(): number {
    if (this.immTField === null) {
      const cb: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.voidClos().clos };
      // Same rule as timerT: `cb` above is resolved first, so `make`
      // interns nothing but the entry it is handed.
      this.immTField = this.mb.selfStructType("%w.immediate", (self) => [
        { storage: cb, mutable: true },
        { storage: F64, mutable: false },
        { storage: I32, mutable: true },
        { storage: { kind: "ref", nullable: true, typeIndex: self }, mutable: true },
      ]);
    }
    return this.immTField;
  }

  immRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.immT };
  }

  /* ── globals ───────────────────────────────────────────────────────── */

  g(): NonNullable<typeof this.heapG> {
    if (this.heapG === null) {
      const heapT = this.heapT;
      this.heapG = {
        arr: this.mb.addGlobal(this.heapRef(), true, initNull(heapT)),
        len: this.mb.addGlobal(I32, true, initI32(0)),
        seq: this.mb.addGlobal(F64, true, initF64(0)),
        // Handle ids start at 1 so truthiness narrowing works on a
        // `Timeout | null` binding; setInterval and setTimeoutHandle
        // SHARE the space (clearTimeout of an interval works, like Node).
        nextId: this.mb.addGlobal(F64, true, initF64(1)),
        reffed: this.mb.addGlobal(I32, true, initI32(0)),
        firingId: this.mb.addGlobal(F64, true, initF64(0)),
        firingCleared: this.mb.addGlobal(I32, true, initI32(0)),
        firingReffed: this.mb.addGlobal(I32, true, initI32(0)),
        firingRefresh: this.mb.addGlobal(I32, true, initI32(0)),
      };
    }
    return this.heapG;
  }

  i(): NonNullable<typeof this.immG> {
    if (this.immG === null) {
      const immT = this.immT;
      this.immG = {
        head: this.mb.addGlobal(this.immRef(), true, initNull(immT)),
        tail: this.mb.addGlobal(this.immRef(), true, initNull(immT)),
        // Immediates ride their OWN id space (clearTimeout of an
        // Immediate is a no-op, like Node); ++seq, so the first is 1.
        nextId: this.mb.addGlobal(F64, true, initF64(0)),
        pending: this.mb.addGlobal(I32, true, initI32(0)),
        reffed: this.mb.addGlobal(I32, true, initI32(0)),
      };
    }
    return this.immG;
  }

  /** INC-26 P3 (design-host-v7.txt §3.2, brief-p3-v2.md §3.2/rev-26 A-8):
   * READ-ONLY accessors onto the FOUR existing i32 globals
   * `process.activeResources` needs — no new state, no behaviour change.
   * Node EXCLUDES unref'd handles from `getActiveResourcesInfo()`
   * (measured), so the REFFED counters (not the armed/total counts) are
   * exactly the right ones: `timeoutReffedG` (armed, ref'd Timeouts) plus
   * `firingReffedG`/`firingClearedG` (a FIRING, uncleared Timeout counts
   * as active too — Node's own Timeout lifetime, as the C runtime
   * mirrored it), and `immediateReffedG` (queued, ref'd, unfired Immediates —
   * a FIRED immediate no longer counts). Calling this on a module that
   * never otherwise touches a timer/immediate lazily allocates these
   * globals for the first time (`g()`/`i()`'s own idiom) — harmless dead
   * weight in a module that never arms one, the same "unused import costs
   * nothing" stance the host-fact prescans already rely on.
   * `firingIdG` is included ALONGSIDE `firingReffedG`/`firingClearedG`
   * because the latter two are STALE outside an actual firing episode
   * (`%w.tick`'s own pop-loop, read in full: `firingId` is set non-zero
   * immediately before the callback and reset to exactly 0 immediately
   * after, unconditionally — timers.ts:1199/1266-1267 — while
   * `firingReffed`/`firingCleared` simply carry whatever the LAST firing
   * episode left them at). Reading the "firing, uncleared" bonus without
   * gating on `firingId !== 0` would double-count a timer that already
   * finished firing and re-armed. */
  reffedCounters(): {
    timeoutReffedG: number;
    firingIdG: number;
    firingReffedG: number;
    firingClearedG: number;
    immediateReffedG: number;
  } {
    const heap = this.g();
    const imm = this.i();
    return {
      timeoutReffedG: heap.reffed,
      firingIdG: heap.firingId,
      firingReffedG: heap.firingReffed,
      firingClearedG: heap.firingCleared,
      immediateReffedG: imm.reffed,
    };
  }
}

/* TimerBuilder's methods that live in part files (timersb/, partial-class/install-part.ts). */
installPart(TimerBuilder, timersHeapPart);
installPart(TimerBuilder, timersTimeoutsPart);
installPart(TimerBuilder, timersImmediatesPart);
installPart(TimerBuilder, timersPumpPart);
