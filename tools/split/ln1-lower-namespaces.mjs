#!/usr/bin/env node
/* Unit LN1 of the oversize-file split: frontend/lowering/lower-namespaces.ts
 * (877 lines of top-level functions: the `namespace N { ... }` lowering)
 * becomes the `namespaces/` directory, one module per responsibility, and
 * is deleted (no facade: every importer is repointed at the module that
 * now holds each name).
 *
 * A pure move, run by lib/module-split-unit.mjs (its header says what it
 * edits and what it refuses). This unit's tables:
 *   - MODULES (ln1-lower-namespaces-modules.mjs): each module's header and
 *     declarations; every module is within the ceiling, so
 *     lower-namespaces.ts leaves SIZE_PENDING with nothing in its place;
 *   - REPOINTS (ln1-lower-namespaces-repoints.mjs): comments that named
 *     lower-namespaces.ts name the module now holding the code they mean.
 * The source's file comment (the namespace-lowering design overview) would
 * go with its import lines, so it becomes the header of namespaces/collect.ts
 * (the module that classifies and flattens namespace declarations),
 * verbatim but for HEADER_EDITS: a closing paragraph says where each part
 * of the lowering now lives.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/ln1-lower-namespaces.mjs
 * On a tree where the split is already applied (lower-namespaces.ts gone,
 * namespaces/ present) it does nothing. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { replacedOnce } from "./lib/method-move-unit.mjs";
import { runModuleSplit } from "./lib/module-split-unit.mjs";
import { MODULES, OVERSIZE_REASONS } from "./ln1-lower-namespaces-modules.mjs";
import { REPOINTS } from "./ln1-lower-namespaces-repoints.mjs";

const LOWERING = "packages/compiler/src/frontend/lowering";
const SRC = join(LOWERING, "lower-namespaces.ts");

/* [exact text, replacement] in the source's file comment; each text must
 * occur exactly once. */
const HEADER_EDITS = [
  [" * calls). */",
    " * calls).\n" +
    " *\n" +
    " * This module classifies namespace declarations (zero-runtime or\n" +
    " * flattened), flattens instantiated bodies into the file's parts and\n" +
    " * names their members (nsPathPrefix). Qualified references and\n" +
    " * `import x = N.y` live in references.ts, the ReferenceError reads of\n" +
    " * ambient roots in ambient-reads.ts, and the source-order fences in\n" +
    " * order-fences.ts (the fence on a mutable `import x = N.y` target\n" +
    " * stays with lowerImportEquals in references.ts). */"],
];

/* The source's file comment, edited, without its `/* ` and ` *\/` (the
 * module header is written inside them). */
function fileComment() {
  const text = readFileSync(SRC, "utf8");
  const end = text.indexOf("*/");
  if (!text.startsWith("/* ") || end < 0) throw new Error("ln1: lower-namespaces.ts does not open with a file comment");
  let comment = text.slice(0, end + 2);
  if (!text.slice(end + 2).startsWith('\nimport * as ts from "../ts7/adapter.js";\n')) {
    throw new Error("ln1: lower-namespaces.ts's file comment is not followed by its first import");
  }
  for (const [from, to] of HEADER_EDITS) comment = replacedOnce(comment, SRC, from, to, "ln1");
  if (!comment.endsWith(" lowerImportEquals in references.ts). */")) {
    throw new Error("ln1: lower-namespaces.ts's edited file comment does not end with its closing paragraph");
  }
  return comment.slice("/* ".length, -" */".length);
}

const modules = existsSync(SRC)
  ? { ...MODULES, collect: { ...MODULES.collect, header: fileComment() } }
  : MODULES;

runModuleSplit({
  tag: "ln1",
  base: LOWERING,
  src: SRC,
  out: join(LOWERING, "namespaces"),
  modules,
  oversizeReasons: OVERSIZE_REASONS,
  repoints: REPOINTS,
  /* No top-level statement reads an import while its module evaluates:
   * every declaration is a function. */
  safeSources: [],
});
