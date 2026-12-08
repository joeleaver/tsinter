/* Unit I1's parts of InspectBuilder (inspb/) and its comment repoints;
 * tools/split/i1-inspect.mjs runs them. */

const W = "packages/compiler/src/backend/wasm";

export const PARTS = {
  buffer: {
    header:
      "InspectBuilder part: the append buffer's entry points over\n" +
      " * inspect-buffer.ts (the fill length, the mark, the puts and the\n" +
      " * takes), `ctx.indentationLvl`'s global, and the flattening cast.",
    exportName: "inspBufferPart",
    methods: ["len", "indentGlobal", "pushMark", "ibPutc", "ibPuts", "ibPutRange", "ibSpaces", "ibTake", "ibTakeV", "flat"],
  },
  width: {
    header:
      "InspectBuilder part: the measures: getStringWidth's full-width and\n" +
      " * zero-width tables and the display width that grid grouping reads\n" +
      " * (SEMANTICS.md S028).",
    exportName: "inspWidthPart",
    methods: ["fullWidth", "zeroWidth", "width"],
  },
  quote: {
    header:
      "InspectBuilder part: the quoting ladder (Node's strEscape): the quote\n" +
      " * choice, the escapes of C0 controls and lone surrogates, and\n" +
      " * quoteInto, which appends into its caller's region.",
    exportName: "inspQuotePart",
    methods: ["contains", "hasDollarBrace", "pickQuote", "putHex", "putC0", "escapeInto", "quoteInto"],
  },
  leaves: {
    header:
      "InspectBuilder part: the two leaf renderings that need no layout:\n" +
      " * formatPrimitive's string arm (`insp.str`) and formatProperty's key\n" +
      " * arm (`insp.key`).",
    exportName: "inspLeavesPart",
    methods: ["str", "key"],
  },
  stack: {
    header:
      "InspectBuilder part: the frame stack's storage: the i32 and trace\n" +
      " * array types, the flat item stack and the frame table's globals,\n" +
      " * the current depth, and their growth.",
    exportName: "inspStackPart",
    methods: [
      "i32Arr", "i32ArrRef", "traceArr", "traceArrRef", "nullArrGlobal", "counterGlobal", "items", "nitems", "fbase",
      "fnum", "nframes", "curDepth", "growI32", "growItems",
    ],
  },
  frames: {
    header:
      "InspectBuilder part: a composite's frame: begin, entry and the\n" +
      " * `... N more items` trailer, the ARR items' deps, the Buffer hex\n" +
      " * form (bufferForm), and popping a frame and pushing its items.",
    exportName: "inspFramesPart",
    methods: [
      "begin", "entry", "arrItemsDeps", "moreItems", "hexDigit", "bufferForm", "popFrame", "pushTopBase", "pushItem",
    ],
  },
  group: {
    header:
      "InspectBuilder part: Node's groupArrayElements (group), the grid\n" +
      " * grouping of an array's entries, and the break-length test before it\n" +
      " * (belowBreak).",
    exportName: "inspGroupPart",
    methods: ["belowBreak", "group"],
  },
  end: {
    header:
      "InspectBuilder part: closing a frame: reduceToSingleString's one-line\n" +
      " * and multi-line forms (end, endV) and the base prefix before the\n" +
      " * braces.",
    exportName: "inspEndPart",
    methods: ["end", "endV", "emitBasePrefix"],
  },
  circular: {
    header:
      "InspectBuilder part: the `<ref *N>` / `[Circular *N]` protocol: the\n" +
      " * seen stack and the numbered table (eqref arrays and their growth),\n" +
      " * circCheck, seenPush, refWrap and circular, the assertion renderer's\n" +
      " * seen stack, showHidden's flag, and fnKind (a function's header\n" +
      " * name).",
    exportName: "inspCircularPart",
    methods: [
      "hidden", "eqArr", "eqArrRef", "eqArrGlobal", "seen", "circ", "nseen", "ncirc", "growEq", "circId", "fnKind",
      "circCheck", "seenPush", "cfSeenCheck", "cfSeenPop", "refWrap", "refWrapV", "circular",
    ],
  },
  errors: {
    header:
      "InspectBuilder part: the error leaf: the stackless `[Name: message]`\n" +
      " * rendering of a builtin error (error, errorImpl) and of an error held\n" +
      " * in a dynamic value (dynError).",
    exportName: "inspErrorsPart",
    methods: ["dynError", "error", "errorRaw", "errorImpl", "errRef"],
  },
  dyn: {
    header:
      "InspectBuilder part: the dyn walker's entry points (dyn, dynS,\n" +
      " * dynHidden), its per-kind arm helper, the reset that abandons a\n" +
      " * whole render, and the fence on hidden members. The walk itself is\n" +
      " * inspb/dyn-walk.ts.",
    exportName: "inspDynPart",
    methods: ["kindArm", "reset", "dyn", "dynS", "dynHidden", "hiddenFence"],
  },
  "dyn-walk": {
    header: "InspectBuilder part: the dyn walker itself (dynV, `%w.insp.dyn`'s body).",
    exportName: "inspDynWalkPart",
    methods: ["dynV"],
  },
  "assert-render": {
    header:
      "InspectBuilder part: assert's failure-message renderer around cfValue:\n" +
      " * its entry sort's array type, its entry point (cfInspect), and the\n" +
      " * diff's line split and line compare (splitLines, linesEq).",
    exportName: "inspAssertRenderPart",
    methods: ["cfEntryStrArr", "cfInspect", "splitLines", "linesEq"],
  },
  "cf-value": {
    header: "InspectBuilder part: assert's recursive failure-message printer (cfValue).",
    exportName: "inspCfValuePart",
    methods: ["cfValue"],
  },
  "myers-forward": {
    header: "InspectBuilder part: the assert diff's Myers forward pass (myersForward).",
    exportName: "inspMyersForwardPart",
    methods: ["myersForward"],
  },
  "myers-backtrack": {
    header: "InspectBuilder part: the assert diff's Myers backtrack (myersBacktrack).",
    exportName: "inspMyersBacktrackPart",
    methods: ["myersBacktrack"],
  },
  "diff-print": {
    header: "InspectBuilder part: the assert diff's printer (printMyersDiff).",
    exportName: "inspDiffPrintPart",
    methods: ["printMyersDiff"],
  },
};

export const REPOINTS = [
  // inspect.ts ends within the 700-line limit, so it leaves the list of
  // files still to be split (the guard fails lint until it does);
  // inspb/dyn-walk.ts and inspb/cf-value.ts take its place
  // (method-move-unit's oversize).
  ["eslint.config.mjs", '  "backend/wasm/inspect.ts",\n', ""],
  // Comments naming inspect.ts for a method or declaration that moved.
  [`${W}/childproc.ts`, "   * options (inspect.ts's formatPrimitive string arm). */", "   * options (inspb/leaves.ts's formatPrimitive string arm). */"],
  [`${W}/emitter.ts`, "   * to call from anywhere, exactly like inspect.ts's own growEq/\n", "   * to call from anywhere, exactly like inspb/circular.ts's own growEq/\n"],
  [`${W}/emitter.ts`, "   * two parallel growable eqref arrays below (modeled on inspect.ts's\n", "   * two parallel growable eqref arrays below (modeled on inspb/circular.ts's\n"],
  [`${W}/assembler/assert/lib-call.ts`, "      // Modeled on inspect.ts's circCheck/seenPush eqref-stack\n", "      // Modeled on inspb/circular.ts's circCheck/seenPush eqref-stack\n"],
  [`${W}/assembler/assert/lib-call.ts`, "      // needed at the call site (the SAME fact inspect.ts's own\n", "      // needed at the call site (the SAME fact inspb/circular.ts's own\n"],
  [`${W}/inspect-arr-items.ts`, "Moved out of inspect.ts's `%w.insp.dyn` ARR arm", "Moved out of inspb/dyn-walk.ts's `%w.insp.dyn` ARR arm"],
  [`${W}/assembler/assert/deep-equal-memo.ts`, "   * `keep` — the exact shape of inspect.ts's growEq. */", "   * `keep` — the exact shape of inspb/circular.ts's growEq. */"],
  [`${W}/assembler/errors/inspect-heads.ts`, "   * before `: message` (inspect.ts error()): its `name` slot, which is\n", "   * before `: message` (inspb/errors.ts error()): its `name` slot, which is\n"],
  [`${W}/assembler/expr/libcall/island-inspect.ts`, "          // formatPrimitive's string arm (inspect.ts): the quoting ladder,\n", "          // formatPrimitive's string arm (inspb/leaves.ts): the quoting ladder,\n"],
  [`${W}/assembler/expr/libcall/island-inspect.ts`, "          // helper the dyn walker's BYTES/isBuffer arm calls (inspect.ts).\n", "          // helper the dyn walker's BYTES/isBuffer arm calls (inspb/frames.ts).\n"],
  [`${W}/assembler/expr/libcall/island-inspect.ts`, "          // The dyn walker (inspect.ts): the one runtime type whose shape\n", "          // The dyn walker (inspb/dyn-walk.ts): the one runtime type whose shape\n"],
  [`${W}/assembler/expr/libcall/island-inspect.ts`, "          // The LAYOUT engine (inspect.ts): the frame stack that\n", "          // The LAYOUT engine (inspb/): the frame stack that\n"],
  ["packages/compiler/test/wasm-bytes-flag.test.ts", " * and toStr, `json.ts`'s putDyn, `inspect.ts`'s dyn walker — is UNREACHABLE\n", " * and toStr, `json.ts`'s putDyn, `inspb/dyn-walk.ts`'s dyn walker — is UNREACHABLE\n"],
  ["packages/compiler/test/wasm-assert-dyn.test.ts", " * MAX_DYN_DEPTH (inspect.ts's own comment on it has the full account,\n", " * MAX_DYN_DEPTH (inspb/consts.ts's own comment on it has the full account,\n"],
  ["packages/compiler/test/wasm-bytes-validate.test.ts", "  // json.ts's stringifyDyn (putDyn's entry point) and inspect.ts's dyn\n", "  // json.ts's stringifyDyn (putDyn's entry point) and inspb/dyn-walk.ts's dyn\n"],
  ["packages/compiler/test/wasm-emitter.test.ts", "  // the SAME `bufferForm()` (inspect.ts), so a divergence here would mean\n", "  // the SAME `bufferForm()` (inspb/frames.ts), so a divergence here would mean\n"],
  ["tests/harness/wasm-differential.test.ts", "  // `bufferForm` helper (inspect.ts) the dyn walker's Buffer arm already\n", "  // `bufferForm` helper (inspb/frames.ts) the dyn walker's Buffer arm already\n"],
  ["SEMANTICS.md", "`json.ts`'s `putDyn` (`JSON.stringify`), and `inspect.ts`'s `dyn` walker", "`json.ts`'s `putDyn` (`JSON.stringify`), and `inspb/dyn-walk.ts`'s `dyn` walker"],
  ["SEMANTICS.md", "stringifyDyn, and inspect.ts's dyn walker, each checked both ways);", "stringifyDyn, and inspb/dyn-walk.ts's dyn walker, each checked both ways);"],
  ["SEMANTICS.md", "`inspect.ts`, increment 23 P2a) elides a composite past 1000 levels of", "`inspb/cf-value.ts`, increment 23 P2a) elides a composite past 1000 levels of"],
  ["SEMANTICS.md", "(`ASSERT_RENDER_DEPTH_OPTION`, `inspect.ts`", "(`ASSERT_RENDER_DEPTH_OPTION`, `inspb/consts.ts`"],
  ["SEMANTICS.md", "This tier's renderer (`cfValue`, `inspect.ts`)", "This tier's renderer (`cfValue`, `inspb/cf-value.ts`)"],
  // The list of split classes.
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * (objmodel.ts, parts under om/) and StreamBuilder (stream.ts, parts\n * under streamb/). */",
    " * (objmodel.ts, parts under om/), StreamBuilder (stream.ts, parts\n * under streamb/) and InspectBuilder (inspect.ts, parts under inspb/). */",
  ],
  [
    "AGENTS.md",
    "`ObjModel` (`backend/wasm/objmodel.ts`, parts under `backend/wasm/om/`) and\n`StreamBuilder` (`backend/wasm/stream.ts`, parts under `backend/wasm/streamb/`)\nare split the same way.\n",
    "`ObjModel` (`backend/wasm/objmodel.ts`, parts under `backend/wasm/om/`),\n`StreamBuilder` (`backend/wasm/stream.ts`, parts under `backend/wasm/streamb/`) and\n`InspectBuilder` (`backend/wasm/inspect.ts`, parts under `backend/wasm/inspb/`)\nare split the same way.\n",
  ],
];
