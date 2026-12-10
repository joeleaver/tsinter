#!/usr/bin/env node
/* Unit LM1 of the oversize-file split: frontend/lowering/lower-stdlib-members.ts
 * (1,203 lines of top-level functions) becomes the `stdlib-members/`
 * directory, one module per responsibility, and is deleted (no facade:
 * every importer is repointed at the module that now holds each name).
 *
 * A pure move, run by lib/module-split-unit.mjs (its header says what it
 * edits and what it refuses). This unit's tables:
 *   - MODULES (lm1-lower-stdlib-members-modules.mjs): each module's header
 *     and declarations; every module is within the ceiling, so
 *     lower-stdlib-members.ts leaves SIZE_PENDING with nothing in its place;
 *   - REPOINTS (lm1-lower-stdlib-members-repoints.mjs): comments that named
 *     lower-stdlib-members.ts name the module now holding the code they mean.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/lm1-lower-stdlib-members.mjs
 * On a tree where the split is already applied (lower-stdlib-members.ts
 * gone, stdlib-members/ present) it does nothing. */
import { join } from "node:path";
import { runModuleSplit } from "./lib/module-split-unit.mjs";
import { MODULES, OVERSIZE_REASONS } from "./lm1-lower-stdlib-members-modules.mjs";
import { REPOINTS } from "./lm1-lower-stdlib-members-repoints.mjs";

const LOWERING = "packages/compiler/src/frontend/lowering";

runModuleSplit({
  tag: "lm1",
  base: LOWERING,
  src: join(LOWERING, "lower-stdlib-members.ts"),
  out: join(LOWERING, "stdlib-members"),
  modules: MODULES,
  oversizeReasons: OVERSIZE_REASONS,
  repoints: REPOINTS,
  /* No top-level statement reads an import while its module evaluates
   * (the IR spelling helpers are arrow functions; NOT_ITERABLE and
   * NEW_ARRAY_HOLES_MAX are literals). */
  safeSources: [],
});
