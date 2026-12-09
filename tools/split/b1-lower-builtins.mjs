#!/usr/bin/env node
/* Unit B1 of the oversize-file split: frontend/lowering/lower-builtins.ts
 * (8,465 lines of top-level functions) becomes the `builtins/` directory,
 * one module per responsibility, and is deleted (no facade: every importer
 * is repointed at the module that now holds each name).
 *
 * A pure move, run by lib/module-split-unit.mjs (its header says what it
 * edits and what it refuses). This unit's tables:
 *   - MODULES (b1-lower-builtins-modules.mjs): each module's header and
 *     declarations; builtins/module-call.ts holds one 818-line function
 *     (lowerBuiltinModuleCall) and stays on SIZE_PENDING in
 *     lower-builtins.ts's place, every other module is within the ceiling;
 *   - REPOINTS (b1-lower-builtins-repoints.mjs): comments that named
 *     lower-builtins.ts name the module now holding the code they mean.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/b1-lower-builtins.mjs
 * On a tree where the split is already applied (lower-builtins.ts gone,
 * builtins/ present) it does nothing. */
import { join } from "node:path";
import { runModuleSplit } from "./lib/module-split-unit.mjs";
import { MODULES, OVERSIZE_REASONS } from "./b1-lower-builtins-modules.mjs";
import { REPOINTS } from "./b1-lower-builtins-repoints.mjs";

const LOWERING = "packages/compiler/src/frontend/lowering";

runModuleSplit({
  tag: "b1",
  base: LOWERING,
  src: join(LOWERING, "lower-builtins.ts"),
  out: join(LOWERING, "builtins"),
  modules: MODULES,
  oversizeReasons: OVERSIZE_REASONS,
  repoints: REPOINTS,
  /* Import specifiers (as lower-builtins.ts writes them) a top-level
   * statement may read while its module evaluates: BUILTIN_CONSTANTS_TABLES
   * reads the two generated tables, which import nothing. */
  safeSources: ["./http2-constants.js", "./crypto-tables.js"],
});
