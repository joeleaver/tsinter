#!/usr/bin/env node
/* Unit E11 of the oversize-file split: the Assembler's statics become
 * module consts, and the methods they held back, with the leftover leaf
 * families of backend/wasm/emitter.ts, move into part files.
 *
 * 1. STATICS TO MODULE CONSTS (tools/split/lib/statics-to-module.mjs; its
 *    header lists the checks). The class's six `static readonly` members
 *    become exported consts under assembler/consts/, and every
 *    `Assembler.X` becomes the imported `X`:
 *      - CHDIR_CODES → consts/chdir-codes.ts
 *      - READABLE_RESERVED, WRITABLE_RESERVED, DUPLEX_RESERVED
 *        → consts/stream-reserved.ts
 *      - MT_FRAME_SHAPE_ID, MT_CLOS_TYPE → consts/microtask.ts (the
 *        microtask section's header comment, which led MT_FRAME_SHAPE_ID,
 *        stays in emitter.ts over the section's fields)
 *    The only edit of the unit that is not a pure move; the equivalence
 *    check (scripts/split-equiv.mjs) shows the output unchanged.
 *
 * 2. A PURE MOVE of methods, run by tools/split/lib/method-move-unit.mjs
 *    (its header lists the edits and refusals):
 *      - the stream constructor segments (Readable / Writable, and
 *        Duplex / Transform / PassThrough), one part each → stream/;
 *      - the queueMicrotask helpers (mt*) → promise/microtask;
 *      - process.chdir's error render → process/chdir-error; the
 *        child-process listener adapters → process/child-adapters; the
 *        host-import accessors (*FuncOrThrow) → process/host-funcs;
 *      - String.prototype.replace's GetSubstitution → strings/substitution;
 *        the regex folder and match-row helpers → strings/regex; the
 *        window and flat shadows of string bindings → strings/window-shadows;
 *      - the om.* libCalls, the builtins taken as values and the
 *        `constructor` read → objmodel/;
 *      - the event-loop checkpoints and the exit status → loop/;
 *      - path's argument check, node:crypto and node:zlib → libcall-node/;
 *      - a settled promise's payload → promise/payload;
 *      - console.log / console.error → output/console;
 *      - the Function-constructor evaluator's thunks → fn-eval/;
 *      - the view-of-class test → dyn/view-class;
 *      - the generator resume values → gen/values;
 *      - the listener adapters' closure identity → closures/listener-identity.
 *    The fields the moved methods use stay in the class, under their
 *    section comments. No part is over 700 lines, so none is oversize.
 *
 * What stays in emitter.ts, and why:
 *   - walkExprValue: unit E10 segments it, and its region is untouched
 *     here so the two merge mechanically. walkStmt, walkFunction,
 *     walkNested, mapType, mapTypeSoft, run, the constructor, the fields,
 *     the getters and the accessors: the shell.
 *   - fenceSiteTag: it reads emitter.ts's module-level fenceSourceTexts.
 *   - exc and engine(): their types name the Assembler class (a cycle).
 *   - The shared interners and type mapping used everywhere: closSigFor,
 *     vecKeyFor, vecInfoFor, dynVecInfo and its siblings, mapKeyRepFor,
 *     unionArmReps and the union helpers, the class layout (classInfo,
 *     vtSlot*, emitAlloc), the closure boxes and env types.
 *   - The walker's own helpers (emitSwitch, storeVar and the binding
 *     funnel, the structured-control openers, scratch locals).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/e11-emitter-statics-leftovers.mjs
 * On a tree where it has already run it does nothing. */
import { runStaticsMoveUnit } from "./lib/statics-to-module.mjs";

/* Statics module (path under assembler/, no extension) → its header and
 * the statics it holds. */
const STATICS = {
  "consts/chdir-codes": {
    header: "process.chdir's own error codes: the host's -1..-8 statuses with\n * Node's code names and texts.",
    names: ["CHDIR_CODES"],
  },
  "consts/stream-reserved": {
    header:
      "The event names each stream class reserves at construction, in Node's\n" +
      " * own eventNames() order (STAGE C PASS 2, shape-mode).",
    names: ["READABLE_RESERVED", "WRITABLE_RESERVED", "DUPLEX_RESERVED"],
  },
  "consts/microtask": {
    header:
      "timers.queueMicrotask's frame subtype: the synthesized mtFrame shape's\n" +
      " * id and the user closure type its one field holds (increment 23 P3,\n" +
      " * rider 3; emitter.ts's microtask section header has the design).",
    names: ["MT_FRAME_SHAPE_ID", "MT_CLOS_TYPE"],
  },
};

/* The microtask section's header led MT_FRAME_SHAPE_ID; it heads the
 * section's fields, which stay. */
const KEEP_LEAD = ["MT_FRAME_SHAPE_ID"];

/* Part (path under assembler/, no extension) → its header comment, its
 * export, and the Assembler methods it holds. */
const PARTS = {
  "stream/simplex-ctor": {
    header:
      "Assembler part: node:stream's Readable and Writable construction, with\n" +
      " * static and dyn options, a segment of emitStreamLibCall.",
    exportName: "streamSimplexCtorPart",
    methods: ["emitStreamSimplexCtorCall"],
  },
  "stream/duplex-ctor": {
    header:
      "Assembler part: node:stream's Duplex, Transform and PassThrough\n" +
      " * construction, a segment of emitStreamLibCall.",
    exportName: "streamDuplexCtorPart",
    methods: ["emitStreamDuplexCtorCall"],
  },
  "promise/microtask": {
    header:
      "Assembler part: timers.queueMicrotask over the promise queue: the\n" +
      " * mtFrame shape's record info, the shared resume closure, and the\n" +
      " * typed and dyn enqueue helpers.",
    exportName: "promiseMicrotaskPart",
    methods: ["mtFrameInfo", "mtResumeHelper", "mtEnqueueHelper", "mtEnqueueDynHelper"],
  },
  "promise/payload": {
    header:
      "Assembler part: a settled promise's (kind, f64, ref) payload from a\n" +
      " * value's static type, and a rejection reason boxed to dyn.",
    exportName: "promisePayloadPart",
    methods: ["emitPayload", "boxPromiseReasonToDyn"],
  },
  "process/chdir-error": {
    header: "Assembler part: process.chdir's status rendered as Node's fs-shaped\n * error.",
    exportName: "processChdirErrorPart",
    methods: ["emitChdirErrorRender"],
  },
  "process/child-adapters": {
    header:
      "Assembler part: the adapters a child-process listener goes through\n" +
      " * (INC-28 U2): 'exit' / 'close', 'error', and the stdio streams' data.",
    exportName: "processChildAdaptersPart",
    methods: ["exitAdapterFor", "errorAdapterFor", "streamAdapterFor"],
  },
  "process/host-funcs": {
    header:
      "Assembler part: the host imports a reached surface declared at\n" +
      " * construction, each read through an accessor that throws a\n" +
      " * descriptive error when the constructor's prescan did not declare it.",
    exportName: "processHostFuncsPart",
    methods: [
      "nowFuncOrThrow", "wallClockFuncOrThrow", "hostStrFuncOrThrow", "hostNumFuncOrThrow", "exitFuncOrThrow",
      "killFuncOrThrow", "chdirFuncOrThrow", "umaskFuncOrThrow", "fsCallFuncOrThrow", "cpCallFuncOrThrow",
      "evPollFuncOrThrow",
    ],
  },
  "strings/substitution": {
    header:
      "Assembler part: String.prototype.replace's GetSubstitution, the\n" +
      " * `$`-rules of a replacement template over one exec() result.",
    exportName: "stringsSubstitutionPart",
    methods: ["getSubstitutionHelper"],
  },
  "strings/regex": {
    header:
      "Assembler part: regex arguments and results. The constant folder over\n" +
      " * a regex argument (and a global's initializer it chases), a run-time\n" +
      " * RegExp, the non-global TypeError, test on an island RegExp, and the\n" +
      " * match row and capture reset.",
    exportName: "stringsRegexPart",
    methods: [
      "emitRuntimeRegexNew", "emitRegexGlobalTypeError", "foldRegexArgOrIntrinsic", "dynRegexTestHelper", "foldRegexArg",
      "resolveGlobalInit", "emitMatchRow", "emitCaptureReset",
    ],
  },
  "strings/window-shadows": {
    header:
      "Assembler part: the flat and window shadows of string bindings\n" +
      " * (strings units S2 / S3): which operands read flat, the window\n" +
      " * refill and its check, slice-family ops with views live, and the\n" +
      " * flat-shadow read and check.",
    exportName: "stringsWindowShadowsPart",
    methods: [
      "isFlatStringExpr", "walkWindowOperand", "emitWindowEnsure", "emitWindowCheck", "windowShadowOf",
      "windowOperandFlat", "emitSliceOp", "readFlatShadow", "emitFlatCheck",
    ],
  },
  "objmodel/lib-call": {
    header: "Assembler part: the om.* libCalls (objmodel.ts, units U3 + U4) and\n * the thunk builder they share.",
    exportName: "objmodelLibCallPart",
    methods: ["emitObjModelLibCall", "omThunk"],
  },
  "objmodel/builtin-values": {
    header:
      "Assembler part: the standard library taken as values. Error, Object\n" +
      " * and globalThis (units U3 + U4), the Function constructor (S132),\n" +
      " * and String / Number / Boolean's call glue.",
    exportName: "objmodelBuiltinValuesPart",
    methods: ["builtinValueHelper", "codegenFnHelper", "convThunk"],
  },
  "objmodel/constructor-read": {
    header:
      "Assembler part: `x.constructor` read off a dynamic value (GH #135):\n" +
      " * the per-site helper, the interned constructor values it answers,\n" +
      " * and their `length`.",
    exportName: "objmodelConstructorReadPart",
    methods: ["ctorKeepsUndefined", "ctorGetHelper", "ctorLength", "ctorPlaceholderHelper", "nativeMethodPlaceholderHelper"],
  },
  "loop/checkpoint": {
    header:
      "Assembler part: the event-loop checkpoints: the first one after the\n" +
      " * entry returns, every steady-state one, their shared core, and the\n" +
      " * top-level-await root's stop.",
    exportName: "loopCheckpointPart",
    methods: ["rootGlobal", "emitCheckpoint", "emitFirstCheckpoint", "invokedFlagGlobal", "emitCheckpointCore", "emitRootCheck"],
  },
  "loop/exit-status": {
    header:
      "Assembler part: the program's verdict. The `_status` export, the\n" +
      " * 0 / 13 code at the exit-listener drains, process.exitCode's globals,\n" +
      " * and the implicit drains' shared body (INC-26 P1).",
    exportName: "loopExitStatusPart",
    methods: ["emitStatus", "emitCurrentStatusCode", "exitCodeGlobals", "emitRootStatusCode", "emitImplicitDrainAndCheck"],
  },
  "libcall-node/path-args": {
    header:
      "Assembler part: node:path's argument check (validateString over a\n" +
      " * packed join / resolve list) and the one-path resolve url.ts uses.",
    exportName: "libcallNodePathArgsPart",
    methods: ["pathArgsCheckHelper", "urlResolve1Fn"],
  },
  "libcall-node/crypto-zlib": {
    header: "Assembler part: node:crypto's keys (crypto.ts) and node:zlib's two\n * (zlib.ts).",
    exportName: "libcallNodeCryptoZlibPart",
    methods: ["emitCryptoLibCall", "emitZlibLibCall"],
  },
  "output/console": {
    header: "Assembler part: console.log / console.error, staged and flushed as one\n * write.",
    exportName: "outputConsolePart",
    methods: ["emitConsole"],
  },
  "fn-eval/patterns": {
    header:
      "Assembler part: the Function-constructor evaluator's thunk (fn-eval)\n" +
      " * and its destructuring walk: the entry check, the recursive pattern,\n" +
      " * array rest and object patterns.",
    exportName: "fnEvalPatternsPart",
    methods: [
      "fnEvalClosMarkerType", "emitFnEvalThunk", "emitFnEvalThunkBody", "emitFnEvalTopLevel", "emitFnEvalPattern",
      "emitFnEvalArrayRest", "emitFnEvalObjectPattern",
    ],
  },
  "fn-eval/values": {
    header:
      "Assembler part: the fn-eval walk's leaves: object rest, array\n" +
      " * elements, defaults, sub-pattern binding, and the value, key and call\n" +
      " * positions.",
    exportName: "fnEvalValuesPart",
    methods: [
      "emitFnEvalObjectRest", "emitFnEvalArrayElems", "emitFnEvalApplyDefault", "emitFnEvalBindSub", "emitFnEvalCall",
      "emitFnEvalKeyString", "emitFnEvalValue",
    ],
  },
  "dyn/view-class": {
    header:
      "Assembler part: whether a dyn view views an instance of a class\n" +
      " * (GH #300), and a view's interned static type key (unit H).",
    exportName: "dynViewClassPart",
    methods: ["emitViewOfClassTest", "viewSigId"],
  },
  "gen/values": {
    header:
      "Assembler part: a generator's resume values: the GenInfo behind each\n" +
      " * %gen.* seam op, the out value, the IteratorResult record, and the\n" +
      " * resume call that builds it.",
    exportName: "genValuesPart",
    methods: ["genInfoFor", "emitGenOutValue", "emitIterResult", "emitResumeCallAndResult"],
  },
  "closures/listener-identity": {
    header:
      "Assembler part: listener closure identity. The marker base and per-k\n" +
      " * adapter functions, the original closure's registration (board #89),\n" +
      " * and the universal unwrap with its cascade.",
    exportName: "closuresListenerIdentityPart",
    methods: [
      "listenerUnwrapSig", "listenerAdapterBase", "registerClosureIdentityOriginal", "listenerAdapterFn",
      "universalUnwrapFn", "finalizeListenerUnwrap", "emitUniversalUnwrapCascade",
    ],
  },
};

/* Doc comments that sat detached from the member they document. */
const DETACHED_DOCS = [
  // getSubstitutionHelper's doc leads emitRegexGlobalTypeError's own.
  { in: "emitRegexGlobalTypeError", startsWith: "/** GetSubstitution (ECMA-262 21.2.5.11)", to: "getSubstitutionHelper" },
  // ctorGetHelper's doc (GH #135) leads ctorKeepsUndefined's own.
  { in: "ctorKeepsUndefined", startsWith: "/** GH #135: `x.constructor` read off a dynamic value", to: "ctorGetHelper" },
  // The exception contract documents emitPendingCheck, which stays.
  { in: "emitObjModelLibCall", startsWith: "/** The emitter contract for exceptions", to: "emitPendingCheck" },
];

/* Comments that lead a moved method but head what stays. */
const KEPT_COMMENTS = [];

/* Text that names a moved method's file: [file, exact text, replacement]. */
const W = "packages/compiler/src/backend/wasm";
const HOST_FUNCS = "assembler/process/host-funcs.ts";
const LISTENER_IDENTITY = "assembler/closures/listener-identity.ts";
const CHECKPOINT = "assembler/loop/checkpoint.ts";
const REPOINTS = [
  [
    `${W}/assembler/reach/core.ts`,
    " * (`nowFuncOrThrow`'s own named throw, emitter.ts) — caught by this",
    ` * (\`nowFuncOrThrow\`'s own named throw, ${HOST_FUNCS}) — caught by this`,
  ],
  [`${W}/fs.ts`, "   * (emitter.ts's `fsCallFuncOrThrow`). */", `   * (${HOST_FUNCS}'s \`fsCallFuncOrThrow\`). */`],
  [
    `${W}/console-swap.ts`,
    " * global object exists only as the globalThis box (emitter.ts\n * builtinValueHelper),",
    " * global object exists only as the globalThis box\n * (assembler/objmodel/builtin-values.ts builtinValueHelper),",
  ],
  [
    `${W}/console-swap.ts`,
    "/** A boxed-closure thunk built from `body` (emitter.ts omThunk). */",
    "/** A boxed-closure thunk built from `body` (assembler/objmodel/lib-call.ts omThunk). */",
  ],
  [
    `${W}/events.ts`,
    "   * -> eqref` unwrap function (emitter.ts's `universalUnwrapFn` —",
    `   * -> eqref\` unwrap function (${LISTENER_IDENTITY}'s \`universalUnwrapFn\` —`,
  ],
  [
    `${W}/events.ts`,
    "   * (emitter.ts's `finalizeListenerUnwrap`, called from `Assembler.run`",
    `   * (${LISTENER_IDENTITY}'s \`finalizeListenerUnwrap\`, called from \`Assembler.run\``,
  ],
  [
    `${W}/events.ts`,
    "   * full tuple, minted by the CALLER (emitter.ts's `listenerAdapterFn` —",
    `   * full tuple, minted by the CALLER (${LISTENER_IDENTITY}'s \`listenerAdapterFn\` —`,
  ],
  [
    `${W}/events.ts`,
    "   * (`listenerAdapterBase`, emitter.ts) every minted adapter's env",
    `   * (\`listenerAdapterBase\`, ${LISTENER_IDENTITY}) every minted adapter's env`,
  ],
  [
    "tests/harness/wasm-differential.test.ts",
    "  // adapter cascade (events.ts's listenersOf, emitter.ts's\n  // listenerAdapterBase/listenerAdapterFn/universalUnwrapFn)",
    `  // adapter cascade (events.ts's listenersOf, ${LISTENER_IDENTITY}'s\n  // listenerAdapterBase/listenerAdapterFn/universalUnwrapFn)`,
  ],
  [
    `${W}/nexttick.ts`,
    " * this file only supplies the queue, emitter.ts's emitCheckpointCore owns",
    ` * this file only supplies the queue, ${CHECKPOINT}'s emitCheckpointCore owns`,
  ],
  [
    `${W}/promises.ts`,
    "   * rejectionHandledReachable(mod), emitter.ts). Returns i32: TRUE when",
    `   * rejectionHandledReachable(mod), ${CHECKPOINT}). Returns i32: TRUE when`,
  ],
  [
    `${W}/regexp-escape.ts`,
    " * constant-folder (emitter.ts's own foldRegexArg) when folding",
    " * constant-folder (assembler/strings/regex.ts's own foldRegexArg) when folding",
  ],
  [
    `${W}/timers.ts`,
    "   * then drains the 'exit' listeners with it — emitter.ts's\n   * `emitCurrentStatusCode`",
    "   * then drains the 'exit' listeners with it — assembler/loop/exit-status.ts's\n   * `emitCurrentStatusCode`",
  ],
  [
    "docs/design/dynamic-values.md",
    "`emitter.ts`\n(`builtinValueHelper`)",
    "`backend/wasm/assembler/objmodel/builtin-values.ts`\n(`builtinValueHelper`)",
  ],
];

runStaticsMoveUnit({
  tag: "e11",
  statics: { modules: STATICS, keepLead: KEEP_LEAD },
  parts: PARTS,
  detachedDocs: DETACHED_DOCS,
  keptComments: KEPT_COMMENTS,
  repoints: REPOINTS,
});
