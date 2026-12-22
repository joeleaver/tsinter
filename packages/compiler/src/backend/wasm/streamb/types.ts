/* StreamBuilder part: the build cache (cached, cachedRecursive), the
 * thunk signatures of the underscore overrides, and the struct types:
 * the chunk, the write request, the stream state, the tick node,
 * finished()'s entry and pipeline()'s context, stages and tick node.
 *
 * Installed on StreamBuilder.prototype by installPart (stream.ts). */
import { F64, I32, type ValType } from "../module.js";
import { EQ_REF } from "./layout.js";
import type { StreamBuilder } from "../stream.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const sbTypesPart = {
  cached(name: string, build: () => number): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = build();
    this.fns.set(name, idx);
    return idx;
  },

  cachedRecursive(name: string, declare: () => number, build: (idx: number) => void): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = declare();
    this.fns.set(name, idx);
    build(idx);
    return idx;
  },

  /* ── types ─────────────────────────────────────────────────────────── */

  /** `readThunkSig` — the underscore `_read`'s own uniform call-glue:
   * `(clos: eq, this: root, size: f64) -> void`. Compiler-generated glue
   * calling a stored slot (no dyn box — events.ts's errThunkSig precedent
   * for a non-JS-listener signature), but UNLIKE errThunkFor's listener
   * thunks, `_read`'s closure comes from lowering/stream/subclass.ts's
   * streamMethodWrapper, which lifts the override into a `(this,
   * ...prefix) => ret` closure — the receiver is a REAL declared
   * parameter of the closure's own signature, not captured in its
   * environment, so the thunk must carry it across explicitly (the
   * adapter downcasts `this` from the generic %Readable root to the
   * declaring class, per-signature — assembler/stream/read-thunks.ts's `readThunkFor`). */
  readThunkSig(): number {
    if (this.readThunkSigField === null) {
      const rootRef = this.deps.rootRef();
      this.readThunkSigField = this.mb.funcType([EQ_REF, rootRef, F64], []);
    }
    return this.readThunkSigField;
  },

  /** `writeThunkSig` — `_write`'s glue: `(clos, this, chunk: bytes,
   * encoding: str, wreq: $wReq) -> void`. The wreq (NOT a pre-built
   * callback closure) is the last argument: assembler/stream/write-thunks.ts's `writeThunkFor`
   * adapter — built once per DECLARED callback signature, exactly like
   * `readThunkFor` refCasts `this` to the declaring class — is the one
   * place that knows the user's declared callback type, so IT builds the
   * matching done-closure (env: this wreq) and calls the user's `_write`
   * with it; this file only ever needs to hand over which request is in
   * flight. The encoding is always the literal "buffer" (decodeStrings'
   * real default — 1688's own comment: chunks are Buffers, so Node's
   * true encoding argument is always that one string) — passed as a
   * plain interned string rather than threaded per-call, since it never
   * varies on this tier (no `decodeStrings: false` support). Every
   * `_write` override may declare any PREFIX of (chunk, encoding, cb) —
   * the option-callback rule (readThunkFor's own precedent). */
  writeThunkSig(): number {
    if (this.writeThunkSigField === null) {
      const rootRef = this.deps.rootRef();
      this.writeThunkSigField = this.mb.funcType(
        [EQ_REF, rootRef, this.deps.bytesRef(), this.deps.strRef(), this.wReqRef()],
        [],
      );
    }
    return this.writeThunkSigField;
  },

  /** `finalThunkSig` — `_final`'s glue: `(clos, this) -> void`. No wreq:
   * `_final` has no per-request identity, and its done-closure's env is
   * just `this` (already a parameter) — `finalThunkFor` (assembler/stream/write-thunks.ts,
   * mirroring `writeThunkFor`) builds it directly. May declare a 0-arg
   * prefix (no `this`-only form exists for option callbacks — every
   * stream callback's OWN first bound parameter is always `this` itself,
   * per lowering/stream/callbacks.ts's uniform shape; the declared-prefix axis is the
   * completion callback alone here, which is never itself a DECLARED
   * parameter of `finalThunkSig` — it is built fresh by the adapter). */
  finalThunkSig(): number {
    if (this.finalThunkSigField === null) {
      const rootRef = this.deps.rootRef();
      this.finalThunkSigField = this.mb.funcType([EQ_REF, rootRef], []);
    }
    return this.finalThunkSigField;
  },

  /** `destroyThunkSig` — `_destroy(err, callback)`'s glue: `(clos, this,
   * err: errRef) -> void`. Mirrors `finalThunkSig` — no wreq (destroy has
   * no per-request identity either), env is just `this`. */
  destroyThunkSig(): number {
    if (this.destroyThunkSigField === null) {
      const rootRef = this.deps.rootRef();
      this.destroyThunkSigField = this.mb.funcType([EQ_REF, rootRef, this.deps.errRef()], []);
    }
    return this.destroyThunkSigField;
  },

  chunkT(): number {
    if (this.chunkTField !== null) return this.chunkTField;
    // Every OTHER type the fields need is resolved BEFORE the call
    // (module.ts's selfStructType contract: `make` must not intern
    // anything, since the reserved index would move under it).
    const bytesRef = this.deps.bytesRef();
    const strRef = this.deps.strRef();
    this.chunkTField = this.mb.selfStructType("%w.rs.chunk", (self) => [
      { storage: bytesRef, mutable: false }, // CHUNK_BYTES
      { storage: I32, mutable: true }, // CHUNK_OFF
      { storage: { kind: "ref", nullable: true, typeIndex: self }, mutable: true }, // CHUNK_NEXT
      { storage: strRef, mutable: false }, // CHUNK_STR
    ]);
    return this.chunkTField;
  },

  chunkRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.chunkT() };
  },

  /** `$wReq`'s struct type — one queued write-request node (WREQ_* field
   * indices above). `WREQ_CB_CLOS` is the user's own `write(chunk, cb)`
   * callback, nullable (a callback-less `write(chunk)` is common) —
   * exactly `this.deps.voidClos().clos`, which needs NO adapter/thunk
   * beside it: lowering/stream/methods.ts fences any write/end callback declaring
   * the error parameter ("write completion callbacks taking the error
   * argument" has no lowering — `() => void` is the only supported
   * shape), so calling one back is a direct `structGet(clos, code);
   * callRef` against the ONE shared zero-arg signature, no per-signature
   * adapter needed (unlike RS_READ_CLOS/RS_READ_THUNK's split, which
   * exists because `_read`'s declared prefix genuinely varies). */
  wReqT(): number {
    if (this.wReqTField !== null) return this.wReqTField;
    const bytesRef = this.deps.bytesRef();
    const cbRef: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.voidClos().clos };
    this.wReqTField = this.mb.selfStructType("%w.ws.wreq", (self) => [
      { storage: bytesRef, mutable: false }, // WREQ_BYTES
      { storage: cbRef, mutable: false }, // WREQ_CB_CLOS
      { storage: { kind: "ref", nullable: true, typeIndex: self }, mutable: true }, // WREQ_NEXT
    ]);
    return this.wReqTField;
  },

  wReqRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.wReqT() };
  },

  stateT(): number {
    if (this.stateTField !== null) return this.stateTField;
    const readThunkRef: ValType = { kind: "ref", nullable: true, typeIndex: this.readThunkSig() };
    const writeThunkRef: ValType = { kind: "ref", nullable: true, typeIndex: this.writeThunkSig() };
    const finalThunkRef: ValType = { kind: "ref", nullable: true, typeIndex: this.finalThunkSig() };
    const destroyThunkRef: ValType = { kind: "ref", nullable: true, typeIndex: this.destroyThunkSig() };
    this.stateTField = this.mb.structType([
      { storage: F64, mutable: true }, // RS_HWM
      { storage: F64, mutable: true }, // RS_LENGTH
      { storage: this.chunkRef(), mutable: true }, // RS_HEAD
      { storage: this.chunkRef(), mutable: true }, // RS_TAIL
      { storage: I32, mutable: true }, // RS_FLOWING
      { storage: I32, mutable: true }, // RS_READING
      { storage: I32, mutable: true }, // RS_SYNC
      { storage: I32, mutable: true }, // RS_ENDED
      { storage: I32, mutable: true }, // RS_END_EMITTED
      { storage: I32, mutable: true }, // RS_END_SCHEDULED
      { storage: I32, mutable: true }, // RS_NEED_READABLE
      { storage: I32, mutable: true }, // RS_EMITTED_READABLE
      { storage: I32, mutable: true }, // RS_RESUME_SCHEDULED
      { storage: I32, mutable: true }, // RS_DESTROYED
      { storage: this.deps.errRef(), mutable: true }, // RS_ERROR
      { storage: I32, mutable: true }, // RS_EMIT_CLOSE
      { storage: I32, mutable: true }, // RS_AUTO_DESTROY
      { storage: EQ_REF, mutable: true }, // RS_READ_CLOS
      { storage: readThunkRef, mutable: true }, // RS_READ_THUNK
      { storage: I32, mutable: true }, // RS_READABLE_LISTENING
      { storage: I32, mutable: true }, // RS_READING_MORE
      { storage: I32, mutable: true }, // RS_ENCODING
      { storage: this.deps.bytesRef(), mutable: true }, // RS_DEC_PENDING
      { storage: I32, mutable: true }, // RS_PUSH_ENC
      { storage: this.deps.promRef(), mutable: true }, // RS_WAITER
      { storage: I32, mutable: true }, // RS_CONSUMER_KIND
      { storage: this.deps.promRef(), mutable: true }, // RS_CONSUMER_PROMISE
      { storage: this.deps.bytesRef(), mutable: true }, // RS_CONSUMER_ACC
      { storage: I32, mutable: true }, // RS_OBJECT_MODE
      { storage: I32, mutable: true }, // RS_CHECKING_WAITER
      { storage: I32, mutable: true }, // RS_CLOSE_EMITTED
      { storage: F64, mutable: true }, // WS_HWM
      { storage: F64, mutable: true }, // WS_LENGTH
      { storage: this.wReqRef(), mutable: true }, // WS_HEAD
      { storage: this.wReqRef(), mutable: true }, // WS_TAIL
      { storage: F64, mutable: true }, // WS_CORKED
      { storage: I32, mutable: true }, // WS_WRITING
      { storage: I32, mutable: true }, // WS_SYNC
      { storage: I32, mutable: true }, // WS_ENDING
      { storage: I32, mutable: true }, // WS_ENDED
      { storage: I32, mutable: true }, // WS_FINISHED
      { storage: I32, mutable: true }, // WS_NEED_DRAIN
      { storage: I32, mutable: true }, // WS_PREFINISHED
      { storage: EQ_REF, mutable: true }, // WS_WRITE_CLOS
      { storage: writeThunkRef, mutable: true }, // WS_WRITE_THUNK
      { storage: EQ_REF, mutable: true }, // WS_FINAL_CLOS
      { storage: finalThunkRef, mutable: true }, // WS_FINAL_THUNK
      { storage: { kind: "ref", nullable: true, typeIndex: this.deps.voidClos().clos }, mutable: true }, // WS_END_CLOS
      { storage: EQ_REF, mutable: true }, // RS_DESTROY_CLOS
      { storage: destroyThunkRef, mutable: true }, // RS_DESTROY_THUNK
      { storage: this.wReqRef(), mutable: true }, // WS_DISCARDED
      { storage: I32, mutable: true }, // WS_DESTROY_SYNC
      { storage: this.deps.rootRef(), mutable: true }, // RS_PIPE_DEST
      { storage: EQ_REF, mutable: true }, // RS_PIPE_ONDATA
      { storage: EQ_REF, mutable: true }, // RS_PIPE_ONDRAIN
      { storage: EQ_REF, mutable: true }, // RS_PIPE_ONEND
      { storage: I32, mutable: true }, // WS_ALLOW_HALF_OPEN
      { storage: I32, mutable: true }, // WS_DUPLEX_SHAPED
      { storage: I32, mutable: true }, // RS_SIDES
      { storage: this.finEntryRef(), mutable: true }, // FIN_HEAD
      { storage: I32, mutable: true }, // WS_SYNC_ERRORED
      { storage: I32, mutable: true }, // RS_ERROR_ABORT_SILENT
      { storage: this.deps.strRef(), mutable: true }, // RS_CONSUMER_STR
    ]);
    return this.stateTField;
  },

  stateRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.stateT() };
  },

  tickT(): number {
    if (this.tickTField !== null) return this.tickTField;
    const rootRef = this.deps.rootRef();
    this.tickTField = this.mb.selfStructType("%w.rs.tick", (self) => [
      { storage: rootRef, mutable: false }, // RT_ROOT
      { storage: I32, mutable: false }, // RT_OP
      { storage: { kind: "ref", nullable: true, typeIndex: self }, mutable: true }, // RT_NEXT
    ]);
    return this.tickTField;
  },

  tickRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.tickT() };
  },

  /** STAGE D `$w.rs.finEntry`'s field indices — one `finished()`/`eos()`
   * watcher list node (FIN_HEAD's own header has the full mechanism
   * story). THUNK reuses `destroyThunkSig()`'s ABI verbatim — `(clos: eq,
   * this: root, err: errRef|null) -> void` — Node's own eos() callback
   * shape (a single nullable-error argument, bound to the stream) is
   * exactly `_destroy(err, cb)`'s completion-callback shape already
   * built here; a per-closure-type adapter thunk (`finThunkFor`,
   * assembler/stream/read-thunks.ts, mirroring `destroyThunkFor`'s own template) is what
   * actually calls the user's specific typed closure through it. */
  finEntryT(): number {
    if (this.finEntryTField !== null) return this.finEntryTField;
    // selfStructType's own contract (chunkT's header, above): every OTHER
    // type a field needs must resolve BEFORE the call, since `make`
    // itself must not intern anything (the reserved index would move).
    const thunkRef: ValType = { kind: "ref", nullable: true, typeIndex: this.destroyThunkSig() };
    this.finEntryTField = this.mb.selfStructType("%w.rs.finEntry", (self) => [
      { storage: { kind: "ref", nullable: true, typeIndex: self }, mutable: true }, // FE_NEXT
      { storage: I32, mutable: false }, // FE_KIND — FIN_KIND_CB/DYN/PROMISE/PIPELINE
      { storage: EQ_REF, mutable: false }, // FE_CLOS — closure (typed or dyn), promise ref, or pipeline ctx, per KIND
      { storage: thunkRef, mutable: false }, // FE_THUNK — only used for FIN_KIND_CB
      { storage: I32, mutable: false }, // FE_ROLE — only used for FIN_KIND_PIPELINE (FIN_SIDE_R/W/RW)
    ]);
    return this.finEntryTField;
  },

  finEntryRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.finEntryT() };
  },

  /** STAGE D P2 `$w.rs.pipelineStages` — a fixed-length GC array of stage
   * roots, sized N at construction (`array.new_fixed`, N always a
   * compile-time literal per lowering/stream/module-calls.ts's own `f64Lit(streams.
   * length, loc)` convention — no runtime-variable sizing needed).
   * Immutable elements: the stage list never changes after `pipeline()`
   * itself returns. PUBLIC (not `private`, unlike this file's other type
   * getters): emitter.ts's own pipeline dispatch case builds this array
   * ITSELF, one raw `array.new_fixed` after walking each stage argument
   * expression inline (the SAME reason `dynArrBufType`/`dynArrStructType`
   * flow the OPPOSITE direction, through `StreamDeps` — here emitter.ts
   * is the one doing the low-level Code emission, not this file). */
  pipelineStagesArrT(): number {
    if (this.pipelineStagesArrTField !== null) return this.pipelineStagesArrTField;
    this.pipelineStagesArrTField = this.mb.arrayType(this.deps.rootRef(), false);
    return this.pipelineStagesArrTField;
  },

  pipelineStagesArrRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.pipelineStagesArrT() };
  },

  /** STAGE D P2 `$w.rs.pipelineCtx` — one per `pipeline()`/`pipelineDyn`/
   * `sp.pipeline` call (PCTX_* field indices, above, have the full
   * mechanism story). PUBLIC for the same reason `pipelineStagesArrT` is:
   * emitter.ts's dispatch case `structNew`s this directly, pushing all 9
   * fields itself in order (N, CLOSED_COUNT=0, ERRORSET=0,
   * ERROR_IS_PLACEHOLDER=0, ERROR=null, FINAL_KIND, FINAL_CLOS,
   * FINAL_THUNK, STAGES) — the three FINAL_* fields differ per call
   * shape (stream.pipeline/pipelineDyn/sp.pipeline), which only the
   * dispatch case itself, not a shared builder here, has the context to
   * assemble. */
  pipelineCtxT(): number {
    if (this.pipelineCtxTField !== null) return this.pipelineCtxTField;
    // Resolve dependent types first — selfStructType/structType's own
    // contract (finEntryT's own header, above).
    const thunkRef: ValType = { kind: "ref", nullable: true, typeIndex: this.destroyThunkSig() };
    const stagesRef = this.pipelineStagesArrRef();
    this.pipelineCtxTField = this.mb.structType([
      { storage: I32, mutable: false }, // PCTX_N
      { storage: I32, mutable: true }, // PCTX_CLOSED_COUNT
      { storage: I32, mutable: true }, // PCTX_ERRORSET
      { storage: I32, mutable: true }, // PCTX_ERROR_IS_PLACEHOLDER
      { storage: this.deps.errRef(), mutable: true }, // PCTX_ERROR
      { storage: I32, mutable: false }, // PCTX_FINAL_KIND
      { storage: EQ_REF, mutable: false }, // PCTX_FINAL_CLOS
      { storage: thunkRef, mutable: false }, // PCTX_FINAL_THUNK
      { storage: stagesRef, mutable: false }, // PCTX_STAGES
    ]);
    return this.pipelineCtxTField;
  },

  /** PUBLIC — emitter.ts's dispatch case needs this ValType both to
   * declare its own scratch local for the freshly-built ctx and to know
   * `destroyThunkSig()`'s companion thunk-ref shape for PCTX_FINAL_THUNK
   * (the CB path's `finThunkFor`-built adapter). */
  pipelineCtxRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.pipelineCtxT() };
  },

  /* ── pipeline's own private final-callback FIFO (STAGE D P2) ────────── */

  pipelineTickT(): number {
    if (this.pipelineTickTField !== null) return this.pipelineTickTField;
    const ctxRef = this.pipelineCtxRef();
    this.pipelineTickTField = this.mb.selfStructType("%w.rs.pipelineTick", (self) => [
      { storage: ctxRef, mutable: false }, // PT_CTX
      { storage: { kind: "ref", nullable: true, typeIndex: self }, mutable: true }, // PT_NEXT
    ]);
    return this.pipelineTickTField;
  },

  pipelineTickRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.pipelineTickT() };
  },
} satisfies ThisType<StreamBuilder> & PartMethods;

declare module "../stream.js" {
  interface StreamBuilder {
    cached: (typeof sbTypesPart)["cached"];
    cachedRecursive: (typeof sbTypesPart)["cachedRecursive"];
    readThunkSig: (typeof sbTypesPart)["readThunkSig"];
    writeThunkSig: (typeof sbTypesPart)["writeThunkSig"];
    finalThunkSig: (typeof sbTypesPart)["finalThunkSig"];
    destroyThunkSig: (typeof sbTypesPart)["destroyThunkSig"];
    chunkT: (typeof sbTypesPart)["chunkT"];
    chunkRef: (typeof sbTypesPart)["chunkRef"];
    wReqT: (typeof sbTypesPart)["wReqT"];
    wReqRef: (typeof sbTypesPart)["wReqRef"];
    stateT: (typeof sbTypesPart)["stateT"];
    stateRef: (typeof sbTypesPart)["stateRef"];
    tickT: (typeof sbTypesPart)["tickT"];
    tickRef: (typeof sbTypesPart)["tickRef"];
    finEntryT: (typeof sbTypesPart)["finEntryT"];
    finEntryRef: (typeof sbTypesPart)["finEntryRef"];
    pipelineStagesArrT: (typeof sbTypesPart)["pipelineStagesArrT"];
    pipelineStagesArrRef: (typeof sbTypesPart)["pipelineStagesArrRef"];
    pipelineCtxT: (typeof sbTypesPart)["pipelineCtxT"];
    pipelineCtxRef: (typeof sbTypesPart)["pipelineCtxRef"];
    pipelineTickT: (typeof sbTypesPart)["pipelineTickT"];
    pipelineTickRef: (typeof sbTypesPart)["pipelineTickRef"];
  }
}
