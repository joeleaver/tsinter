#!/usr/bin/env node
/* Unit E9 of the oversize-file split: more self-contained families of
 * backend/wasm/emitter.ts move out of the Assembler class into part files.
 *
 *   - The type-directed JSON serializers (jsonWriteHelper,
 *     emitJsonWriteBody and the cycle queries jsonCyclic /
 *     jsonCyclicShape) → assembler/json/.
 *   - structuredClone over the dynamic tree (INC-27 U5): the option
 *     check, the clone walker and the fresh-error clone (sc*), and the
 *     WebIDL object test emitDynIsObjectInto in that section
 *     → assembler/structured-clone/.
 *   - The engine island: attaching the engine image and its link, the
 *     WASI / entropy / zone-name shims served inside the module, the
 *     eval / out / checkpoint helpers, and the two walker-side questions
 *     (islandGetterInOrder, islandCalleeSpelling) → assembler/island/.
 *   - The Readable / Writable adapter thunks: the done-closures
 *     (doneClosFor, its dyn twin dynDoneClosFor, doneClosDead) and the
 *     per-signature thunks for `_read`, the 'error' bucket, `_write`,
 *     `_final`, `_destroy` and stream.finished → assembler/stream/.
 *   - The dyn operators (jsOp arithmetic and relational over boxes) with
 *     their BigInt arms, and the big.* libCalls → assembler/ops/.
 *   - Record shapes: the struct layout (rec groups over SCCs, the record
 *     info, the overflow store's MapInfo, the identity-hash slot), the
 *     ordered own-key walk, and the dynamic-keyed read / write helpers
 *     → assembler/record/.
 *
 * A PURE MOVE of methods, run by tools/split/lib/method-move-unit.mjs (its
 * header lists the edits and refusals). The fields the moved methods use
 * (their caches and globals) stay in the class, under their section
 * comments. No method here is over 700 lines, so nothing is segmented and
 * nothing is oversize.
 *
 * What stays in emitter.ts, and why:
 *   - The builder getters (`json`, `stream`, `big`, `vecs`, `maps`) and
 *     every field: accessors and fields, which a part cannot carry.
 *   - The Readable / Writable constructor segments: they read Assembler
 *     statics, which a part cannot import (a runtime import cycle).
 *   - emitJsonIndent: the JSON.stringify indent argument at the call
 *     site, part of the walker, not the serializers.
 *   - closSigFor: the shared closure-signature interner the thunks call,
 *     used across the whole emitter.
 *   - engine(), the island's link accessor: its return type is
 *     `typeof this.engineLink`, which names the Assembler class from a
 *     part (an import cycle).
 *   - The mt* helpers, emitChdirErrorRender (they read Assembler statics)
 *     and fenceSiteTag (it reads emitter.ts's module-level
 *     fenceSourceTexts).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/e9-emitter-json-sc-island.mjs
 * On a tree where it has already run it does nothing. */
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";

/* Part (path under assembler/, no extension) → its header comment, its
 * export, and the Assembler methods it holds. */
const PARTS = {
  "json/write": {
    header:
      "Assembler part: the type-directed JSON serializers. `JSON.stringify(v)`\n" +
      " * compiles to a walker chosen by v's STATIC type (C's sc_jw_* family):\n" +
      " * the interned per-type helper, its body, and the queries for whether a\n" +
      " * type or shape can take part in a reference cycle.",
    exportName: "jsonWritePart",
    methods: ["jsonCyclic", "jsonCyclicShape", "jsonWriteHelper", "emitJsonWriteBody"],
  },
  "structured-clone/validate": {
    header:
      "Assembler part: structuredClone's option check (INC-27 U5), Node's\n" +
      " * checks in its order, and the WebIDL object test over a dyn box.",
    exportName: "structuredCloneValidatePart",
    methods: ["scValidateHelper", "emitDynIsObjectInto"],
  },
  "structured-clone/clone": {
    header:
      "Assembler part: structuredClone over the dynamic tree (INC-27 U5): the\n" +
      " * deep clone through an identity memo, and the fresh error a cloned\n" +
      " * error becomes.",
    exportName: "structuredClonePart",
    methods: ["scErrCloneHelper", "scCloneHelper"],
  },
  "island/shims": {
    header:
      "Assembler part: the engine island's host shims, served inside the\n" +
      " * module: the WASI imports, the entropy read and the zone name.",
    exportName: "islandShimsPart",
    methods: ["islandWasiShim", "islandRandomShim", "islandTzNameShim"],
  },
  "island/engine": {
    header:
      "Assembler part: the engine island. Attaching the engine image and its\n" +
      " * link, the reactor initializer, and the eval, out and checkpoint\n" +
      " * helpers.",
    exportName: "islandEnginePart",
    methods: [
      "attachIslandEngine", "emitIslandEnsureInit", "islandOutHelper", "islandEvalHelper",
      "emitIslandCheckpoint", "islandCheckpointHelper",
    ],
  },
  "island/sites": {
    header:
      "Assembler part: what an island call site needs from the walker: whether\n" +
      " * a defineGetter's getter lands in source order (unit A2), and the\n" +
      " * callee spelling V8 puts in a spread call's TypeError.",
    exportName: "islandSitesPart",
    methods: ["islandGetterInOrder", "islandCalleeSpelling"],
  },
  "stream/read-thunks": {
    header:
      "Assembler part: the arity-adapting thunks for a Readable's `_read`, the\n" +
      " * 'error' bucket's listener, and stream.finished's callback.",
    exportName: "streamReadThunksPart",
    methods: ["errThunkFor", "readThunkFor", "finThunkFor"],
  },
  "stream/done-clos": {
    header:
      "Assembler part: the completion callback a Writable / Transform\n" +
      " * override receives (`_write`, `_final`, `_transform`, `_flush`), typed\n" +
      " * and in the DYN-ADAPTER PHASE's thisless form.",
    exportName: "streamDoneClosPart",
    methods: ["doneClosFor", "doneClosDead", "dynDoneClosFor"],
  },
  "stream/write-thunks": {
    header:
      "Assembler part: the adapters for a Writable's `_write`, `_final` and\n" +
      " * `_destroy`: each builds the done-closure and calls the user's typed\n" +
      " * override through it.",
    exportName: "streamWriteThunksPart",
    methods: ["writeThunkFor", "finalThunkFor", "destroyThunkFor"],
  },
  "ops/bigint-libcall": {
    header: "Assembler part: the big.* libCalls (bigint.ts): operands in order,\n * then the helper.",
    exportName: "opsBigintLibcallPart",
    methods: ["emitBigLibCall"],
  },
  "ops/dyn-operators": {
    header:
      "Assembler part: the jsOp arithmetic and relational operators over two\n" +
      " * dyn boxes, with the BIGINT arm a module that uses BigInt adds.",
    exportName: "opsDynOperatorsPart",
    methods: ["emitDynArithLocals", "emitDynRelLocals", "openBigDyn", "closeBigDyn", "bigDynArithFn", "bigDynCmpFn"],
  },
  "record/layout": {
    header:
      "Assembler part: a record shape's struct layout. The structural edges\n" +
      " * between shapes, a recursive SCC resolved as one rec group, the cached\n" +
      " * record info and its refusal, the overflow store's MapInfo, and the\n" +
      " * identity-hash slot.",
    exportName: "recordLayoutPart",
    methods: [
      "structRefs", "structReach", "recordScc", "resolveRecGroup", "overflowInfoFor", "recordIdhSlot", "recordInfo",
      "refuseRecord",
    ],
  },
  "record/key-walk": {
    header:
      "Assembler part: a record's own keys in JS order: the overflow key\n" +
      " * list's index / named parts (GH #227) and the ordered field walk\n" +
      " * (GH #132).",
    exportName: "recordKeyWalkPart",
    methods: ["ovfKeysPartHelper", "emitOrderedRecordWalk"],
  },
  "record/keyed-access": {
    header:
      "Assembler part: dynamic-keyed record access. The read and write helper\n" +
      " * per shape, the surfacing of a read value, and the TypeError of a\n" +
      " * fixed-shape write's missing key.",
    exportName: "recordKeyedAccessPart",
    methods: ["emitKeyedReadSurface", "recordKeyGetHelper", "emitRecordKeyMiss", "recordKeySetHelper"],
  },
};

/* Doc comments that sat detached from their method (another member had
 * been inserted between them) move to the method they document. */
const DETACHED_DOCS = [
  // emitOrderedRecordWalk's doc (GH #132) leads ovfKeysPartHelper's own.
  { in: "ovfKeysPartHelper", startsWith: "/** GH #132: a record key walk in a helper", to: "emitOrderedRecordWalk" },
];

/* Comments that lead a moved method but head what stays. */
const KEPT_COMMENTS = [
  // The checked-dynamic FUNCTION boundary's section header, over the
  // dynFnSigIds / dynFnThunks fields after islandGetterInOrder.
  { in: "islandGetterInOrder", startsWith: "/* ── the checked-dynamic FUNCTION boundary" },
];

/* Text that names a moved method's file: [file, exact text, replacement]. */
const W = "packages/compiler/src/backend/wasm";
const DONE_CLOS = "assembler/stream/done-clos.ts";
const WRITE_THUNKS = "assembler/stream/write-thunks.ts";
const READ_THUNKS = "assembler/stream/read-thunks.ts";
const REPOINTS = [
  [
    `${W}/fs-ladders.ts`,
    "   * void-closure type (doneClosFor's own shape, emitter.ts ~4928-4970),",
    `   * void-closure type (doneClosFor's own shape, ${DONE_CLOS}),`,
  ],
  [
    `${W}/stream.ts`,
    "   * declaring class, per-signature — emitter.ts's `readThunkFor`). */",
    `   * declaring class, per-signature — ${READ_THUNKS}'s \`readThunkFor\`). */`,
  ],
  [
    `${W}/stream.ts`,
    "   * callback closure) is the last argument: emitter.ts's `writeThunkFor`",
    `   * callback closure) is the last argument: ${WRITE_THUNKS}'s \`writeThunkFor\``,
  ],
  [
    `${W}/stream.ts`,
    "   * just `this` (already a parameter) — `finalThunkFor` (emitter.ts,",
    `   * just \`this\` (already a parameter) — \`finalThunkFor\` (${WRITE_THUNKS},`,
  ],
  [
    `${W}/stream.ts`,
    "   * emitter.ts, mirroring `destroyThunkFor`'s own template) is what",
    `   * ${READ_THUNKS}, mirroring \`destroyThunkFor\`'s own template) is what`,
  ],
  [
    `${W}/stream.ts`,
    "   * done-closure landing site (emitter.ts's `doneClosFor`) with",
    `   * done-closure landing site (${DONE_CLOS}'s \`doneClosFor\`) with`,
  ],
  [
    `${W}/stream.ts`,
    "   * function serve every registration (doneClosFor's own template,\n   * emitter.ts:3259 — captures",
    `   * function serve every registration (doneClosFor's own template,\n   * ${DONE_CLOS} — captures`,
  ],
  [
    `${W}/stream.ts`,
    "   * shape). `writeThunkFor`/`finalThunkFor` (emitter.ts, mirroring",
    `   * shape). \`writeThunkFor\`/\`finalThunkFor\` (${WRITE_THUNKS}, mirroring`,
  ],
  [
    `${W}/stream.ts`,
    "   * (emitter.ts's `doneClosFor`/`dynDoneClosFor` \"transform\" kind) used",
    `   * (${DONE_CLOS}'s \`doneClosFor\`/\`dynDoneClosFor\` "transform" kind) used`,
  ],
  [
    `${W}/stream.ts`,
    "   * now call (emitter.ts) INSTEAD OF `afterWriteCore` directly: WS_SYNC",
    `   * now call (${DONE_CLOS}) INSTEAD OF \`afterWriteCore\` directly: WS_SYNC`,
  ],
  [
    `${W}/stream.ts`,
    "   * (emitter.ts) now routes through `writeDoneLandingCore` too, exactly",
    `   * (${DONE_CLOS}) now routes through \`writeDoneLandingCore\` too, exactly`,
  ],
  [
    `${W}/stream.ts`,
    "   * `afterWriteCore` directly (emitter.ts). This section's own header",
    `   * \`afterWriteCore\` directly (${DONE_CLOS}). This section's own header`,
  ],
  [
    `${W}/stream.ts`,
    "      // writeDoneLandingCore, emitter.ts's doneClosFor). Out of this",
    `      // writeDoneLandingCore, ${DONE_CLOS}'s doneClosFor). Out of this`,
  ],
  // E8 moved reportUncaughtHelper; this comment still named emitter.ts.
  [
    `${W}/emitter.ts`,
    "      // S058 (emitter.ts's reportUncaughtHelper on a fresh EXC_STR cell).",
    "      // S058 (assembler/errors/uncaught.ts's reportUncaughtHelper on a fresh EXC_STR cell).",
  ],
];

runMethodMoveUnit({ tag: "e9", parts: PARTS, detachedDocs: DETACHED_DOCS, keptComments: KEPT_COMMENTS, repoints: REPOINTS });
