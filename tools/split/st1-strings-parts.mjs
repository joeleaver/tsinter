/* Unit ST1's modules of strings.ts's top-level declarations
 * (stringsb/flat.ts, stringsb/deps.ts), StrBuilder's parts (stringsb/)
 * and its bookkeeping repoints; tools/split/st1-strings.mjs runs them. */
export const DECLS = {
  flat: {
    header:
      "The one sanctioned crossing from a string value to the flat `$chars`\n" +
      " * array (strings units S1-S3): the module's flatten crossing, set by\n" +
      " * the Assembler, and emitFlat, emitFlatInline, emitIfFlat and\n" +
      " * emitFlatCast, which every reader of code units goes through.",
    names: ["FlatCrossing", "crossing", "setFlatCrossing", "crossingFor", "emitFlat", "emitFlatInline", "emitIfFlat", "emitFlatCast"],
  },
  deps: {
    header: "What strings.ts's StrBuilder needs from the module it builds into:\n * StrDeps.",
    names: ["StrDeps"],
  },
};

export const PARTS = {
  support: {
    header:
      "StrBuilder part: the build-once memo of the `%w.str.*` helpers, the\n" +
      " * module's string type, and the shared pieces several helpers build\n" +
      " * with: ToIntegerOrInfinity of an f64 argument, a span copy into a\n" +
      " * fresh array or a split piece, and the whitespace test.",
    exportName: "strSupportPart",
    methods: ["strRef", "cached", "emitToIntInf", "emitCopySpan", "emitPiece", "isWs"],
  },
  units: {
    header:
      "StrBuilder part: reading code units and code points: the shared\n" +
      " * one-unit string table (%w.str.unit), charCodeAt, charAt, and the\n" +
      " * string iterator: one step (cpAt) and the whole run (chars).",
    exportName: "strUnitsPart",
    methods: ["unit", "charCodeAt", "charAt", "cpAt", "chars"],
  },
  search: {
    header: "StrBuilder part: substring search: the match test at an index,\n * indexOf, endsWith and lastIndexOf.",
    exportName: "strSearchPart",
    methods: ["matchAt", "indexOf", "endsWith", "lastIndexOf"],
  },
  slice: {
    header: "StrBuilder part: cutting a string into pieces: slice and substring\n * with their index clamps, and split.",
    exportName: "strSlicePart",
    methods: ["emitSliceBoundary", "slice", "emitAbsBoundary", "substring", "split"],
  },
  resize: {
    header: "StrBuilder part: the results built to a new length: repeat, trim\n * (both ends, start, end) and padStart/padEnd.",
    exportName: "strResizePart",
    methods: ["repeat", "trim", "pad"],
  },
  "well-formed": {
    header: "StrBuilder part: isWellFormed and toWellFormed, real scans for lone\n * surrogates over the faithful UTF-16 storage.",
    exportName: "strWellFormedPart",
    methods: ["isWellFormed", "toWellFormed"],
  },
  "from-code": {
    header:
      "StrBuilder part: strings built from codes and pieces:\n" +
      " * ToUint16 of an f64 code, String.fromCharCode (packed f64 codes and a\n" +
      " * byte view's elements) and String.raw.",
    exportName: "strFromCodePart",
    methods: ["emitToUint16", "fromCharCode", "fromCharCodeBytes", "raw"],
  },
};

export const TEST_FILE = "packages/compiler/test/wasm-install-part-strings.test.ts";

// The new test file's text before the parts are listed (the run then adds
// the StrBuilder import and its describe block).
export const TEST_FILE_HEAD =
  "/* The parts of the split string-method builder, as its file installs\n" +
  " * them, and a real instance, whose fields must not hide them: StrBuilder\n" +
  " * (strings.ts, parts under stringsb/). installPart itself:\n" +
  " * wasm-install-part.test.ts. */\n" +
  'import { describe, expect, test } from "vitest";\n' +
  'import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";\n';

export const REPOINTS = [
  // strings.ts ends within the 700-line limit, so it leaves the list of
  // files still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/strings.ts",\n', ""],
  // Where each split class's parts are checked.
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * wasm-install-part-tls.test.ts (the node:tls builder) and\n * wasm-install-part-csubset.test.ts (the C-subset function compiler). */",
    " * wasm-install-part-tls.test.ts (the node:tls builder),\n * wasm-install-part-csubset.test.ts (the C-subset function compiler) and\n * wasm-install-part-strings.test.ts (the string-method builder). */",
  ],
  // The list of split classes.
  [
    "AGENTS.md",
    "`TlsBuilder` (`backend/wasm/tls.ts`, parts under `backend/wasm/tlsb/`) and\n`FnGen` (`backend/wasm/csubset.ts`, parts under `backend/wasm/csubsetb/`)\nare split the same way.\n",
    "`TlsBuilder` (`backend/wasm/tls.ts`, parts under `backend/wasm/tlsb/`),\n`FnGen` (`backend/wasm/csubset.ts`, parts under `backend/wasm/csubsetb/`) and\n`StrBuilder` (`backend/wasm/strings.ts`, parts under `backend/wasm/stringsb/`)\nare split the same way.\n",
  ],
];
