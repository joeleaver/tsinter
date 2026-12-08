/* Unit S1's parts of StreamBuilder (streamb/) and its comment repoints;
 * tools/split/s1-stream.mjs runs them. */

const W = "packages/compiler/src/backend/wasm";

export const PARTS = {
  types: {
    header:
      "StreamBuilder part: the build cache (cached, cachedRecursive), the\n" +
      " * thunk signatures of the underscore overrides, and the struct types:\n" +
      " * the chunk, the write request, the stream state, the tick node,\n" +
      " * finished()'s entry and pipeline()'s context, stages and tick node.",
    exportName: "sbTypesPart",
    methods: [
      "cached", "cachedRecursive", "readThunkSig", "writeThunkSig", "finalThunkSig", "destroyThunkSig", "chunkT",
      "chunkRef", "wReqT", "wReqRef", "stateT", "stateRef", "tickT", "tickRef", "finEntryT", "finEntryRef",
      "pipelineStagesArrT", "pipelineStagesArrRef", "pipelineCtxT", "pipelineCtxRef", "pipelineTickT", "pipelineTickRef",
    ],
  },
  tick: {
    header:
      "StreamBuilder part: the state struct's lazy creation (stateEnsure),\n" +
      " * the error and promise types, and the stream's own tick FIFO: its\n" +
      " * queue, scheduleTick and the one-at-a-time dispatch (dispatchOne).",
    exportName: "sbTickPart",
    methods: ["stateEnsure", "errType", "promType", "q", "scheduleTick", "dispatchOne", "scheduleTickPublic"],
  },
  encoding: {
    header:
      "StreamBuilder part: the chunk list's append and byte concatenation,\n" +
      " * the utf8 StringDecoder (utf8TailLen, decodeUtf8Step), the hex\n" +
      " * encoder, and setEncoding's utf8 and hex forms.",
    exportName: "sbEncodingPart",
    methods: [
      "appendChunk", "concatTwoBytes", "utf8TailLen", "decodeUtf8Step", "pushHexDigit", "hexEncodeStep",
      "setEncodingUtf8Core", "setEncodingHexCore",
    ],
  },
  push: {
    header:
      "StreamBuilder part: readable.push in its forms (bytes, string, with\n" +
      " * an encoding), push(null) and the end of the readable side, and the\n" +
      " * 'readable' and maybeReadMore scheduling.",
    exportName: "sbPushPart",
    methods: [
      "pushCore", "pushStrCore", "fromStrByEncCore", "pushStrEncCore", "setPushEncCore", "pushNullCore",
      "endReadableCore", "scheduleReadable", "maybeReadMoreCore",
    ],
  },
  read: {
    header:
      "StreamBuilder part: readable.read: taking bytes off the chunk list,\n" +
      " * the `_read` call, howMuchToRead and the read itself (readCore).",
    exportName: "sbReadPart",
    methods: ["takeFromChunks", "callRead", "howMuchToRead", "readCore"],
  },
  flow: {
    header:
      "StreamBuilder part: flowing mode: the maybeReadMore and priming read\n" +
      " * ops, 'data' delivery, flow(), pause/resume/isPaused, and what\n" +
      " * adding a 'data' or 'readable' listener starts.",
    exportName: "sbFlowPart",
    methods: [
      "opReadMore", "opPrimeRead", "emitDataFrom", "flow", "emitBoxChunkAsDyn", "pauseCore", "resumeCore",
      "onDataAdded", "onReadableAdded", "isPausedCore",
    ],
  },
  consumers: {
    header:
      "StreamBuilder part: for-await's waiter (checkWaiterCore,\n" +
      " * nextChunkDynCore) and stream/consumers' registration and settle\n" +
      " * (scRegisterCore, settleConsumerCore).",
    exportName: "sbConsumersPart",
    methods: ["checkWaiterCore", "buildCheckWaiterCore", "nextChunkDynCore", "scRegisterCore", "settleConsumerCore"],
  },
  "from-array": {
    header: "StreamBuilder part: Readable.from(array), a lazy `_read` over the\n * array's elements.",
    exportName: "sbFromArrayPart",
    methods: ["fromArrClosT", "fromArrReadThunk", "fromArrCore"],
  },
  pipe: {
    header:
      "StreamBuilder part: readable.pipe and unpipe: the shared src/dst\n" +
      " * closure, its 'data', 'drain' and 'end' listeners.",
    exportName: "sbPipePart",
    methods: [
      "pipeClosT", "pipeClosRef", "chunkDynToBytesCore", "pipeOndataThunk", "pipeOndrainThunk", "pipeOnendThunk",
      "pipeCore", "unpipeCore",
    ],
  },
  destroy: {
    header: "StreamBuilder part: destroy, with and without an error, its default\n * path and the aborted form.",
    exportName: "sbDestroyPart",
    methods: ["destroyErrCore", "buildDestroyErrCore", "destroyErrDefaultCore", "destroyCore", "destroyAbortedCore"],
  },
  "readable-ops": {
    header:
      "StreamBuilder part: the readable side's deferred ops: 'readable',\n" +
      " * 'resume', 'end', 'error' and 'close'.",
    exportName: "sbReadableOpsPart",
    methods: ["emitNoArgFrom", "opReadable", "opResume", "opEnd", "opError", "buildOpError", "opClose", "buildOpClose"],
  },
  finished: {
    header:
      "StreamBuilder part: stream.finished/eos: the error a watcher sees, the\n" +
      " * watcher list's firing, its cleanup closure and its registration in\n" +
      " * callback and promise form.",
    exportName: "sbFinishedPart",
    methods: [
      "finComputeErr", "fireOneFin", "fireFinListCore", "opFin", "finCleanupStruct", "finRegisterCbCore",
      "finRegisterPromiseCore",
    ],
  },
  pipeline: {
    header:
      "StreamBuilder part: stream.pipeline: its final-callback tick queue,\n" +
      " * the per-stage watchers, the final settle and the registration.",
    exportName: "sbPipelinePart",
    methods: [
      "pipelineQ", "schedulePipelineFinal", "dispatchPipelineFinal", "pipelineFinishImpl", "firePipelineStageWatcher",
      "firePipelineFinal", "pipelineErrThunk", "pipelineRegisterOneStage", "pipelineRegisterCore",
    ],
  },
  props: {
    header: "StreamBuilder part: the readable and writable sides' property reads\n * (readableLength, writableFinished, errored, ...).",
    exportName: "sbPropsPart",
    methods: [
      "lengthOf", "stringUnitsLengthOf", "hwmOf", "flowingRaw", "emittedReadableOf", "readableEndedOf", "destroyedOf",
      "readableObjectModeOf", "readableEndedInternalOf", "erroredOf", "wsLengthOf", "wsHwmOf", "wsCorkedOf",
      "wsBufferedRequestCountOf", "writableEndingOf", "writableEndedInternalOf", "writableFinishedOf",
      "writableNeedDrainOf", "writableOf", "allowHalfOpenOf", "readableAliveOf",
    ],
  },
  write: {
    header: "StreamBuilder part: writable.write: the request queue's append, the\n * write and the `_write` call (doWriteCore).",
    exportName: "sbWritePart",
    methods: ["wsAppend", "writeCore", "doWriteCore"],
  },
  "after-write": {
    header:
      "StreamBuilder part: what follows a write's completion (afterWrite and\n" +
      " * its queue head), and finishing: maybeFinish and `_final`'s done.",
    exportName: "sbAfterWritePart",
    methods: ["afterWriteHeadCore", "afterWriteCore", "maybeFinishCore", "finalDoneCore"],
  },
  "write-completion": {
    header:
      "StreamBuilder part: the sync-write-completion defer (its node type and\n" +
      " * queue), the `_write` and `_flush` done callbacks' landing.",
    exportName: "sbWriteCompletionPart",
    methods: [
      "writeCompletionT", "writeCompletionRef", "writeCompletionQueue", "scheduleWriteCompletion",
      "dispatchWriteCompletion", "writeDoneLandingCore", "flushDoneCore",
    ],
  },
  transform: {
    header: "StreamBuilder part: Transform's and PassThrough's identity thunks and\n * the prefinish shim.",
    exportName: "sbTransformPart",
    methods: ["identityTransformThunk", "identityFlushThunk", "prefinishShimThunk"],
  },
  "writable-ops": {
    header:
      "StreamBuilder part: the writable side's deferred ops ('drain',\n" +
      " * 'finish', the auto end, the discarded writes' callbacks), and\n" +
      " * cork, uncork and end.",
    exportName: "sbWritableOpsPart",
    methods: [
      "opDrain", "opFinish", "opAutoEnd", "wsDiscardAppend", "discardQueueCore", "opFireDiscarded", "corkCore",
      "uncorkCore", "endCore",
    ],
  },
  overrides: {
    header: "StreamBuilder part: binding the underscore overrides (`_destroy`,\n * `_read`, `_write`, `_final`) to a stream.",
    exportName: "sbOverridesPart",
    methods: ["setDestroyCore", "setReadCore", "setWriteCore", "setFinalCore"],
  },
};

export const REPOINTS = [
  // stream.ts ends within the 700-line limit, so it leaves the list of
  // files still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/stream.ts",\n', ""],
  [`${W}/classes.ts`, "  /** The stream state struct (stream.ts's `$rState`), nullable", "  /** The stream state struct (streamb/types.ts's `$rState`), nullable"],
  [`${W}/classes.ts`, "   * fields already follow. stream.ts owns the struct's layout, classes.ts\n", "   * fields already follow. streamb/ (state.ts, types.ts) owns the struct's layout, classes.ts\n"],
  [`${W}/classes.ts`, "   * writable-only, or both: stream.ts's own header explains why one\n", "   * writable-only, or both: streamb/state.ts's STAGE C fields header explains why one\n"],
  [`${W}/classes.ts`, "    // rootRef()/rootStruct() (stream.ts's whole generic-function contract)\n", "    // rootRef()/rootStruct() (StreamBuilder's whole generic-function contract)\n"],
  [`${W}/classes.ts`, "    // stream.ts function takes, the WasmGC translation of the C\n", "    // StreamBuilder function takes, the WasmGC translation of the C\n"],
  [`${W}/classes.ts`, "    // failed every `call` into a stream.ts function typed for\n", "    // failed every `call` into a StreamBuilder function typed for\n"],
  [`${W}/process.ts`, "   * 416a45a1): the stage-B raw-marker seam (nexttick.ts), stream.ts's\n", "   * 416a45a1): the stage-B raw-marker seam (nexttick.ts), streamb/tick.ts's\n"],
  [`${W}/process.ts`, "   * waiting to be dispatched, stream.ts's `%w.rs` tick-queue shape) plus\n", "   * waiting to be dispatched, streamb/tick.ts's `%w.rs` tick-queue shape) plus\n"],
  [`${W}/process.ts`, "the stage-B seam stream.ts's\n", "the stage-B seam streamb/tick.ts's\n"],
  [`${W}/process.ts`, "   * segment (stream.ts's `scheduleTick` header, verbatim reasoning)", "   * segment (streamb/tick.ts's `scheduleTick` header, verbatim reasoning)"],
  [`${W}/process.ts`, "   * (stream.ts's `dispatchOne` / nexttick's own `drain()` rationale:\n", "   * (streamb/tick.ts's `dispatchOne` / nexttick's own `drain()` rationale:\n"],
  [`${W}/dyn-array.ts`, " * `dynArrX` (tls.ts, dgram.ts) or a dep that calls an accessor (stream.ts),\n", " * `dynArrX` (tls.ts, dgram.ts) or a dep that calls an accessor (streamb/),\n"],
  [`${W}/assembler/classes/layout.ts`, "      // absent, lazily allocated on first touch (stream.ts's stateEnsure)\n", "      // absent, lazily allocated on first touch (streamb/tick.ts's stateEnsure)\n"],
  [`${W}/assembler/libcall-node/stream-flow.ts`, "          // flag internally (see stream.ts).\n", "          // flag internally (see streamb/destroy.ts).\n"],
  [`${W}/assembler/libcall-node/stream-flow.ts`, "          // the null error itself internally (see stream.ts). Feeding it\n", "          // the null error itself internally (see streamb/destroy.ts). Feeding it\n"],
  [`${W}/assembler/libcall-node/stream-flow.ts`, "see stream.ts's RS_ENCODING header), anything\n", "see streamb/state.ts's RS_ENCODING header), anything\n"],
  [`${W}/assembler/builders/text.ts`, "      // NO `emitUnwind()` here (the SAME gotcha stream.ts's own\n", "      // NO `emitUnwind()` here (the SAME gotcha builders/async.ts's own\n"],
  [`${W}/url.ts`, "   * buffer, own local numbering\" contract `stream.ts`'s own\n", "   * buffer, own local numbering\" contract `assembler/builders/async.ts`'s own\n"],
  [`${W}/assembler/stream/read-thunks.ts`, "  /** The underscore `_read`'s own arity-adapting thunk (stream.ts's\n", "  /** The underscore `_read`'s own arity-adapting thunk (streamb/types.ts's\n"],
  [`${W}/assembler/stream/read-thunks.ts`, "    // NO inline pending-check needed either: `callRead()` (stream.ts)\n", "    // NO inline pending-check needed either: `callRead()` (streamb/read.ts)\n"],
  [`${W}/assembler/builders/async.ts`, "leaves a fresh error VALUE on the stack (stream.ts's\n", "leaves a fresh error VALUE on the stack (streamb/'s\n"],
  [`${W}/assembler/builders/async.ts`, "        // NO SCRATCH LOCAL: this dep is called from stream.ts's own\n", "        // NO SCRATCH LOCAL: this dep is called from streamb/'s own\n"],
  [`${W}/assembler/builders/async.ts`, "        // field read at every call site (stream.ts's own contract), so\n", "        // field read at every call site (streamb/'s own contract), so\n"],
  [`${W}/assembler/builders/async.ts`, "        // inside stream.ts's own hand-built functions, whose local\n", "        // inside streamb/'s own hand-built functions, whose local\n"],
  [`${W}/assembler/builders/values.ts`, "   * stream.ts already share). */\n", "   * streamb/ already share). */\n"],
  [`${W}/assembler/consts/stream-reserved.ts`, " * duplex-shaped state per stream.ts's header) but this is UNMEASURED\n", " * duplex-shaped state per streamb/state.ts's WS_DUPLEX_SHAPED header) but this is UNMEASURED\n"],
  [`${W}/assembler/process/emit-warning.ts`, "    // stream.ts's `scheduleTick`/`dispatchOne` precedent)", "    // streamb/tick.ts's `scheduleTick`/`dispatchOne` precedent)"],
  [`${W}/assembler/stream/duplex-ctor.ts`, "        // WS_DUPLEX_SHAPED's own header (stream.ts).\n", "        // WS_DUPLEX_SHAPED's own header (streamb/state.ts).\n"],
  [`${W}/assembler/stream/duplex-ctor.ts`, "stream.ts's `prefinishShimThunk` header\n", "streamb/transform.ts's `prefinishShimThunk` header\n"],
  [`${W}/assembler/types/containers.ts`, "  /** The stream state struct's own type index (stream.ts's `$rState`)", "  /** The stream state struct's own type index (streamb/types.ts's `$rState`)"],
  ["tests/harness/wasm-differential.test.ts", "  // ts's stream-root gate lift for %Readable ONLY, stream.ts's $rState\n", "  // ts's stream-root gate lift for %Readable ONLY, streamb/types.ts's $rState\n"],
  ["tests/harness/wasm-differential.test.ts", "  // Writable write/end/cork/drain/finish/prefinish core (stream.ts,\n", "  // Writable write/end/cork/drain/finish/prefinish core (streamb/,\n"],
  ["packages/compiler/test/wasm-emitter.test.ts", "  // stream-state ref, stream.ts's $rState).\n", "  // stream-state ref, streamb/types.ts's $rState).\n"],
  ["SEMANTICS.md", "per-chunk decode-and-sum walk (`stringUnitsLengthOf`, stream.ts's\n", "per-chunk decode-and-sum walk (`stringUnitsLengthOf`, `streamb/props.ts`'s\n"],
  ["SEMANTICS.md", "machinery (`stream.ts`). `break`/`return`/`throw` now destroy on C too\n", "machinery (`streamb/destroy.ts`). `break`/`return`/`throw` now destroy on C too\n"],
  ["SEMANTICS.md", "SAME mechanism `stream.ts`'s own deferred stream emissions already use)", "SAME mechanism `streamb/tick.ts`'s own deferred stream emissions already use)"],
  ["packages/compiler/test/wasm-install-part.test.ts", " * under vec/), MapBuilder (maps.ts, parts under map/) and ObjModel\n * (objmodel.ts, parts under om/). */", " * under vec/), MapBuilder (maps.ts, parts under map/), ObjModel\n * (objmodel.ts, parts under om/) and StreamBuilder (stream.ts, parts\n * under streamb/). */"],
  ["AGENTS.md", "`BytesBuilder` (`backend/wasm/typedarrays.ts`, parts under `backend/wasm/typed/`)\n`DynBuilder`", "`BytesBuilder` (`backend/wasm/typedarrays.ts`, parts under `backend/wasm/typed/`),\n`DynBuilder`"],
  ["AGENTS.md", "`MapBuilder` (`backend/wasm/maps.ts`, parts under `backend/wasm/map/`) and\n`ObjModel` (`backend/wasm/objmodel.ts`, parts under `backend/wasm/om/`)\nare split the same way.\n", "`MapBuilder` (`backend/wasm/maps.ts`, parts under `backend/wasm/map/`),\n`ObjModel` (`backend/wasm/objmodel.ts`, parts under `backend/wasm/om/`) and\n`StreamBuilder` (`backend/wasm/stream.ts`, parts under `backend/wasm/streamb/`)\nare split the same way.\n"],
];
