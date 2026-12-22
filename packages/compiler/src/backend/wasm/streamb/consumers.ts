/* StreamBuilder part: for-await's waiter (checkWaiterCore,
 * nextChunkDynCore) and stream/consumers' registration and settle
 * (scRegisterCore, settleConsumerCore).
 *
 * Installed on StreamBuilder.prototype by installPart (stream.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import {
  RS_LENGTH,
  RS_END_EMITTED,
  RS_DESTROYED,
  RS_ERROR,
  RS_WAITER,
  RS_CONSUMER_KIND,
  RS_CONSUMER_PROMISE,
  RS_CONSUMER_ACC,
  RS_CONSUMER_STR,
  RS_CHECKING_WAITER,
  RS_CLOSE_EMITTED,
} from "./state.js";
import { SC_KIND_TEXT, SC_KIND_BUFFER } from "./layout.js";
import type { StreamBuilder } from "../stream.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const sbConsumersPart = {
  /** `(root) -> void` — if a `nextChunkDyn` continuation is parked
   * (RS_WAITER), decide whether it can settle NOW: already-buffered
   * content (an ordinary whole-buffer `read()`, absent n — 1746's
   * "buffered content delivers concatenated" pin, the SAME absent-read
   * path a bare `for await` in Node itself takes) settles fulfilled with
   * the boxed chunk; an observed RS_ERROR settles rejected with it
   * (`errPreOf` restores the dynamic class a `catch (e) { e instanceof
   * Error }` needs). "Nothing left to give" SPLITS in two (STAGE D P4,
   * rider #72's mechanism 2): cleanly ended-and-drained settles fulfilled
   * with the dyn `undefined` EOF sentinel (Node-exact, unchanged); a
   * no-error destroy that did NOT reach that clean end — the
   * hang-avoidance fallback RS_WAITER's own header names, now including
   * rider #72's own destroy-on-early-exit path — instead settles
   * REJECTED with an AbortError (name/code/message measured directly
   * against Node, buildCheckWaiterCore's own comment has the full
   * matrix). Otherwise leaves it parked; a no-op when nothing is parked
   * at all. */
  checkWaiterCore(): number {
    // cachedRecursive, NOT plain cached: checkWaiterCore -> readCore ->
    // callRead -> destroyErrCore -> checkWaiterCore is a genuine cycle
    // back to ITSELF (not just through destroyErrCore) — whichever of
    // the two functions some caller reaches FIRST would otherwise still
    // be mid-build (no cache entry yet) when the cycle loops back to it.
    // Both ends of the cycle need the reserve-before-build discipline;
    // see destroyErrCore's own comment for the general hazard.
    return this.cachedRecursive(
      "checkWaiterCore",
      () => this.mb.declareFunc(this.mb.funcType([this.deps.rootRef()], []), "%w.rs.checkWaiter"),
      (idx) => this.buildCheckWaiterCore(idx),
    );
  },

  buildCheckWaiterCore(idx: number): void {
    const c = new Code();
    const ROOT = 0, ST = 1, W = 2, CHUNK = 3, ERR = 4;
    const clearAndReturn = (): void => {
      c.localGet(ST);
      c.i32Const(0);
      c.structSet(this.stateT(), RS_CHECKING_WAITER);
      c.return_();
    };
    c.localGet(ROOT);
    c.call(this.stateEnsure());
    c.localSet(ST);
    // RS_CHECKING_WAITER's own header: a reentrancy guard, found via
    // execution (a genuine stack overflow, not review) — readCore below
    // may call back into THIS function through callRead -> a user/
    // fromArr `_read` -> push()'s own tail. Every reentrant call becomes
    // a no-op; the outermost call still settles correctly once its own
    // (possibly reentrantly-populated) readCore call returns.
    c.localGet(ST);
    c.structGet(this.stateT(), RS_CHECKING_WAITER);
    c.ifVoid();
    c.return_();
    c.end();
    c.localGet(ST);
    c.structGet(this.stateT(), RS_WAITER);
    c.refIsNull();
    c.ifVoid();
    c.return_();
    c.end();
    c.localGet(ST);
    c.i32Const(1);
    c.structSet(this.stateT(), RS_CHECKING_WAITER);
    c.localGet(ROOT);
    c.f64Const(NaN);
    c.i32Const(1);
    c.call(this.readCore());
    c.localSet(CHUNK);
    c.localGet(CHUNK);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(ST);
    c.structGet(this.stateT(), RS_WAITER);
    c.refAsNonNull();
    c.localSet(W);
    c.localGet(ST);
    c.refNull(this.promType());
    c.structSet(this.stateT(), RS_WAITER);
    c.localGet(W);
    c.i32Const(this.deps.excTag.ref);
    c.f64Const(0);
    this.emitBoxChunkAsDyn(c, ST, CHUNK);
    c.i32Const(-1);
    c.i32Const(1);
    c.call(this.deps.promSettle());
    clearAndReturn();
    c.end();
    c.localGet(ST);
    c.structGet(this.stateT(), RS_ERROR);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(ST);
    c.structGet(this.stateT(), RS_WAITER);
    c.refAsNonNull();
    c.localSet(W);
    c.localGet(ST);
    c.refNull(this.promType());
    c.structSet(this.stateT(), RS_WAITER);
    c.localGet(W);
    c.i32Const(this.deps.excTag.obj);
    c.f64Const(0);
    c.localGet(ST);
    c.structGet(this.stateT(), RS_ERROR);
    this.deps.errPreOf(c, (cc) => {
      cc.localGet(ST);
      cc.structGet(this.stateT(), RS_ERROR);
    });
    c.i32Const(2);
    c.call(this.deps.promSettle());
    clearAndReturn();
    c.end();
    // Two DIFFERENT "nothing left to give" shapes, SPLIT (STAGE D P4,
    // rider #72's mechanism 2 — CORRECTED design, after a lead-caught
    // STOP-class review round: the first draft rejected EVERY destroyed-
    // no-error stream with an AbortError uniformly, which is wrong for
    // this branch specifically — measured directly against Node, an
    // EXTERNALLY destroyed stream (no for-await abort involved at all —
    // a plain `.destroy()` call, checked both while a loop is parked
    // AND before any loop starts) throws ERR_STREAM_PREMATURE_CLOSE, not
    // AbortError; only re-iterating a stream a PRIOR for-await loop's own
    // break destroyed throws AbortError. That AbortError shape does NOT
    // reach this branch at all any more: destroyAbortedCore (the
    // synthetic finally's own libCall, stream.destroyAborted) stores the
    // AbortError directly into RS_ERROR before ever parking a NEW waiter,
    // so a fresh for-await's own nextChunkDynCore->checkWaiterCore call
    // hits the EXISTING RS_ERROR-is-set branch above unchanged — no
    // provenance tracking needed for that half after all, exactly as
    // hypothesized and then confirmed: Node's real async-iterator break-
    // destroy substitutes a synthesized AbortError as the stream's OWN
    // error (measured: `stream.errored` reads it immediately after
    // break, and a real attached 'error' listener fires with it).
    // Cleanly ended-and-drained still settles FULFILLED with the EOF
    // sentinel (Node really does complete silently there, unchanged).
    // Destroyed with NO error and WITHOUT having reached that clean end
    // — an external `.destroy()` with nothing else watching, parked or
    // not — now REJECTS with Node's own ERR_STREAM_PREMATURE_CLOSE
    // shape (name "Error", code "ERR_STREAM_PREMATURE_CLOSE", message
    // "Premature close" — settleConsumerCore's own literal, reused
    // verbatim: the stream/consumers path already builds this exact
    // shape for the identical stream state, confirmed by reading the
    // source, not assumed). destroy(err) is untouched by this split —
    // that's the RS_ERROR-is-set branch above, already correct (Node
    // just rethrows the given error verbatim; 1746's own "mid-iter" pin
    // already covers it).
    //
    // RS_END_EMITTED, NOT RS_ENDED (found via execution — a real
    // ordering bug, not a review catch): RS_ENDED flips synchronously
    // the moment push(null) runs, long before 'end' actually fires or
    // autoDestroy runs — this VERY readCore call above may itself have
    // just SCHEDULED the OP_END tick (endReadableCore's own doing,
    // unrelated to this pass) without having run it yet. Settling here
    // on RS_ENDED would resolve the for-await loop's `undefined` sentinel
    // BEFORE readableEnded/destroyed actually flip, so a synchronous
    // `for await` loop, then `console.log(r.readableEnded, r.destroyed)`
    // right after with no intervening await (1746's own "after:" pin)
    // would observe stale false/false. RS_END_EMITTED only becomes true
    // INSIDE opEnd(), which (this pass's own wiring) already calls this
    // same function again right after — so waiting for that call is what
    // makes the settle observably correct, at the cost of one extra tick
    // versus Node's own timing (unverified against Node's own tick-count
    // for this corner; only the OBSERVABLE per-claim ordering is pinned).
    c.localGet(ST);
    c.structGet(this.stateT(), RS_END_EMITTED);
    c.localGet(ST);
    c.structGet(this.stateT(), RS_LENGTH);
    c.f64Const(0);
    c.f64Eq();
    c.i32And();
    c.ifVoid();
    c.localGet(ST);
    c.structGet(this.stateT(), RS_WAITER);
    c.refAsNonNull();
    c.localSet(W);
    c.localGet(ST);
    c.refNull(this.promType());
    c.structSet(this.stateT(), RS_WAITER);
    c.localGet(W);
    c.i32Const(this.deps.excTag.ref);
    c.f64Const(0);
    c.globalGet(this.deps.undefinedDynGlobal());
    c.i32Const(-1);
    c.i32Const(1);
    c.call(this.deps.promSettle());
    c.else_();
    c.localGet(ST);
    c.structGet(this.stateT(), RS_DESTROYED);
    c.localGet(ST);
    c.structGet(this.stateT(), RS_ERROR);
    c.refIsNull();
    c.i32And();
    c.ifVoid();
    c.localGet(ST);
    c.structGet(this.stateT(), RS_WAITER);
    c.refAsNonNull();
    c.localSet(W);
    c.localGet(ST);
    c.refNull(this.promType());
    c.structSet(this.stateT(), RS_WAITER);
    this.deps.buildErrorLit(
      c,
      "%Error",
      "Error",
      (cc) => this.deps.lit(cc, "Premature close"),
      "ERR_STREAM_PREMATURE_CLOSE",
    );
    c.localSet(ERR);
    c.localGet(W);
    c.i32Const(this.deps.excTag.obj);
    c.f64Const(0);
    c.localGet(ERR);
    this.deps.errPreOf(c, (cc) => cc.localGet(ERR));
    c.i32Const(2);
    c.call(this.deps.promSettle());
    c.end();
    c.end();
    clearAndReturn();
    this.mb.setBody(
      idx,
      [this.stateRef(), this.deps.promRef(), this.chunkRef(), this.deps.errRef()],
      c.bytes(),
    );
  },

  /** `(root) -> promise<dyn>` — `readable.nextChunkDyn`, the for-await
   * surface (lowerForAwaitReadable's own header — the typed
   * `nextChunk` is frontend dead code, per pass 1's finding restated in
   * the increment's task brief). Always mints a FRESH promise and parks
   * it in RS_WAITER, then immediately asks `checkWaiterCore` to settle
   * it if it already can (data already buffered, already errored,
   * already ended-and-empty) — a fresh mint rather than a fast-path
   * short-circuit keeps this ONE code path for both the "already
   * available" and "must wait" cases, matching Node's own promise
   * subscribe (promises.ts's header: "EVERY AWAIT SPENDS A TURN" — an
   * immediately-settled promise still costs the awaiting frame exactly
   * one microtask turn, never an inline fast path). */
  nextChunkDynCore(): number {
    return this.cached("nextChunkDynCore", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], [this.deps.promRef()]), "%w.rs.nextChunkDyn");
      const c = new Code();
      const ROOT = 0, ST = 1, P = 2;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      // FIX ROUND (gate finding 5, S049): a SECOND outstanding
      // nextChunkDyn while one is already parked would silently
      // overwrite RS_WAITER, abandoning the first promise unsettled —
      // measured user-visible result: a concurrent-for-await program
      // printed truncated output and exited 0. Node CHAINS here (both
      // loops share one cached async iterator); this tier does not
      // build that machinery — trap LOUDLY instead of truncating
      // silently (S049 registers the divergence).
      c.localGet(ST);
      c.structGet(this.stateT(), RS_WAITER);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.unreachable();
      c.end();
      c.call(this.deps.promMint());
      c.localSet(P);
      c.localGet(ST);
      c.localGet(P);
      c.structSet(this.stateT(), RS_WAITER);
      c.localGet(ROOT);
      c.call(this.checkWaiterCore());
      c.localGet(P);
      this.mb.setBody(idx, [this.stateRef(), this.deps.promRef()], c.bytes());
      return idx;
    });
  },

  /** `(root, kind: i32) -> promise` — `sc.text`/`sc.buffer`/`sc.json`'s
   * shared registration (SC_KIND_*): mint the promise the call answers,
   * arm RS_CONSUMER_*, and drive consumption via the ordinary flowing
   * machinery (`resumeCore`) — accumulation is emitDataFrom's own tee
   * (both the direct-emit and buffered/read paths already flow through
   * it), settlement is opClose's own (below), matching 2629's "resolves
   * after 'close'" timing exactly since nothing here settles early. */
  scRegisterCore(): number {
    return this.cached("scRegisterCore", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root, I32], [this.deps.promRef()]), "%w.rs.scRegister");
      const c = new Code();
      const ROOT = 0, KIND = 1, ST = 2, P = 3;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.call(this.deps.promMint());
      c.localSet(P);
      c.localGet(ST);
      c.localGet(KIND);
      c.structSet(this.stateT(), RS_CONSUMER_KIND);
      c.localGet(ST);
      c.localGet(P);
      c.structSet(this.stateT(), RS_CONSUMER_PROMISE);
      c.localGet(ST);
      c.refNull(this.deps.bytesStructType());
      c.structSet(this.stateT(), RS_CONSUMER_ACC);
      c.localGet(ST);
      c.refNull(this.deps.strType());
      c.structSet(this.stateT(), RS_CONSUMER_STR);
      // FIX ROUND (gate finding 6): a consumer registered AFTER opClose
      // has already run has missed the only settle point in the normal
      // order — nothing would ever settle its promise (measured: Node
      // answers text() on an ended-and-closed stream with "" where this
      // tier silently exited 0 with the await never resuming).
      // RS_CLOSE_EMITTED (its header) discriminates exactly that case;
      // every pre-close registration order — including after push(null)
      // but before 'close', 2629 r7/r8's own shape — takes the else arm
      // and behaves exactly as before.
      c.localGet(ST);
      c.structGet(this.stateT(), RS_CLOSE_EMITTED);
      c.ifVoid();
      c.localGet(ROOT);
      c.call(this.settleConsumerCore());
      c.else_();
      c.localGet(ROOT);
      c.call(this.resumeCore());
      c.end();
      c.localGet(P);
      this.mb.setBody(idx, [this.stateRef(), this.deps.promRef()], c.bytes());
      return idx;
    });
  },

  /** Leaves the text a text()/json() consumer took: the strings of an
   * object-mode stream (RS_CONSUMER_STR), then the bytes in `accLocal`
   * decoded. */
  emitConsumedText(c: Code, stLocal: number, accLocal: number): void {
    if (this.deps.objectMode()) {
      c.localGet(stLocal);
      c.structGet(this.stateT(), RS_CONSUMER_STR);
      c.refIsNull();
      c.ifResult(this.deps.strRef());
      this.deps.lit(c, "");
      c.else_();
      c.localGet(stLocal);
      c.structGet(this.stateT(), RS_CONSUMER_STR);
      c.end();
    }
    c.localGet(accLocal);
    c.call(this.deps.toStrUtf8());
    if (this.deps.objectMode()) c.call(this.concatTwoStrs());
  },

  /** `(root) -> void` — settle an ARMED stream/consumers subscriber
   * (RS_CONSUMER_KIND != 0) from current state: RS_ERROR set -> reject
   * with it; cleanly ended -> transform what was taken per kind;
   * destroyed without ever reaching 'end' -> Node's own
   * ERR_STREAM_PREMATURE_CLOSE (oracle-measured exact shape: name
   * "Error", code "ERR_STREAM_PREMATURE_CLOSE", message "Premature
   * close"). No-op when no consumer is armed. Two callers: opClose (the
   * normal order — settle AFTER 'close' dispatched) and scRegisterCore
   * (late registration on an already-closed stream, gate finding 6).
   * The body is opClose's pass-2 settle block verbatim, only the local
   * indices renumbered. */
  settleConsumerCore(): number {
    return this.cached("settleConsumerCore", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.deps.rootRef()], []), "%w.rs.settleConsumer");
      const c = new Code();
      const ROOT = 0, ST = 1, KIND = 2, P = 3, BUILTERR = 4, ACC = 5, TMPSTR = 6, DYNRESULT = 7, ERR = 8;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_CONSUMER_KIND);
      c.ifVoid();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_CONSUMER_KIND);
      c.localSet(KIND);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_CONSUMER_PROMISE);
      c.refAsNonNull();
      c.localSet(P);
      c.localGet(ST);
      c.i32Const(0);
      c.structSet(this.stateT(), RS_CONSUMER_KIND);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ERROR);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(P);
      c.i32Const(this.deps.excTag.obj);
      c.f64Const(0);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ERROR);
      this.deps.errPreOf(c, (cc) => {
        cc.localGet(ST);
        cc.structGet(this.stateT(), RS_ERROR);
      });
      c.i32Const(2);
      c.call(this.deps.promSettle());
      c.else_();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_END_EMITTED);
      c.i32Eqz();
      c.ifVoid();
      this.deps.buildErrorLit(c, "%Error", "Error", (cc) => this.deps.lit(cc, "Premature close"), "ERR_STREAM_PREMATURE_CLOSE");
      c.localSet(BUILTERR);
      c.localGet(P);
      c.i32Const(this.deps.excTag.obj);
      c.f64Const(0);
      c.localGet(BUILTERR);
      this.deps.errPreOf(c, (cc) => cc.localGet(BUILTERR));
      c.i32Const(2);
      c.call(this.deps.promSettle());
      c.else_();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_CONSUMER_ACC);
      c.refIsNull();
      c.ifResult(this.deps.bytesRef());
      c.f64Const(0);
      c.call(this.deps.bytesNewLen());
      c.else_();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_CONSUMER_ACC);
      c.refAsNonNull();
      c.end();
      c.localSet(ACC);
      c.localGet(KIND);
      c.i32Const(SC_KIND_TEXT);
      c.i32Eq();
      c.ifVoid();
      c.localGet(P);
      c.i32Const(this.deps.excTag.str);
      c.f64Const(0);
      this.emitConsumedText(c, ST, ACC);
      c.i32Const(-1);
      c.i32Const(1);
      c.call(this.deps.promSettle());
      c.else_();
      c.localGet(KIND);
      c.i32Const(SC_KIND_BUFFER);
      c.i32Eq();
      c.ifVoid();
      c.localGet(P);
      c.i32Const(this.deps.excTag.ref);
      c.f64Const(0);
      c.localGet(ACC);
      c.i32Const(-1);
      c.i32Const(1);
      c.call(this.deps.promSettle());
      c.else_();
      // SC_KIND_JSON, exhaustive: the only remaining SC_KIND_* value.
      this.emitConsumedText(c, ST, ACC);
      c.localSet(TMPSTR);
      c.localGet(TMPSTR);
      c.call(this.deps.jsonParse());
      c.localSet(DYNRESULT);
      this.deps.tryCatchAsError(c);
      c.localSet(ERR);
      c.localGet(ERR);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(P);
      c.i32Const(this.deps.excTag.obj);
      c.f64Const(0);
      c.localGet(ERR);
      this.deps.errPreOf(c, (cc) => cc.localGet(ERR));
      c.i32Const(2);
      c.call(this.deps.promSettle());
      c.else_();
      c.localGet(P);
      c.i32Const(this.deps.excTag.ref);
      c.f64Const(0);
      c.localGet(DYNRESULT);
      c.i32Const(-1);
      c.i32Const(1);
      c.call(this.deps.promSettle());
      c.end(); // json-error-vs-ok
      c.end(); // buffer-vs-json
      c.end(); // text-vs-rest
      c.end(); // premature-vs-resolve
      c.end(); // error-vs-rest
      c.end(); // OUTER: has-consumer
      this.mb.setBody(
        idx,
        [
          this.stateRef(), // ST
          I32, // KIND
          this.deps.promRef(), // P
          this.deps.errRef(), // BUILTERR
          this.deps.bytesRef(), // ACC
          this.deps.strRef(), // TMPSTR
          this.deps.dynRef(), // DYNRESULT
          this.deps.errRef(), // ERR
        ],
        c.bytes(),
      );
      return idx;
    });
  },
} satisfies ThisType<StreamBuilder> & PartMethods;

declare module "../stream.js" {
  interface StreamBuilder {
    checkWaiterCore: (typeof sbConsumersPart)["checkWaiterCore"];
    buildCheckWaiterCore: (typeof sbConsumersPart)["buildCheckWaiterCore"];
    nextChunkDynCore: (typeof sbConsumersPart)["nextChunkDynCore"];
    scRegisterCore: (typeof sbConsumersPart)["scRegisterCore"];
    emitConsumedText: (typeof sbConsumersPart)["emitConsumedText"];
    settleConsumerCore: (typeof sbConsumersPart)["settleConsumerCore"];
  }
}
