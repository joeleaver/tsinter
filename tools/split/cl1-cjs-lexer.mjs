#!/usr/bin/env node
/* Unit CL1 of the oversize-file split: frontend/cjs-lexer.ts (805 lines of
 * top-level functions: the compiler's port of merve, Node's vendored CJS
 * named-export lexer) becomes the `cjs-lexer/` directory, one module per
 * responsibility, and is deleted (no facade: every importer is repointed
 * at the module that now holds each name). The port keeps no module-level
 * state (every declaration is a function or a type), so no binding is
 * shared across modules.
 *
 * A pure move, run by lib/module-split-unit.mjs (its header says what it
 * edits and what it refuses). This unit's tables:
 *   - MODULES (cl1-cjs-lexer-modules.mjs): each module's header and
 *     declarations; every module is within the ceiling, so cjs-lexer.ts
 *     leaves SIZE_PENDING with nothing in its place;
 *   - REPOINTS (cl1-cjs-lexer-repoints.mjs): comments that named
 *     cjs-lexer.ts name cjs-lexer/lex.ts, and eslint.config.mjs's
 *     TS5_ISLANDS lists the new modules in its place.
 * The source's file comment (the port's design notes and its probed
 * quirks) would go with its import line, so it becomes the header of
 * cjs-lexer/lex.ts (the module holding the entry points), verbatim but
 * for HEADER_EDITS: a closing paragraph says where each part of the port
 * now lives.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/cl1-cjs-lexer.mjs
 * On a tree where the split is already applied (cjs-lexer.ts gone,
 * cjs-lexer/ present) it does nothing. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { replacedOnce } from "./lib/method-move-unit.mjs";
import { runModuleSplit } from "./lib/module-split-unit.mjs";
import { MODULES, OVERSIZE_REASONS } from "./cl1-cjs-lexer-modules.mjs";
import { REPOINTS } from "./cl1-cjs-lexer-repoints.mjs";

const FRONTEND = "packages/compiler/src/frontend";
const SRC = join(FRONTEND, "cjs-lexer.ts");

/* [exact text, replacement] in the source's file comment; each text must
 * occur exactly once. */
const HEADER_EDITS = [
  [" * shorthand key). */",
    " * shorthand key).\n" +
    " *\n" +
    " * This module holds the entry points (cjsLexedExportsOf,\n" +
    " * cjsLexerVisibleNames) and the brace-depth walk. The byte and token\n" +
    " * helpers live in tokens.ts, the `module.exports = { ... }` table and\n" +
    " * defineProperty scans in named-exports.ts, and the transpiler\n" +
    " * star-reexport patterns in star-reexports.ts. */"],
];

/* The source's file comment, edited, without its `/* ` and ` *\/` (the
 * module header is written inside them). */
function fileComment() {
  const text = readFileSync(SRC, "utf8");
  const end = text.indexOf("*/");
  if (!text.startsWith("/* ") || end < 0) throw new Error("cl1: cjs-lexer.ts does not open with a file comment");
  let comment = text.slice(0, end + 2);
  if (!text.slice(end + 2).startsWith('\n\nimport ts from "typescript5";\n')) {
    throw new Error("cl1: cjs-lexer.ts's file comment is not followed by its import");
  }
  for (const [from, to] of HEADER_EDITS) comment = replacedOnce(comment, SRC, from, to, "cl1");
  if (!comment.endsWith(" * star-reexport patterns in star-reexports.ts. */")) {
    throw new Error("cl1: cjs-lexer.ts's edited file comment does not end with its closing paragraph");
  }
  return comment.slice("/* ".length, -" */".length);
}

const modules = existsSync(SRC)
  ? { ...MODULES, lex: { ...MODULES.lex, header: fileComment() } }
  : MODULES;

runModuleSplit({
  tag: "cl1",
  base: FRONTEND,
  src: SRC,
  out: join(FRONTEND, "cjs-lexer"),
  modules,
  oversizeReasons: OVERSIZE_REASONS,
  repoints: REPOINTS,
  /* No top-level statement reads an import while its module evaluates:
   * every declaration is a function or a type. */
  safeSources: [],
});
