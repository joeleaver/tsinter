/* node:stream's Readable over WasmGC — the C runtime's readable-side state
 * machine ported (PASS 1: construction, push/read, pause/resume/flow with
 * the direct-emit fast path, destroy's default path, the underscore _read
 * dispatch, and the scalar/flowing/errored property surface). Mirrors
 * events.ts's shape exactly: one shared struct family for every
 * %Readable-rooted class (root AND every user subclass — classes.ts's
 * gate lift), hand-built functions over an explicit Code buffer, PURE
 * RUNTIME STRUCTURE — this file never touches an IrType.
 *
 * SCHEDULING. Every deferred stream callback ('readable' collapse,
 * 'resume', 'end', 'error', 'close', `maybeReadMore_`'s own tick (R3),
 * and the 'readable'-listener-added priming `read(0)` (`nReadingNextTick`,
 * 2572's fix)) is a NODE on this file's OWN private FIFO (`$rTick`),
 * dispatched one-at-a-time through nexttick.ts's
 * raw-marker seam (`enqueueRaw`/`rawFnType` — built in stage 0 for exactly
 * this): scheduling a stream tick both appends to THIS file's list AND
 * posts one bare marker onto the user process.nextTick queue, so stream
 * ticks and user nextTicks interleave in true enqueue-order FIFO (2627's
 * pin) without this file needing to touch nexttick.ts's queue struct
 * directly — the scr_st_tick / scr_stream_dispatch_one split, ported.
 *
 * THE EMITDATA ABI DECISION (unpinned by the frontend — lowering/stream/shared.ts's
 * IR-level 'data' tuple is always a single `bytes` value; nothing forces
 * a two-slot shape at the wasm boundary). This file boxes the delivered
 * chunk through dyn.ts's ordinary `boxBytes`/the general emitter dispatch
 * (events.ts's `emitDispatch`, the SAME path any user-defined event uses)
 * rather than inventing a dedicated stream-only listener ABI: a listener
 * declared `(chunk: Buffer) => void` already lowers, at the emitter
 * layer, to a thunk that unboxes dyn arg 0 back to bytes (the general
 * family's existing per-signature thunk machinery, events.ts's own
 * header) — so 'data' degenerates into the dyn-tuple path with ZERO new
 * machinery, exactly the design doc's bet at §1. Rejected alternative: a
 * bytes-specific fast lane bypassing the dyn array entirely (skip the
 * box/unbox round trip) — buys nothing measurable (the dyn box is one
 * struct.new over a value already computed) and would need a SECOND
 * thunk-adaptation story beside the one events.ts already owns; not worth
 * the duplication for a single event name.
 *
 * SCOPE. Pass 1 (see the stage-B checkpoint messages for the
 * contamination ruling that scope reflected): readable.new/init (STATIC
 * literal-options form only), push/pushStr/pushNull/unshift/unshiftStr
 * (unshift/unshiftStr reclassified INTO pass 1 during its landing,
 * trivial once push's `front` parameter existed and 1686 needed it),
 * read, pause/resume/isPaused, the flow state machine + direct-emit fast
 * path + `maybeReadMore` (R3, ported in the gate round), 'data'/
 * 'readable'/'end'/'close' through events.ts's EXISTING general dispatch
 * (shape-mode reservation DEFERRED — see events.ts's header, unpinnable
 * this stage), destroy/destroyErr (the NO-USER-_destroy-OVERRIDE default
 * path only — a provided `destroy` option/override refuses by name,
 * unexercised by any claim this stage), the _read underscore dispatch
 * (options-callback AND construction-time override binding), stream.prop
 * scalar reads, readable.flowing, stream.errored. Pass 2 (THIS file's
 * current state): setEncoding + the utf8 StringDecoder (RS_ENCODING's
 * header for the utf8-only scope), pushStrEnc + the defaultEncoding
 * option (RS_PUSH_ENC — push's string form now consults it rather than
 * assuming plain UTF-8), Readable.from(array), for-await via
 * readable.nextChunkDyn, and stream/consumers (sc.text/buffer/json).
 * STILL REFUSING by their own libCall name at the emitter.ts dispatch
 * site, never silently mishandled: the dyn lanes (newDyn/initDyn/
 * pushDyn/pushU — measured not needed by any pass-2 claim, unbuilt).
 *
 * STAGE C PASS 2 (banked claims 1692, 1693, 1695, 1743, 1744, 1747, 1811,
 * 1812, 2313, 2626 — the remaining 10 of pass 1's 19, landed as commit
 * 03a9f78 on main, tier 698→707). Build order (dependency-driven):
 * (1) STRUCTURAL — pipe/unpipe (board #71's flowing-seam note read
 * first), Duplex/Transform/PassThrough construction (.new, direct) AND
 * init (.init, subclass super() — the class-level gate already lifted
 * for all five roots; construction itself still refuses by libCall name,
 * this pass's own job), Transform's _transform/_flush dispatch,
 * shape-mode for 2626 (events.ts's REG_SHAPE scaffolding), 1744's hex
 * decode-out (toStrHelper('hex')). (2) DYN ADAPTERS for 1811/2313 (and
 * the now-loud #73 family) — dyn.callFn + boxFunc/boxBytes/boxStr, plus
 * the pending-check call-graph audit every dispatch site transitively
 * reaching an adapter needs. (3) initDyn (1812) — scalar half
 * independent, callback half after the adapters. (4) listeners()/
 * rawListeners() + the Draft B S-entry (board #66's wasm half). Each
 * lands only when its own pins say so — this header updates as the
 * pass's own claims land, same discipline as pass 1's.
 *
 * STAGE D (increment 22 close, board #77). finished()/pipeline() land as
 * NEW methods on THIS class, not a separate module: the settle contract
 * they need (three-way error/end/premature-close dispatch, the
 * already-closed-at-registration fast path) is settleConsumerCore's own
 * shape, and that method is private to StreamBuilder — reusing it beats
 * re-deriving it behind a file boundary. Pass plan: P1 finished/eos
 * (stream.finished/finishedDyn, sp.finished — a per-stream watcher LIST,
 * since finished()/eos() allow concurrent registrations Node itself
 * supports); P2 pipeline
 * (stream.pipeline/pipelineDyn, sp.pipeline — pairwise pipe() composition
 * + cross-stage destroy propagation, the largest new machine of the
 * stage); P3 rides lower-assert.ts's contract into a new assert.ts file
 * (genuinely separate concern, no StreamBuilder coupling) plus events.ts's
 * listenersOf adapter closures (#75); P4 riders (#72 for-await
 * destroy-on-exit, frontend-only; #76 repro derivation) + close-out. */
import { ModuleBuilder } from "./module.js";
import type { StreamDeps } from "./streamb/deps.js";
import { installPart } from "../../partial-class/install-part.js";
import { sbTypesPart } from "./streamb/types.js";
import { sbTickPart } from "./streamb/tick.js";
import { sbEncodingPart } from "./streamb/encoding.js";
import { sbPushPart } from "./streamb/push.js";
import { sbReadPart } from "./streamb/read.js";
import { sbFlowPart } from "./streamb/flow.js";
import { sbLoopListPart } from "./streamb/loop-list.js";
import { sbForAwaitPart } from "./streamb/for-await.js";
import { sbLoopFailPart } from "./streamb/loop-fail.js";
import { sbConsumersPart } from "./streamb/consumers.js";
import { sbFromArrayPart } from "./streamb/from-array.js";
import { sbPipePart } from "./streamb/pipe.js";
import { sbDestroyPart } from "./streamb/destroy.js";
import { sbReadableOpsPart } from "./streamb/readable-ops.js";
import { sbFinishedPart } from "./streamb/finished.js";
import { sbPipelinePart } from "./streamb/pipeline.js";
import { sbPropsPart } from "./streamb/props.js";
import { sbWritePart } from "./streamb/write.js";
import { sbAfterWritePart } from "./streamb/after-write.js";
import { sbWriteCompletionPart } from "./streamb/write-completion.js";
import { sbTransformPart } from "./streamb/transform.js";
import { sbWritableOpsPart } from "./streamb/writable-ops.js";
import { sbOverridesPart } from "./streamb/overrides.js";

export class StreamBuilder {
  readonly fns = new Map<string, number>();
  stateTField: number | null = null;
  chunkTField: number | null = null;
  wReqTField: number | null = null;
  tickTField: number | null = null;
  readThunkSigField: number | null = null;
  writeThunkSigField: number | null = null;
  finalThunkSigField: number | null = null;
  destroyThunkSigField: number | null = null;
  finEntryTField: number | null = null;
  loopTField: number | null = null;
  voidClosFnField: number | null = null;
  pipeClosTField: number | null = null;
  tickQueue: { head: number; tail: number } | null = null;
  pipelineCtxTField: number | null = null;
  pipelineStagesArrTField: number | null = null;
  pipelineTickTField: number | null = null;
  pipelineTickQueue: { head: number; tail: number } | null = null;
  writeCompletionTField: number | null = null;
  writeCompletionQueueField: { head: number; tail: number } | null = null;

  constructor(
    readonly mb: ModuleBuilder,
    readonly deps: StreamDeps,
  ) {}

  finCleanupStructField: number | null = null;
  finCleanupFnField: number | null = null;
}

/* StreamBuilder's methods that live in part files (streamb/, partial-class/install-part.ts). */
installPart(StreamBuilder, sbTypesPart);
installPart(StreamBuilder, sbTickPart);
installPart(StreamBuilder, sbEncodingPart);
installPart(StreamBuilder, sbPushPart);
installPart(StreamBuilder, sbReadPart);
installPart(StreamBuilder, sbFlowPart);
installPart(StreamBuilder, sbLoopListPart);
installPart(StreamBuilder, sbForAwaitPart);
installPart(StreamBuilder, sbLoopFailPart);
installPart(StreamBuilder, sbConsumersPart);
installPart(StreamBuilder, sbFromArrayPart);
installPart(StreamBuilder, sbPipePart);
installPart(StreamBuilder, sbDestroyPart);
installPart(StreamBuilder, sbReadableOpsPart);
installPart(StreamBuilder, sbFinishedPart);
installPart(StreamBuilder, sbPipelinePart);
installPart(StreamBuilder, sbPropsPart);
installPart(StreamBuilder, sbWritePart);
installPart(StreamBuilder, sbAfterWritePart);
installPart(StreamBuilder, sbWriteCompletionPart);
installPart(StreamBuilder, sbTransformPart);
installPart(StreamBuilder, sbWritableOpsPart);
installPart(StreamBuilder, sbOverridesPart);
