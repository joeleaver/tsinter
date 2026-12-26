/* StreamBuilder part: destroy, with and without an error, its default
 * path and the aborted form.
 *
 * Installed on StreamBuilder.prototype by installPart (stream.ts). */
import { Code } from "../code.js";
import {
  RS_DESTROYED,
  RS_ERROR,
  RS_EMIT_CLOSE,
  WS_WRITING,
  RS_DESTROY_CLOS,
  RS_DESTROY_THUNK,
  RS_DESTROY_DONE,
  RS_AUTO_DESTROY,
  WS_ERRORED,
  RS_ERROR_ABORT_SILENT,
} from "./state.js";
import { OP_ERROR, OP_CLOSE, OP_FIRE_DISCARDED } from "./layout.js";
import type { StreamBuilder } from "../stream.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const sbDestroyPart = {
  /* ── destroy ───────────────────────────────────────────────────────── */

  /** `(root, err: errRef|null) -> void` — `destroy()`'s ONE entry point,
   * every caller's (STAGE C: now gates on a user `_destroy` override
   * FIRST — the NO-OVERRIDE default path this was pass 1's whole scope
   * moved into `destroyErrDefaultCore` below, called directly here when
   * no override exists, or from the override's own done-closure landing
   * site otherwise): idempotent (`destroyed` guards the whole function,
   * matching Node's `if (state.destroyed) return`, and is set BEFORE
   * dispatching to an override — Node's own `destroy()` order). */
  destroyErrCore(): number {
    // PASS 2: cachedRecursive, NOT plain cached — this function's own
    // body now reaches checkWaiterCore -> readCore -> callRead ->
    // destroyErrCore again (a genuinely NEW cycle pass 1 never had:
    // destroy() used to touch only stateEnsure/scheduleTick). scheduleTick
    // /dispatchOne's own header explains the exact hazard a plain
    // `cached` has here (the reentrant call recurses into building a
    // SECOND copy forever since the map isn't populated until `build`
    // returns) — reserving the index before building the body breaks it.
    return this.cachedRecursive(
      "destroyErrCore",
      () => this.mb.declareFunc(this.mb.funcType([this.deps.rootRef(), this.deps.errRef()], []), "%w.rs.destroyErr"),
      (idx) => this.buildDestroyErrCore(idx),
    );
  },

  buildDestroyErrCore(idx: number): void {
    const c = new Code();
    const ROOT = 0, ERR = 1, ST = 2, NEWERR = 3;
    c.localGet(ROOT);
    c.call(this.stateEnsure());
    c.localSet(ST);
    c.localGet(ST);
    c.structGet(this.stateT(), RS_DESTROYED);
    c.ifVoid();
    c.return_();
    c.end();
    c.localGet(ST);
    c.i32Const(1);
    c.structSet(this.stateT(), RS_DESTROYED);
    c.localGet(ST);
    c.structGet(this.stateT(), RS_DESTROY_CLOS);
    c.refIsNull();
    c.ifVoid();
    c.localGet(ROOT);
    c.localGet(ERR);
    c.call(this.destroyErrDefaultCore());
    c.else_();
    // call_ref wants [args..., funcref] — the closure itself, `this`,
    // the error, THEN the funcref last (the adapter builds ITS OWN
    // done-closure from `this` and calls the user's `_destroy`).
    c.localGet(ST);
    c.structGet(this.stateT(), RS_DESTROY_CLOS);
    c.localGet(ROOT);
    c.localGet(ERR);
    c.localGet(ST);
    c.structGet(this.stateT(), RS_DESTROY_THUNK);
    c.callRef(this.destroyThunkSig());
    // GATE FIX (pending-check audit, destroy-side — d13c-sync-throw-
    // destroy.cjs, measured BEFORE wiring). Node's real internal
    // `_destroy` (internal/streams/destroy.js) wraps `stream._destroy()`
    // in a try/catch whose catch arm calls the exact same `onDestroy(err)`
    // its own completion-callback argument reaches on a normal call —
    // measured: the resulting 'error' event fires ASYNCHRONOUSLY (a later
    // tick, same as an ordinary destroy error), and an unhandled instance
    // crashes via the standard "Unhandled 'error' event" path, not an
    // immediate synchronous trap — the SAME deferred shape as final's own
    // fix just above, genuinely NOT symmetric with doWriteCore's
    // immediate-crash shape (Node does not wrap `_write` at all). A thunk
    // that throws INSTEAD OF calling its own completion callback needs
    // the identical landing: extract the pending Error-shaped exception
    // and hand it to `destroyErrDefaultCore`, the exact function the
    // done-closure's own landing already calls (this function's own
    // header comment on that function, above).
    // What it throws after calling back is ignored (Node's `called`).
    c.localGet(ST);
    c.structGet(this.stateT(), RS_DESTROY_DONE);
    c.ifVoid();
    this.deps.takeThrown(c);
    c.drop();
    c.return_();
    c.end();
    this.deps.tryCatchAsError(c);
    c.localSet(NEWERR);
    c.localGet(NEWERR);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(ROOT);
    c.localGet(NEWERR);
    c.call(this.destroyErrDefaultCore());
    c.end();
    if (this.deps.thrownToStreams) {
      c.globalGet(this.deps.excKind());
      c.ifVoid();
      c.localGet(ROOT);
      c.call(this.deps.carryThrown()); // null for a false value: no error
      c.call(this.destroyErrDefaultCore());
      c.end();
    }
    c.end();
    this.mb.setBody(idx, [this.stateRef(), this.deps.errRef()], c.bytes());
  },

  /** Node's errorOrDestroy with the local `err`, a carried value or null (a
   * false value was thrown: no 'error'). A stream that doesn't destroy itself
   * only emits: `now`, or in a tick (Node's `sync`). */
  emitErrorOrDestroy(c: Code, root: number, err: number, now: boolean): void {
    const field = (slot: number): void => {
      c.localGet(root);
      c.call(this.stateEnsure());
      c.structGet(this.stateT(), slot);
    };
    field(RS_AUTO_DESTROY);
    c.ifVoid();
    c.localGet(root);
    c.localGet(err);
    c.call(this.destroyErrCore());
    c.else_();
    c.localGet(err);
    c.refIsNull();
    field(RS_DESTROYED);
    c.i32Or();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(root);
    c.call(this.stateEnsure());
    c.localGet(err);
    c.structSet(this.stateT(), RS_ERROR);
    c.localGet(root);
    if (now) {
      c.call(this.opError());
      c.call(this.deps.raiseCarried());
    } else {
      c.i32Const(OP_ERROR);
      c.call(this.scheduleTick());
    }
    c.end();
    c.end();
  },

  /** `(root, err: errRef|null) -> void` — the NO-USER-`_destroy`-OVERRIDE
   * body (pass 1's original `destroyErrCore`, factored out): schedules
   * 'error' THEN 'close' as two SEPARATE ticks in that order
   * (scr_stream_do_destroy — FIFO dispatch makes 'error' always land
   * before 'close', 1694/1698's pin). Does NOT re-check/re-set
   * `destroyed` — `destroyErrCore` (the gate, above) already did, before
   * ever deciding whether to dispatch to an override, Node's own order.
   * Called directly when no override exists, or from the override's own
   * done-closure landing site (assembler/stream/done-clos.ts's `doneClosFor`) with
   * whatever error the override's callback actually received — which
   * may differ from (or clear) the error `_destroy` was originally
   * called with, Node's own contract. */
  destroyErrDefaultCore(): number {
    return this.cachedRecursive(
      "destroyErrDefaultCore",
      () => this.mb.declareFunc(this.mb.funcType([this.deps.rootRef(), this.deps.errRef()], []), "%w.rs.destroyErrDefault"),
      (idx) => {
        const c = new Code();
        const ROOT = 0, ERR = 1, ST = 2;
        c.localGet(ROOT);
        c.call(this.stateEnsure());
        c.localSet(ST);
        c.localGet(ST);
        c.structGet(this.stateT(), RS_DESTROY_DONE);
        c.ifVoid();
        c.return_();
        c.end();
        c.localGet(ST);
        c.i32Const(1);
        c.structSet(this.stateT(), RS_DESTROY_DONE);
        c.localGet(ERR);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(ST);
        c.localGet(ERR);
        c.structSet(this.stateT(), RS_ERROR);
        c.localGet(ROOT);
        c.i32Const(OP_ERROR);
        c.call(this.scheduleTick());
        c.end();
        c.localGet(ST);
        c.structGet(this.stateT(), RS_EMIT_CLOSE);
        c.ifVoid();
        c.localGet(ROOT);
        c.i32Const(OP_CLOSE);
        c.call(this.scheduleTick());
        c.end();
        // GATE FIX C4 (BLOCKING, measured: c-destroy-cbfate2.cjs / the
        // reviewer's own pinned oracle answer — "_write one / err /
        // close / cb one / cb two"): stop dispatching whatever is still
        // QUEUED (never touch `doWriteCore` again post-destroy — nothing
        // here calls it), and discard the queue STRUCTURALLY now
        // (synchronous — nothing may reach `_write` for a discarded
        // entry even one turn later).
        // Not after a failed write: its afterWriteCore, due or running,
        // answers the whole queue before 'error' and 'close' (Node's
        // onwriteError calls errorBuffer, destroyed or not).
        c.localGet(ST);
        c.structGet(this.stateT(), WS_ERRORED);
        c.i32Eqz();
        c.ifVoid();
        c.localGet(ROOT);
        c.call(this.discardQueueCore());
        c.end();
        // GATE FIX C4 v2 (BLOCKING, measured: c-destroy-cbfate.ts — Node's
        // real order is "cb one" THEN "cb two", the genuinely in-flight
        // entry's OWN eventual completion callback BEFORE the discarded
        // ones, never an independent earlier tick): only fire
        // OP_FIRE_DISCARDED immediately here when NOTHING was in flight
        // at destroy time (WS_WRITING false — discardQueueCore's own
        // "nothing ever dispatched" branch, nothing to defer for, moved
        // the WHOLE chain into WS_DISCARDED). When something WAS in
        // flight, discardQueueCore kept WS_HEAD as that exact entry and
        // this function must NOT race ahead of its real completion —
        // afterWriteCore's own tail schedules OP_FIRE_DISCARDED itself,
        // once that entry's own callback has already fired (this file's
        // other half of the same fix).
        c.localGet(ST);
        c.structGet(this.stateT(), WS_WRITING);
        c.i32Eqz();
        c.ifVoid();
        c.localGet(ROOT);
        c.i32Const(OP_FIRE_DISCARDED);
        c.call(this.scheduleTick());
        c.end();
        // PASS 2 CORRECTION (found via execution — a real trap, not a
        // review catch): do NOT settle a parked for-await waiter HERE.
        // opError()'s own "is this handled" check reads RS_WAITER!=null
        // to decide whether an error with no real 'error' listener may
        // skip the uncaught-crash path (this file's own opError
        // comment) — if THIS function already rejected and cleared
        // RS_WAITER before OP_ERROR's tick ever runs, opError sees a
        // NULL waiter and wrongly concludes nothing was watching,
        // crashing the program (nexttick.ts's drain loop traps on the
        // resulting uncaught exception). The settle now happens from
        // opError/opClose themselves, AFTER they have already used
        // RS_WAITER's presence to decide they're handled — see those
        // functions' own comments.
        this.mb.setBody(idx, [this.stateRef()], c.bytes());
      },
    );
  },

  /** `(root) -> void` — `destroy()` with no error, destroyErrCore's
   * plain-error-null twin. */
  destroyCore(): number {
    return this.cached("destroyCore", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], []), "%w.rs.destroy");
      const c = new Code();
      const ROOT = 0;
      c.localGet(ROOT);
      c.refNull(this.errType());
      c.call(this.destroyErrCore());
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** `(root) -> void` — the synthetic for-await-abort destroy
   * (lowerForAwaitReadable's own finally block, libCall
   * stream.destroyAborted): mirrors Node's real async-iterator break-
   * destroy, which stores a SYNTHESIZED AbortError as the stream's OWN
   * error (measured directly — RS_ERROR_ABORT_SILENT's own header has
   * the full matrix: `stream.errored` reads the AbortError immediately
   * after break, and an attached 'error' listener fires with it, but
   * nothing crashes the process when NOTHING is watching). Builds that
   * AbortError, arms RS_ERROR_ABORT_SILENT so opError's own unhandled-
   * crash fallback stays silent for THIS specific error, then reuses
   * destroyErrCore ENTIRELY — its own RS_DESTROYED idempotent gate, its
   * `_destroy` override dispatch, its OP_CLOSE scheduling, and its
   * OP_ERROR scheduling (which now, thanks to the flag, settles quietly
   * instead of crashing when unhandled) all apply exactly as they do
   * for a user's own destroy(err) call — this function's ENTIRE
   * contribution is "which error, and arm the one flag opError needs
   * to treat it as pre-handled". */
  destroyAbortedCore(): number {
    return this.cached("destroyAbortedCore", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], []), "%w.rs.destroyAborted");
      const c = new Code();
      const ROOT = 0, ST = 1, ERR = 2;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.i32Const(1);
      c.structSet(this.stateT(), RS_ERROR_ABORT_SILENT);
      this.deps.buildErrorLit(
        c,
        "%Error",
        "AbortError",
        (cc) => this.deps.lit(cc, "The operation was aborted"),
        "ABORT_ERR",
      );
      c.localSet(ERR);
      c.localGet(ROOT);
      c.localGet(ERR);
      c.call(this.destroyErrCore());
      this.mb.setBody(idx, [this.stateRef(), this.deps.errRef()], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<StreamBuilder> & PartMethods;

declare module "../stream.js" {
  interface StreamBuilder {
    destroyErrCore: (typeof sbDestroyPart)["destroyErrCore"];
    buildDestroyErrCore: (typeof sbDestroyPart)["buildDestroyErrCore"];
    emitErrorOrDestroy: (typeof sbDestroyPart)["emitErrorOrDestroy"];
    destroyErrDefaultCore: (typeof sbDestroyPart)["destroyErrDefaultCore"];
    destroyCore: (typeof sbDestroyPart)["destroyCore"];
    destroyAbortedCore: (typeof sbDestroyPart)["destroyAbortedCore"];
  }
}
