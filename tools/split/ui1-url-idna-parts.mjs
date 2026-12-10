/* Unit UI1's modules of url-idna.ts's top-level declarations
 * (idnab/layout.ts, idnab/table-specs.ts), IdnaBuilder's parts (idnab/,
 * one per ada idna source file it transcribes) and its bookkeeping
 * repoints; tools/split/ui1-url-idna.mjs runs them. */
export const DECLS = {
  layout: {
    header:
      "validity.cpp's direction ordinals, normalization.cpp's Hangul\n" +
      " * syllable constants, and the field indices of a code-point buffer.",
    names: [
      "D_BN", "D_CS", "D_ES", "D_ON", "D_EN", "D_L", "D_R", "D_NSM", "D_AL", "D_AN", "D_ET",
      "SBASE", "TBASE", "VBASE", "LBASE", "LCOUNT", "VCOUNT", "TCOUNT", "NCOUNT", "SCOUNT",
      "CB_A", "CB_N",
    ],
  },
  "table-specs": {
    header: "Which of url-tables.ts's tables IdnaBuilder unpacks, and how each is packed.",
    names: ["Pack", "TABLES"],
  },
};

export const PARTS = {
  tables: {
    header:
      "IdnaBuilder part: the tables' globals, unpacking every table into\n" +
      " * its GC array, and reading one entry.",
    exportName: "idnaTablesPart",
    methods: ["tableGlobal", "initFn", "tget"],
  },
  cpbuf: {
    header:
      "IdnaBuilder part: code-point buffers: a new one, push, read, write,\n" +
      " * length, slice, equality, the all-ASCII test and the conversion to\n" +
      " * bytes.",
    exportName: "idnaCpbufPart",
    methods: ["cbNew", "cbPushFn", "cpush", "cat", "cset", "clen", "cbSliceFn", "cbEqFn", "cbAsciiFn", "cbToBytesFn"],
  },
  transcoding: {
    header: "IdnaBuilder part: ada's unicode_transcoding.cpp (utf8_to_utf32).",
    exportName: "idnaTranscodingPart",
    methods: ["utf8ToUtf32Fn"],
  },
  mapping: {
    header: "IdnaBuilder part: ada's mapping.cpp (find_range and map).",
    exportName: "idnaMappingPart",
    methods: ["findRangeFn", "mapFn"],
  },
  normalization: {
    header:
      "IdnaBuilder part: ada's normalization.cpp (a code point's ccc, NFC's\n" +
      " * decompose and sort, and compose), with the unsigned i32 / and %.",
    exportName: "idnaNormalizationPart",
    methods: ["cccFn", "normalizeFn", "div", "rem", "composeFn"],
  },
  punycode: {
    header: "IdnaBuilder part: ada's punycode.cpp (adapt, decode and encode).",
    exportName: "idnaPunycodePart",
    methods: ["adaptFn", "punyDecodeFn", "punyEncodeFn"],
  },
  validity: {
    header:
      "IdnaBuilder part: ada's validity.cpp (a code point's bidi direction,\n" +
      " * the combining-mark test and is_label_valid).",
    exportName: "idnaValidityPart",
    methods: ["directionFn", "inList", "combiningFn", "labelValidFn"],
  },
  "to-ascii": {
    header:
      "IdnaBuilder part: ada's to_ascii.cpp (an \"xn--\" label's checks,\n" +
      " * ada::idna::to_ascii and the \"xn--\" prefix tests).",
    exportName: "idnaToAsciiPart",
    methods: ["xnLabelOkFn", "toAsciiFn", "startsXnFn", "cbStartsXnFn"],
  },
};

export const TEST_FILE = "packages/compiler/test/wasm-install-part-idna.test.ts";

// The new test file's text before the parts are listed (the run then adds
// the IdnaBuilder import and its describe block).
export const TEST_FILE_HEAD =
  "/* The parts of the split URL domain-to-ASCII builder, as its file\n" +
  " * installs them, and a real instance, whose fields must not hide them:\n" +
  " * IdnaBuilder (url-idna.ts, parts under idnab/). installPart itself:\n" +
  " * wasm-install-part.test.ts. */\n" +
  'import { describe, expect, test } from "vitest";\n' +
  'import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";\n' +
  'import { ModuleBuilder } from "../src/backend/wasm/module.js";\n';

export const REPOINTS = [
  // url-idna.ts ends within the 700-line limit, so it leaves the list of
  // files still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/url-idna.ts",\n', ""],
  // Where each split class's parts are checked.
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * wasm-install-part-llhttp.test.ts (the llhttp parser's builder) and\n * wasm-install-part-collation.test.ts (the localeCompare builder). */",
    " * wasm-install-part-llhttp.test.ts (the llhttp parser's builder),\n * wasm-install-part-collation.test.ts (the localeCompare builder) and\n * wasm-install-part-idna.test.ts (the URL domain-to-ASCII builder). */",
  ],
  // The list of split classes.
  [
    "AGENTS.md",
    "`LlhttpBuilder` (`backend/wasm/http-llhttp.ts`, parts under `backend/wasm/llhttpb/`) and\n`CollationBuilder` (`backend/wasm/collation.ts`, parts under `backend/wasm/collationb/`)\nare split the same way.\n",
    "`LlhttpBuilder` (`backend/wasm/http-llhttp.ts`, parts under `backend/wasm/llhttpb/`),\n`CollationBuilder` (`backend/wasm/collation.ts`, parts under `backend/wasm/collationb/`) and\n`IdnaBuilder` (`backend/wasm/url-idna.ts`, parts under `backend/wasm/idnab/`)\nare split the same way.\n",
  ],
  // The tables' header names who interns them: the table methods are in
  // idnab/tables.ts now. url-tables.ts is generated, so its generator's
  // template says the same, and the two stay equal.
  [
    "packages/compiler/src/backend/wasm/url-tables.ts",
    " * so this file stays small; url-whatwg.ts and url-idna.ts intern each one\n",
    " * so this file stays small; url-whatwg.ts and idnab/tables.ts intern each one\n",
  ],
  [
    "packages/compiler/test/gen-url-tables.mjs",
    " * so this file stays small; url-whatwg.ts and url-idna.ts intern each one\n",
    " * so this file stays small; url-whatwg.ts and idnab/tables.ts intern each one\n",
  ],
  // url-idna.ts's header says where its methods went.
  [
    "packages/compiler/src/backend/wasm/url-idna.ts",
    " * non-NSM character — Node runs exactly this code. */\n",
    " * non-NSM character — Node runs exactly this code.\n *\n * The methods live in parts under idnab/, one per ada source file plus the\n * tables and the code-point buffers (assembler/install-part.ts). */\n",
  ],
];
