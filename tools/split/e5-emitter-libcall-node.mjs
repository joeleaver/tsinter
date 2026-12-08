#!/usr/bin/env node
/* Unit E5 of the oversize-file split: the Node-library libCall region of
 * backend/wasm/emitter.ts (the tail that starts at emitTailLibCall) moves
 * out of the Assembler class into part files under
 * backend/wasm/assembler/libcall-node/. That region is unit H's small
 * library tail, node:buffer's statics and checked argument ladders,
 * node:querystring, node:url, node:events, node:stream, node:timers and
 * node:diagnostics_channel.
 *
 * Three steps:
 *   1. emitEmitterLibCall (node:events, 841 lines) and emitStreamLibCall
 *      (node:stream, 2054 lines) are each one switch over libCall names,
 *      too long for any part. tools/split/lib/segment-switch.mjs cuts each
 *      into the contiguous segments below and turns the method into a
 *      dispatcher over them, in order. That library's header states when
 *      this is equivalent and refuses otherwise (label groups, runs of
 *      empty clauses such as `case "emitter.onData": case "emitter.on":`,
 *      are never split across segments).
 *   2. A PURE MOVE of methods, run by tools/split/lib/method-move-unit.mjs
 *      (its header lists the edits and refusals). The fields the moved
 *      methods use (their caches and builders) stay in the class, under
 *      their section comments.
 *   3. Two doc comments that had drifted onto emitTailLibCall's leading
 *      comments (the timer surface's and the Buffer statics') move to the
 *      methods they document, emitTimerCall and emitBufferLibCall.
 *
 * What stays in emitter.ts, and why:
 *   - emitStreamLibCall's two construction segments
 *     (emitStreamSimplexCtorCall, emitStreamDuplexCtorCall) read the
 *     Assembler.READABLE_RESERVED / WRITABLE_RESERVED / DUPLEX_RESERVED
 *     statics. A part importing Assembler would be a runtime import cycle,
 *     so they wait for the shell move (E12) with the statics.
 *   - The microtask helpers (mtFrameInfo, mtResumeHelper, mtEnqueueHelper,
 *     mtEnqueueDynHelper) read the Assembler.MT_* statics, likewise.
 *   - The `dc` getter: an accessor, which a part cannot carry.
 *   - dynArgsBufType / dynArrStructType: dyn vector helpers, not a library.
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/e5-emitter-libcall-node.mjs
 * On a tree where it has already run it does nothing. The steps run
 * through lib/method-move-unit.mjs's runSegmentedMoveUnit, so a refused
 * run leaves the tree untouched. */
import { runSegmentedMoveUnit } from "./lib/method-move-unit.mjs";

/* emitEmitterLibCall's segments, in order: each starts at its `first`
 * label and runs to the next segment's. The last keeps the default. */
const EMITTER_SEGMENTS = [
  {
    name: "emitEmitterCoreCall",
    first: "emitter.new",
    doc:
      "node:events over a typed registry, a segment of emitEmitterLibCall:\n" +
      "construction, on/addListener, emit, the listener counts and lists,\n" +
      "off, removeAllListeners, eventNames and the 'error' emit. Returns\n" +
      "false, emitting nothing, for any other libCall.",
  },
  {
    name: "emitEmitterMaxListenersCall",
    first: "emitter.getMax",
    doc:
      "node:events' max-listeners surface, a segment of emitEmitterLibCall:\n" +
      "get/setMaxListeners and defaultMaxListeners, their checked forms,\n" +
      "and the listener argument check. Returns false, emitting nothing, for\n" +
      "any other libCall.",
  },
  {
    name: "emitEmitterDynCall",
    first: "emitter.onDataDyn",
    doc:
      "node:events over dyn and generic listeners, the last segment of\n" +
      "emitEmitterLibCall. Its default refuses any other `emitter.*`\n" +
      "libCall and returns false for the rest.",
  },
];

/* emitStreamLibCall's segments, in order. */
const STREAM_SEGMENTS = [
  {
    name: "emitStreamSimplexCtorCall",
    first: "readable.new",
    doc:
      "node:stream's Readable and Writable construction, static and dyn\n" +
      "options, a segment of emitStreamLibCall. Returns false, emitting\n" +
      "nothing, for any other libCall.",
  },
  {
    name: "emitStreamDuplexCtorCall",
    first: "duplex.new",
    doc:
      "node:stream's Duplex, Transform and PassThrough construction, a\n" +
      "segment of emitStreamLibCall. Returns false, emitting nothing, for\n" +
      "any other libCall.",
  },
  {
    name: "emitStreamIoCall",
    first: "writable.write",
    doc:
      "node:stream's data path, a segment of emitStreamLibCall: write, cork\n" +
      "and end, the implementation hooks (_read, _write, _final, _destroy),\n" +
      "and push, unshift and read. Returns false, emitting nothing, for any\n" +
      "other libCall.",
  },
  {
    name: "emitStreamFlowCall",
    first: "readable.pause",
    doc:
      "node:stream's flow and state, the last segment of emitStreamLibCall:\n" +
      "pause/resume, pipe, destroy, the state properties, encodings,\n" +
      "Readable.from, the stream consumers, finished and pipeline. Its\n" +
      "default refuses any other `readable.*`, `stream.*` or `sc.*` libCall\n" +
      "and returns false for the rest.",
  },
];

/* Part (path under assembler/, no extension) → its header comment, its
 * export, and the Assembler methods it holds. */
const PARTS = {
  "libcall-node/tail": {
    header:
      "Assembler part: unit H's small library tail. Its libCalls\n" +
      " * (node:timers/promises' promisified pair, TextDecoder.decode,\n" +
      " * Atomics.wait), the interned-helper definer, and the timers/promises\n" +
      " * and Atomics.wait helpers.",
    exportName: "libcallTailPart",
    methods: ["emitTailLibCall", "tailDef", "tpPromiseHelper", "atomicsWaitHelper"],
  },
  "libcall-node/buffer": {
    header:
      "Assembler part: node:buffer. The Buffer static libCalls\n" +
      " * (typedarrays.ts's encoding surface) and the checked-dynamic argument\n" +
      " * ladders (scr_bytes_io.c's validators, ported).",
    exportName: "libcallBufferPart",
    methods: [
      "emitTailArgTypeFail", "emitTailChkU8", "bufCompareChkHelper", "bytesEqualsChkHelper", "bytesCompareChkHelper",
      "bufNewStringFailHelper", "emitBufferLibCall",
    ],
  },
  "libcall-node/querystring": {
    header:
      "Assembler part: node:querystring. Its libCalls and the null-prototype\n" +
      " * dictionary qs.parse builds.",
    exportName: "libcallQuerystringPart",
    methods: ["emitQsLibCall", "qsDict", "qsNullProtoType", "nullProtoOrigin"],
  },
  "libcall-node/url": {
    header: "Assembler part: node:url and the WHATWG URL / URLSearchParams\n * classes' libCalls (url-whatwg.ts).",
    exportName: "libcallUrlPart",
    methods: ["emitUrlLibCall"],
  },
  "libcall-node/events-lib-call": {
    header:
      "Assembler part: node:events' libCalls (events.ts). The dispatcher over\n" +
      " * emitEmitterLibCall's segments (unit E5 cut its one switch into them,\n" +
      " * in order), and the core segment.",
    exportName: "libcallEventsPart",
    methods: ["emitEmitterLibCall", "emitEmitterCoreCall"],
  },
  "libcall-node/events-max-listeners": {
    header:
      "Assembler part: node:events' max-listeners surface. Its libCall\n" +
      " * segment and the argument checks behind setMaxListeners,\n" +
      " * defaultMaxListeners and checkListener (Node's\n" +
      " * ERR_INVALID_ARG_TYPE / ERR_OUT_OF_RANGE messages).",
    exportName: "libcallEventsMaxListenersPart",
    methods: [
      "emitEmitterMaxListenersCall", "dynFromStaticKind", "emitMaxListenersArgCheckStatic", "emitCheckListenerBody",
      "emitMaxListenersArgCheck",
    ],
  },
  "libcall-node/events-dyn": {
    header:
      "Assembler part: node:events over dyn and generic listeners, the last\n" +
      " * libCall segment, whose default refuses an `emitter.*` libCall no\n" +
      " * segment claims.",
    exportName: "libcallEventsDynPart",
    methods: ["emitEmitterDynCall"],
  },
  "libcall-node/stream-lib-call": {
    header:
      "Assembler part: node:stream's libCalls (stream.ts). The reserved\n" +
      " * eventNames() buckets a stream's construction creates, and the\n" +
      " * dispatcher over emitStreamLibCall's segments (unit E5 cut its one\n" +
      " * switch into them, in order). The construction segments stay in\n" +
      " * emitter.ts: they read Assembler's *_RESERVED statics.",
    exportName: "libcallStreamPart",
    methods: ["emitReservedShapeCreate", "emitStreamLibCall"],
  },
  "libcall-node/stream-io": {
    header:
      "Assembler part: node:stream's data path, a libCall segment (write,\n" +
      " * cork, end, the implementation hooks, push, unshift, read).",
    exportName: "libcallStreamIoPart",
    methods: ["emitStreamIoCall"],
  },
  "libcall-node/stream-flow": {
    header:
      "Assembler part: node:stream's flow and state, the last libCall\n" +
      " * segment, whose default refuses a `readable.*`, `stream.*` or `sc.*`\n" +
      " * libCall no segment claims.",
    exportName: "libcallStreamFlowPart",
    methods: ["emitStreamFlowCall"],
  },
  "libcall-node/timers": {
    header: "Assembler part: node:timers' libCalls (timers.ts).",
    exportName: "libcallTimersPart",
    methods: ["emitTimerCall"],
  },
  "libcall-node/diagnostics-channel": {
    header:
      "Assembler part: node:diagnostics_channel and AsyncLocalStorage\n" +
      " * (dc.ts). Their libCalls and %w.dc.cellToDyn.",
    exportName: "libcallDiagnosticsChannelPart",
    methods: ["dcCellToDynHelper", "emitDcLibCall"],
  },
};

/* Doc comments that sat on emitTailLibCall, detached from their methods. */
const DETACHED_DOCS = [
  { in: "emitTailLibCall", startsWith: "/* ── the timer surface (timers.ts)", to: "emitTimerCall" },
  { in: "emitTailLibCall", startsWith: "/** The Buffer static libCalls", to: "emitBufferLibCall" },
];

/* Comments that name a moved method's file: [file, exact text, replacement]. */
const REPOINTS = [
  [
    "packages/compiler/src/backend/wasm/nexttick.ts",
    "   * (emitter.ts's emitTimerCall — the `cb` argument already carries any",
    "   * (assembler/libcall-node/timers.ts's emitTimerCall — the `cb` argument already carries any",
  ],
  [
    "tests/harness/wasm-differential.test.ts",
    "SINGLE-EDIT: emitter.ts emitTimerCall's call2",
    "SINGLE-EDIT: assembler/libcall-node/timers.ts emitTimerCall's call2",
  ],
];

runSegmentedMoveUnit({
  tag: "e5",
  switches: [
    { method: "emitEmitterLibCall", segments: EMITTER_SEGMENTS },
    { method: "emitStreamLibCall", segments: STREAM_SEGMENTS },
  ],
  parts: PARTS,
  detachedDocs: DETACHED_DOCS,
  repoints: REPOINTS,
});
