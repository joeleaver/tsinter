#!/usr/bin/env node
/* Unit LIS1 of the oversize-file split: frontend/lowering/lower-island.ts
 * (1,092 lines of top-level functions) becomes the `island/` directory,
 * one module per responsibility, and is deleted (no facade: every importer
 * is repointed at the module that now holds each name).
 *
 * A pure move, run by lib/module-split-unit.mjs (its header says what it
 * edits and what it refuses). This unit's tables:
 *   - MODULES (lis1-lower-island-modules.mjs): each module's header and
 *     declarations; every module is within the ceiling, so
 *     lower-island.ts leaves SIZE_PENDING with nothing in its place;
 *   - REPOINTS (lis1-lower-island-repoints.mjs): comments that named
 *     lower-island.ts name the module now holding the code they mean.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/lis1-lower-island.mjs
 * On a tree where the split is already applied (lower-island.ts gone,
 * island/ present) it does nothing. */
import { join } from "node:path";
import { runModuleSplit } from "./lib/module-split-unit.mjs";
import { MODULES, OVERSIZE_REASONS } from "./lis1-lower-island-modules.mjs";
import { REPOINTS } from "./lis1-lower-island-repoints.mjs";

const LOWERING = "packages/compiler/src/frontend/lowering";

runModuleSplit({
  tag: "lis1",
  base: LOWERING,
  src: join(LOWERING, "lower-island.ts"),
  out: join(LOWERING, "island"),
  modules: MODULES,
  oversizeReasons: OVERSIZE_REASONS,
  repoints: REPOINTS,
  /* No top-level statement reads an import while its module evaluates:
   * every declaration is a function except `stubs`, whose initializer
   * (`new WeakMap<Lowerer, ...>()`) reads only the WeakMap global (Lowerer
   * is a type-only import). */
  safeSources: [],
});
