#!/usr/bin/env node
/* Unit L3 of the oversize-file split: frontend/lowering/lower-containers.ts
 * (9,909 lines of top-level functions) becomes the `containers/` directory,
 * one module per responsibility, and is deleted (no facade: every importer
 * is repointed at the module that now holds each name).
 *
 * A pure move, run by lib/module-split-unit.mjs (its header says what it
 * edits and what it refuses). This unit's tables:
 *   - MODULES (l3-lower-containers-modules.mjs): each module's header and
 *     declarations; every module is within the ceiling, so
 *     lower-containers.ts leaves SIZE_PENDING with nothing in its place;
 *   - REPOINTS (l3-lower-containers-repoints.mjs): comments that named
 *     lower-containers.ts name the module now holding the code they mean.
 *     Dated design docs are left as written.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/l3-lower-containers.mjs
 * On a tree where the split is already applied (lower-containers.ts gone,
 * containers/ present) it does nothing. */
import { join } from "node:path";
import { runModuleSplit } from "./lib/module-split-unit.mjs";
import { MODULES, OVERSIZE_REASONS } from "./l3-lower-containers-modules.mjs";
import { REPOINTS } from "./l3-lower-containers-repoints.mjs";

const LOWERING = "packages/compiler/src/frontend/lowering";

runModuleSplit({
  tag: "l3",
  base: LOWERING,
  src: join(LOWERING, "lower-containers.ts"),
  out: join(LOWERING, "containers"),
  modules: MODULES,
  oversizeReasons: OVERSIZE_REASONS,
  repoints: REPOINTS,
  /* Import specifiers (as lower-containers.ts writes them) a top-level
   * statement may read while its module evaluates: ir/nodes never imports
   * frontend/, so it has always finished evaluating first. */
  safeSources: ["../../ir/nodes.js"],
});
