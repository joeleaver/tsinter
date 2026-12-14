/* StreamBuilder part: stream.finished/eos: the error a watcher sees, the
 * watcher list's firing, its cleanup closure and its registration in
 * callback and promise form.
 *
 * Installed on StreamBuilder.prototype by installPart (stream.ts). */
import { Code } from "../code.js";
import { I32, type FieldType, type ValType } from "../module.js";
import { RS_END_EMITTED, RS_ERROR, RS_EMIT_CLOSE, RS_CLOSE_EMITTED, WS_FINISHED, RS_SIDES, FIN_HEAD } from "./state.js";
import {
  EQ_REF,
  FIN_SIDE_R,
  FIN_SIDE_W,
  FIN_SIDE_UNSET,
  FIN_KIND_CB,
  FIN_KIND_PROMISE,
  FIN_KIND_PIPELINE,
  FE_NEXT,
  FE_KIND,
  FE_CLOS,
  FE_THUNK,
  OP_FIN,
} from "./layout.js";
import type { StreamBuilder } from "../stream.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const sbFinishedPart = {
  /* ── finished()/eos() (STAGE D, board #77) ───────────────────────────
   *
   * FIN_HEAD's own header has the mechanism story (watcher LIST, fire-
   * and-clear from opClose, OP_FIN for late registration). This section:
   * the premature-close gate, the per-entry fire dispatch, the fire-all
   * pass, the CB/PROMISE registration entry points, and the cleanup
   * closure 1813's r3 claim needs. FIN_KIND_DYN is a real, reserved
   * value (stream.finishedDyn's own libCall name exists) but no entry
   * with that KIND is ever constructed this pass — no P1 claim needs a
   * dyn-boxed finished() callback, and dyn.callFn's zero/one-arg calling
   * convention for it is unbuilt; stream.finishedDyn's own emitter
   * dispatch refuses by name rather than passing FIN_KIND_DYN here. */

  /** `(state) -> errRef|null` — Node's own eos() premature-close gate
   * (rD-node §1a), computed ONCE at fire time: a real error always wins;
   * absent one, ANY side RS_SIDES says to watch (a construction-time
   * stamp — RS_SIDES's own header has the full upcast-vs-runtime-object
   * story; every watcher on one stream shares it, so this reads STATE,
   * never the entry) that hasn't reached its own natural completion
   * (RS_END_EMITTED / WS_FINISHED) synthesizes ERR_STREAM_PREMATURE_
   * CLOSE — settleConsumerCore's own literal (name "Error", code
   * "ERR_STREAM_PREMATURE_CLOSE", message "Premature close"),
   * finished()'s own contract. The two side-checks are OR'd rather than
   * sequenced like Node's own source: both produce the IDENTICAL error
   * shape, so which one "wins" on a duplex-shaped watcher with both
   * sides incomplete is not an observable difference (unlike Node's
   * source, which returns from the readable check first — a control-flow
   * detail with no output consequence here). */
  finComputeErr(): number {
    return this.cached("finComputeErr", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.stateRef()], [this.deps.errRef()]), "%w.rs.finComputeErr");
      const c = new Code();
      const ST = 0, SIDES = 1;
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ERROR);
      c.refIsNull();
      c.i32Eqz();
      c.ifResult(this.deps.errRef());
      c.localGet(ST);
      c.structGet(this.stateT(), RS_ERROR);
      c.else_();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_SIDES);
      c.localSet(SIDES);
      // FIX ROUND (gate finding, v3/v4/v5): FIN_SIDE_UNSET means a
      // construction path missed its stamp — FIN_SIDE_UNSET's own header
      // explains why no plausible fallback value is safe here. Loud
      // named trap (a wasm-backend bug report, not a "not supported yet"
      // user-facing refusal — this is an internal-consistency failure,
      // never something a real Node program could trigger).
      c.localGet(SIDES);
      c.i32Const(FIN_SIDE_UNSET);
      c.i32Eq();
      c.ifResult(this.deps.errRef());
      this.deps.setUncaughtError(c, (cc) => {
        this.deps.buildErrorLit(
          cc,
          "%Error",
          "Error",
          (ccc) =>
            this.deps.lit(
              ccc,
              "wasm backend bug: finished()/eos() reached a stream with no RS_SIDES stamp (a construction path is missing one) — please report this",
            ),
          null,
        );
      });
      c.refNull(this.errType());
      c.else_();
      // readable-premature: RS_SIDES watches R or RW, and the readable
      // side hasn't reached 'end'.
      c.localGet(SIDES);
      c.i32Const(FIN_SIDE_W);
      c.i32Ne();
      c.localGet(ST);
      c.structGet(this.stateT(), RS_END_EMITTED);
      c.i32Eqz();
      c.i32And();
      // writable-premature: RS_SIDES watches W or RW, and the writable
      // side hasn't reached 'finish'.
      c.localGet(SIDES);
      c.i32Const(FIN_SIDE_R);
      c.i32Ne();
      c.localGet(ST);
      c.structGet(this.stateT(), WS_FINISHED);
      c.i32Eqz();
      c.i32And();
      c.i32Or();
      c.ifResult(this.deps.errRef());
      this.deps.buildErrorLit(c, "%Error", "Error", (cc) => this.deps.lit(cc, "Premature close"), "ERR_STREAM_PREMATURE_CLOSE");
      c.else_();
      c.refNull(this.errType());
      c.end();
      c.end();
      c.end();
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  },

  /** `(root, entry) -> void` — dispatch ONE watcher: FIN_KIND_CB calls
   * through FE_THUNK (destroyThunkSig's ABI, mirroring destroyErrCore's
   * own call_ref site verbatim — closure, this, error, thunk last);
   * FIN_KIND_PROMISE (sp.finished) settles directly, reusing
   * settleConsumerCore's own reject-with-error shape and a plain
   * f64/0-kind fulfill for the void success case (an awaited
   * `promise<VOID>` never reads the payload back — confirmed directly,
   * not assumed: a minimal repro of the exact 2564 shape, `const p =
   * f(); ...; await p;` where `f(): Promise<void>`, compiles AND runs
   * correctly against the current wasm backend today). Exhaustive over
   * {CB, PROMISE} this pass — see this section's own header on
   * FIN_KIND_DYN. */
  fireOneFin(): number {
    return this.cached("fireOneFin", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root, this.finEntryRef()], []), "%w.rs.fireOneFin");
      const c = new Code();
      const ROOT = 0, ENTRY = 1, ST = 2, ERR = 3, P = 4;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.call(this.finComputeErr());
      c.localSet(ERR);
      c.localGet(ENTRY);
      c.structGet(this.finEntryT(), FE_KIND);
      c.i32Const(FIN_KIND_CB);
      c.i32Eq();
      c.ifVoid();
      c.localGet(ENTRY);
      c.structGet(this.finEntryT(), FE_CLOS);
      c.localGet(ROOT);
      c.localGet(ERR);
      c.localGet(ENTRY);
      c.structGet(this.finEntryT(), FE_THUNK);
      c.callRef(this.destroyThunkSig());
      c.else_();
      // FIN_KIND_PROMISE, exhaustive this pass (see header — DYN is
      // never constructed).
      c.localGet(ENTRY);
      c.structGet(this.finEntryT(), FE_CLOS);
      c.refCast(this.promType());
      c.localSet(P);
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
      // sp.finished resolves with undefined — no value; the settled
      // kind/payload here is never read back (this section's own header
      // note above).
      c.localGet(P);
      c.i32Const(this.deps.excTag.f64);
      c.f64Const(0);
      c.refNull(this.errType());
      c.i32Const(-1);
      c.i32Const(1);
      c.call(this.deps.promSettle());
      c.end();
      c.end();
      this.mb.setBody(idx, [this.stateRef(), this.deps.errRef(), this.deps.promRef()], c.bytes());
      return idx;
    });
  },

  /** `(root) -> void` — fire and clear the WHOLE watcher list: detach
   * FIN_HEAD FIRST (nulled before any watcher runs), THEN walk the
   * detached list firing each entry — the native lane's own documented
   * reentrancy guard (scr_stream_notify_finished: a watcher whose own
   * invocation re-registers another finished() call, or runs its own
   * cleanup, cannot corrupt this walk since it is no longer reachable
   * from the struct's own field by the time any watcher runs). Called
   * from `opClose` (the willEmitClose:true default path, right after
   * 'close' — probe13) and from `opFin` (a late registration on an
   * already-closed stream — probe01/probe12, always async).
   *
   * FIX ROUND (gate finding, v3): FIRES IN REGISTRATION ORDER, not list
   * order. `finRegisterCbCore`/`finRegisterPromiseCore` PREPEND (O(1)
   * insert), which puts the list in LIFO order relative to registration
   * — a plain head-to-tail walk would fire LAST-registered-first. A
   * live-Node re-measurement (three `finished()` calls on one stream,
   * registered A/B/C) falsifies the earlier "no ordering guarantee"
   * claim this file used to carry: Node fires strictly in REGISTRATION
   * order (A, B, C), deterministically. Fixed by reversing the detached
   * list in place before firing (cheaper than a tail pointer paid on
   * every registration, since this reversal runs once per fire, not
   * once per registration — and P1's own two claims never register more
   * than one watcher per stream, so this pass never measured it; P2's
   * pipeline middle stages register two independently and WOULD have
   * silently reordered output without this fix). */
  fireFinListCore(): number {
    return this.cached("fireFinListCore", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], []), "%w.rs.fireFinList");
      const c = new Code();
      const ROOT = 0, ST = 1, CUR = 2, NEXT = 3, PREV = 4;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), FIN_HEAD);
      c.localSet(CUR);
      c.localGet(ST);
      c.refNull(this.finEntryT());
      c.structSet(this.stateT(), FIN_HEAD);
      // Reverse the detached list in place: CUR walks the OLD (prepend/
      // LIFO) order; PREV accumulates the reversed (registration/FIFO)
      // order by re-pointing each node's own FE_NEXT as it's visited.
      c.refNull(this.finEntryT());
      c.localSet(PREV);
      c.block();
      c.loop();
      c.localGet(CUR);
      c.refIsNull();
      c.brIf(1);
      c.localGet(CUR);
      c.structGet(this.finEntryT(), FE_NEXT);
      c.localSet(NEXT);
      c.localGet(CUR);
      c.localGet(PREV);
      c.structSet(this.finEntryT(), FE_NEXT);
      c.localGet(CUR);
      c.localSet(PREV);
      c.localGet(NEXT);
      c.localSet(CUR);
      c.br(0);
      c.end();
      c.end();
      // Fire from PREV (the reversed head = registration order) to null.
      c.localGet(PREV);
      c.localSet(CUR);
      c.block();
      c.loop();
      c.localGet(CUR);
      c.refIsNull();
      c.brIf(1);
      c.localGet(CUR);
      c.structGet(this.finEntryT(), FE_NEXT);
      c.localSet(NEXT);
      // STAGE D P2: dispatch by KIND before firing — FIN_KIND_PIPELINE
      // entries go through firePipelineStageWatcher (role-based, real-
      // vs-placeholder-aware, distinct from fireOneFin's own RS_SIDES-
      // based CB/PROMISE computation) rather than fireOneFin itself,
      // keeping fireOneFin's own already-gate-approved P1 body untouched.
      c.localGet(CUR);
      c.structGet(this.finEntryT(), FE_KIND);
      c.i32Const(FIN_KIND_PIPELINE);
      c.i32Eq();
      c.ifVoid();
      c.localGet(ROOT);
      c.localGet(CUR);
      c.call(this.firePipelineStageWatcher());
      c.else_();
      c.localGet(ROOT);
      c.localGet(CUR);
      c.call(this.fireOneFin());
      c.end();
      c.localGet(NEXT);
      c.localSet(CUR);
      c.br(0);
      c.end();
      c.end();
      this.mb.setBody(
        idx,
        [this.stateRef(), this.finEntryRef(), this.finEntryRef(), this.finEntryRef()],
        c.bytes(),
      );
      return idx;
    });
  },

  /** `(root) -> void` — OP_FIN's tick body (FIN_HEAD's own header). */
  opFin(): number {
    return this.cached("opFin", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], []), "%w.rs.opFin");
      const c = new Code();
      const ROOT = 0;
      c.localGet(ROOT);
      c.call(this.fireFinListCore());
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** finished()'s own return value (the callback form ONLY — Node's real
   * eos() cancel/cleanup function): a genuine `() => void` closure
   * (`closPairFor([],[])`'s shape, `this.deps.voidClos()`) capturing
   * {root, entry}, whose body walks FIN_HEAD and splices this exact
   * entry out BY IDENTITY (ref.eq) — idempotent by construction: calling
   * it after the entry already fired (fireFinListCore already detached
   * and cleared FIN_HEAD) or calling it twice both land on an empty/
   * already-spliced list, a correct no-op (Node's own cleanup() is
   * documented idempotent). ONE shared struct type + ONE shared thunk
   * function serve every registration (doneClosFor's own template,
   * assembler/stream/done-clos.ts — captures differ per INSTANCE via struct.new's
   * fields, not per function). */
  finCleanupStruct(): { struct: number; fn: number } {
    if (this.finCleanupStructField !== null && this.finCleanupFnField !== null) {
      return { struct: this.finCleanupStructField, fn: this.finCleanupFnField };
    }
    const pair = this.deps.voidClos();
    const rootRef = this.deps.rootRef();
    const fields: FieldType[] = [
      { storage: { kind: "ref", nullable: false, typeIndex: pair.fn }, mutable: false }, // code
      { storage: rootRef, mutable: false }, // CLEAN_ROOT
      { storage: this.finEntryRef(), mutable: false }, // CLEAN_ENTRY
    ];
    const struct = this.mb.subStructType("stream.finCleanup", fields, pair.clos);
    const idx = this.mb.declareFunc(pair.fn, "%w.rs.finCleanup");
    this.finCleanupStructField = struct;
    this.finCleanupFnField = idx;
    const c = new Code();
    const SELF = 0, SELFT = 1, ROOT = 2, ENTRY = 3, ST = 4, CUR = 5, PREV = 6;
    c.localGet(SELF);
    c.refCast(struct);
    c.localSet(SELFT);
    c.localGet(SELFT);
    c.structGet(struct, 1); // CLEAN_ROOT
    c.localSet(ROOT);
    c.localGet(SELFT);
    c.structGet(struct, 2); // CLEAN_ENTRY
    c.localSet(ENTRY);
    c.localGet(ROOT);
    c.call(this.stateEnsure());
    c.localSet(ST);
    c.localGet(ST);
    c.structGet(this.stateT(), FIN_HEAD);
    c.localSet(CUR);
    c.refNull(this.finEntryT());
    c.localSet(PREV);
    // Walk once; on a match, splice it out and set CUR null (the loop's
    // own top-of-body null check then exits on the NEXT pass) — avoids
    // an extra branch depth out through the enclosing `if`.
    c.block();
    c.loop();
    c.localGet(CUR);
    c.refIsNull();
    c.brIf(1);
    c.localGet(CUR);
    c.localGet(ENTRY);
    c.refEq();
    c.ifVoid();
    c.localGet(PREV);
    c.refIsNull();
    c.ifVoid();
    c.localGet(ST);
    c.localGet(CUR);
    c.structGet(this.finEntryT(), FE_NEXT);
    c.structSet(this.stateT(), FIN_HEAD);
    c.else_();
    c.localGet(PREV);
    c.localGet(CUR);
    c.structGet(this.finEntryT(), FE_NEXT);
    c.structSet(this.finEntryT(), FE_NEXT);
    c.end();
    c.refNull(this.finEntryT());
    c.localSet(CUR);
    c.else_();
    c.localGet(CUR);
    c.localSet(PREV);
    c.localGet(CUR);
    c.structGet(this.finEntryT(), FE_NEXT);
    c.localSet(CUR);
    c.end();
    c.br(0);
    c.end();
    c.end();
    this.mb.setBody(
      idx,
      [{ kind: "ref", nullable: true, typeIndex: struct }, rootRef, this.finEntryRef(), this.stateRef(), this.finEntryRef(), this.finEntryRef()],
      c.bytes(),
    );
    return { struct, fn: idx };
  },

  /** `(root, kind: i32, clos: eq nullable, thunk) -> () => void` —
   * `stream.finished`'s own registration (KIND is always FIN_KIND_CB
   * this pass, see this section's own header — kept as a real parameter,
   * not hardcoded, so a future stream.finishedDyn build reuses this
   * verbatim). Prepends the new entry (O(1) — `fireFinListCore`'s own
   * reversal-before-fire is what actually delivers Node's REGISTRATION-
   * order firing guarantee, re-measured directly: three finished() calls
   * on one stream fire strictly A, B, C, never reordered — the "no
   * ordering guarantee" claim this comment used to carry was falsified
   * by that measurement and has been corrected here). Already-
   * closed fast path: RS_CLOSE_EMITTED true at registration time
   * schedules OP_FIN instead of waiting for a 'close' that already ran —
   * Node's eos() ALWAYS schedules, even for an already-terminal stream
   * (probe01/probe12), never fires synchronously. Returns the cleanup
   * closure (1813's own r3 claim: `finished()`'s real return value,
   * called BEFORE the stream finishes, to prove the watcher never
   * fires). GATE FINDING: emitClose:false traps loudly by name (S050's
   * own `setUncaughtError`+`buildErrorLit` template) rather than
   * silently registering a watcher that could NEVER fire — this tier's
   * only path to firing a finished()/eos() watcher is `opClose`, and
   * `OP_CLOSE` itself is only ever scheduled when RS_EMIT_CLOSE is true
   * (destroyErrDefaultCore's own pre-existing gate); without this trap
   * the watcher would silently hang forever instead of loudly refusing —
   * the compiled-clean-zero-output class this tier's whole loudness
   * contract exists to prevent. No P1 claim exercises the "fire directly
   * on end/finish" mechanism willEmitClose:false actually needs (probe13
   * has the measured shape), so this traps rather than builds an
   * unpinned branch. */
  finRegisterCbCore(): number {
    return this.cached("finRegisterCbCore", () => {
      const root = this.deps.rootRef();
      const thunkRef: ValType = { kind: "ref", nullable: true, typeIndex: this.destroyThunkSig() };
      const retRef: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.voidClos().clos };
      const idx = this.mb.declareFunc(this.mb.funcType([root, I32, EQ_REF, thunkRef], [retRef]), "%w.rs.finRegisterCb");
      const c = new Code();
      const ROOT = 0, KIND = 1, CLOS = 2, THUNK = 3, ST = 4, ENTRY = 5;
      const cleanup = this.finCleanupStruct();
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_EMIT_CLOSE);
      c.ifResult(retRef);
      c.localGet(ST);
      c.structGet(this.stateT(), FIN_HEAD);
      c.localGet(KIND);
      c.localGet(CLOS);
      c.localGet(THUNK);
      c.i32Const(0); // FE_ROLE — unused for FIN_KIND_CB
      c.structNew(this.finEntryT());
      c.localSet(ENTRY);
      c.localGet(ST);
      c.localGet(ENTRY);
      c.structSet(this.stateT(), FIN_HEAD);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_CLOSE_EMITTED);
      c.ifVoid();
      c.localGet(ROOT);
      c.i32Const(OP_FIN);
      c.call(this.scheduleTick());
      c.end();
      this.mb.declareFuncRef(cleanup.fn);
      c.refFunc(cleanup.fn);
      c.localGet(ROOT);
      c.localGet(ENTRY);
      c.structNew(cleanup.struct);
      c.else_();
      this.deps.fence(c, (cc) => this.deps.lit(cc, "finished()/eos() on a stream constructed with emitClose:false is not supported yet"));
      c.refNull(this.deps.voidClos().clos);
      c.end();
      this.mb.setBody(idx, [this.stateRef(), this.finEntryRef()], c.bytes());
      return idx;
    });
  },

  /** `(root) -> promise<void>` — `sp.finished`'s own registration:
   * always FIN_KIND_PROMISE, no user closure at all. Mirrors
   * `finRegisterCbCore`'s own already-closed fast path, prepend-list
   * shape, and emitClose:false trap; returns the minted promise directly
   * (no cleanup value — `stream/promises` exposes no unhook, Node's own
   * contract). */
  finRegisterPromiseCore(): number {
    return this.cached("finRegisterPromiseCore", () => {
      const root = this.deps.rootRef();
      const idx = this.mb.declareFunc(this.mb.funcType([root], [this.deps.promRef()]), "%w.rs.finRegisterPromise");
      const c = new Code();
      const ROOT = 0, ST = 1, ENTRY = 2, P = 3;
      c.localGet(ROOT);
      c.call(this.stateEnsure());
      c.localSet(ST);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_EMIT_CLOSE);
      c.ifResult(this.deps.promRef());
      c.call(this.deps.promMint());
      c.localSet(P);
      c.localGet(ST);
      c.structGet(this.stateT(), FIN_HEAD);
      c.i32Const(FIN_KIND_PROMISE);
      c.localGet(P);
      c.refNull(this.destroyThunkSig());
      c.i32Const(0); // FE_ROLE — unused for FIN_KIND_PROMISE
      c.structNew(this.finEntryT());
      c.localSet(ENTRY);
      c.localGet(ST);
      c.localGet(ENTRY);
      c.structSet(this.stateT(), FIN_HEAD);
      c.localGet(ST);
      c.structGet(this.stateT(), RS_CLOSE_EMITTED);
      c.ifVoid();
      c.localGet(ROOT);
      c.i32Const(OP_FIN);
      c.call(this.scheduleTick());
      c.end();
      c.localGet(P);
      c.else_();
      this.deps.fence(c, (cc) => this.deps.lit(cc, "finished()/eos() on a stream constructed with emitClose:false is not supported yet"));
      c.refNull(this.promType());
      c.end();
      this.mb.setBody(idx, [this.stateRef(), this.finEntryRef(), this.deps.promRef()], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<StreamBuilder> & PartMethods;

declare module "../stream.js" {
  interface StreamBuilder {
    finComputeErr: (typeof sbFinishedPart)["finComputeErr"];
    fireOneFin: (typeof sbFinishedPart)["fireOneFin"];
    fireFinListCore: (typeof sbFinishedPart)["fireFinListCore"];
    opFin: (typeof sbFinishedPart)["opFin"];
    finCleanupStruct: (typeof sbFinishedPart)["finCleanupStruct"];
    finRegisterCbCore: (typeof sbFinishedPart)["finRegisterCbCore"];
    finRegisterPromiseCore: (typeof sbFinishedPart)["finRegisterPromiseCore"];
  }
}
