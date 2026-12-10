#!/usr/bin/env node
/* Unit LC1 of the oversize-file split: frontend/lowering/
 * lower-child-options.ts (1,389 lines of top-level functions) becomes the
 * `child-options/` directory, one module per responsibility, and is
 * deleted (no facade: every importer is repointed at the module that now
 * holds each name).
 *
 * A pure move, run by lib/module-split-unit.mjs (its header says what it
 * edits and what it refuses). This unit's tables:
 *   - MODULES (lc1-lower-child-options-modules.mjs): each module's header
 *     and declarations; every module is within the ceiling, so
 *     lower-child-options.ts leaves SIZE_PENDING with nothing in its place;
 *   - REPOINTS (lc1-lower-child-options-repoints.mjs): comments that named
 *     lower-child-options.ts name the module now holding the code.
 * The source ended with `void dynUndefinedExpr; void typeEquals;`, which
 * only kept two unused imports referenced; they are dropped (voidReads),
 * and with them those imports, since no moved declaration uses either.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/lc1-lower-child-options.mjs
 * On a tree where the split is already applied (lower-child-options.ts
 * gone, child-options/ present) it does nothing. */
import { join } from "node:path";
import { runModuleSplit } from "./lib/module-split-unit.mjs";
import { MODULES, OVERSIZE_REASONS } from "./lc1-lower-child-options-modules.mjs";
import { REPOINTS } from "./lc1-lower-child-options-repoints.mjs";

const LOWERING = "packages/compiler/src/frontend/lowering";

runModuleSplit({
  tag: "lc1",
  base: LOWERING,
  src: join(LOWERING, "lower-child-options.ts"),
  out: join(LOWERING, "child-options"),
  modules: MODULES,
  oversizeReasons: OVERSIZE_REASONS,
  repoints: REPOINTS,
  voidReads: ["dynUndefinedExpr", "typeEquals"],
  /* ERROR_T, siteKey, the IR shorthands (arrow functions),
   * ASYNC_EXEC_OPTION_RECORDS, mayBeUndefined, scannedEncodingWrites and
   * EXEC_ERROR_MEMBERS read no import while their module evaluates. */
  safeSources: [],
});
