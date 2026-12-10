/* Unit CL1's comment and config repoints (tools/split/cl1-cjs-lexer.mjs):
 * [file, exact text, replacement]. Each text must occur exactly once. A
 * comment that named cjs-lexer.ts names cjs-lexer/lex.ts, the module that
 * now holds the lexer's entry points (cjsLexedExportsOf,
 * cjsLexerVisibleNames) and its design notes; eslint.config.mjs's
 * TS5_ISLANDS lists each new module in place of the source, since every
 * one of them imports typescript5. A mention of "the cjs-lexer" (no file)
 * means the lexer, not the file, and is left as written; so are the
 * corpus fixtures under tests/fixtures/ (compiler input: the equivalence
 * run compiles them, so they keep their bytes) and earlier units'
 * codemods. */
const SRC = "packages/compiler/src";
const FRONTEND = `${SRC}/frontend`;

export const REPOINTS = [
  ["eslint.config.mjs", '  "packages/compiler/src/frontend/cjs-lexer.ts",\n',
    '  "packages/compiler/src/frontend/cjs-lexer/tokens.ts",\n' +
    '  "packages/compiler/src/frontend/cjs-lexer/named-exports.ts",\n' +
    '  "packages/compiler/src/frontend/cjs-lexer/star-reexports.ts",\n' +
    '  "packages/compiler/src/frontend/cjs-lexer/lex.ts",\n'],
  ["eslint.config.mjs", "  // beside cjs-lexer.ts (only strings cross its boundary).",
    "  // beside cjs-lexer/lex.ts (only strings cross its boundary)."],
  [`${FRONTEND}/npm-static-rewrite.ts`, " * SEES those named exports (cjs-lexer.ts mirrors it exactly), so named",
    " * SEES those named exports (cjs-lexer/lex.ts mirrors it exactly), so named"],
  [`${FRONTEND}/npm-static-rewrite.ts`, " * name set to cjs-lexer.ts that the original answers to Node — named",
    " * name set to cjs-lexer/lex.ts that the original answers to Node — named"],
  [`${FRONTEND}/npm.ts`, " * lexer (cjs-lexer.ts, the merve port program.ts also answers with) — so",
    " * lexer (cjs-lexer/lex.ts, the merve port program.ts also answers with) — so"],
  [`${FRONTEND}/npm/cjs-facade.ts`, " * runs here through cjs-lexer.ts — the compiler's probed port of merve,",
    " * runs here through cjs-lexer/lex.ts — the compiler's probed port of merve,"],
  [`${FRONTEND}/npm/graph-builder.ts`, "  /** The cjs-lexer.ts pass over every embedded CommonJS module: lex the",
    "  /** The cjs-lexer/lex.ts pass over every embedded CommonJS module: lex the"],
  [`${FRONTEND}/program/cjs-link-check.ts`, " * Node builds a CommonJS module's ESM facade from its LEXER (cjs-lexer.ts",
    " * Node builds a CommonJS module's ESM facade from its LEXER (cjs-lexer/lex.ts"],
  [`${FRONTEND}/program/cjs-link-check.ts`, "    // (cjs-lexer.ts lexes SOURCE TEXT — only strings cross into the",
    "    // (cjs-lexer/lex.ts lexes SOURCE TEXT — only strings cross into the"],
  [`${FRONTEND}/ts7/adapter.ts`, " * over node_modules JS — 7.0.2 ships no client-side parser — cjs-lexer.ts's",
    " * over node_modules JS — 7.0.2 ships no client-side parser — cjs-lexer/lex.ts's"],
  [`${FRONTEND}/ts7/adapter.ts`, " * value to this world or back (cjs-lexer.ts's exports take and answer",
    " * value to this world or back (cjs-lexer/lex.ts's exports take and answer"],
  [`${SRC}/ir/nodes/module.ts`, "     * (cjs-lexer.ts — the compiler's port of Node's vendored CJS lexer). */",
    "     * (cjs-lexer/lex.ts — the compiler's port of Node's vendored CJS lexer). */"],
  ["packages/compiler/test/cjs-lexer.test.ts", " * byte. The battery exists to keep cjs-lexer.ts pinned to the ORACLE, not",
    " * byte. The battery exists to keep cjs-lexer/ pinned to the ORACLE, not"],
];
