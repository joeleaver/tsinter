#!/usr/bin/env node
/* Unit E8 of the oversize-file split: the dyn value machinery and the
 * error machinery of backend/wasm/emitter.ts move out of the Assembler
 * class into part files.
 *
 *   - The type-directed dyn walkers (dynFrom, dynMatch, dynFits, dynCheck:
 *     their per-type helpers and walker bodies, and the walker kit they
 *     share), the checked-dynamic FUNCTION boundary (fnThunk, fnBox,
 *     fnAdapter), the dyn conversions (argStr, ToPrimitive / ToString /
 *     ToNumber over a dyn value), the property-read and call caches (the
 *     getProp fence tables, the read / call / write ICs) and GH #138's
 *     dynamic Buffer box → assembler/dyn/.
 *   - The `.initDyn` construction of a Readable / Writable (its options
 *     record read as dyn data) → assembler/stream/.
 *   - The error machinery: the cell fills, the runtime fence, the error
 *     kind and mirror queries (S138, GH #191, GH #238), the uncaught
 *     report, the inspect headers (GH #137), class:sysErr, DOMException
 *     (INC-27 U5), the thrown-value dispatch and fromDyn, and the plain
 *     Error class tags (GH #141) → assembler/errors/.
 *   - Unit U's undefined-receiver throws (S119 (a)) → assembler/undef/.
 *
 * A PURE MOVE of methods, run by tools/split/lib/method-move-unit.mjs (its
 * header lists the edits and refusals). The fields the moved methods use
 * (their caches and globals) stay in the class, under their section
 * comments. No method here is over 700 lines, so nothing is segmented and
 * nothing is oversize.
 *
 * What stays in emitter.ts, and why:
 *   - The builder getters (`dyn`, `fetch`, `stream`, `unions`, `classes`):
 *     accessors, which a part cannot carry.
 *   - The Readable / Writable thunks (errThunkFor, readThunkFor,
 *     doneClosFor, dynDoneClosFor, writeThunkFor, finalThunkFor,
 *     destroyThunkFor, finThunkFor): the stream state machine's own
 *     adapters, not dyn machinery; and the stream constructor segments
 *     that call the `.initDyn` helpers.
 *   - The type-directed JSON serializers (jsonWriteHelper,
 *     emitJsonWriteBody, jsonCyclic*), structuredClone (sc*,
 *     emitDynIsObjectInto) and the island helpers (island*): their own
 *     families, for a later unit.
 *   - emitChdirErrorRender: it reads the Assembler.CHDIR_CODES static,
 *     which a part cannot import (a runtime import cycle).
 *   - The dyn operators (emitDynArithLocals, emitDynRelLocals, the BigInt
 *     dyn helpers), the view tests (emitViewOfClassTest, viewSigId),
 *     emitPayload and boxPromiseReasonToDyn (promise payloads),
 *     emitRegexGlobalTypeError (regex), errorAdapterFor and dynVecInfo
 *     (child_process): other families.
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/e8-emitter-dyn-errors.mjs
 * On a tree where it has already run it does nothing. */
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";

/* Part (path under assembler/, no extension) → its header comment, its
 * export, and the Assembler methods it holds. */
const PARTS = {
  "dyn/walker-kit": {
    header:
      "Assembler part: the type-directed dyn walkers' shared kit. The\n" +
      " * per-type helpers (%w.dyn.from / match / fits / check:<typeKey>), the\n" +
      " * walker context and its locals, the dummy return and pending bail, a\n" +
      " * failure's noun and path, and the field orders and arm tests the\n" +
      " * walker bodies share.",
    exportName: "dynWalkerKitPart",
    methods: [
      "pushZeroInto", "emitWalkerPending", "dynDescOf", "dynFieldOrder", "tupleFieldOrder", "newWalker", "wlocal",
      "walkerDead", "dynFromHelper", "dynMatchHelper", "optionalUndefArmed", "failOnUndefEntry", "emitKindIs",
      "dynFitsHelper", "tupleOrCanonical", "undefinedArmTag2", "emitDeclaredKeySkip", "dynCheckHelper",
      "emitWalkerFail",
    ],
  },
  "dyn/from": {
    header:
      "Assembler part: the static→dyn walker's body (dynFrom, C's sc_td_N),\n" +
      " * which deep-copies a typed value into a dyn tree, and GH #138's\n" +
      " * dynamic Buffer box.",
    exportName: "dynFromPart",
    methods: ["emitDynFromBody", "emitBufferDynBox"],
  },
  "dyn/match": {
    header: "Assembler part: the dyn match walker's body (dynMatch, C's sc_dm_N):\n * does a dyn value fit a type, building nothing.",
    exportName: "dynMatchPart",
    methods: ["emitDynMatchBody"],
  },
  "dyn/fits": {
    header: "Assembler part: the dyn exact-shape walker's body (jsFits, unit U2b):\n * does a dyn value have exactly a type's shape.",
    exportName: "dynFitsPart",
    methods: ["emitDynFitsBody"],
  },
  "dyn/check": {
    header:
      "Assembler part: the dyn validating extractor's body (dynCheck, C's\n" +
      " * sc_dc_N): validate a dyn tree against a type and build the typed\n" +
      " * value, or throw the path-annotated TypeError.",
    exportName: "dynCheckPart",
    methods: ["emitDynCheckBody"],
  },
  "dyn/fn-boundary": {
    header:
      "Assembler part: the checked-dynamic FUNCTION boundary. The interned\n" +
      " * signature ids and the per-signature call thunk, direct entry, box and\n" +
      " * adapter (C's sc_dfk_ / sc_dfb_ / sc_dfa_ families).",
    exportName: "dynFnBoundaryPart",
    methods: [
      "dynFnSigId", "dynFnThunk", "dynFnDirect", "emitDynFnThunkBody", "declaredArity", "dynFnBox", "dynFnAdapter",
      "emitDynFnAdapterBody",
    ],
  },
  "dyn/coerce": {
    header:
      "Assembler part: the conversions of a dyn value. dyn.argStr's argument\n" +
      " * check, and ECMA-262 ToString, ToNumber and ToPrimitive over a dyn\n" +
      " * value, with the member lookup they share.",
    exportName: "dynCoercePart",
    methods: [
      "dynArgStrHelper", "dynToStringCoerceFn", "dynToNumberFn", "emitNullProtoNoPrim", "emitPrimMemberGet",
      "emitDynToPrimInPlace", "dynToPrimNumFn",
    ],
  },
  "dyn/prop-ic": {
    header:
      "Assembler part: property reads and method calls on dyn values. The\n" +
      " * getProp dispatch and its prototype-member fence tables, the read,\n" +
      " * call and write caches (U8c, U8e), shaped object literals and the\n" +
      " * stored-value walk.",
    exportName: "dynPropIcPart",
    methods: [
      "emitDynGetProp", "newArgVec", "emitIcGet", "theReadIc", "callIc", "emitMethodLookup", "emitCachedCall",
      "walkStoredValue", "emitIcSet", "emitLitShaped", "scratchLocals", "protoFenceGetPropHelper",
    ],
  },
  "stream/init-dyn": {
    header:
      "Assembler part: a Readable / Writable `.initDyn` construction (the\n" +
      " * DYN-ADAPTER PHASE, 1812): its options record read as dyn data, the\n" +
      " * scalar options checked, and each callback slot bound at run time.",
    exportName: "streamInitDynPart",
    methods: ["emitDynIsAbsentish", "emitInitDynGet", "emitInitDynScalars", "emitInitDynSlot"],
  },
  "errors/set-cell": {
    header:
      "Assembler part: filling the exception cell with a builtin error, from\n" +
      " * literals, a pushed message, or a pushed message and code.",
    exportName: "errorsSetCellPart",
    methods: ["emitSetCellErrorLit", "emitSetCellError", "emitSetCellErrorCoded"],
  },
  "errors/fence-fatal": {
    header:
      "Assembler part: GH #86's runtime fence, which ends the program with\n" +
      " * `tsinter: unsupported: <message>`, and the site tag a fence's code\n" +
      " * carries.",
    exportName: "errorsFenceFatalPart",
    methods: ["fenceFatalHelper", "emitFenceFatal", "emitFenceFatalLit"],
  },
  "undef/receiver-throws": {
    header:
      "Assembler part: unit U (SEMANTICS.md S119 (a)), a member read on a\n" +
      " * receiver that may hold its slot's undefined: the marked-receiver\n" +
      " * check, the receiver fence, and Node's `Cannot read properties of\n" +
      " * undefined` TypeErrors.",
    exportName: "undefReceiverThrowsPart",
    methods: ["emitMarkedRecvCheck", "emitUndefReadThrow", "undefThunk", "undefIndexThrowHelper", "recvProven", "emitUndefRecvFence"],
  },
  "errors/kind": {
    header:
      "Assembler part: what an error is. The S138 lossy-member classes, the\n" +
      " * GH #191 error mirrors, GH #238's exact kind, and the %Error interval\n" +
      " * test, at compile time and at run time.",
    exportName: "errorsKindPart",
    methods: [
      "errDataPres", "errProtoNames", "errNamePres", "emitErrStopTest", "errMirrorField", "errViewCall", "errExactKind",
      "errProtoDeclares", "isErrorRooted", "emitErrIntervalTest",
    ],
  },
  "errors/uncaught": {
    header:
      "Assembler part: the uncaught exception's report (S010's pattern):\n" +
      " * the report helper and the rendering of an uncaught payload.",
    exportName: "errorsUncaughtPart",
    methods: ["reportUncaughtHelper", "renderUncaughtRefHelper", "renderUncaughtHelper"],
  },
  "errors/inspect-heads": {
    header:
      "Assembler part: GH #137, an error's printed header. Its class name,\n" +
      " * the header util.inspect prints, Node's improveStack over it, and the\n" +
      " * live toString text; and a builtin error class's interval global.",
    exportName: "errorsInspectHeadsPart",
    methods: [
      "errClassNameHelper", "errDynCtorNameHelper", "errInspectHeadHelper", "errImproveHeadHelper", "errTypedHeadHelper",
      "errTypedCtorHelper", "errToStrLiveHelper", "pushErrVt",
    ],
  },
  "errors/sys-error": {
    header:
      "Assembler part: `class:sysErr`, errT with a `syscall`: the type, the\n" +
      " * cell fill, its members read through the error surface, and its\n" +
      " * fields written.",
    exportName: "errorsSysErrorPart",
    methods: ["sysErrT", "emitSetCellSysErr", "emitErrorSysMember", "emitSysErrPut", "emitSysErrSyscallInto"],
  },
  "errors/domexception": {
    header:
      "Assembler part: DOMException (INC-27 U5). `class:domex`, the legacy\n" +
      " * code, the inspect header, the constructor, the class test, the\n" +
      " * getter-only refusal and the cause; and an error's name / message\n" +
      " * slot write.",
    exportName: "errorsDomexceptionPart",
    methods: [
      "domexT", "domexCodeHelper", "domexInspHeadHelper", "domexNewHelper", "emitErrSlotWrite", "emitIsDomexInto",
      "emitIsDomexOf", "emitDomexMemberRefusalInto", "emitDomexHasCauseInto", "emitDomexCauseInto",
    ],
  },
  "errors/throw": {
    header:
      "Assembler part: throwing. The Error a dyn `%error` object stands for\n" +
      " * (fromDyn), a thrown value's dispatch on its static type, and the\n" +
      " * X509Certificate parse failure.",
    exportName: "errorsThrowPart",
    methods: ["errFromDynHelper", "emitThrowValue", "emitX509Error"],
  },
  "errors/plain-error": {
    header:
      "Assembler part: GH #141, the Node error classes the runtime builds as\n" +
      " * a plain Error under a class tag: the constructor read off the tag,\n" +
      " * the vt a builtin error is stamped with, and the tag tests.",
    exportName: "errorsPlainErrorPart",
    methods: ["emitPlainErrorCtor", "errVtGlobal", "emitPlainErrVtByName", "emitErrHasTag"],
  },
};

/* Doc comments that sat detached from their method (another member had
 * been inserted between them) move to the method they document. */
const DETACHED_DOCS = [
  // protoFenceGetPropHelper's doc (F1) leads emitDynGetProp's own.
  { in: "emitDynGetProp", startsWith: "/** F1 (increment 21 review): jsOp:getProp's", to: "protoFenceGetPropHelper" },
  // emitIsDomexInto's doc leads emitErrSlotWrite's.
  { in: "emitErrSlotWrite", startsWith: "/** Push i32: is the errT in local `slot`", to: "emitIsDomexInto" },
  // emitErrIntervalTest's doc leads isErrorRooted's.
  { in: "isErrorRooted", startsWith: "/** Consumes an interval position", to: "emitErrIntervalTest" },
  // emitKindIs's doc leads optionalUndefArmed's.
  { in: "optionalUndefArmed", startsWith: "/** `kind == K` on parameter 0. */", to: "emitKindIs" },
  // dynFnBox's doc leads declaredArity's.
  { in: "declaredArity", startsWith: "/** The per-signature box builder (C's sc_dfb_N)", to: "dynFnBox" },
];

/* Text that names a moved method's file: [file, exact text, replacement]. */
const W = "packages/compiler/src/backend/wasm";
const SET_CELL = "assembler/errors/set-cell.ts";
const PLAIN_ERROR = "assembler/errors/plain-error.ts";
const WALKER_KIT = "assembler/dyn/walker-kit.ts";
const PROP_IC = "assembler/dyn/prop-ic.ts";
const FN_BOUNDARY = "assembler/dyn/fn-boundary.ts";
const REPOINTS = [
  [
    `${W}/classes.ts`,
    "   * stamped with its own tag of %Error's vt (emitter.ts errVtGlobal). */",
    `   * stamped with its own tag of %Error's vt (${PLAIN_ERROR} errVtGlobal). */`,
  ],
  [
    `${W}/fetch.ts`,
    "   * local `nameLocal` (emitter.ts emitPlainErrVtByName, foreign tags). */",
    `   * local \`nameLocal\` (${PLAIN_ERROR} emitPlainErrVtByName, foreign tags). */`,
  ],
  [
    `${W}/fs-ladders.ts`,
    "  /** The general cell-error builder (emitter.ts's `emitSetCellError`,",
    `  /** The general cell-error builder (${SET_CELL}'s \`emitSetCellError\`,`,
  ],
  [
    `${W}/fs.ts`,
    " * PENDING EXCEPTION CELL via `deps.throwCoded` (emitter.ts's\n * `emitSetCellErrorCoded`,",
    ` * PENDING EXCEPTION CELL via \`deps.throwCoded\` (${SET_CELL}'s\n * \`emitSetCellErrorCoded\`,`,
  ],
  [
    `${W}/fs.ts`,
    "  /** emitter.ts's `emitSetCellErrorCoded` (CP1 delta (a)): builds a",
    `  /** ${SET_CELL}'s \`emitSetCellErrorCoded\` (CP1 delta (a)): builds a`,
  ],
  [
    `${W}/ic-call.ts`,
    " * the emitter builds per signature (emitter.ts dynFnBox) whose function",
    ` * the emitter builds per signature (${FN_BOUNDARY} dynFnBox) whose function`,
  ],
  [
    `${W}/ic-read.ts`,
    " * (emitter.ts emitDynGetProp keeps them on their helpers), `__proto__`, and",
    ` * (${PROP_IC} emitDynGetProp keeps them on their helpers), \`__proto__\`, and`,
  ],
  [
    `${W}/process.ts`,
    "   * (emitter.ts's `dynCheckHelper`, memoized by type",
    `   * (${WALKER_KIT}'s \`dynCheckHelper\`, memoized by type`,
  ],
  [
    `${W}/stream.ts`,
    "   * the construction half of emitter.ts's `emitSetCellError`, for errors",
    `   * the construction half of ${SET_CELL}'s \`emitSetCellError\`, for errors`,
  ],
  [
    `${W}/typedarrays.ts`,
    "   * fills the exception cell — emitter.ts's emitSetCellError, which does",
    `   * fills the exception cell — ${SET_CELL}'s emitSetCellError, which does`,
  ],
  [
    `${W}/uri.ts`,
    "  /** emitter.ts's emitSetCellError, the json.ts/url.ts precedent: the",
    `  /** ${SET_CELL}'s emitSetCellError, the json.ts/url.ts precedent: the`,
  ],
  [
    `${W}/dyn.ts`,
    " * file owns the representation and the primitives over it; emitter.ts's\n * `dynFromHelper` / `dynCheckHelper` / `dynMatchHelper` own the type",
    ` * file owns the representation and the primitives over it; ${WALKER_KIT}'s\n * \`dynFromHelper\` / \`dynCheckHelper\` / \`dynMatchHelper\` own the type`,
  ],
  [
    `${W}/dyn.ts`,
    "   * width-CAPTURE walkers (emitter.ts's dynCheck/dynMatch/dynFrom record",
    "   * width-CAPTURE walkers (assembler/dyn/'s dynCheck/dynMatch/dynFrom record",
  ],
  [
    "packages/compiler/test/wasm-nexttick.test.ts",
    "  // (emitter.ts's reportUncaughtHelper, %w.err.reportUncaught) — the",
    "  // (assembler/errors/uncaught.ts's reportUncaughtHelper, %w.err.reportUncaught) — the",
  ],
  [
    "docs/design/u8-dynamic-speed.md",
    "  `emitDynGetProp` (emitter.ts:42496) sends names",
    `  \`emitDynGetProp\` (${W}/${PROP_IC}) sends names`,
  ],
  [
    "docs/design/u8-dynamic-speed.md",
    "emitter.ts call arms and\n`emitDynFnThunkBody`, ic-stats.ts",
    `emitter.ts call arms and\n${FN_BOUNDARY} \`emitDynFnThunkBody\`, ic-stats.ts`,
  ],
  [
    "docs/design/dynamic-values.md",
    "  copying walker `dynFromHelper`, emitter.ts:16475), `dynCheck` (dyn → typed,\n  validating copy `dynCheckHelper`, emitter.ts:17795, nodes.ts:5264),",
    `  copying walker \`dynFromHelper\`, ${W}/${WALKER_KIT}), \`dynCheck\` (dyn → typed,\n  validating copy \`dynCheckHelper\`, ${WALKER_KIT}, nodes.ts:5264),`,
  ],
];

runMethodMoveUnit({ tag: "e8", parts: PARTS, detachedDocs: DETACHED_DOCS, repoints: REPOINTS });
