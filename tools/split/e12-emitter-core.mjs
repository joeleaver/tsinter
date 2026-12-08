#!/usr/bin/env node
/* Unit E12 of the oversize-file split: the rest of the Assembler's
 * methods, and its accessors, leave backend/wasm/emitter.ts, so that the
 * class keeps its fields, its constructor and walkExprValue.
 *
 * Two steps, through lib/method-move-unit.mjs's runSegmentedMoveUnit (a
 * refused run leaves the tree untouched):
 *   1. tools/split/lib/segment-switch.mjs cuts walkStmt's switch (a
 *      `const code`, then one `switch (s.kind)` of 41 clauses, then a
 *      `this.walkNested(s);` that no clause reaches) by ROUTING, as unit
 *      E10 cut walkExprValue: each segment's run of clauses becomes one
 *      clause that calls the segment and returns. walkStmt keeps its
 *      `const code`, its default clause (the `never` check) and the
 *      statement after its switch; the library now leaves such a tail in
 *      place (its header says why that is equivalent).
 *   2. A PURE MOVE of the methods, the segments and the accessors, run by
 *      tools/split/lib/method-move-unit.mjs (its header lists the edits and
 *      refusals), into the parts below.
 *
 * DESIGN DECISIONS
 *
 * Accessors as parts. The Assembler's lazy builder getters (`get dyn()`,
 * `get stream()`, ... 56 of them) could not be parts: installPart took
 * plain methods only. It now also takes get-only accessors, written in a
 * part exactly as in the class body, and defines each as the class body
 * does (the getter, no setter, configurable, not enumerable). Its
 * guarantees are unchanged: it installs nothing and throws if any name is
 * already on the prototype or its chain (a method, an accessor, an earlier
 * part's member, an Object.prototype name), and it refuses any other
 * property (a non-function value, an accessor with a setter).
 * installedPartMethods records accessors too, so wasm-install-part.test.ts's
 * real-instance check (no own field hides an installed name) covers them;
 * its tests add an accessor install and the refusals for accessors, and
 * compare installed getters by descriptor (reading the property would run
 * a getter on the part object). A part holds methods or accessors, never
 * both: a part of accessors is `satisfies ThisType<Assembler> &
 * PartAccessors` (a type cannot say "get-only", so installPart checks it
 * when emitter.ts loads) and declares each `readonly` on the interface, as
 * a get-only class accessor is read-only. The library refuses an accessor
 * with a setter or without a type annotation (checkMovableAccessor); the
 * codemods before this one are unchanged (none named an accessor).
 *
 * The constructor stays, and so do the fields. Most of the constructor's
 * statements assign a `readonly` field, which TypeScript allows only in
 * the declaring class's own constructor: a helper method could not make
 * them without dropping `readonly` from those fields (a weaker class, not
 * a move). Field initializers run in declaration order before the
 * constructor body; a base class holding them would need its initializers
 * that call Assembler methods retyped, and the constructor's `readonly`
 * assignments would fail the same way. So both stay, in order, exactly as
 * they are.
 *
 * What stays in emitter.ts, and why:
 *   - walkExprValue: unit E10b splits its libCall if-chain and jsOp switch
 *     in parallel; its region is untouched here.
 *   - The constructor and the fields (above), with their section comments.
 *   - fenceSiteTag: it reads the module-level fenceSourceTexts, which
 *     emitWasmModule sets (a part cannot import it without a cycle).
 *   - The facade: emitWasmModule, surveyWasmModule and the
 *     WasmUnsupportedError re-export. They construct the class and set
 *     fenceSourceTexts; moving them out would add a run-time import cycle
 *     for about 50 lines.
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/e12-emitter-core.mjs
 * On a tree where it has already run it does nothing. */
import { runSegmentedMoveUnit } from "./lib/method-move-unit.mjs";

/* walkStmt's segments, in order: each with its part (under assembler/, no
 * extension), its part's export, the first label of its run, and what it
 * walks (for its doc comment and its part's header). A run ends at the
 * next segment's first label or the default. */
const SEGMENTS = [
  {
    name: "walkStmtControl",
    part: "stmt/control",
    exportName: "stmtControlPart",
    first: "exprStmt",
    what: "expression statements, declarations, assignment, return, if, the loops, blocks, break and continue, switch, array stores and for-of",
  },
  {
    name: "walkStmtStoresThrow",
    part: "stmt/stores-throw",
    exportName: "stmtStoresThrowPart",
    first: "recordSet",
    what: "record, field and byte stores, runtime fences, throw, rethrow and try/catch",
  },
  {
    name: "walkStmtSeams",
    part: "stmt/seams",
    exportName: "stmtSeamsPart",
    first: "%async.subscribe",
    what: "the resumable lowering's seam ops (%async.* and %gen.*)",
  },
];

/* `text` cut into lines of at most `width` columns, at spaces. */
function wrap(text, width) {
  const lines = [];
  let line = "";
  for (const word of text.split(" ")) {
    if (line !== "" && line.length + 1 + word.length > width) {
      lines.push(line);
      line = word;
    } else line = line === "" ? word : `${line} ${word}`;
  }
  return [...lines, line].join("\n");
}

const segments = SEGMENTS.map(({ name, first, what }) => ({
  name,
  first,
  doc: wrap(
    `walkStmt's arms for ${what}: a segment of its switch (unit E12 cut it into ordered segments). ` +
      "walkStmt routes each of this switch's labels here.",
    68,
  ),
}));

/* A part file's header comment, wrapped. */
const header = (text) => wrap(text, 70).split("\n").join("\n * ");

/* Part (path under assembler/, no extension) → its header comment, its
 * export, and the Assembler methods (or get-only accessors) it holds. */
const PARTS = {
  ...Object.fromEntries(
    SEGMENTS.map(({ name, part, exportName, what }) => [
      part,
      { header: header(`Assembler part: walkStmt's arms for ${what}.`), exportName, methods: [name] },
    ]),
  ),
  "stmt/dispatch": {
    header: header(
      "Assembler part: the statement walk. walkStmt routes each statement kind to its segment (stmt/control, " +
        "stmt/stores-throw, stmt/seams) and refuses the rest. Every clause returns, so the `this.walkNested(s)` " +
        "after its switch is unreachable (it was already at the base), and nothing else calls walkNested.",
    ),
    exportName: "stmtDispatchPart",
    methods: ["walkStmt", "walkNested"],
  },
  "module/run": {
    header: header(
      "Assembler part: the module's assembly. run's passes and finish, the reachable functions, and the " +
        "order-independent prescans (a libCall, any IR node) the constructor's gates use.",
    ),
    exportName: "moduleRunPart",
    methods: ["libCallReachable", "irNodeReachable", "run", "finish", "reachableFunctions"],
  },
  "errors/exceptions": {
    header: header(
      "Assembler part: the exception protocol's helpers. The exception types, the pending-flag unwind and " +
        "check, the caught value and its class test, the cell clears, fetch's cause type, two Node " +
        "TypeErrors (a bad highWaterMark, an unknown encoding), and the named traps and refusals.",
    ),
    exportName: "errorsExceptionsPart",
    methods: [
      "exc", "emitDynamicPre", "emitUnwind", "emitPendingCheck", "caughtRef", "emitCaughtIsClass", "emitCellClear",
      "emitCellClearInto", "fetchCauseT", "emitHwmInvalid", "emitUnknownEncoding", "emitNamedTrap", "emitUnsupportedOn",
    ],
  },
  "strings/values": {
    header: header(
      "Assembler part: string values. The flatten crossing, a string's length without flattening, and the " +
        "plain-quotable test util.inspect renders by.",
    ),
    exportName: "stringsValuesPart",
    methods: ["emitFlat", "emitStrValueLength", "plainQuotableHelper"],
  },
  "closures/types": {
    header: header(
      "Assembler part: the closure and box types. Closure pairs and signatures, the boxes of captured " +
        "bindings and their TDZ, environment types, and the resumable lowering's frame base and resume pair.",
    ),
    exportName: "closuresTypesPart",
    methods: [
      "closPairFor", "restTrailingValType", "closSigFor", "fnClosPair", "boxTypeFor", "boxRefFor", "tdzInnerFor",
      "boxTypeForLocal", "boxRefForLocal", "envTypeFor", "frameBaseType", "resumeClosPair",
    ],
  },
  "island/engine-link": {
    header: header("Assembler part: the island engine's link, in a module that carries the engine."),
    exportName: "islandEngineLinkPart",
    methods: ["engine"],
  },
  "process/env-perf": {
    header: header(
      "Assembler part: process.env writes, which re-read the zone when TZ changes, and perf.now's T0 global.",
    ),
    exportName: "processEnvPerfPart",
    methods: ["perfT0Global", "emitEnvWriteWithZone"],
  },
  "unions/arms": {
    header: header(
      "Assembler part: union arms. A union's definition, each arm's box and representation, the per-union " +
        "truthiness, equality and toString helpers, and the arm tags.",
    ),
    exportName: "unionsArmsPart",
    methods: [
      "emitArmBox", "unionDef", "unionArmStruct", "unionArmReps", "unionTruthyHelper", "unionEqHelper",
      "unionToStrHelper", "unionArmTag", "undefinedArmTag",
    ],
  },
  "classes/layout": {
    header: header(
      "Assembler part: classes. Classes as values and their constructor thunks, virtual dispatch slots, " +
        "the class layout and checked downcasts, field reads, allocation, and the fields' initial values.",
    ),
    exportName: "classesLayoutPart",
    methods: [
      "classValInfo", "ctorThunk", "newValueMayThrow", "emitClassObj", "vtSlotPair", "vtSlotEntry", "classInfo",
      "emitCheckedDowncast", "classField", "emitAlloc", "ctorOf", "emitFieldSeed",
    ],
  },
  "types/map-type": {
    header: header(
      "Assembler part: the tier's value representations: a type's wasm value type, strict (mapType) and " +
        "soft (mapTypeSoft).",
    ),
    exportName: "typesMapTypePart",
    methods: ["mapType", "objectMappable", "mapTypeSoft"],
  },
  "types/containers": {
    header: header(
      "Assembler part: the interned container types. Vector info by element key, a map's key " +
        "representation, the dyn vector and its buffer, and the events registry's and stream state's struct " +
        "indices.",
    ),
    exportName: "typesContainersPart",
    methods: [
      "eventsRegType", "streamStateType", "dynVecInfo", "f64VecInfo", "bytesVecInfo", "vecInfoFor", "vecKeyFor",
      "mapKeyRepFor", "dynArgsBufType", "dynArrStructType",
    ],
  },
  "walk/function": {
    header: header(
      "Assembler part: functions. A function's body walk, with the lifted %str.chars body emitted directly.",
    ),
    exportName: "walkFunctionPart",
    methods: ["emitStrCharsBody", "walkFunction", "walkBody"],
  },
  "walk/control": {
    header: header(
      "Assembler part: structured control. The openers that keep fn.depth exact, branches to a label, jump " +
        "resolution, the switch statement, and the scratch locals.",
    ),
    exportName: "walkControlPart",
    methods: [
      "openBlock", "openLoop", "openIf", "openIfResult", "close", "brTo", "resolveJump", "emitSwitch", "scratchKey",
      "acquireScratch", "releaseScratch",
    ],
  },
  "walk/bindings": {
    header: header(
      "Assembler part: bindings. Local and global writes, slot stores, flat shadows and eager flattening, " +
        "and the local and global indices.",
    ),
    exportName: "walkBindingsPart",
    methods: [
      "storeVar", "rawSlotSet", "bindingShadow", "bindingEager", "bindingSet", "bindingSetValue", "globalEagerFlat",
      "localIndex", "globalIndex",
    ],
  },
  "walk/expr-entry": {
    header: header(
      "Assembler part: the expression walk's entries (a condition, an expression, a value) and its shared " +
        "helpers: the reserved-key guard, JSON's re-indenter, keyed reads that keep their receiver, a jsval " +
        "index's string key, and the isFinite check.",
    ),
    exportName: "walkExprEntryPart",
    methods: [
      "guardDynKeyTop", "walkCond", "walkExpr", "walkValue", "emitJsonIndent", "emitKeyedReadKeepRecv",
      "emitJsvalIndexKeyString", "emitIsFiniteCheck",
    ],
  },
  "builders/values": {
    header: header(
      "Assembler part: the lazy builders of values: strings and their references, classes, unions, vectors, " +
        "maps, bigints, number loops, symbols, slices, byte buffers and array sort, and errT's identity-hash " +
        "shift.",
    ),
    exportName: "buildersValuesPart",
    accessors: [
      "errIdhN", "strRef", "strVal", "unionClasses", "unions", "classes", "vecs", "maps", "big", "loopNum", "syms",
      "strs", "slices", "bytesMarks", "bytesB", "arraySort",
    ],
  },
  "builders/async": {
    header: header(
      "Assembler part: the lazy builders of the asynchronous runtime: promises, generators, timers, the " +
        "console swap, process.nextTick, EventEmitter and streams.",
    ),
    exportName: "buildersAsyncPart",
    accessors: ["proms", "gens", "timers", "consoleSwap", "nextTick", "events", "stream"],
  },
  "builders/dyn": {
    header: header("Assembler part: the lazy builders of the checked-dynamic surface, JSON.parse and util.inspect."),
    exportName: "buildersDynPart",
    accessors: ["dyn", "json", "insp"],
  },
  "builders/text": {
    header: header(
      "Assembler part: the lazy builders of text: URLs, querystring, IDNA, URI coding, dates, string " +
        "decoding, case mapping, collation and regular expressions.",
    ),
    exportName: "buildersTextPart",
    accessors: [
      "url", "urlEngine", "qs", "idna", "uri", "date", "strdec", "casing", "collation", "regex", "regexInterp",
      "regexState", "regexCompiler",
    ],
  },
  "builders/host": {
    header: header(
      "Assembler part: the lazy builders of the host surface: os, process, path, fs and its ladders, child " +
        "processes, host events, and diagnostics_channel with AsyncLocalStorage.",
    ),
    exportName: "buildersHostPart",
    accessors: ["os", "proc", "path", "fs", "fsl", "cp", "hev", "cpa", "dc"],
  },
  "builders/net": {
    header: header(
      "Assembler part: the lazy builders of the network and crypto surface: fetch, net, tls, X.509, crypto, " +
        "zlib, dgram and http.",
    ),
    exportName: "buildersNetPart",
    accessors: ["fetch", "net", "tls", "x509", "crypto", "zlib", "dgram", "http"],
  },
};

/* Doc comments that sat detached from the member they document. */
const DETACHED_DOCS = [
  // emitFieldSeed's doc leads emitAlloc's own.
  { in: "emitAlloc", startsWith: "/** One field's value inside `struct.new`", to: "emitFieldSeed" },
  // emitJsvalIndexKeyString's doc leads emitKeyedReadKeepRecv's own.
  { in: "emitKeyedReadKeepRecv", startsWith: "/** jsOp getIdx/setIdx's index operand", to: "emitJsvalIndexKeyString" },
];

/* Comments that lead a moved method but head what stays. */
const KEPT_COMMENTS = [
  // The DOMException section's header documents the fields after it.
  { in: "libCallReachable", startsWith: "/* ── DOMException (INC-27 U5)" },
  // The statements section keeps a field (globalEagerFlatField).
  { in: "walkStmt", startsWith: "/* ── statements" },
  // The expressions section keeps walkExprValue.
  { in: "walkCond", startsWith: "/* ── expressions" },
];

/* Text that names a moved member's file: [file, exact text, replacement]. */
const W = "packages/compiler/src/backend/wasm";
const TEXT = "assembler/builders/text.ts";
const CLOSURE_TYPES = "assembler/closures/types.ts";
const VALUES = "assembler/builders/values.ts";
const LAYOUT = "assembler/classes/layout.ts";
const REPOINTS = [
  [`${W}/casing.ts`, "  // emitter.ts's `get casing()` mirrors `get strs()`", `  // ${TEXT}'s \`get casing()\` mirrors \`get strs()\``],
  [`${W}/regex-value.ts`, " * (the `get casing()` pattern, emitter.ts:14588)", ` * (the \`get casing()\` pattern, ${TEXT})`],
  [`${W}/regex-interpreter.ts`, "  // emitter.ts's own `get casing()` does", `  // ${TEXT}'s own \`get casing()\` does`],
  [`${W}/regex-interpreter.ts`, "mirroring emitter.ts's own `get casing()`", `mirroring ${TEXT}'s own \`get casing()\``],
  [`${W}/process.ts`, "emitter.ts's own `closPairFor`", `${CLOSURE_TYPES}'s own \`closPairFor\``],
  [`${W}/process.ts`, "(emitter.ts's `exc()`)", "(assembler/errors/exceptions.ts's `exc()`)"],
  [`${W}/fs-ladders.ts`, "(emitter.ts's `this.closPairFor([], [])`", `(${CLOSURE_TYPES}'s \`this.closPairFor([], [])\``],
  ["packages/compiler/test/wasm-nexttick-raw.test.ts", "emitter.ts's closPairFor", `${CLOSURE_TYPES}'s closPairFor`],
  [`${W}/fs.ts`, "via emitter.ts's `this.bytesB`", `via ${VALUES}'s \`this.bytesB\``],
  [`${W}/classes.ts`, "(emitter.ts emitAlloc)", `(${LAYOUT} emitAlloc)`],
  [`${W}/stream.ts`, "and emitAlloc (emitter.ts) seeds", `and emitAlloc (${LAYOUT}) seeds`],
  ["docs/design/wasm-library-mode.md", "(`envTypeFor`, emitter.ts:7641)", `(\`envTypeFor\`, backend/wasm/${CLOSURE_TYPES})`],
];

runSegmentedMoveUnit({
  tag: "e12",
  switches: [{ method: "walkStmt", segments }],
  parts: PARTS,
  detachedDocs: DETACHED_DOCS,
  keptComments: KEPT_COMMENTS,
  repoints: REPOINTS,
});
