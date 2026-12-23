/* The stream runtime's other layouts: the eq heap type, finished()'s
 * sides and kinds and its entry's fields, pipeline()'s context, the
 * write request, stream/consumers' kinds, the encodings, the chunk,
 * tick and write-completion nodes, the tick op codes, and the $bytes
 * and pipe-closure fields. What stream.ts's StreamBuilder, its parts
 * (streamb/) and the modules that build streams share. */
import type { ValType } from "../module.js";

export const EQ_HEAP = -0x13;
export const EQ_REF: ValType = { kind: "ref", nullable: true, typeIndex: EQ_HEAP };

/** RS_SIDES's own values — a bare Readable's finished() watches ONLY the
 * readable side (a pure Writable never reaches RS_END_EMITTED, so
 * watching it there would wrongly report premature-close on every clean
 * Writable finish — 1813's own `w` case pins exactly this); a Duplex/
 * Transform/PassThrough watches both (the upcast probe above pins the
 * "both, unconditionally" half). Pipeline's OWN internal per-stage
 * watchers (P2) do NOT read this field — they're role-based (source=R-
 * only, dest=W-only) regardless of the stage's own RS_SIDES, fixed by
 * the backend itself. */
export const FIN_SIDE_R = 0;
export const FIN_SIDE_W = 1;
export const FIN_SIDE_RW = 2;
/** FIX ROUND (gate finding, v3/v4): stateEnsure's DEFAULT before any
 * construction site stamps a real value. Deliberately NOT a plausible
 * value (R/W/RW) — every construction site MUST overwrite this, and
 * unlike WS_DUPLEX_SHAPED's bool default (false is safe unstamped: no
 * duplex/transform/passthrough .initDyn form exists, so the covering
 * set is genuinely complete for it), RS_SIDES has NO safe default: the
 * two `.initDyn` classes (readable/writable) are exactly the two with
 * DIFFERENT sidedness, so whichever single value was chosen, one of
 * them would be silently wrong (RW breaks a dyn Readable's clean end;
 * R breaks a dyn Writable's clean finish; W breaks the Readable case) —
 * a demonstrated property, not a precaution. `finComputeErr` refuses BY
 * NAME on UNSET rather than guessing, converting any missed stamp site
 * (now or in a future construction path) into a loud diagnostic instead
 * of a silent miscompile. */
export const FIN_SIDE_UNSET = 3;

/** FE_KIND — how to fire this watcher. CB: a genuine typed closure,
 * called through FE_THUNK (destroyThunkSig's ABI). DYN: a dyn-boxed
 * function value, called through dyn.callFn with zero args on success
 * (Node's own `callback.call(stream)`, no args) or one boxed-error arg
 * on failure. PROMISE: FE_CLOS is actually a promRef (structs are `eq`
 * subtypes in WasmGC, so the shared field just gets ref.cast at use
 * time) — sp.finished's own form, settled via promSettle directly, no
 * user closure at all. */
export const FIN_KIND_CB = 0;
export const FIN_KIND_DYN = 1;
export const FIN_KIND_PROMISE = 2;
/** STAGE D P2 (pipeline, board #77). A pipeline() stage's own destroyer-
 * style watcher (rD-node's own `destroyer(stream, reading, writing)` —
 * one per STAGE, not one per adjacent pipe() pair; distinct from
 * pipeCore()'s own byte-transfer wiring, which has no eos()/premature-
 * close logic of its own). FE_CLOS holds the pipeline ctx (`eq`, cast at
 * use time — the SAME "shared field, per-kind cast" convention
 * FIN_KIND_PROMISE already established for a promRef); FE_ROLE (a NEW
 * field, see below) carries which side(s) THIS stage watches — POSITION-
 * derived (stage 0 = R, last stage = W, middle = RW), computed by the
 * backend from the stage's place in ITS OWN pipeline() call, never from
 * any call-site's static TypeScript type — carries none of the
 * finished()/eos() upcast divergence risk RS_SIDES's own header
 * documents, since pipeline's role assignment has no analogous "declared
 * type vs runtime object" axis at all. */
export const FIN_KIND_PIPELINE = 3;

/** `$w.rs.finEntry`'s field indices (the struct type itself lives on
 * `StreamBuilder.finEntryT()`, below — needs `destroyThunkSig()`
 * resolved first, so it can't be declared at module scope like the
 * chunk/tick structs are). No per-entry sides field for CB/DYN/PROMISE:
 * RS_SIDES lives on the STREAM (construction-stamped), not the watcher —
 * every entry on one stream shares it. FE_ROLE is the one exception —
 * meaningful ONLY for FIN_KIND_PIPELINE entries (ignored/zero for the
 * other three kinds), see FIN_KIND_PIPELINE's own header for why this
 * one legitimately needs a per-entry field where CB/DYN/PROMISE do not. */
export const FE_NEXT = 0;
export const FE_KIND = 1;
export const FE_CLOS = 2;
export const FE_THUNK = 3;
export const FE_ROLE = 4;

/** `$w.rs.pipelineCtx`'s field indices — one per `pipeline()`/
 * `pipelineDyn()`/`sp.pipeline()` call, GC-allocated, shared by every
 * per-stage watcher/listener that call registers (captured via
 * FIN_KIND_PIPELINE's own FE_CLOS, and via the raw per-stage 'error'
 * listener closures pipelineRegisterCore builds). No LAST_STAGE field:
 * `STAGES[N-1]` already holds it, and Node's own contract IS the final
 * destination stage, no separate bookkeeping needed. FINAL_THUNK reuses
 * `destroyThunkSig()`'s exact ABI, same as FE_THUNK — lowering/stream/module-calls.ts's
 * own `lowerEosCallback` tuple is `[errorOrNull(L)]` for pipeline's
 * callback exactly like finished()'s (confirmed by reading the actual
 * lowering, not assumed), so the lifted closure never has more than one
 * extra param beyond `this` — `finThunkFor` (P1) is reused VERBATIM for
 * pipeline's own typed callback, no new thunk-building function. */
export const PCTX_N = 0;
export const PCTX_CLOSED_COUNT = 1;
export const PCTX_ERRORSET = 2;
export const PCTX_ERROR_IS_PLACEHOLDER = 3;
export const PCTX_ERROR = 4;
export const PCTX_FINAL_KIND = 5;
export const PCTX_FINAL_CLOS = 6;
export const PCTX_FINAL_THUNK = 7;
export const PCTX_STAGES = 8;

/** `$wReq`'s field indices — one queued write entry (a chunk plus its
 * own completion callback; `cb` is nullable since a plain `write(chunk)`
 * with no callback is common). Mirrors `$rChunk`'s shape. */
export const WREQ_BYTES = 0;
export const WREQ_CB_CLOS = 1;
export const WREQ_NEXT = 2;

export const SC_KIND_TEXT = 1;
export const SC_KIND_BUFFER = 2;
export const SC_KIND_JSON = 3;

/** Buffer-encoding name -> the runtime's encTag (RS_PUSH_ENC's own
 * numbering, and pushStrEnc's third argument) — the SAME seven canonical
 * spellings lowering/containers/buffer-instance.ts's `knownBufEncoding` already folds every
 * alias into, so every literal the frontend admits has an entry here
 * (exhaustive-dispatch discipline: `fromStrByEnc` below switches on all
 * seven, not just the three 2628 exercises). */
export const ENC_NAMES = ["utf8", "hex", "base64", "base64url", "latin1", "ascii", "utf16le"] as const;
export function encTagOf(name: string): number | null {
  const i = ENC_NAMES.indexOf(name as (typeof ENC_NAMES)[number]);
  return i < 0 ? null : i;
}

/** `$rChunk`'s field indices — one pushed entry, an immutable payload plus
 * a mutable consumed-offset (partial takes advance `off` rather than
 * re-slicing the remainder on every read). */
export const CHUNK_BYTES = 0;
export const CHUNK_OFF = 1;
export const CHUNK_NEXT = 2;

/** `$rTick`'s field indices — this file's own private FIFO node (the
 * scr_st_tick data half; the raw marker riding nexttick.ts's queue is the
 * dispatch half, see `scheduleTick`). */
export const RT_ROOT = 0;
export const RT_OP = 1;
export const RT_NEXT = 2;

/** STAGE D P2's OWN private FIFO node — `$w.rs.pipelineTick` (the extra
 * nextTick hop probe12 measured for pipeline's final callback, mirroring
 * `$rTick`'s own shape exactly, deliberately SEPARATE from it rather
 * than reusing it: `$rTick`'s own RT_ROOT field is declared as
 * `rootRef()` — a %Readable-hierarchy class — and every existing op
 * body structGets it as that exact type with no cast; widening it to
 * carry an unrelated pipeline-ctx struct would mean touching every
 * existing op's dispatch (P1's own committed, gate-approved code) for a
 * P2-only need. A dedicated single-purpose queue costs one small struct
 * + one pair of globals and touches nothing already landed. Only ONE
 * kind of work item ever rides this queue (fire this ctx's final
 * callback), so there is no op-code field at all — PT_NEXT is the only
 * other field. */
export const PT_CTX = 0;
export const PT_NEXT = 1;

/** FIX ROUND (P2-1, gate finding) — `$w.ws.writeCompletion`'s own field
 * indices: a deferred `_write`/`_transform` completion-callback landing,
 * mirroring Node's real `onwrite`'s `state.sync` check (measured
 * directly: a plain synchronous `_write` callback's continuation —
 * success OR error — fires strictly on a LATER turn than the script's
 * own synchronous continuation, interleaved with `process.nextTick`
 * order, never inline). `writeDoneLandingCore`'s own header has the
 * full mechanism story and why this is a SEPARATE mini-queue rather
 * than reusing `$rTick`/`pipelineTick` (the SAME "one dedicated queue
 * per genuinely distinct work-item shape" precedent `pipelineTick`'s
 * own header already established). */
export const WCT_ROOT = 0;
export const WCT_ERR = 1;
/** LAYER 5 (afterWriteCore split): the completed write's own per-write
 * callback closure, captured by `afterWriteHeadCore` at pop time and
 * carried through the queue to whichever tail eventually fires it —
 * mirrors Node's own `cb` LOCAL PARAMETER capture (`process.nextTick
 * (afterWrite, stream, state, 1, cb)`/`onwriteError(stream, state, er,
 * cb)`): each completion's own `cb` is captured independently, per call,
 * never a single shared mutable field a NESTED completion (dispatched by
 * this same layer's always-immediate queue-continuation) could clobber
 * before the outer one's tail reads it back. */
export const WCT_CB_CLOS = 2;
export const WCT_NEXT = 3;

export const OP_READABLE = 0;
export const OP_RESUME = 1;
export const OP_END = 2;
export const OP_ERROR = 3;
export const OP_CLOSE = 4;
/** Node's real `maybeReadMore_` tick (R3) — a THIRD scheduled callback
 * distinct from `emitReadable_`'s own tick, per the lifted source
 * (lift2.cjs's `maybeReadMore`/`maybeReadMore_`). */
export const OP_READMORE = 5;
/** Node's real `nReadingNextTick` (lift2.cjs's `Readable.prototype.on`
 * override, the 'readable' arm's empty-buffer branch): a bare
 * `process.nextTick(() => stream.read(0))`, distinct from every other
 * tick here — found via 2572's regression (a synchronous `readCore` call
 * from `onReadableAdded` clears `sync` BEFORE a same-turn `push(null)`
 * runs, which flips `onEofChunk`'s branch and produces an extra
 * 'readable' cycle Node never fires; Node genuinely defers this one). */
export const OP_PRIME_READ = 6;
/** STAGE C: 'drain' (writeCore's below-hwm answer having gone false and
 * the buffered length having drained back to zero — Node's real
 * `onwriteDrain`/`afterWrite` condition). */
export const OP_DRAIN = 7;
/** STAGE C: 'finish' — scheduled once `_final` (or its absence) has
 * called back, mirroring 'end'/'close''s own tick-deferred emission (the
 * whole file's convention: every deferred stream event schedules, never
 * fires inline off a completion callback that might itself be sync). */
export const OP_FINISH = 8;
/** GATE FIX C2/C4: fires every WS_DISCARDED entry's per-write callback
 * (zero-arg — see WS_DISCARDED's own header for why no error value is
 * threaded through) and clears the list. Scheduled AFTER OP_CLOSE
 * (C4's own measured ordering places both discarded callbacks after
 * 'close'). */
export const OP_FIRE_DISCARDED = 9;
/** GATE FIX (C2S-1, remedy iteration 3 — the refuse/trap remedies from
 * iterations 1-2 came back OUT once measurement showed 1742's own claim
 * exercises exactly the shape they broke): Node's real `endWritableNT`
 * (lift2.cjs's `internal/streams/readable.js`, v24.18.1, fetched
 * directly) — `allowHalfOpen: false`'s auto-end-the-writable-side-when-
 * the-readable-side-ends mechanism. NOT a listener (measured: it is
 * INLINE code in `endReadableNT`, the SAME internal function that fires
 * 'end', scheduling this AS ITS OWN SEPARATE `process.nextTick` call —
 * confirmed both by reading the source directly and by an ordering probe
 * showing a THIRD, later-queued nextTick printing before 'end' itself,
 * i.e. 'end' takes multiple tick-hops from whatever triggered it, ruling
 * out a same-tick synchronous listener, which is what `entryAppend`-ing a
 * real 'end' listener would have produced instead). `opEnd`'s own
 * branch-selection guard decides whether to schedule this tick AT ALL
 * (mirroring `stream.writable && allowHalfOpen === false`); this tick's
 * OWN body re-checks the same four flags at RUN time (mirroring
 * `endWritableNT`'s own `stream.writable && !writableEnded &&
 * !destroyed` — state can move in the tick that separates scheduling
 * from firing), then calls `endCore` exactly like `pipeOnendThunk`'s own
 * `dest.end()` does (this pass's own precedent, verbatim null-chunk/
 * null-cb shape). */
export const OP_AUTO_END = 10;
/** STAGE D: a `finished()`/`eos()` registration arriving AFTER
 * `RS_CLOSE_EMITTED` is already true — Node's eos() always schedules
 * (`process.nextTick`), even for an already-terminal stream (probe01,
 * probe12); this tick's body just re-runs the same fire-and-clear pass
 * `opClose` uses (`fireFinListCore`), which is a correct no-op if nothing
 * new landed in FIN_HEAD between scheduling and dispatch. */
export const OP_FIN = 11;
/** A for-await loop that starts on a stream with nothing left to wait for:
 * the `process.nextTick(onclose | onclosed)` at the end of Node's `eos()`.
 * It belongs to the first loop on the stream's list with LOOP_TICK set. */
export const OP_LOOP = 12;

/** A stream with `autoDestroy: false` failed in a place where Node emits
 * 'error' a tick later: failedCore, before this tier's OP_ERROR. */
export const OP_FAILED = 13;

/** RS_FAILED's bits. In Node the stream is still open: */
export const FAIL_OPEN = 1;
/** It failed by itself (stays set when the program destroys it later). */
export const FAIL_ANY = 2;
/** Someone listened when 'error' was emitted: it is not emitted again. */
export const FAIL_HEARD = 4;
/** `_final` is running: an error from it is emitted a tick later. */
export const FAIL_IN_FINAL = 8;
/** Not a failure: a for-await loop has started on this stream. Without it
 * `stream.errored` answers as in a program without a loop. */
export const FAIL_LOOPED = 16;

/** `$w.rs.loop`, one for-await loop over a stream (RS_LOOPS in state.ts). */
export const LP_NEXT = 0; // ref $w.rs.loop, nullable: the loop started next
/** The handle the compiled loop holds: unique among the loops on the list,
 * and rising along it. */
export const LP_ID = 1; // i32
export const LP_BITS = 2; // i32, LOOP_*
/** The promise of a read that has not been answered, or null. */
export const LP_WAITER = 3; // promRef, nullable
/** With LOOP_DONE: the error the loop ends with; null if it ends normally. */
export const LP_ERROR = 4; // errRef, nullable
/** The loop's own 'error' listener is on the stream (counted in
 * RS_LOOP_LISTENERS). */
export const LOOP_LISTENS = 1;
/** eos() has called back: the loop ends once it finds no chunk. */
export const LOOP_DONE = 2;
/** The loop's OP_LOOP tick has not run yet. */
export const LOOP_TICK = 4;
/** The loop is over; its record stays only until its OP_LOOP tick. */
export const LOOP_OVER = 8;
/** The stream was closed when the loop started: the loop's tick is eos()'s
 * `onclose`. Without this bit it is `onclosed`, for which an end that came
 * too early is no error. */
export const LOOP_WAS_CLOSED = 16;
/** What ended a loop, for loopsDoneCore and loopOutcomeCore. */
export const LOOP_ON_CLOSE = 0;
export const LOOP_ON_END = 1;
export const LOOP_ON_ERROR = 2;
/** eos()'s `onclosed` tick. */
export const LOOP_ON_CLOSED = 3;

// $bytes's field indices (typed/bytes-fields.ts's own private layout, mirrored
// here rather than exported cross-file — see StreamDeps.bytesStructType).
export const BYTES_STORAGE = 0;
export const BYTES_OFF = 1;
export const BYTES_LEN = 2;

// pipeClosT's own field indices (STAGE C PASS 2 — pipe()'s shared
// src/dst closure shape, see its own header).
export const PIPE_SRC = 0;
export const PIPE_DST = 1;
