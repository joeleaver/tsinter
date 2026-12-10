/* Unit CL1's module table (tools/split/cl1-cjs-lexer.mjs): each module of
 * frontend/cjs-lexer/ (no extension) → its header comment and the
 * top-level declarations of cjs-lexer.ts it holds. A module writes its
 * declarations in their original order. lex.ts's header is replaced, when
 * the codemod runs, by the source's own file comment (the port's design
 * notes), so the one written here only stands in for it. */
export const MODULES = {
  "tokens": {
    header:
      "The CJS lexer port's byte and token helpers (merve's identifier-byte\n" +
      " * classification and maximal identifier runs, read from the raw source\n" +
      " * text), the `require('spec')` / `exports` / `module.exports`\n" +
      " * recognizers every detection site shares, and the whitespace-and-\n" +
      " * comment skip after a table value. The port's design notes are in\n" +
      " * lex.ts.",
    decls: [
      "isIdentStartChar", "isIdentChar", "identRunEnd", "sourceSpellsIdentifier", "isIdentTokenNode",
      "identPrefixOf", "bareRequireSpecOf", "leadingRequireOf", "isExportsIdent", "isModuleExports",
      "nextMeaningfulChar",
    ],
  },
  "named-exports": {
    header:
      "The CJS lexer port's name-adding shapes beyond `exports.NAME =`: the\n" +
      " * `module.exports = { ... }` table scan (merve's tryParseLiteralExports,\n" +
      " * left to right, stopping at the first prop it cannot shape) and the\n" +
      " * `Object.defineProperty(exports, 'name', {...})` descriptor shapes,\n" +
      " * with the getter-body reader the Babel copy loop shares. The port's\n" +
      " * design notes are in lex.ts.",
    decls: ["scanTableLiteral", "scanDefineProperty", "getterBodyOf"],
  },
  "star-reexports": {
    header:
      "The CJS lexer port's transpiler star-reexport patterns: the\n" +
      " * `__export(require('x'))` / `__exportStar(require('x'), exports)` call,\n" +
      " * and the Babel copy loop (a star-assigned `require` binding linked to\n" +
      " * an `Object.keys(ID).forEach(function (KEY) {...})` whose body is one\n" +
      " * of merve's copy shapes). The port's design notes are in lex.ts.",
    decls: [
      "starExportSpecOf", "byteAdjacentParen", "starAssignOf", "isExportsTarget", "keyStringCompare",
      "isHasOwnCall", "isDirectHasOwnCall", "isCopyStatement", "isKeyedAccess", "isBareReturn", "starLoopIdOf",
    ],
  },
  "lex": {
    header: "Node's CommonJS named-export detectability test (replaced by the source's file comment).",
    decls: ["CjsLexedExports", "opensBraces", "walkWithBraceDepth", "cjsLexedExportsOf", "cjsLexerVisibleNames"],
  },
};

/* Modules that stay over eslint.config.mjs's SIZE_CEILING, and why: none
 * (the largest declaration, scanTableLiteral, is about 105 lines). */
export const OVERSIZE_REASONS = {};
