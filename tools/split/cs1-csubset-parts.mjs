/* Unit CS1's modules of csubset.ts's top-level declarations (the C
 * subset's lexer, preprocessor, AST, parser and code-generation support,
 * under csubsetb/), FnGen's parts (csubsetb/) and its bookkeeping
 * repoints; tools/split/cs1-csubset.mjs runs them. */
export const DECLS = {
  error: {
    header: "The error the C-subset compiler (csubset.ts) throws for anything outside\n * the subset it models, naming the construct and line.",
    names: ["CSubsetError"],
  },
  lex: {
    header: "The C subset's lexer (csubset.ts): source text to tokens.",
    names: ["Tok", "PUNCS", "lex"],
  },
  preprocess: {
    header:
      "The C subset's preprocessor (csubset.ts): #define / #undef with\n" +
      " * rescanning, #if / #else / #endif, and macro expansion over the lexer's\n" +
      " * tokens.",
    names: ["Macro", "PpItem", "isEvent", "preprocess", "expandAll"],
  },
  ast: {
    header: "The C subset's AST (csubset.ts): its types, expressions, statements,\n * functions, constants and the parsed unit.",
    names: ["CT", "Expr", "Declarator", "Stmt", "CFunc", "CConst", "CUnit"],
  },
  literals: {
    header:
      "The C subset's numeric literals (csubset.ts): integer literals typed as C\n" +
      " * types them, and floating literals read exactly (the preprocessor's #if\n" +
      " * and the parser both read them).",
    names: ["intLiteral", "pow2", "floatLiteral", "numLiteral"],
  },
  parse: {
    header: "The C subset's parser (csubset.ts): preprocessed tokens to a CUnit, and\n * the compile-time values of `static` initializers.",
    names: ["TYPE_NAMES", "SPECIFIERS", "Parser", "constOf", "convertConst", "parseC"],
  },
  "codegen-support": {
    header:
      "What the C subset's code generation (csubset.ts's CCompiler and FnGen)\n" +
      " * shares: the type predicates, the usual arithmetic conversions, the\n" +
      " * symbol and frame records, an instantiated unit's needs (CExt) and the\n" +
      " * `goto` search.",
    names: ["isInt", "is64", "isUnsigned", "usual", "Sym", "Frame", "CExt", "hasGoto"],
  },
};

export const PARTS = {
  scope: {
    header: "FnGen part: its error, locals, the scope chain and frame depths, and\n * declarations.",
    exportName: "fnGenScopePart",
    methods: ["err", "newLocal", "lookup", "depthOf", "scoped", "decl"],
  },
  stmts: {
    header: "FnGen part: statements, and the blocks that hold them (a `goto` to an\n * earlier label becomes a loop).",
    exportName: "fnGenStmtsPart",
    methods: ["block", "stmt"],
  },
  typing: {
    header: "FnGen part: the C type of an expression, conversions between the\n * subset's types, and constants.",
    exportName: "fnGenTypingPart",
    methods: ["typeOf", "conv", "emitAs", "constPush", "constInt"],
  },
  exprs: {
    header: "FnGen part: expressions as values, conditions and effects, and array\n * indexes.",
    exportName: "fnGenExprsPart",
    methods: ["cond", "truth", "effect", "emit", "emitIndex"],
  },
  ops: {
    header: "FnGen part: the operators: arithmetic, bitwise and shifts (with their\n * count check), comparisons, assignment and ++ / --.",
    exportName: "fnGenOpsPart",
    methods: ["arith", "binop", "checkShiftCount", "compare", "assign", "incr"],
  },
  call: {
    header: "FnGen part: calls: the unit's own functions, the externs and the\n * builtins the subset knows.",
    exportName: "fnGenCallPart",
    methods: ["call"],
  },
};

export const TEST_FILE = "packages/compiler/test/wasm-install-part-csubset.test.ts";

export const TEST_FILE_HEAD =
  "/* The parts of the split C-subset function compiler, as its file installs\n" +
  " * them, and a real instance, whose fields must not hide them: FnGen\n" +
  " * (csubset.ts, parts under csubsetb/). installPart itself:\n" +
  " * wasm-install-part.test.ts. */\n" +
  'import { describe, expect, test } from "vitest";\n' +
  'import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";\n' +
  'import { ModuleBuilder } from "../src/backend/wasm/module.js";\n';

export const REPOINTS = [
  // csubset.ts ends within the 700-line limit, so it leaves the list of
  // files still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/csubset.ts",\n', ""],
  // Where each split class's parts are checked.
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * node:events registry), wasm-install-part-dc.test.ts\n * (diagnostics_channel and AsyncLocalStorage) and\n * wasm-install-part-child.test.ts (the child_process builders). */",
    " * node:events registry), wasm-install-part-dc.test.ts\n * (diagnostics_channel and AsyncLocalStorage),\n * wasm-install-part-child.test.ts (the child_process builders) and\n * wasm-install-part-csubset.test.ts (the C-subset function compiler). */",
  ],
  // The list of split classes.
  [
    "AGENTS.md",
    "`DcBuilder` (`backend/wasm/dc.ts`, parts under `backend/wasm/dcb/`) and\n`ChildAsyncBuilder` (`backend/wasm/childasync.ts`, parts under `backend/wasm/childasyncb/`)\nare split the same way.\n",
    "`DcBuilder` (`backend/wasm/dc.ts`, parts under `backend/wasm/dcb/`),\n`ChildAsyncBuilder` (`backend/wasm/childasync.ts`, parts under `backend/wasm/childasyncb/`) and\n`FnGen` (`backend/wasm/csubset.ts`, parts under `backend/wasm/csubsetb/`)\nare split the same way.\n",
  ],
];
