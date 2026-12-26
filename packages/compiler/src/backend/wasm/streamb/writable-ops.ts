/* StreamBuilder part: the writable side's deferred ops ('drain',
 * 'finish', the auto end, the discarded writes' callbacks), and
 * cork, uncork and end.
 *
 * Installed on StreamBuilder.prototype by installPart (stream.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import {
  RS_END_EMITTED,
  RS_DESTROYED,
  RS_ERROR,
  RS_AUTO_DESTROY,
  WS_LENGTH,
  WS_HEAD,
  WS_TAIL,
  WS_CORKED,
  WS_WRITING,
  WS_ENDING,
  WS_ERRORED,
  WS_ENDED,
  WS_FINISHED,
  WS_END_CLOS,
  WS_DISCARDED,
  WS_DUPLEX_SHAPED,
} from "./state.js";
import { WREQ_CB_CLOS, WREQ_NEXT, OP_FIRE_DISCARDED } from "./layout.js";
import type { StreamBuilder } from "../stream.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const sbWritableOpsPart = {
  /** 'drain' — OP_DRAIN's tick body (Node's real `onwriteDrain`, folded
   * into the scheduled form every deferred emission here uses). */
  opDrain(): number {
    return this.cached("opDrain", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], []), "%w.ws.opDrain");
      const c = new Code();
      const ROOT = 0, ARGS = 1;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.structGet(this.stateT(), WS_LENGTH);
      c.f64Const(0);
      c.f64Eq();
      c.ifVoid();
      this.emitNoArgFrom(c, ROOT, "drain", ARGS);
      c.end();
      this.mb.setBody(idx, [this.deps.dynArrRef()], c.bytes());
      return idx;
    });
  },

  /** 'finish' — OP_FINISH's tick body: the `end(cb)` callback (BEFORE
   * 'finish' listeners — 1688/1741/1811's pin), the 'finish' event
   * itself, then autoDestroy's own default-path destroy (already built —
   * pass 1's `destroyCore`, which drives 'close' exactly as a Readable's
   * does).
   *
   * CORRECTION (1690, both-sides autoDestroy): pass 1 built this for the
   * single-sided Writable only, where 'finish' is the WHOLE lifecycle —
   * destroying immediately after is correct there and stays unchanged.
   * A duplex-shaped stream (WS_DUPLEX_SHAPED) has a second, independent
   * half that may still be open; Node's real autoDestroy waits for BOTH
   * `_writableState.finished` AND `_readableState.endEmitted` before
   * actually destroying (measured, order-independent — WS_DUPLEX_SHAPED's
   * own header, p6a/p6b). `opEnd`'s own mirror check is the other half
   * of this same gate — whichever side completes SECOND is the one that
   * actually fires the destroy. */
  opFinish(): number {
    return this.cached("opFinish", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], []), "%w.ws.opFinish");
      const c = new Code();
      const ROOT = 0, ST = 1, ARGS = 2, CB = 3;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), WS_FINISHED);
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(ST);
      c.i32Const(1);
      c.structSet(this.stateT(), WS_FINISHED);
      c.localGet(ST);
      c.structGet(this.stateT(), WS_END_CLOS);
      c.localTee(CB);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(CB); // arg0: the closure itself (call_ref wants args, THEN the funcref)
      c.localGet(CB);
      c.structGet(this.deps.voidClos().clos, 0);
      c.callRef(this.deps.voidClos().fn);
      c.end();
      this.emitNoArgFrom(c, ROOT, "finish", ARGS);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_AUTO_DESTROY);
      c.localGet(ST);
      c.structGet(this.stateT(), WS_DUPLEX_SHAPED);
      c.i32Eqz();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_END_EMITTED);
      c.i32Or();
      c.i32And();
      c.ifVoid();
      c.localGet(ROOT);
      c.call(this.destroyCore());
      c.end();
      this.mb.setBody(idx, [this.stateRef(), this.deps.dynArrRef(), { kind: "ref", nullable: true, typeIndex: this.deps.voidClos().clos }], c.bytes());
      return idx;
    });
  },

  /** `(root) -> void` — OP_AUTO_END's tick body: Node's real
   * `endWritableNT`, ported (OP_AUTO_END's own header has the full
   * mechanism story). Re-checks the SAME four flags `opEnd`'s branch-
   * selection guard already tested (state can move in the tick gap:
   * user code, or another already-queued tick, running between
   * scheduling and this firing), then calls `endCore` exactly like
   * `pipeOnendThunk`'s own `dest.end()` — null chunk, no callback, the
   * SAME "just end it" shape. A guard failure here is a quiet no-op,
   * matching Node's own `if (writable) { stream.end(); }` — there is
   * nothing to report, `.end()` simply never runs a second time. */
  opAutoEnd(): number {
    return this.cached("opAutoEnd", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], []), "%w.ws.opAutoEnd");
      const c = new Code();
      const ROOT = 0, ST = 1;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), WS_ENDING);
      c.localGet(ST);
      c.structGet(this.stateT(), WS_ENDED);
      c.i32Or();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_DESTROYED);
      c.i32Or();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ERROR);
      c.refIsNull();
      c.i32Eqz();
      c.i32Or();
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(ROOT);
      c.refNull(this.deps.bytesStructType());
      c.i32Const(0); // hasChunk
      c.refNull(this.deps.voidClos().clos);
      c.i32Const(0); // hasCb
      c.call(this.endCore());
      this.mb.setBody(idx, [this.stateRef()], c.bytes());
      return idx;
    });
  },

  /** `(state, sublist) -> void` — GATE FIX C2/C4: appends an already-
   * linked `$wReq` chain (possibly one node) to WS_DISCARDED's tail,
   * walking to find it (no separate tail field — this list is a rare,
   * deferred-maintenance path, unlike WS_HEAD/TAIL's O(1) append). A
   * null `sublist` is a safe no-op. */
  wsDiscardAppend(): number {
    return this.cached("wsDiscardAppend", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.stateRef(), this.wReqRef()], []), "%w.ws.discardAppend");
      const c = new Code();
      const ST = 0, SUB = 1, CUR = 2;
      c.localGet(SUB);
      c.refIsNull();
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(ST);
      c.structGet(this.stateT(), WS_DISCARDED);
      c.refIsNull();
      c.ifVoid();
      c.localGet(ST);
      c.localGet(SUB);
      c.structSet(this.stateT(), WS_DISCARDED);
      c.return_();
      c.end();
      c.localGet(ST);
      c.structGet(this.stateT(), WS_DISCARDED);
      c.localSet(CUR);
      c.block();
      c.loop();
      c.localGet(CUR);
      c.structGet(this.wReqT(), WREQ_NEXT);
      c.refIsNull();
      c.brIf(1);
      c.localGet(CUR);
      c.structGet(this.wReqT(), WREQ_NEXT);
      c.localSet(CUR);
      c.br(0);
      c.end();
      c.end();
      c.localGet(CUR);
      c.localGet(SUB);
      c.structSet(this.wReqT(), WREQ_NEXT);
      this.mb.setBody(idx, [this.wReqRef()], c.bytes());
      return idx;
    });
  },

  /** `(root) -> void` — GATE FIX C4: on destroy, stop dispatching and
   * discard whatever is QUEUED (not yet in flight): if a write IS
   * currently in flight (WS_WRITING), its own already-running `_write`
   * call is left alone (Node cannot un-call a JS function that already
   * started — c-destroy-cbfate2.cjs's own "one"'s callback still fires,
   * with no error, exactly as its own `setTimeout` scheduled) — only
   * WS_HEAD's OWN `next` chain (the genuinely queued entries) transfers
   * to WS_DISCARDED. If nothing is in flight, WS_HEAD itself was never
   * dispatched, so the WHOLE chain discards. Either way WS_HEAD/TAIL end
   * up describing only what remains eligible to reach `_write` (nothing,
   * post-destroy — `doWriteCore`'s own `RS_DESTROYED`-adjacent callers
   * never fire again once destroyed). Called from `destroyErrDefaultCore`
   * AFTER it schedules OP_CLOSE. GATE FIX C4 v2 (BLOCKING, measured:
   * c-destroy-cbfate.ts — "cb one" THEN "cb two", never the reverse):
   * the discarded entries' own callbacks fire from OP_FIRE_DISCARDED,
   * but WHEN it gets scheduled now depends on which branch ran here —
   * immediately (still after OP_CLOSE) when NOTHING was in flight
   * (nothing to wait for), or deferred to `afterWriteCore`'s own tail
   * when something WAS (chained after that entry's real, eventual
   * completion callback — never an independently-scheduled tick racing
   * ahead of it). See `destroyErrDefaultCore`'s and `afterWriteCore`'s
   * own comments for the two halves. */
  discardQueueCore(): number {
    return this.cached("discardQueueCore", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], []), "%w.ws.discardQueue");
      const c = new Code();
      const ROOT = 0, ST = 1, SUB = 2;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), WS_HEAD);
      c.refIsNull();
      c.ifVoid();
      c.return_(); // nothing queued at all
      c.end();
      c.localGet(ST);
      c.structGet(this.stateT(), WS_WRITING);
      c.ifVoid();
      // In flight: keep WS_HEAD, discard its `next` onward.
      c.localGet(ST);
      c.structGet(this.stateT(), WS_HEAD);
      c.structGet(this.wReqT(), WREQ_NEXT);
      c.localSet(SUB);
      c.localGet(ST);
      c.structGet(this.stateT(), WS_HEAD);
      c.refNull(this.wReqT());
      c.structSet(this.wReqT(), WREQ_NEXT);
      c.localGet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), WS_HEAD);
      c.structSet(this.stateT(), WS_TAIL); // tail is now the (still in-flight) head
      c.else_();
      // Nothing in flight: the whole chain was never dispatched.
      c.localGet(ST);
      c.structGet(this.stateT(), WS_HEAD);
      c.localSet(SUB);
      c.localGet(ST);
      c.refNull(this.wReqT());
      c.structSet(this.stateT(), WS_HEAD);
      c.localGet(ST);
      c.refNull(this.wReqT());
      c.structSet(this.stateT(), WS_TAIL);
      c.end();
      c.localGet(ST);
      c.localGet(SUB);
      c.call(this.wsDiscardAppend());
      this.mb.setBody(idx, [this.stateRef(), this.wReqRef()], c.bytes());
      return idx;
    });
  },

  /** OP_FIRE_DISCARDED's tick body — see WS_DISCARDED's own header for
   * why no error value is threaded through the (zero-arg) callback. */
  opFireDiscarded(): number {
    return this.cached("opFireDiscarded", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], []), "%w.ws.opFireDiscarded");
      const c = new Code();
      const ROOT = 0, ST = 1, CUR = 2, CBCLOS = 3;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), WS_DISCARDED);
      c.localSet(CUR);
      c.localGet(ST);
      c.refNull(this.wReqT());
      c.structSet(this.stateT(), WS_DISCARDED);
      c.block();
      c.loop();
      c.localGet(CUR);
      c.refIsNull();
      c.brIf(1);
      c.localGet(CUR);
      c.structGet(this.wReqT(), WREQ_CB_CLOS);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(CUR);
      c.structGet(this.wReqT(), WREQ_CB_CLOS);
      c.localSet(CBCLOS);
      c.localGet(CBCLOS); // arg0 (call_ref wants args, THEN the funcref)
      c.localGet(CBCLOS);
      c.structGet(this.deps.voidClos().clos, 0);
      c.callRef(this.deps.voidClos().fn);
      c.end();
      c.localGet(CUR);
      c.structGet(this.wReqT(), WREQ_NEXT);
      c.localSet(CUR);
      c.br(0);
      c.end();
      c.end();
      this.mb.setBody(
        idx,
        [this.stateRef(), this.wReqRef(), { kind: "ref", nullable: true, typeIndex: this.deps.voidClos().clos }],
        c.bytes(),
      );
      return idx;
    });
  },

  /** `(root) -> void` — `cork()`: bumps the (count, not bool) cork
   * level. */
  corkCore(): number {
    return this.cached("corkCore", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], []), "%w.ws.cork");
      const c = new Code();
      const ROOT = 0, ST = 1;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), WS_CORKED);
      c.f64Const(1);
      c.f64Add();
      c.structSet(this.stateT(), WS_CORKED);
      // GATE FIX C1 (BLOCKING): the locals array was `[]`, but the body
      // declares/uses local 1 (ST) via localSet/localGet — an undeclared
      // local, invalid wasm ("invalid local index: 1" at instantiate
      // time, board #20's class). ST is a `stateRef()`-typed scratch, the
      // one extra local this function actually needs.
      this.mb.setBody(idx, [this.stateRef()], c.bytes());
      return idx;
    });
  },

  /** `(root) -> void` — `uncork()`: drops the cork level (floored at 0 —
   * an extra uncork() past the last cork() is a harmless no-op, Node's
   * own behavior) and, once it reaches 0, kicks the queue. */
  uncorkCore(): number {
    return this.cachedRecursive(
      "uncorkCore",
      () => this.mb.declareFunc(this.mb.funcType([this.deps.rootRef()], []), "%w.ws.uncork"),
      (idx) => {
        const c = new Code();
        const ROOT = 0, ST = 1;
        c.localGet(ROOT);
        c.call(this.stateEnsure());
        c.localSet(ST);
        c.localGet(ST);
        c.structGet(this.stateT(), WS_CORKED);
        c.f64Const(0);
        c.f64Gt();
        c.ifVoid();
        c.localGet(ST);
        c.localGet(ST);
        c.structGet(this.stateT(), WS_CORKED);
        c.f64Const(1);
        c.f64Sub();
        c.structSet(this.stateT(), WS_CORKED);
        c.localGet(ST);
        c.structGet(this.stateT(), WS_CORKED);
        c.f64Const(0);
        c.f64Eq();
        c.ifVoid();
        c.localGet(ROOT);
        c.call(this.clearBufferCore());
        c.end();
        c.end();
        this.mb.setBody(idx, [this.stateRef()], c.bytes());
      },
    );
  },

  /** `(root, flags: i32, chunk?, cb?: voidClos|null) -> void` — `end()`'s
   * core: an optional tail chunk rides `writeCore` (Node's own `end()`
   * calls `write()` for the tail), an optional callback binds as
   * WS_END_CLOS, then `ending` flips and `maybeFinishCore` tries to
   * finish immediately (the common case: nothing was ever in flight). */
  endCore(): number {
    return this.cachedRecursive(
      "endCore",
      () =>
        this.mb.declareFunc(
          this.mb.funcType(
            [
              this.deps.rootRef(),
              this.deps.bytesRef(),
              I32, // hasChunk
              { kind: "ref", nullable: true, typeIndex: this.deps.voidClos().clos },
              I32, // hasCb
            ],
            [],
          ),
          "%w.ws.end",
        ),
      (idx) => {
        const c = new Code();
        const ROOT = 0, CHUNK = 1, HAS_CHUNK = 2, CB = 3, HAS_CB = 4, ST = 5;
        c.localGet(HAS_CHUNK);
        c.ifVoid();
        c.localGet(ROOT);
        c.localGet(CHUNK);
        c.refNull(this.deps.voidClos().clos);
        c.call(this.writeCore());
        c.drop();
        c.end();
        c.localGet(ROOT);
        c.call(this.stateEnsure());
        c.localSet(ST);
        // Node's end() on an errored stream ends nothing: a later write still
        // waits for errorBuffer and is no write after the end. Its callback
        // runs on a tick of its own.
        c.localGet(ST);
        c.structGet(this.stateT(), WS_ERRORED);
        c.ifVoid();
        c.localGet(HAS_CB);
        c.ifVoid();
        c.localGet(ST);
        c.localGet(CHUNK);
        c.localGet(CB);
        c.refNull(this.wReqT());
        c.structNew(this.wReqT());
        c.call(this.wsDiscardAppend());
        c.localGet(ROOT);
        c.i32Const(OP_FIRE_DISCARDED);
        c.call(this.scheduleTick());
        c.end();
        c.return_();
        c.end();
        c.localGet(HAS_CB);
        c.ifVoid();
        c.localGet(ST);
        c.localGet(CB);
        c.structSet(this.stateT(), WS_END_CLOS);
        c.end();
        c.localGet(ST);
        c.i32Const(1);
        c.structSet(this.stateT(), WS_ENDING);
        c.localGet(ROOT);
        c.call(this.maybeFinishCore());
        this.mb.setBody(idx, [this.stateRef()], c.bytes());
      },
    );
  },
} satisfies ThisType<StreamBuilder> & PartMethods;

declare module "../stream.js" {
  interface StreamBuilder {
    opDrain: (typeof sbWritableOpsPart)["opDrain"];
    opFinish: (typeof sbWritableOpsPart)["opFinish"];
    opAutoEnd: (typeof sbWritableOpsPart)["opAutoEnd"];
    wsDiscardAppend: (typeof sbWritableOpsPart)["wsDiscardAppend"];
    discardQueueCore: (typeof sbWritableOpsPart)["discardQueueCore"];
    opFireDiscarded: (typeof sbWritableOpsPart)["opFireDiscarded"];
    corkCore: (typeof sbWritableOpsPart)["corkCore"];
    uncorkCore: (typeof sbWritableOpsPart)["uncorkCore"];
    endCore: (typeof sbWritableOpsPart)["endCore"];
  }
}
