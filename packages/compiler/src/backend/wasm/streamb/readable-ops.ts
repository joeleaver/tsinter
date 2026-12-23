/* StreamBuilder part: the readable side's deferred ops: 'readable',
 * 'resume', 'end', 'error' and 'close'.
 *
 * Installed on StreamBuilder.prototype by installPart (stream.ts). */
import { Code } from "../code.js";
import {
  RS_HWM,
  RS_LENGTH,
  RS_FLOWING,
  RS_READING,
  RS_ENDED,
  RS_END_EMITTED,
  RS_END_SCHEDULED,
  RS_NEED_READABLE,
  RS_EMITTED_READABLE,
  RS_RESUME_SCHEDULED,
  RS_DESTROYED,
  RS_ERROR,
  RS_AUTO_DESTROY,
  RS_CONSUMER_KIND,
  RS_CLOSE_EMITTED,
  WS_ENDING,
  WS_ENDED,
  WS_FINISHED,
  WS_ALLOW_HALF_OPEN,
  WS_DUPLEX_SHAPED,
  FIN_HEAD,
  RS_ITER,
  IT_LISTENS,
} from "./state.js";
import { OP_AUTO_END } from "./layout.js";
import type { StreamBuilder } from "../stream.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const sbReadableOpsPart = {
  /* ── the tick op handlers ─────────────────────────────────────────── */

  /** Emits a NO-ARGUMENT event ('pause'/'resume'/'end'/'close') through
   * events.ts's general dispatch — the same empty-tuple shape the meta
   * events use (events.ts's `fireMetaHelper`, mirrored here for a
   * zero-element tuple instead of a one-string one). */
  emitNoArgFrom(c: Code, rootLocal: number, name: string, argsScratch: number): void {
    c.i32Const(0); // the dyn-vec's own `len` field, ahead of `buf`
    c.arrayNewFixed(this.deps.dynArrBufType(), 0);
    c.structNew(this.deps.dynArrStructType());
    c.localSet(argsScratch);
    c.localGet(rootLocal);
    this.deps.lit(c, name);
    c.localGet(argsScratch);
    c.call(this.deps.emitDispatch());
    c.drop();
  },

  /** Node's real `emitReadable_` (lift.cjs) — the OP_READABLE tick body,
   * and ALSO called DIRECTLY (a plain function `call`, not through a
   * scheduled tick) from `pushNullCore`'s synchronous EOF branch, the
   * exact dual role the lifted source itself gives this function. Does
   * NOT clear `needReadable` (unlike the prior design) — Node's real
   * function never touches it except the OR-only `need_readable` set
   * near its own end; the CALLER (`scheduleReadable`/`pushNullCore`)
   * clears it before invoking this, matching `emitReadable`/`onEofChunk`
   * exactly. Always calls `flow()` at the end (R4/R5's fix — this is
   * what drains a stream on the EOF path with nothing else consuming). */
  opReadable(): number {
    return this.cached("opReadable", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], []), "%w.rs.opReadable");
      const c = new Code();
      const ROOT = 0, ST = 1, ARGS = 2;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_DESTROYED);
      c.i32Eqz();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      c.f64Const(0);
      c.f64Gt();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ENDED);
      c.i32Or();
      c.i32And();
      c.ifVoid();
      this.emitNoArgFrom(c, ROOT, "readable", ARGS);
      c.localGet(ST);
      c.i32Const(0);
      c.structSet(this.stateT(), RS_EMITTED_READABLE);
      c.end();
      // state |= (!(flowing||ended) && length<=hwm) ? needReadable : 0 —
      // OR-only, never clears.
      c.localGet(ST);
      c.structGet(this.stateT(), RS_FLOWING);
      c.i32Const(1);
      c.i32Eq();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ENDED);
      c.i32Or();
      c.i32Eqz();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_HWM);
      c.f64Le();
      c.i32And();
      c.ifVoid();
      c.localGet(ST);
      c.i32Const(1);
      c.structSet(this.stateT(), RS_NEED_READABLE);
      c.end();
      c.localGet(ROOT);
      c.call(this.flow());
      this.mb.setBody(idx, [this.stateRef(), this.deps.dynArrRef()], c.bytes());
      return idx;
    });
  },

  opResume(): number {
    return this.cached("opResume", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], []), "%w.rs.opResume");
      const c = new Code();
      const ROOT = 0, ST = 1, ARGS = 2;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_READING);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(ROOT);
      c.f64Const(0);
      c.i32Const(0);
      c.call(this.readCore());
      c.drop();
      c.end();
      c.localGet(ST);
      c.i32Const(0);
      c.structSet(this.stateT(), RS_RESUME_SCHEDULED);
      this.emitNoArgFrom(c, ROOT, "resume", ARGS);
      c.localGet(ROOT);
      c.call(this.flow());
      c.localGet(ST);
      c.structGet(this.stateT(), RS_FLOWING);
      c.i32Const(1);
      c.i32Eq();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_READING);
      c.i32Eqz();
      c.i32And();
      c.ifVoid();
      c.localGet(ROOT);
      c.f64Const(0);
      c.i32Const(0);
      c.call(this.readCore());
      c.drop();
      c.end();
      this.mb.setBody(idx, [this.stateRef(), this.deps.dynArrRef()], c.bytes());
      return idx;
    });
  },

  /** CORRECTION (1690, both-sides autoDestroy): `opFinish`'s own header
   * has the full story — this is its mirror-image half. A single-sided
   * Readable destroys immediately once 'end' fires (unchanged); a
   * duplex-shaped stream (WS_DUPLEX_SHAPED) only destroys here once the
   * writable side has ALSO finished (WS_FINISHED) — otherwise `opFinish`
   * (running later) is the one that will.
   *
   * GATE FIX (C2S-1, remedy iteration 3): `allowHalfOpen === false`'s
   * auto-end wiring branches IN PLACE of the autoDestroy check above
   * (OP_AUTO_END's own header has the full mechanism story) — Node's
   * real `endReadableNT` is an if/else-if between the two, never both. */
  opEnd(): number {
    return this.cached("opEnd", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], []), "%w.rs.opEnd");
      const c = new Code();
      const ROOT = 0, ST = 1, ARGS = 2;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.i32Const(0);
      c.structSet(this.stateT(), RS_END_SCHEDULED);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_END_EMITTED);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_DESTROYED);
      c.i32Or();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ERROR);
      c.refIsNull();
      c.i32Eqz();
      c.i32Or();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_LENGTH);
      c.f64Const(0);
      c.f64Gt();
      c.i32Or();
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(ST);
      c.i32Const(1);
      c.structSet(this.stateT(), RS_END_EMITTED);
      this.emitNoArgFrom(c, ROOT, "end", ARGS);
      // GATE FIX (C2S-1, remedy iteration 3 — build the wiring, refuse/
      // trap came back out): branch selection mirroring Node's real
      // `endReadableNT` — `if (stream.writable && allowHalfOpen ===
      // false) { schedule endWritableNT } else if (autoDestroy) { ...
      // existing check, unchanged ... }`. "stream.writable" here is the
      // four-flag guard OP_AUTO_END's own header/body re-checks (state
      // can move in the tick gap between scheduling and firing) —
      // WS_ENDING/WS_ENDED/RS_DESTROYED/RS_ERROR, matching Node's real
      // getter's `kEnding|kEnded|kDestroyed|kErrored` exactly. Measured
      // (not assumed): an explicit end() already called before 'end'
      // fires leaves WS_ENDING set here, correctly falling through to
      // the unchanged autoDestroy branch instead (m3's own probe — no
      // double-end, no error, matching Node's own quiet no-op); a
      // Transform's _flush-driven push(null) can never reach this guard
      // TRUE either, since Transform's readable 'end' is structurally
      // always a downstream consequence of its OWN end() already having
      // been called (m2's own probe — 'finish' here is the ordinary
      // explicit-end sequence, unrelated to this new branch, which never
      // fires for a bare Transform).
      c.localGet(ST);
      c.structGet(this.stateT(), WS_DUPLEX_SHAPED);
      c.localGet(ST);
      c.structGet(this.stateT(), WS_ALLOW_HALF_OPEN);
      c.i32Eqz();
      c.i32And();
      c.localGet(ST);
      c.structGet(this.stateT(), WS_ENDING);
      c.i32Eqz();
      c.i32And();
      c.localGet(ST);
      c.structGet(this.stateT(), WS_ENDED);
      c.i32Eqz();
      c.i32And();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_DESTROYED);
      c.i32Eqz();
      c.i32And();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ERROR);
      c.refIsNull();
      c.i32And();
      c.ifVoid();
      c.localGet(ROOT);
      c.i32Const(OP_AUTO_END);
      c.call(this.scheduleTick());
      c.else_();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_AUTO_DESTROY);
      c.localGet(ST);
      c.structGet(this.stateT(), WS_DUPLEX_SHAPED);
      c.i32Eqz();
      c.localGet(ST);
      c.structGet(this.stateT(), WS_FINISHED);
      c.i32Or();
      c.i32And();
      c.ifVoid();
      c.localGet(ROOT);
      c.refNull(this.errType());
      c.call(this.destroyErrCore());
      c.end();
      c.end();
      // eos()'s `onend`: a stream that will not emit 'close' by itself, and
      // a duplex-shaped one (the iterator asks only about its readable
      // half), ends a for-await loop here. Any other waits for 'close'.
      this.emitNoCloseToAwait(c, ST);
      c.ifVoid();
      c.localGet(ROOT);
      c.call(this.iterDoneCore());
      c.end();
      this.mb.setBody(idx, [this.stateRef(), this.deps.dynArrRef()], c.bytes());
      return idx;
    });
  },

  opError(): number {
    // cachedRecursive: opError -> checkWaiterCore -> readCore -> callRead
    // -> destroyErrCore -> scheduleTick -> dispatchOne -> opError closes
    // the SAME class of build-time cycle destroyErrCore/checkWaiterCore's
    // own comments already document — reserve the index before the body
    // reaches back around.
    return this.cachedRecursive(
      "opError",
      () => this.mb.declareFunc(this.mb.funcType([this.deps.rootRef()], []), "%w.rs.opError"),
      (idx) => this.buildOpError(idx),
    );
  },

  buildOpError(idx: number): void {
      const c = new Code();
      const ROOT = 0, ST = 1;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      // RS_ERROR_EMITTED dropped (the gate round's dead-field instruction
      // — nothing in this file's own scope reads it back; Node's real
      // `errorEmitted` only gates the far-side 'data'/'error' re-entrancy
      // checks this file doesn't model, per readCore's own header note).
      c.localGet(ROOT);
      c.call(this.deps.hasErrorListeners());
      c.ifVoid();
      c.localGet(ROOT);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ERROR);
      c.call(this.deps.errDispatch());
      c.else_();
      // Node's own watchers add a real 'error' listener, so each of them
      // makes the error handled: a for-await loop (RS_ITER's own header;
      // it need not be waiting for a chunk just now, issue #928), a
      // stream/consumers call (2630's r1) and a finished() watcher
      // (2564's r2). This tier has no such listeners in events.ts and
      // reproduces only their effect: the program does not crash. The
      // error stays in RS_ERROR for the watcher to pick up.
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ITER);
      c.i32Const(IT_LISTENS);
      c.i32And();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_CONSUMER_KIND);
      c.i32Or();
      c.localGet(ST);
      c.structGet(this.stateT(), FIN_HEAD);
      c.refIsNull();
      c.i32Eqz();
      c.i32Or();
      c.ifVoid();
      c.else_();
      this.deps.setUncaughtError(c, (cc) => {
        cc.localGet(ST);
        cc.structGet(this.stateT(), RS_ERROR);
      });
      c.end();
      c.end();
      c.localGet(ROOT);
      c.call(this.iterDoneCore());
      this.mb.setBody(idx, [this.stateRef()], c.bytes());
  },

  /** `(root) -> void` — OP_ERROR_CLOSE's tick body, Node's
   * `emitErrorCloseNT`. An exception out of the 'error' event (nobody
   * handles it, or a listener throws) leaves 'close' unemitted. */
  opErrorClose(): number {
    return this.cachedRecursive(
      "opErrorClose",
      () => this.mb.declareFunc(this.mb.funcType([this.deps.rootRef()], []), "%w.rs.opErrorClose"),
      (idx) => {
        const c = new Code();
        const ROOT = 0;
        c.localGet(ROOT);
        c.call(this.opError());
        c.globalGet(this.deps.excKind());
        c.ifVoid();
        c.return_();
        c.end();
        c.localGet(ROOT);
        c.call(this.opClose());
        this.mb.setBody(idx, [], c.bytes());
      },
    );
  },

  opClose(): number {
    // cachedRecursive — the SAME class of build-time cycle opError's own
    // comment documents (opClose -> checkWaiterCore -> readCore ->
    // callRead -> destroyErrCore -> scheduleTick -> dispatchOne ->
    // opClose).
    return this.cachedRecursive(
      "opClose",
      () => this.mb.declareFunc(this.mb.funcType([this.deps.rootRef()], []), "%w.rs.opClose"),
      (idx) => this.buildOpClose(idx),
    );
  },

  buildOpClose(idx: number): void {
      const c = new Code();
      const ROOT = 0, ARGS = 1, ST = 2;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      this.emitNoArgFrom(c, ROOT, "close", ARGS);
      // FIX ROUND (gate finding 6): mark close-emitted, then settle any
      // armed consumer via settleConsumerCore — factored out of this
      // function so scRegisterCore can reuse it for a consumer
      // registered AFTER this point (RS_CLOSE_EMITTED's own header).
      // Settling here, after emitNoArgFrom above, preserves 2629's
      // timing pin: the consumer's `.then()` never runs before a user
      // 'close' listener already did, since resolving/rejecting only
      // ENQUEUES the awaiting frame's continuation (promises.ts's
      // "every await spends a turn").
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.i32Const(1);
      c.structSet(this.stateT(), RS_CLOSE_EMITTED);
      c.localGet(ROOT);
      c.call(this.settleConsumerCore());
      // STAGE D: fire every finished()/eos() watcher — willEmitClose:true
      // default path (probe13), right after 'close' and RS_CLOSE_EMITTED
      // (FIN_HEAD's own header). Harmless no-op when nothing is parked.
      c.localGet(ROOT);
      c.call(this.fireFinListCore());
      // eos()'s `onclose`: whatever has not ended the for-await loop yet
      // (a plain Readable's end, a destroy() without an error) does now.
      c.localGet(ROOT);
      c.call(this.iterDoneCore());
      this.mb.setBody(idx, [this.deps.dynArrRef(), this.stateRef()], c.bytes());
  },
} satisfies ThisType<StreamBuilder> & PartMethods;

declare module "../stream.js" {
  interface StreamBuilder {
    emitNoArgFrom: (typeof sbReadableOpsPart)["emitNoArgFrom"];
    opReadable: (typeof sbReadableOpsPart)["opReadable"];
    opResume: (typeof sbReadableOpsPart)["opResume"];
    opEnd: (typeof sbReadableOpsPart)["opEnd"];
    opError: (typeof sbReadableOpsPart)["opError"];
    buildOpError: (typeof sbReadableOpsPart)["buildOpError"];
    opErrorClose: (typeof sbReadableOpsPart)["opErrorClose"];
    opClose: (typeof sbReadableOpsPart)["opClose"];
    buildOpClose: (typeof sbReadableOpsPart)["buildOpClose"];
  }
}
