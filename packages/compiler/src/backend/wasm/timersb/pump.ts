/* TimerBuilder part: the pump: a callback's call and death check, the
 * timers and check phases, %w.tick (one turn, the host sleeping
 * between) and %w.loop (an event module's uv_run).
 *
 * Installed on TimerBuilder.prototype by installPart (timers.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import {
  T_DEADLINE,
  T_SEQ,
  T_CB,
  T_REPEAT,
  T_ID,
  T_REFFED,
  T_DELAY,
  I_CB,
  I_REFFED,
  I_NEXT,
  initI32,
} from "./layout.js";
import type { TimerBuilder } from "../timers.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const timersPumpPart = {
  /* ── the pump ──────────────────────────────────────────────────────── */

  /** Invoke a `() => void` closure sitting in local `L`. */
  emitCall(c: Code, L: number, field: number, structT: number): void {
    const pair = this.deps.voidClos();
    c.localGet(L);
    c.structGet(structT, field); // arg0: the closure itself
    c.localGet(L);
    c.structGet(structT, field);
    c.structGet(pair.clos, 0);
    this.deps.beforeCallback(c);
    c.callRef(pair.fn);
  },

  /** An uncaught throw out of a callback ends the program: the trap IS
   * this tier's exit-1 channel (SEMANTICS.md S007). GATE FIX C5: reports
   * before it traps, same as `_start`'s own post-entry check — the two
   * are `_tick`'s and %main's halves of the same S007 uncaught path, and
   * now share the same reporter. */
  emitDeathCheck(c: Code): void {
    c.globalGet(this.deps.excKind());
    c.ifVoid();
    c.call(this.deps.reportUncaught());
    c.end();
  },

  /** The timers phase, shared by `%w.tick` and `%w.loop`: every timer due
   * at the f64 in local `NOW` fires, earliest first (local `T` is scratch).
   * Emitted verbatim from where `%w.tick` used to inline it. */
  emitTimersPhase(c: Code, NOW: number, T: number, pop: number, push: number): void {
    const g = this.g();
    // 2. The timers phase. Each callback is followed by its own
    // checkpoint, so a promise settled by a timer resumes before the
    // NEXT timer fires.
    c.block();
    c.loop();
    c.globalGet(g.len);
    c.i32Eqz();
    c.brIf(1);
    this.slot(c, () => c.i32Const(0));
    c.structGet(this.timerT, T_DEADLINE);
    c.localGet(NOW);
    c.f64Gt();
    c.brIf(1);
    c.call(pop);
    c.localSet(T);
    // The entry is OUT of the heap while its callback runs; the flags
    // carry clear/ref/unref/refresh of its own id to the re-arm.
    c.localGet(T);
    c.structGet(this.timerT, T_ID);
    c.f64Const(0);
    c.f64Ne();
    c.ifVoid();
    c.localGet(T);
    c.structGet(this.timerT, T_ID);
    c.globalSet(g.firingId);
    c.i32Const(0);
    c.globalSet(g.firingCleared);
    c.localGet(T);
    c.structGet(this.timerT, T_REFFED);
    c.globalSet(g.firingReffed);
    c.i32Const(0);
    c.globalSet(g.firingRefresh);
    c.end();
    this.emitCall(c, T, T_CB, this.timerT);
    // Re-arm — never after a throw: the process is already dead, so a
    // repeating interval does not get another tick.
    c.localGet(T);
    c.structGet(this.timerT, T_ID);
    c.f64Const(0);
    c.f64Ne();
    c.globalGet(g.firingCleared);
    c.i32Eqz();
    c.i32And();
    c.globalGet(this.deps.excKind());
    c.i32Eqz();
    c.i32And();
    c.ifVoid();
    {
      const rearm = (delay: () => void): void => {
        c.localGet(T);
        c.call(this.deps.now());
        delay();
        c.f64Add();
        c.structSet(this.timerT, T_DEADLINE);
        c.localGet(T);
        c.globalGet(g.seq);
        c.structSet(this.timerT, T_SEQ);
        c.globalGet(g.seq);
        c.f64Const(1);
        c.f64Add();
        c.globalSet(g.seq);
        // The ref state carries across ticks: a self-unref'd interval
        // stays unref'd.
        c.localGet(T);
        c.globalGet(g.firingReffed);
        c.structSet(this.timerT, T_REFFED);
        c.localGet(T);
        c.call(push);
      };
      c.localGet(T);
      c.structGet(this.timerT, T_REPEAT);
      c.f64Const(0);
      c.f64Gt();
      c.ifVoid();
      // An interval re-arms relative to the POST-callback clock — no
      // catch-up burst after a slow callback (libuv's uv_timer repeat).
      rearm(() => {
        c.localGet(T);
        c.structGet(this.timerT, T_REPEAT);
      });
      c.else_();
      c.globalGet(g.firingRefresh);
      c.ifVoid();
      rearm(() => {
        c.localGet(T);
        c.structGet(this.timerT, T_DELAY);
      });
      c.end();
      c.end();
    }
    c.end();
    c.f64Const(0);
    c.globalSet(g.firingId);
    this.emitDeathCheck(c);
    this.deps.checkpoint(c);
    c.br(0);
    c.end();
    c.end();
  },

  /** The check phase, shared by `%w.tick` and `%w.loop` (locals `N` and
   * `END` are scratch). Emitted verbatim from where `%w.tick` used to
   * inline it. */
  emitCheckPhase(c: Code, N: number, END: number): void {
    const i = this.i();
    // 3. The check phase: immediates queued BEFORE it run FIFO; ones a
    // callback queues wait for the next turn, so a setImmediate chain
    // cannot starve the timers phase.
    c.globalGet(i.pending);
    c.i32Const(0);
    c.i32GtS();
    c.ifVoid();
    c.globalGet(i.tail);
    c.localSet(END);
    c.block();
    c.loop();
    c.globalGet(i.head);
    c.refIsNull();
    c.brIf(1);
    c.globalGet(i.head);
    c.localSet(N);
    c.localGet(N);
    c.structGet(this.immT, I_NEXT);
    c.globalSet(i.head);
    c.globalGet(i.head);
    c.refIsNull();
    c.ifVoid();
    c.refNull(this.immT);
    c.globalSet(i.tail);
    c.end();
    c.localGet(N);
    c.refNull(this.immT);
    c.structSet(this.immT, I_NEXT);
    c.localGet(N);
    c.structGet(this.immT, I_CB);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    this.emitUnreff(c, i.pending);
    c.localGet(N);
    c.structGet(this.immT, I_REFFED);
    c.ifVoid();
    c.localGet(N);
    c.i32Const(0);
    c.structSet(this.immT, I_REFFED);
    this.emitUnreff(c, i.reffed);
    c.end();
    this.emitCall(c, N, I_CB, this.immT);
    this.emitDeathCheck(c);
    this.deps.checkpoint(c);
    c.end();
    c.localGet(N);
    c.localGet(END);
    c.refEq();
    c.brIf(1);
    c.br(0);
    c.end();
    c.end();
    c.end();
  },

  /** `%w.tick(now) -> next` — ONE loop turn (see the header). The return
   * is the `due` the C loop would sleep until: a deadline in the future,
   * `now` itself when there is ready work (immediates), or -1 when
   * nothing ref'd is left and the program is over. */
  tick(): number {
    return this.cached("tick", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([F64], [F64]), "%w.tick");
      const pop = this.pop();
      const push = this.push();
      const g = this.g();
      const i = this.i();
      const c = new Code();
      const NOW = 0, T = 1, N = 2, END = 3;

      // 1. The checkpoint: microtasks to exhaustion, then the
      // unhandled-rejection decision — Node's order, at the END of a
      // complete checkpoint and BEFORE advancing to timers.
      this.deps.checkpoint(c);

      this.emitTimersPhase(c, NOW, T, pop, push);

      this.emitCheckPhase(c, N, END);

      // 4. The answer. Liveness counts only REF'D work: parked promise
      // frames and unref'd timers never hold the loop, and armed-but-
      // unref'd timers left behind simply drop (scr_timers_teardown).
      c.globalGet(g.reffed);
      c.i32Eqz();
      c.globalGet(i.reffed);
      c.i32Eqz();
      c.i32And();
      c.ifVoid();
      // INC-26 P1 drain site 2/6: quiescent (nothing ref'd left) — the
      // early return taken when neither timers nor immediates hold the
      // loop. `_status`'s own 0/13 verdict, then the 'exit' listeners.
      this.deps.drainAtQuiescence(c);
      c.f64Const(-1);
      c.return_();
      c.end();
      // Pending immediates are always-ready work: no sleep.
      c.globalGet(i.pending);
      c.i32Const(0);
      c.i32GtS();
      c.ifVoid();
      c.localGet(NOW);
      c.return_();
      c.end();
      // The earliest ARMED deadline — any timer, ref'd or not (an unref'd
      // one fires when the loop lives for other reasons).
      c.globalGet(g.len);
      c.i32Const(0);
      c.i32GtS();
      c.ifVoid();
      this.slot(c, () => c.i32Const(0));
      c.structGet(this.timerT, T_DEADLINE);
      c.return_();
      c.end();
      // INC-26 P1 drain site 3/6: quiescent — the fall-through at the
      // very end (this function's own implicit tail value), structurally
      // different from site 2 above (no enclosing `if`, no explicit
      // `return_`) but the SAME verdict and the SAME drain call.
      this.deps.drainAtQuiescence(c);
      c.f64Const(-1);
      this.mb.setBody(idx, [this.timerRef(), this.immRef(), this.immRef()], c.bytes());
      return idx;
    });
  },

  /** INC-28 U2: `%w.loop(now) -> next` — an EVENT MODULE's loop (abi.ts),
   * built INSTEAD of `%w.tick`. A transcription of libuv 1.52.1's
   * uv_run(UV_RUN_DEFAULT) restricted to the phases this tier has:
   *
   *   r = uv__loop_alive(loop); if (!r) uv__update_time(loop);
   *   if (DEFAULT && r) { uv__update_time(loop); uv__run_timers(loop); }
   *   while (r != 0 && !stop) {
   *     uv__run_pending(loop);                -> PENDING (net modules)
   *     [idle, prepare: nothing in this tier]
   *     timeout = uv__backend_timeout(loop);  -> this function's ANSWER
   *     uv__io_poll(loop, timeout);           -> the host's wait, then POLL
   *     for (r = 0; r < 8 && pending; r++)
   *       uv__run_pending(loop);              -> PENDING (net modules)
   *     uv__run_check(loop);                  -> CHECK
   *     uv__run_closing_handles(loop);        -> CLOSING (net modules)
   *     uv__update_time(loop); uv__run_timers(loop);   -> TIMERS
   *     r = uv__loop_alive(loop);
   *   }
   *
   * (INC-29 U1: the pending passes and the closing phase exist only in net
   * modules; every other event module's loop is unchanged.)
   *
   * The FIRST call is everything before the while: liveness taken once,
   * then the pre-loop timers pass, and an answer that is never -1 — libuv
   * enters the loop body because `r` was true when it was taken, even if
   * the pass consumed the last ref'd holder (the backend timeout is then
   * 0: `now`). Every LATER call is one iteration of the body from the
   * poll on: the host has done the wait, so the call's `now` is the loop
   * time uv__io_poll's own update takes; the timers phase then reads a
   * FRESH `now` import (uv__update_time) and compares every deadline
   * against that one value (the cached due), while arming keeps reading
   * the import at the arming call. Liveness is ref'd timers, ref'd
   * immediates and ref'd children whose exit has not been delivered. */
  loop(): number {
    return this.cached("loop", () => {
      const poll = this.deps.poll;
      const childRefLive = this.deps.childRefLive;
      const netAlive = this.deps.netAlive;
      if (poll === undefined || (childRefLive === undefined && netAlive === undefined)) {
        throw new Error("emitter bug: an event loop was built without its poll phase");
      }
      // INC-29 U1: a net module's third liveness term is a scan (net.ts),
      // every other event module's the child counter.
      const liveTerm = (): void => {
        if (childRefLive !== undefined) c.globalGet(childRefLive());
        else netAlive!(c);
        if (this.deps.extraAlive !== undefined) {
          this.deps.extraAlive(c);
          c.i32Or();
        }
      };
      const idx = this.mb.declareFunc(this.mb.funcType([F64], [F64]), "%w.loop");
      const pop = this.pop();
      const push = this.push();
      const g = this.g();
      const i = this.i();
      this.loopStartedG ??= this.mb.addGlobal(I32, true, initI32(0));
      const started = this.loopStartedG;
      const c = new Code();
      const NOW = 0, T = 1, N = 2, END = 3, LT = 4;
      const alive = (): void => {
        c.globalGet(g.reffed);
        c.globalGet(i.reffed);
        c.i32Or();
        liveTerm();
        c.i32Or();
      };
      const quiescent = (): void => {
        alive();
        c.i32Eqz();
        c.ifVoid();
        this.deps.drainAtQuiescence(c);
        c.f64Const(-1);
        c.return_();
        c.end();
      };
      // uv__backend_timeout: ready immediates poll without waiting; else
      // the earliest ARMED deadline (ref'd or not, %w.tick's rule); else
      // only children hold the loop (+Infinity: wait for an event); else
      // nothing is active and the timeout is 0.
      const answer = (): void => {
        c.globalGet(i.pending);
        c.i32Const(0);
        c.i32GtS();
        c.ifVoid();
        c.localGet(NOW);
        c.return_();
        c.end();
        // INC-29 U1: a fed handle still in the pending queue is ready work.
        if (this.deps.pendingQueued !== undefined) {
          this.deps.pendingQueued(c);
          c.ifVoid();
          c.localGet(NOW);
          c.return_();
          c.end();
        }
        // INC-29 U1: a closed handle's callback still to run is ready work.
        if (this.deps.closingPending !== undefined) {
          this.deps.closingPending(c);
          c.ifVoid();
          c.localGet(NOW);
          c.return_();
          c.end();
        }
        c.globalGet(g.len);
        c.i32Const(0);
        c.i32GtS();
        c.ifVoid();
        this.slot(c, () => c.i32Const(0));
        c.structGet(this.timerT, T_DEADLINE);
        c.return_();
        c.end();
        liveTerm();
        c.ifVoid();
        c.f64Const(Infinity);
        c.return_();
        c.end();
        c.localGet(NOW);
      };

      // INC-29 U1 (review): the uv__run_pending at the top of each
      // iteration of uv_run's body, before uv__backend_timeout.
      const prePollPending = (): void => {
        if (this.deps.pending === undefined) return;
        this.deps.pending(c);
        c.drop();
      };
      // The first call: liveness once, then the pre-loop timers pass.
      c.globalGet(started);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(1);
      c.globalSet(started);
      quiescent();
      c.call(this.deps.now());
      c.localSet(LT);
      this.emitTimersPhase(c, LT, T, pop, push);
      prePollPending();
      answer();
      c.return_();
      c.end();

      // A later call: one iteration from the poll on.
      c.localGet(NOW);
      c.localSet(LT);
      poll(c);
      // INC-29 U1 (review): up to eight uv__run_pending passes after the
      // poll, each only while the queue is not empty — libuv 1.52's
      // "process immediate callbacks a small fixed number of times".
      if (this.deps.pending !== undefined && this.deps.pendingQueued !== undefined) {
        const pending = this.deps.pending;
        const queued = this.deps.pendingQueued;
        for (let pass = 0; pass < 8; pass++) {
          queued(c);
          c.ifVoid();
          pending(c);
          c.drop();
          c.end();
        }
      }
      this.emitCheckPhase(c, N, END);
      // INC-29 U1: uv__run_closing_handles, after the check phase.
      if (this.deps.closing !== undefined) this.deps.closing(c);
      c.call(this.deps.now());
      c.localSet(LT);
      this.emitTimersPhase(c, LT, T, pop, push);
      quiescent();
      // The next iteration has begun: its uv__run_pending comes before the
      // timeout is computed and the host waits.
      prePollPending();
      answer();
      this.mb.setBody(idx, [this.timerRef(), this.immRef(), this.immRef(), F64], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<TimerBuilder> & PartMethods;

declare module "../timers.js" {
  interface TimerBuilder {
    emitCall: (typeof timersPumpPart)["emitCall"];
    emitDeathCheck: (typeof timersPumpPart)["emitDeathCheck"];
    emitTimersPhase: (typeof timersPumpPart)["emitTimersPhase"];
    emitCheckPhase: (typeof timersPumpPart)["emitCheckPhase"];
    tick: (typeof timersPumpPart)["tick"];
    loop: (typeof timersPumpPart)["loop"];
  }
}
