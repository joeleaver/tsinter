/* Unit RP1's module of ropes.ts's module-level constants (ropesb/layout.ts),
 * Ropes's parts (ropesb/) and its bookkeeping repoints;
 * tools/split/rp1-ropes.mjs runs them. */
export const DECLS = {
  layout: {
    header:
      "The constants Ropes and its parts read: V8's concatenation and length\n" +
      " * limits, the short-tail merge bound and the flatten stack's size, the\n" +
      " * eq/any reference types, and the `$rope` and `$slice` field indices.",
    names: [
      "CONS_MIN_LENGTH", "TAIL_MERGE_MAX", "MAX_STRING_LENGTH", "STACK_SLOTS",
      "EQ_HEAP", "ANY_HEAP", "EQ_REF", "ANY_REF",
      "LEN", "L", "R",
      "SL_LEN", "SL_BASE", "SL_OFF",
    ],
  },
};

export const PARTS = {
  flatten: {
    header:
      "Ropes part: %w.str.flatten, the slow path of the flatten crossing: the\n" +
      " * iterative leaf-by-leaf copy of a rope (views included) into a fresh\n" +
      " * flat array, cached in the node.",
    exportName: "ropesFlattenPart",
    methods: ["flatten"],
  },
  concat: {
    header:
      "Ropes part: concatenation: %w.str.flatCat (two flat arrays, with the\n" +
      " * length check) and %w.str.cat (the VALUE `a + b`: a flat copy, or a\n" +
      " * node with short-tail merging).",
    exportName: "ropesConcatPart",
    methods: ["flatCat", "cat"],
  },
};

export const TEST_FILE = "packages/compiler/test/wasm-install-part-ropes.test.ts";

// The new test file's text before the parts are listed (the run then adds
// the Ropes import and its describe block).
export const TEST_FILE_HEAD =
  "/* The parts of the split string-concatenation-node builder, as its file\n" +
  " * installs them, and a real instance, whose fields must not hide them:\n" +
  " * Ropes (ropes.ts, parts under ropesb/). installPart itself:\n" +
  " * wasm-install-part.test.ts. */\n" +
  'import { describe, expect, test } from "vitest";\n' +
  'import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";\n';

const W = "packages/compiler/src/backend/wasm";
const T = "packages/compiler/test";

export const REPOINTS = [
  // ropes.ts ends within the 700-line limit, so it leaves the list of
  // files still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/ropes.ts",\n', ""],
  // Where each split class's parts are checked.
  [
    `${T}/wasm-install-part.test.ts`,
    " * wasm-install-part-regex-state.test.ts (the stateful-regex builder) and\n * wasm-install-part-code.test.ts (the instruction emitter). */",
    " * wasm-install-part-regex-state.test.ts (the stateful-regex builder),\n * wasm-install-part-code.test.ts (the instruction emitter) and\n * wasm-install-part-ropes.test.ts (the string-concatenation-node builder). */",
  ],
  // The list of split classes.
  [
    "AGENTS.md",
    "`RegexStateBuilder` (`backend/wasm/regex-state.ts`, parts under `backend/wasm/regex-stateb/`) and\n`Code` (`backend/wasm/code.ts`, the instruction emitter, parts under `backend/wasm/codeb/`)\nare split the same way.\n",
    "`RegexStateBuilder` (`backend/wasm/regex-state.ts`, parts under `backend/wasm/regex-stateb/`),\n`Code` (`backend/wasm/code.ts`, the instruction emitter, parts under `backend/wasm/codeb/`) and\n`Ropes` (`backend/wasm/ropes.ts`, the string concatenation nodes, parts under `backend/wasm/ropesb/`)\nare split the same way.\n",
  ],
  // flatten's doc comment pointed at the file comment, which stays in
  // ropes.ts.
  [
    `${W}/ropesb/flatten.ts`,
    "(iteratively,\n   * see the file comment)",
    "(iteratively,\n   * see ropes.ts's header comment)",
  ],
  // MAX_STRING_LENGTH now lives in ropesb/layout.ts.
  [
    `${W}/assembler/scalar/strings.ts`,
    "   * String::kMaxLength, ropes.ts MAX_STRING_LENGTH); the concatenation\n   * site's pending check unwinds. */",
    "   * String::kMaxLength, ropesb/layout.ts MAX_STRING_LENGTH); the\n   * concatenation site's pending check unwinds. */",
  ],
  [
    `${W}/stringsb/resize.ts`,
    "   * longer than V8's String::kMaxLength (ropes.ts MAX_STRING_LENGTH) throws\n" +
      "   * \"Invalid string length\" (GH #93). Both leave the exception pending and\n" +
      "   * answer \"\": the caller checks. */",
    "   * longer than V8's String::kMaxLength (ropesb/layout.ts\n" +
      "   * MAX_STRING_LENGTH) throws \"Invalid string length\" (GH #93). Both\n" +
      "   * leave the exception pending and answer \"\": the caller checks. */",
  ],
  // The castChars users now include Ropes's parts.
  [
    `${T}/wasm-string-cast-boundary.test.ts`,
    " * emitFlat/emitFlatCast (ropes.ts and strings.ts themselves use\n * codeb/gc.ts castChars).",
    " * emitFlat/emitFlatCast (ropes.ts with its parts under ropesb/, and\n * strings.ts, themselves use codeb/gc.ts castChars).",
  ],
  // The fuel-charged loop sites: the flatten walk's loop is in ropesb/.
  [
    "docs/design/wasm-library-mode.md",
    "| `strings.ts`, `strdec.ts`, `numfmt.ts`, `ropes.ts` | 27 |",
    "| `strings.ts`, `strdec.ts`, `numfmt.ts`, `ropes.ts` and `ropesb/` | 27 |",
  ],
];
