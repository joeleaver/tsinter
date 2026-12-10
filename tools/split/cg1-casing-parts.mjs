/* Unit CG1's parts of casing.ts's CasingBuilder (casingb/) and its
 * bookkeeping repoints; tools/split/cg1-casing.mjs runs them. */
export const PARTS = {
  predicates: {
    header:
      "CasingBuilder part: the two predicates, lre_is_cased and\n" +
      " * lre_is_case_ignorable, and the compressed-bitmap decoder they read\n" +
      " * (get_le24, get_index_pos, lre_is_in_table; libunicode.c:264-370).",
    exportName: "casingPredicatesPart",
    methods: ["getLe24", "getIndexPos", "isInTable", "isCased", "isCaseIgnorable"],
  },
  "code-point": {
    header:
      "CasingBuilder part: one code point's case conversion: the\n" +
      " * case_conv_table1 bisection, lre_case_conv_entry's run-type dispatch\n" +
      " * and the per-code-point entry point (libunicode.c:52-188).",
    exportName: "casingCodePointPart",
    methods: ["findCaseRange", "caseConvEntry", "caseConvCp"],
  },
  string: {
    header:
      "CasingBuilder part: a whole string's case conversion: the\n" +
      " * surrogate-pair-aware UTF-16 walk in both directions, Final_Sigma,\n" +
      " * the shared worker, and toLowerCase/toUpperCase.",
    exportName: "casingStringPart",
    methods: ["decodeFwd", "decodeBack", "finalSigma", "caseConvWorker", "toLowerCase", "toUpperCase"],
  },
};

export const TEST_FILE = "packages/compiler/test/wasm-install-part-casing.test.ts";

// The new test file's text before the parts are listed (the run then adds
// the CasingBuilder import and its describe block).
export const TEST_FILE_HEAD =
  "/* The parts of the split case-conversion builder, as its file installs\n" +
  " * them, and a real instance, whose fields must not hide them:\n" +
  " * CasingBuilder (casing.ts, parts under casingb/). installPart itself:\n" +
  " * wasm-install-part.test.ts. */\n" +
  'import { describe, expect, test } from "vitest";\n' +
  'import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";\n' +
  'import { ModuleBuilder } from "../src/backend/wasm/module.js";\n';

export const REPOINTS = [
  // casing.ts ends within the 700-line limit, so it leaves the list of
  // files still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/casing.ts",\n', ""],
  // Where each split class's parts are checked.
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * wasm-install-part-process.test.ts (the process builder) and\n * wasm-install-part-uri.test.ts (the URI-codec and base64 builder). */",
    " * wasm-install-part-process.test.ts (the process builder),\n * wasm-install-part-uri.test.ts (the URI-codec and base64 builder) and\n * wasm-install-part-casing.test.ts (the case-conversion builder). */",
  ],
  // The list of split classes.
  [
    "AGENTS.md",
    "`ProcessBuilder` (`backend/wasm/process.ts`, parts under `backend/wasm/processb/`) and\n`UriBuilder` (`backend/wasm/uri.ts`, parts under `backend/wasm/urib/`)\nare split the same way.\n",
    "`ProcessBuilder` (`backend/wasm/process.ts`, parts under `backend/wasm/processb/`),\n`UriBuilder` (`backend/wasm/uri.ts`, parts under `backend/wasm/urib/`) and\n`CasingBuilder` (`backend/wasm/casing.ts`, parts under `backend/wasm/casingb/`)\nare split the same way.\n",
  ],
];
