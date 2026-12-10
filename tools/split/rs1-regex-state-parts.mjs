/* Unit RS1's parts of RegexStateBuilder (regex-stateb/), the module of
 * regex-state.ts's struct field indices the methods read
 * (regex-stateb/fields.ts), and its bookkeeping repoints;
 * tools/split/rs1-regex-state.mjs runs them. */
export const SHARED = {
  module: "fields",
  header:
    "The regex and vec struct field indices RegexStateBuilder's parts read\n" +
    " * (regex-value.ts, vec/layout.ts).",
  names: ["F_BC", "F_CAPS", "F_NAMES", "F_LAST", "V_LEN"],
};

export const PARTS = {
  core: {
    header:
      "RegexStateBuilder part: the small pieces every entry point builds on\n" +
      " * (the flag bits, a capture array, ToLength, AdvanceStringIndex, a\n" +
      " * piece of the subject), RegExpBuiltinExec, and the match row.",
    exportName: "reStateCorePart",
    methods: ["flags", "capNew", "toIndex", "advance", "reset", "bexec", "emptyStr", "missCap", "sub", "piece", "row"],
  },
  views: {
    header:
      "RegexStateBuilder part: the view entry points (strings unit S3): a str\n" +
      " * value's window matched in place, exec, Symbol.match and Symbol.search\n" +
      " * over a window (W) and over a str value (V).",
    exportName: "reStateViewsPart",
    methods: ["bexecW", "rowW", "win", "bexecV", "execW", "matchW", "searchW", "viaWindow", "execV", "matchV", "searchV"],
  },
  match: {
    header:
      "RegexStateBuilder part: RegExp.prototype.exec with its capture\n" +
      " * positions, Symbol.match, and String.prototype.matchAll's drain.",
    exportName: "reStateMatchPart",
    methods: ["pushPos", "clearVec", "exec", "unicodeOf", "bumpEmpty", "match", "matchAll"],
  },
  replace: {
    header:
      "RegexStateBuilder part: Symbol.replace (the shared loop, a string\n" +
      " * template, the collection for a function replacer) and replace /\n" +
      " * replaceAll with a STRING pattern.",
    exportName: "reStateReplacePart",
    methods: ["replaceLoop", "replace", "collect", "pushTail", "strCollect", "strReplace"],
  },
  split: {
    header:
      "RegexStateBuilder part: Symbol.split (V8's fast path and the spec's\n" +
      " * slow one), its Smi and ToUint32 checks on the limit, and the\n" +
      " * surrogate-pair test of its slow path.",
    exportName: "reStateSplitPart",
    methods: ["fastSmi", "toUint32", "split", "midPair"],
  },
};

// The view entry points' section comment leads the `views` accessor, which
// stays in regex-state.ts; it moves to the front of the first entry point.
export const DETACHED_DOCS = [
  { in: "views", startsWith: "/* ── the view entry points (strings unit S3)", to: "bexecW" },
];

export const TEST_FILE = "packages/compiler/test/wasm-install-part-regex-state.test.ts";

// The new test file's text before the parts are listed (the run then adds
// the RegexStateBuilder import and its describe block).
export const TEST_FILE_HEAD =
  "/* The parts of the split stateful-regex builder, as its file installs\n" +
  " * them, and a real instance, whose fields must not hide them:\n" +
  " * RegexStateBuilder (regex-state.ts, parts under regex-stateb/).\n" +
  " * installPart itself: wasm-install-part.test.ts. */\n" +
  'import { describe, expect, test } from "vitest";\n' +
  'import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";\n';

export const REPOINTS = [
  // regex-state.ts ends within the 700-line limit, so it leaves the list
  // of files still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/regex-state.ts",\n', ""],
  // Where each split class's parts are checked.
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * wasm-install-part-llhttp.test.ts (the llhttp parser's builder) and\n * wasm-install-part-collation.test.ts (the localeCompare builder). */",
    " * wasm-install-part-llhttp.test.ts (the llhttp parser's builder),\n * wasm-install-part-collation.test.ts (the localeCompare builder) and\n * wasm-install-part-regex-state.test.ts (the stateful-regex builder). */",
  ],
  // The list of split classes.
  [
    "AGENTS.md",
    "`LlhttpBuilder` (`backend/wasm/http-llhttp.ts`, parts under `backend/wasm/llhttpb/`) and\n`CollationBuilder` (`backend/wasm/collation.ts`, parts under `backend/wasm/collationb/`)\nare split the same way.\n",
    "`LlhttpBuilder` (`backend/wasm/http-llhttp.ts`, parts under `backend/wasm/llhttpb/`),\n`CollationBuilder` (`backend/wasm/collation.ts`, parts under `backend/wasm/collationb/`) and\n`RegexStateBuilder` (`backend/wasm/regex-state.ts`, parts under `backend/wasm/regex-stateb/`)\nare split the same way.\n",
  ],
  // The W entry points now live in regex-stateb/views.ts.
  [
    "packages/compiler/src/backend/wasm/slices.ts",
    " *     the base; regex-state.ts the W entry points). Every other reader\n *     goes through the flatten crossing",
    " *     the base; regex-stateb/views.ts the W entry points). Every other\n *     reader goes through the flatten crossing",
  ],
  [
    "packages/compiler/src/backend/wasm/reinterp/exec.ts",
    "   * the window to the whole array; execW (regex-state.ts's view entry\n   * points) to a view's span,",
    "   * the window to the whole array; execW (regex-stateb/views.ts's view\n   * entry points) to a view's span,",
  ],
  // Symbol.split now lives in regex-stateb/split.ts.
  [
    "packages/compiler/src/backend/wasm/assembler/expr/jsop/call-method.ts",
    "                  // typed matcher (regex-state.ts), never its text.\n",
    "                  // typed matcher (regex-stateb/split.ts), never its text.\n",
  ],
  [
    "packages/compiler/src/backend/wasm/assembler/expr/generators-regex.ts",
    "            // in a variable no longer refuses) — regex-state.ts's split,\n",
    "            // in a variable no longer refuses) — regex-stateb/split.ts's split,\n",
  ],
  [
    "packages/runtime/src/scr_regex.c",
    " * algorithm (regex-state.ts). */\n",
    " * algorithm (regex-stateb/split.ts). */\n",
  ],
  [
    "SEMANTICS.md",
    "the same algorithm (`backend/wasm/regex-state.ts`'s split, `scr_regex.c`'s\n",
    "the same algorithm (`backend/wasm/regex-stateb/split.ts`'s split, `scr_regex.c`'s\n",
  ],
  // Symbol.replace now lives in regex-stateb/replace.ts.
  [
    "packages/compiler/src/backend/wasm/assembler/expr/generators-regex.ts",
    "            // Symbol.replace (regex-state.ts): a global regex starts from\n",
    "            // Symbol.replace (regex-stateb/replace.ts): a global regex starts from\n",
  ],
  [
    "packages/compiler/test/regex-state-fuzz.test.ts",
    " * matcher's re-entrancy rests on (backend/wasm/regex-state.ts: the replacer\n * runs only after every match is collected).\n",
    " * matcher's re-entrancy rests on (backend/wasm/regex-stateb/replace.ts:\n * the replacer runs only after every match is collected).\n",
  ],
];
