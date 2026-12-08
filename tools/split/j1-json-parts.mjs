/* Unit J1's parts of JsonBuilder (jsonb/) and its comment repoints;
 * tools/split/j1-json.mjs runs them. */

const W = "packages/compiler/src/backend/wasm";

export const PARTS = {
  cursor: {
    header:
      "JsonBuilder part: the parser's state (the source, position and depth\n" +
      " * globals), the number parser's entry into it, the cursor reads\n" +
      " * (length, the unit at a position, the current unit, bump, more\n" +
      " * input?) and the build cache (cached).",
    exportName: "jbCursorPart",
    methods: ["src", "pos", "depth", "setSrcForNumberParse", "pushLen", "pushAt", "pushCur", "pushCurOr0", "bump", "pushHasMore", "cached"],
  },
  errors: {
    header:
      "JsonBuilder part: JSON.parse's errors in V8's texts: line and column,\n" +
      " * the throws at a position and at the end, the quoted snippet, the\n" +
      " * unexpected-token message, and the small emit helpers they share\n" +
      " * (the slice copy, the pending-exception return, the dummy value).",
    exportName: "jbErrorsPart",
    methods: [
      "lineCol", "throwAt", "throwEnd", "snippet", "throwToken", "pushWholeInputIs", "pushAtOr0", "emitSlice",
      "emitThrowAtLit", "emitPending", "emitDummy",
    ],
  },
  string: {
    header:
      "JsonBuilder part: the grammar's whitespace skip and string literals:\n" +
      " * `\\uXXXX` (hex4), the string itself (jstring), and the growing\n" +
      " * output it appends to.",
    exportName: "jbStringPart",
    methods: ["ws", "hex4", "jstring", "emitAppend", "emitPendingStr"],
  },
  number: {
    header:
      "JsonBuilder part: number literals: the digit tests, the exact powers\n" +
      " * of ten of Clinger's fast path (pow10) and the number itself\n" +
      " * (jnumber), which hands long digit strings to the Simple Decimal\n" +
      " * Conversion (sdc-*.ts).",
    exportName: "jbNumberPart",
    methods: ["pushIsDigit", "pushCurIsDigit", "pow10", "jnumber"],
  },
  value: {
    header:
      "JsonBuilder part: the keywords, a value, an array and an object, and\n" +
      " * the parse entry (parse) that runs them over a source and releases it.",
    exportName: "jbValuePart",
    methods: ["emitKeyword", "jvalue", "jarray", "jobject", "emitReleaseSrc", "parse"],
  },
  "sdc-shift": {
    header:
      "JsonBuilder part: the Simple Decimal Conversion's digit buffer and\n" +
      " * its scalars, digit writes, trimming, and the exact shifts by powers\n" +
      " * of two (sdcRShift, sdcLShift, sdcShift).",
    exportName: "jbSdcShiftPart",
    methods: ["sdcBuf", "i32Global", "pushDigit", "setDigit", "sdcTrim", "sdcRShift", "sdcLShift", "sdcShift"],
  },
  "sdc-round": {
    header:
      "JsonBuilder part: the Simple Decimal Conversion's rounding: the\n" +
      " * round-up decision, the rounded integer part, ASSIGN from a double\n" +
      " * (sdcAssignF64) and the carry-propagating round in the buffer.",
    exportName: "jbSdcRoundPart",
    methods: ["sdcRoundUp", "sdcRoundedInt", "sdcAssignF64", "sdcRoundInBuffer"],
  },
  sdc: {
    header:
      "JsonBuilder part: the Simple Decimal Conversion itself: reading a\n" +
      " * literal into the buffer (sdcInit), the shift table (powtab), the\n" +
      " * correctly-rounded double (sdc) and the raw digit read the\n" +
      " * formatters use (sdcDigitAt).",
    exportName: "jbSdcPart",
    methods: ["sdcInit", "powtab", "sdc", "sdcDigitAt"],
  },
  fixed: {
    header: "JsonBuilder part: Number.prototype.toFixed over the exact decimal\n * expansion (toFixed, and toFixed0 for no digits).",
    exportName: "jbFixedPart",
    methods: ["toFixed", "toFixed0"],
  },
  precision: {
    header: "JsonBuilder part: the dynamic path's Number.prototype.toPrecision\n * over the exact decimal expansion.",
    exportName: "jbPrecisionPart",
    methods: ["toPrecision"],
  },
  buffer: {
    header:
      "JsonBuilder part: JSON.stringify's output buffer: its globals, begin,\n" +
      " * growth, the unit, string, number and escaped-string writes, finish,\n" +
      " * and a compile-time string quoted at run time (quoteStr).",
    exportName: "jbBufferPart",
    methods: ["jbBuf", "jbLen", "jbBegin", "jbEnsure", "jbPutc", "jbPuts", "jbPutF64", "jbHex4", "jbPutStr", "jbFinish", "quoteStr"],
  },
  indent: {
    header: "JsonBuilder part: JSON.stringify's pretty-print re-indenter (indent).",
    exportName: "jbIndentPart",
    methods: ["jbNewline", "indent"],
  },
  circular: {
    header:
      "JsonBuilder part: circular-structure detection: the seen stack, the\n" +
      " * edges the walkers stamp, leave, V8's circular-structure message and\n" +
      " * the enter that checks the stack and the depth cap (jbEnter).",
    exportName: "jbCircularPart",
    methods: [
      "circHit", "seenEnt", "seenArr", "seen", "seenLen", "pushTop", "jbEdgeProp", "jbEdgeIdx", "jbLeave", "circEdge",
      "circCtor", "circMsg", "jbEnter",
    ],
  },
  "dyn-entry": {
    header:
      "JsonBuilder part: JSON.stringify over a dyn root, around its walk:\n" +
      " * putDyn's call channel (the toJSON key and skip globals), the walk's\n" +
      " * depth, an Error's hidden members, the buffer swap around a toJSON\n" +
      " * call, the kind test, and the entries stringifyDyn and util.format's\n" +
      " * `%j`.",
    exportName: "jbDynEntryPart",
    methods: [
      "jbToJsonKey", "jbSkipToJson", "jbDepth", "emitDepthEnter", "emitDepthLeave", "hideErrorMembers", "emitJbSwapOut",
      "emitJbSwapIn", "emitKindArm", "stringifyDyn", "formatJ",
    ],
  },
  "put-dyn": {
    header: "JsonBuilder part: putDyn, JSON.stringify's walk over a dyn value, and\n * its body (buildPutDyn).",
    exportName: "jbPutDynPart",
    methods: ["putDyn", "buildPutDyn"],
  },
};

export const REPOINTS = [
  // json.ts ends within the 700-line limit, so it leaves the list of
  // files still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/json.ts",\n', ""],
  // json.ts's own kept comments that point at moved code.
  [`${W}/json.ts`, " * toPrecision) REUSE the sdc exact-decimal buffer below for their own\n", " * toPrecision) REUSE the sdc exact-decimal buffer (jsonb/sdc-shift.ts) for their own\n"],
  [`${W}/json.ts`, " * save/restore (below, SAVEDBUF/SAVEDSEEN/...) is the precedent for what\n", " * save/restore (jsonb/put-dyn.ts, SAVEDBUF/SAVEDSEEN/...) is the precedent for what\n"],
  [`${W}/json.ts`, "   * digit-count and shift bounds are re-derived below rather than\n", "   * digit-count and shift bounds are re-derived in jsonb/sdc-bounds.ts rather than\n"],
  [`${W}/json.ts`, "   * `putDyn` (below) is DIFFERENT and reuses these SAME globals anyway:\n", "   * `putDyn` (jsonb/put-dyn.ts) is DIFFERENT and reuses these SAME globals anyway:\n"],
  // Comments elsewhere that name json.ts for a moved method or const.
  [`${W}/casing.ts`, "   * length (json.ts's jstring() over/under-allocate-then-trim idiom).\n", "   * length (jsonb/string.ts's jstring() over/under-allocate-then-trim idiom).\n"],
  [`${W}/err-own.ts`, " * JSON.stringify of an encoding walks its entries itself (json.ts\n * putDyn)", " * JSON.stringify of an encoding walks its entries itself (jsonb/put-dyn.ts\n * putDyn)"],
  [`${W}/err-own.ts`, "   * of an error, at the entry pair in vec local `P` (json.ts putDyn): the\n", "   * of an error, at the entry pair in vec local `P` (jsonb/put-dyn.ts putDyn): the\n"],
  [`${W}/dyn.ts`, "   * json.ts's `seen`/`seenLen` circular-check stack shape. */\n", "   * jsonb/circular.ts's `seen`/`seenLen` circular-check stack shape. */\n"],
  [`${W}/inspect.ts`, " * is json.ts's jb buffer plus one integer, and the integer is\n", " * is jsonb/buffer.ts's jb buffer plus one integer, and the integer is\n"],
  [`${W}/inspect.ts`, "/** The abstract `eq` heap type's s33 encoding (json.ts's EQ_HEAP). Every GC\n", "/** The abstract `eq` heap type's s33 encoding (jsonb/layout.ts's EQ_HEAP). Every GC\n"],
  [`${W}/inspect.ts`, "typedarrays.ts's own accessors and json.ts's putDyn", "typedarrays.ts's own accessors and jsonb/put-dyn.ts's putDyn"],
  [`${W}/inspect.ts`, "   * Identity is `ref.eq` over eqref, the same comparison json.ts's\n", "   * Identity is `ref.eq` over eqref, the same comparison jsonb/circular.ts's\n"],
  [`${W}/inspect.ts`, "   *     json.ts's `putDyn` made the same call for the same reason.\n", "   *     jsonb/put-dyn.ts's `putDyn` made the same call for the same reason.\n"],
  [`${W}/inspect.ts`, "  /** `if (kind is one of ks) { body }` — json.ts's `emitKindArm`, repeated\n", "  /** `if (kind is one of ks) { body }` — jsonb/dyn-entry.ts's `emitKindArm`, repeated\n"],
  [`${W}/assembler/coerce/decimal-scan.ts`, "      // `sdc` (json.ts's correctly-rounded Simple-Decimal-Conversion\n", "      // `sdc` (jsonb/sdc.ts's correctly-rounded Simple-Decimal-Conversion\n"],
  [`${W}/assembler/errors/exceptions.ts`, "   * rather than propagate need it (json.ts's `%j`, which turns the\n", "   * rather than propagate need it (jsonb/dyn-entry.ts's `%j`, which turns the\n"],
  [`${W}/assembler/module/run.ts`, "    // skips an Error's non-enumerable name/message (json.ts\n    // hideErrorMembers)", "    // skips an Error's non-enumerable name/message (jsonb/dyn-entry.ts\n    // hideErrorMembers)"],
  [`${W}/assembler/json/write.ts`, "          //    json.ts's putDyn OBJ-arm applies the identical rule to its\n", "          //    jsonb/put-dyn.ts's putDyn OBJ-arm applies the identical rule to its\n"],
  [`${W}/assembler/json/write.ts`, "          //    cycle detection already exists as json.ts's putDyn, so the\n", "          //    cycle detection already exists as jsonb/put-dyn.ts's putDyn, so the\n"],
  [`${W}/assembler/json/write.ts`, "            // json.ts's OBJ-arm pattern for its own members.\n", "            // jsonb/put-dyn.ts's OBJ-arm pattern for its own members.\n"],
  [`${W}/assembler/expr/libcall/math-string.ts`, "        // §7.5) — toFixed/toFixed0 REUSE json.ts's exact sdc expansion\n", "        // §7.5) — toFixed/toFixed0 REUSE jsonb/'s exact sdc expansion\n"],
  [`${W}/assembler/expr/jsop/call-method.ts`, "              // `JSON.stringify` already lowers to (json.ts's own doc);\n", "              // `JSON.stringify` already lowers to (jsonb/dyn-entry.ts's own doc);\n"],
  [`${W}/dynb/iter-protocol.ts`, "      // two tests NEST (json.ts's pushCurOr0, same trap avoided).\n", "      // two tests NEST (jsonb/cursor.ts's pushCurOr0, same trap avoided).\n"],
  [`${W}/dynb/deps.ts`, "   * string: json.ts's own escaper (`jbPutStr`), injected rather than\n", "   * string: jsonb/buffer.ts's own escaper (`jbPutStr`), injected rather than\n"],
  [`${W}/dynb/deps.ts`, "  /** %w.toPrecision(x, p) — json.ts's own formatter (INC-25 P4, CP1 §7,\n", "  /** %w.toPrecision(x, p) — jsonb/precision.ts's own formatter (INC-25 P4, CP1 §7,\n"],
  [`${W}/dynb/deps.ts`, "  /** %w.toFixed(x, f) — json.ts's own formatter, THE SAME ONE the\n", "  /** %w.toFixed(x, f) — jsonb/fixed.ts's own formatter, THE SAME ONE the\n"],
  [`${W}/dynb/typed-url.ts`, "   * i32 index-bound comparisons every caller here needs. Public: json.ts's\n", "   * i32 index-bound comparisons every caller here needs. Public: jsonb/put-dyn.ts's\n"],
  [`${W}/dynb/receiver-consts.ts`, "   * stack of dyn values over the SAME buffer shape json.ts's `seen`\n", "   * stack of dyn values over the SAME buffer shape jsonb/circular.ts's `seen`\n"],
  [`${W}/dynb/receiver-consts.ts`, "   * growing the backing buffer by doubling from 8 on overflow (json.ts's\n", "   * growing the backing buffer by doubling from 8 on overflow (jsonb/circular.ts's\n"],
  [`${W}/streamb/deps.ts`, "   * exception cell (json.ts's own contract — the caller must check\n", "   * exception cell (jsonb/value.ts's own contract — the caller must check\n"],
  [`${W}/assembler/consts/layout.ts`, "/** The abstract `eq` heap type's s33 encoding (events.ts/dyn.ts/json.ts's\n", "/** The abstract `eq` heap type's s33 encoding (events.ts/dyn.ts/jsonb/layout.ts's\n"],
  [`${W}/typed/errors.ts`, "   * and `return_()`s immediately after, the json.ts throwEnd() pattern. */\n", "   * and `return_()`s immediately after, the jsonb/errors.ts throwEnd() pattern. */\n"],
  ["packages/compiler/test/wasm-emitter.test.ts", "/* ── JSON.parse's decimal->binary direction (json.ts) ──────────────────────\n", "/* ── JSON.parse's decimal->binary direction (jsonb/) ───────────────────────\n"],
  ["packages/compiler/test/wasm-emitter.test.ts", "  // three keys of an error-encoded object (json.ts hideErrorMembers), so\n", "  // three keys of an error-encoded object (jsonb/dyn-entry.ts hideErrorMembers), so\n"],
  ["packages/compiler/test/wasm-emitter.test.ts", "  // operand VALUES in json.ts/emitter.ts/strings.ts/typedarrays.ts, and\n", "  // operand VALUES in jsonb/buffer.ts/emitter.ts/strings.ts/typedarrays.ts, and\n"],
  ["packages/compiler/test/wasm-bytes-validate.test.ts", " * dyn.ts functions, one json.ts function, and one inspect.ts function —\n", " * dyn.ts functions, one jsonb/put-dyn.ts function, and one inspect.ts function —\n"],
  ["packages/compiler/test/wasm-bytes-validate.test.ts", "  // json.ts's stringifyDyn (putDyn's entry point) and inspect.ts's dyn\n", "  // jsonb/dyn-entry.ts's stringifyDyn (putDyn's entry point) and inspect.ts's dyn\n"],
  ["packages/compiler/test/wasm-bytes-flag.test.ts", " * and toStr, `json.ts`'s putDyn, `inspect.ts`'s dyn walker — is UNREACHABLE\n", " * and toStr, `jsonb/put-dyn.ts`'s putDyn, `inspect.ts`'s dyn walker — is UNREACHABLE\n"],
  ["tests/harness/wasm-differential.test.ts", "  // (`jsonWrite:dyn`) — routed through json.ts's putDyn instead (already\n", "  // (`jsonWrite:dyn`) — routed through jsonb/put-dyn.ts's putDyn instead (already\n"],
  ["tests/harness/wasm-differential.test.ts", "  // to json.ts's own quoteStr() — a thin jbBegin/jbPutStr/jbFinish\n", "  // to jsonb/buffer.ts's own quoteStr() — a thin jbBegin/jbPutStr/jbFinish\n"],
  ["packages/compiler/test/wasm-format.test.ts", " * (static AND dyn) now goes through the ONE shared json.ts helper.\n", " * (static AND dyn) now goes through the ONE shared jsonb/fixed.ts helper.\n"],
  ["tests/harness/wasm-differential.test.ts", "  // parser over the UTF-16 string (json.ts). The GRAMMAR is scr_json.c's;\n", "  // parser over the UTF-16 string (json.ts, jsonb/). The GRAMMAR is scr_json.c's;\n"],
  ["SEMANTICS.md", "(json.ts) never calls it; nothing else in the tree constructs a `$dyn`\n", "(json.ts's JsonBuilder, jsonb/) never calls it; nothing else in the tree constructs a `$dyn`\n"],
  ["SEMANTICS.md", "`json.ts`'s `putDyn` (`JSON.stringify`), and `inspect.ts`'s `dyn` walker\n", "`jsonb/put-dyn.ts`'s `putDyn` (`JSON.stringify`), and `inspect.ts`'s `dyn` walker\n"],
  ["SEMANTICS.md", "builder-level flag-true assertions (kindName, toStr, json.ts's\nstringifyDyn,", "builder-level flag-true assertions (kindName, toStr, jsonb/dyn-entry.ts's\nstringifyDyn,"],
  ["docs/design/u8-dynamic-speed.md", "- *JSON.parse:* `jobject` (json.ts:1496) runs", "- *JSON.parse:* `jobject` (jsonb/value.ts:217) runs"],
  ["docs/design/u8-dynamic-speed.md", "read through `objWalk` (json.ts:5425)", "read through `objWalk` (jsonb/put-dyn.ts:393)"],
  ["docs/design/dynamic-array-holes.md", "(dyn.ts 15551, 11747; json.ts 5184)", "(dyn.ts 15551, 11747; jsonb/put-dyn.ts 142)"],
  ["docs/design/wasm-library-mode.md", "| `json.ts` | 45 |", "| `json.ts` and `jsonb/` | 45 |"],
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * (objmodel.ts, parts under om/) and StreamBuilder (stream.ts, parts\n * under streamb/). */",
    " * (objmodel.ts, parts under om/), StreamBuilder (stream.ts, parts\n * under streamb/) and JsonBuilder (json.ts, parts under jsonb/). */",
  ],
  [
    "AGENTS.md",
    "`ObjModel` (`backend/wasm/objmodel.ts`, parts under `backend/wasm/om/`) and\n`StreamBuilder` (`backend/wasm/stream.ts`, parts under `backend/wasm/streamb/`)\nare split the same way.\n",
    "`ObjModel` (`backend/wasm/objmodel.ts`, parts under `backend/wasm/om/`),\n`StreamBuilder` (`backend/wasm/stream.ts`, parts under `backend/wasm/streamb/`) and\n" +
      "`JsonBuilder` (`backend/wasm/json.ts`, parts under `backend/wasm/jsonb/`)\nare split the same way.\n",
  ],
];
