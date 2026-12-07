#!/usr/bin/env node
/* Unit E2 of the oversize-file split: the tail regions of
 * backend/wasm/emitter.ts, library mode and the scalar runtime, move out
 * of the Assembler class into part files under backend/wasm/assembler/
 * (the machinery E1 built: assembler/install-part.ts).
 *
 * A PURE MOVE of methods, run by tools/split/lib/method-move-unit.mjs
 * (its header lists the edits and refusals). The fields the moved methods
 * use (their caches, library mode's globals) stay in the class.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/e2-emitter-scalar-library.mjs
 * On a tree where it has already run it does nothing. */
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";

/* Part (path under assembler/, no extension) → its header comment, its
 * export, and the Assembler methods it holds. */
const PARTS = {
  "library/failure": {
    header:
      "Assembler part: library mode (docs/design/wasm-library-mode.md), how a\n" +
      " * failure ends a call. Setup from the constructor, %lib.write and\n" +
      " * %lib.trap, staging a failure's text and code, the depth limit\n" +
      " * (S142) and the fence (S143).",
    exportName: "libFailurePart",
    methods: ["libInit", "libBuildWrite", "libBuildTrap", "libStageFailure", "libFailureBegins", "libDepthFail", "libFence"],
  },
  "library/boundary": {
    header:
      "Assembler part: library mode, values across the boundary. The\n" +
      " * integer range checks (%lib.toI32, %lib.toI64{S,U}), TS values to and\n" +
      " * from their wasm values per boundary class, and host import calls.",
    exportName: "libBoundaryPart",
    methods: ["libToI32", "libToI64", "libOutbound", "libInbound", "walkHostCall"],
  },
  "library/memory": {
    header:
      "Assembler part: library mode, linear memory (tsinter:memory, design\n" +
      " * §3.2). The scratch arena and its reset, range checks and the memory\n" +
      " * fence, copying between typed arrays, strings and memory, and the call\n" +
      " * that dispatches the tsinter:memory surface.",
    exportName: "libMemoryPart",
    methods: [
      "libResetScratch", "libMemFence", "libCheckRange", "libMemToBytes", "libStageStr", "libStageList", "walkMemCall",
      "libBytesToMem", "libScratch",
    ],
  },
  "library/heap": {
    header:
      "Assembler part: library mode, the persistent heap (SEMANTICS.md S147).\n" +
      " * Growing memory, the corrupt-header failure, %lib.alloc and %lib.free.",
    exportName: "libHeapPart",
    methods: ["libGrow", "libCorrupt", "libAlloc", "libFree"],
  },
  "library/run": {
    header:
      "Assembler part: library mode, the module's shape. The poisoned-instance\n" +
      " * check at an export's entry, and runLibrary, which builds module\n" +
      " * evaluation, the exports and the recursion audit.",
    exportName: "libRunPart",
    methods: ["libPoisonCheck", "runLibrary"],
  },
  "scalar/math-random": {
    header:
      "Assembler part: Math.random. V8's xorshift128+ with MurmurHash3\n" +
      " * seeding (SEMANTICS.md S068), and library mode's host-stream draw\n" +
      " * (S141).",
    exportName: "mathRandomPart",
    methods: ["murmur3Helper", "libRandomBody", "randomHelper"],
  },
  "output/staging": {
    header:
      "Assembler part: the output runtime. Staging UTF-16 strings and raw\n" +
      " * bytes into linear memory at the cursor (stage, putc, flush,\n" +
      " * stageBytes, stageStrUtf16), and growing memory to fit.",
    exportName: "outputStagingPart",
    methods: ["ensureHelpers", "stageBytesHelper", "stageStrUtf16Helper", "emitEnsureCapacity"],
  },
  "scalar/number-to-string": {
    header:
      "Assembler part: the scalar runtime, numbers to strings. Ryū's\n" +
      " * shortest digits (numfmt.ts), toExponential, toString(radix), and\n" +
      " * util.inspect's number form.",
    exportName: "numberToStringPart",
    methods: ["f64ToStrHelper", "d2dHelper", "ensureRyuTablesHelper", "toExponentialHelper", "toRadixHelper", "inspF64Helper"],
  },
  "scalar/intl-number-format": {
    header:
      "Assembler part: the scalar runtime, the en-US number format\n" +
      " * (`intl.numFormatEnUs`), and its append-one-unit helper.",
    exportName: "intlNumberFormatPart",
    methods: ["emitArrPush", "intlNumFormatEnUsHelper"],
  },
  "scalar/to-int32-fmod": {
    header:
      "Assembler part: the scalar runtime, modular arithmetic. ECMA\n" +
      " * ToInt32/ToUint32 by exponent and mantissa surgery, and musl's\n" +
      " * bit-exact fmod (JS `%`).",
    exportName: "toInt32FmodPart",
    methods: ["toInt32Helper", "fmodHelper"],
  },
  "scalar/math": {
    header:
      "Assembler part: the scalar runtime, Math. The MATH_LIB_FNS calls,\n" +
      " * V8's Math.hypot, and Math.f16round.",
    exportName: "mathPart",
    methods: ["emitMath", "emitHypot", "f16roundHelper"],
  },
  "scalar/pow": {
    header:
      "Assembler part: the scalar runtime, `**` (SEMANTICS.md S079). glibc's\n" +
      " * pow core (pow.ts) and ECMA-262 Number::exponentiate over it.",
    exportName: "powPart",
    methods: ["powCoreHelper", "jsPowHelper"],
  },
  "scalar/strings": {
    header:
      "Assembler part: the scalar runtime, strings over UTF-16 unit arrays\n" +
      " * (S002). Equality, ordering (S005), Error.prototype.toString, the\n" +
      " * too-long error, and concatenation.",
    exportName: "scalarStringsPart",
    methods: ["strEqHelper", "strCmpHelper", "errToStrHelper", "strTooLongHelper", "concatHelper"],
  },
};

/* Doc comments that sat above the wrong member (others were inserted
 * between a comment and the method it documents): the comment in member
 * `in`'s leading comments that starts with `startsWith` moves to the
 * front of moved method `to`'s; the blank line after it goes too. */
const DETACHED_DOCS = [{ in: "libStateG", startsWith: "/** `Math.random()`'s wasm-tier body", to: "randomHelper" }];

/* Comments elsewhere that name the file a moved method lived in: each
 * exact text is replaced once. */
const REPOINTS = [
  [
    "packages/compiler/test/wasm-pow-u6.test.ts",
    " * (emitter.ts jsPowHelper, pow.ts, pow-tables.ts; SEMANTICS.md S079):",
    " * (assembler/scalar/pow.ts jsPowHelper, pow.ts, pow-tables.ts; SEMANTICS.md S079):",
  ],
  [
    "packages/compiler/test/wasm-assert-dyn.test.ts",
    "  // %w.strCmpU16 is emitter.ts's private strCmpHelper, not importable).",
    "  // %w.strCmpU16 is the Assembler's strCmpHelper, not importable).",
  ],
  [
    "packages/compiler/src/backend/wasm/fs-ladders.ts",
    "  /** `%w.strConcat`-equivalent (emitter.ts's `concatHelper`). */",
    "  /** `%w.strConcat`-equivalent (assembler/scalar/strings.ts's `concatHelper`). */",
  ],
  [
    "packages/compiler/src/backend/wasm/dyn.ts",
    "   * see emitter.ts's toRadixHelper for the transcription's own notes.",
    "   * see assembler/scalar/number-to-string.ts's toRadixHelper for the transcription's own notes.",
  ],
  [
    "tests/harness/libmode/memory.mjs",
    " * Keep it in step with emitter.ts's %lib.alloc/%lib.free/%lib.scratch/",
    " * Keep it in step with the wasm emitter's %lib.alloc/%lib.free/%lib.scratch/",
  ],
  [
    "tests/harness/libmode/memory.mjs",
    "   * runLibrary, backend/wasm/emitter.ts). */",
    "   * runLibrary, backend/wasm/assembler/library/run.ts). */",
  ],
  [
    "SEMANTICS.md",
    "through one helper (`emitter.ts` jsPowHelper): the ECMA-262 special-value ladder",
    "through one helper (`assembler/scalar/pow.ts` jsPowHelper): the ECMA-262 special-value ladder",
  ],
  [
    "packages/runtime/src/scr_lib.c",
    " * computes the same arms (emitter.ts: emitMath, emitHypot, f16roundHelper,\n * jsPowHelper). */",
    " * computes the same arms (backend/wasm/assembler/scalar/math.ts: emitMath,\n * emitHypot, f16roundHelper; scalar/pow.ts: jsPowHelper). */",
  ],
  [
    "packages/runtime/src/scr_jsmath.h",
    " * (emitter.ts: emitMath, emitHypot, f16roundHelper, jsPowHelper).",
    " * (backend/wasm/assembler/scalar/math.ts: emitMath, emitHypot, f16roundHelper; scalar/pow.ts: jsPowHelper).",
  ],
];

runMethodMoveUnit({ tag: "e2", parts: PARTS, detachedDocs: DETACHED_DOCS, repoints: REPOINTS });
