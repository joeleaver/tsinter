/* Unit CO1's module of collation.ts's top-level constants
 * (collationb/layout.ts), CollationBuilder's parts (collationb/) and its
 * bookkeeping repoints; tools/split/co1-collation.mjs runs them. */
export const DECLS = {
  layout: {
    header:
      "The trie's slot count, where Han and the implicit weights sit among\n" +
      " * the runtime primaries, and the common (secondary, tertiary) pair.",
    names: ["TRIE_SLOTS", "HAN_BASE", "MID_BASE", "IMPLICIT_BASE", "HIGH_BASE", "COMMON_ST"],
  },
};

export const PARTS = {
  unpack: {
    header:
      "CollationBuilder part: the one-time unpack of the passive data\n" +
      " * segment into the GC arrays: the varint readers, an ENTRY, and the\n" +
      " * writes into the two tries.",
    exportName: "collUnpackPart",
    methods: ["unzig", "readU", "readS", "readEntry", "setCe", "orNfd", "init"],
  },
  elements: {
    header:
      "CollationBuilder part: a code point's lookups (its ENTRY and its\n" +
      " * decomposition) and appending collation elements to a buffer.",
    exportName: "collElementsPart",
    methods: ["ceOf", "nfdOf", "push", "prim", "pushPacked", "pushEntry", "ctrTrailing"],
  },
  quirks: {
    header:
      "CollationBuilder part: ICU's supplementary-mark quirk (SEMANTICS.md\n" +
      " * S120): marking the runs it re-reads, a code point's lead ccc, and\n" +
      " * applying the quirk.",
    exportName: "collQuirksPart",
    methods: ["markQuirks", "leadCcc", "applyQuirk"],
  },
  compare: {
    header:
      "CollationBuilder part: a string's collation elements, one level of\n" +
      " * the comparison, the ASCII fast path, and %w.coll.compare.",
    exportName: "collComparePart",
    methods: ["ces", "level", "asciiCompare", "compare"],
  },
};

export const TEST_FILE = "packages/compiler/test/wasm-install-part-collation.test.ts";

// The new test file's text before the parts are listed (the run then adds
// the CollationBuilder import and its describe block).
export const TEST_FILE_HEAD =
  "/* The parts of the split localeCompare builder, as its file installs\n" +
  " * them, and a real instance, whose fields must not hide them:\n" +
  " * CollationBuilder (collation.ts, parts under collationb/). installPart\n" +
  " * itself: wasm-install-part.test.ts. */\n" +
  'import { describe, expect, test } from "vitest";\n' +
  'import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";\n' +
  'import { ModuleBuilder } from "../src/backend/wasm/module.js";\n';

export const REPOINTS = [
  // collation.ts ends within the 700-line limit, so it leaves the list of
  // files still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/collation.ts",\n', ""],
  // Where each split class's parts are checked.
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * wasm-install-part-promises.test.ts (the promise runtime's builder) and\n * wasm-install-part-bigint.test.ts (the BigInt builder). */",
    " * wasm-install-part-promises.test.ts (the promise runtime's builder),\n * wasm-install-part-bigint.test.ts (the BigInt builder) and\n * wasm-install-part-collation.test.ts (the localeCompare builder). */",
  ],
  // The list of split classes.
  [
    "AGENTS.md",
    "`PromiseBuilder` (`backend/wasm/promises.ts`, parts under `backend/wasm/promisesb/`) and\n`BigBuilder` (`backend/wasm/bigint.ts`, parts under `backend/wasm/bigintb/`)\nare split the same way.\n",
    "`PromiseBuilder` (`backend/wasm/promises.ts`, parts under `backend/wasm/promisesb/`),\n`BigBuilder` (`backend/wasm/bigint.ts`, parts under `backend/wasm/bigintb/`) and\n`CollationBuilder` (`backend/wasm/collation.ts`, parts under `backend/wasm/collationb/`)\nare split the same way.\n",
  ],
  // markQuirks now lives in collationb/quirks.ts.
  [
    "packages/compiler/test/collation-model.ts",
    "  /* ICU's supplementary-mark quirk (collation.ts markQuirks). For each\n",
    "  /* ICU's supplementary-mark quirk (collationb/quirks.ts markQuirks). For each\n",
  ],
  [
    "packages/compiler/test/wasm-collation.test.ts",
    " * (collation.ts markQuirks). */\n",
    " * (collationb/quirks.ts markQuirks). */\n",
  ],
  [
    "SEMANTICS.md",
    "supplementary one is re-read in its raw order (`collation.ts`,\nmarkQuirks)",
    "supplementary one is re-read in its raw order (`collationb/quirks.ts`,\nmarkQuirks)",
  ],
];
