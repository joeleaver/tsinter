#!/usr/bin/env node
/* Unit LO1 of the oversize-file split: frontend/lowering/lower-objmodel.ts
 * (1,368 lines of top-level functions) becomes the `objmodel/` directory,
 * one module per responsibility, and is deleted (no facade: every importer
 * is repointed at the module that now holds each name).
 *
 * A pure move, run by lib/module-split-unit.mjs (its header says what it
 * edits and what it refuses). This unit's tables:
 *   - MODULES (lo1-lower-objmodel-modules.mjs): each module's header and
 *     declarations; every module is within the ceiling, so
 *     lower-objmodel.ts leaves SIZE_PENDING with nothing in its place;
 *   - REPOINTS (lo1-lower-objmodel-repoints.mjs): comments that named
 *     lower-objmodel.ts name the module now holding the code they mean.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/lo1-lower-objmodel.mjs
 * On a tree where the split is already applied (lower-objmodel.ts gone,
 * objmodel/ present) it does nothing. */
import { join } from "node:path";
import { runModuleSplit } from "./lib/module-split-unit.mjs";
import { MODULES, OVERSIZE_REASONS } from "./lo1-lower-objmodel-modules.mjs";
import { REPOINTS } from "./lo1-lower-objmodel-repoints.mjs";

const LOWERING = "packages/compiler/src/frontend/lowering";

runModuleSplit({
  tag: "lo1",
  base: LOWERING,
  src: join(LOWERING, "lower-objmodel.ts"),
  out: join(LOWERING, "objmodel"),
  modules: MODULES,
  oversizeReasons: OVERSIZE_REASONS,
  repoints: REPOINTS,
  /* No top-level statement reads an import while its module evaluates
   * (the Sets, the WeakMap and NODE24_GLOBALS are literals). */
  safeSources: [],
});
