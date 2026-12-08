#!/usr/bin/env node
/* Unit M1 of the oversize-file split: frontend/lowering/lower-modules.ts
 * (2,403 lines of top-level functions) becomes the `modules/` directory,
 * one module per responsibility, and is deleted (no facade: every importer
 * is repointed at the module that now holds each name).
 *
 * A pure move, run by lib/module-split-unit.mjs (its header says what it
 * edits and what it refuses). This unit's tables:
 *   - MODULES (m1-lower-modules-modules.mjs): each module's header and
 *     declarations; modules/globals.ts holds one 840-line function
 *     (collectGlobals) and stays on SIZE_PENDING in lower-modules.ts's
 *     place, every other module is within the ceiling;
 *   - REPOINTS (m1-lower-modules-repoints.mjs): comments that named
 *     lower-modules.ts name the module now holding the code they mean.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/m1-lower-modules.mjs
 * On a tree where the split is already applied (lower-modules.ts gone,
 * modules/ present) it does nothing. */
import { join } from "node:path";
import { runModuleSplit } from "./lib/module-split-unit.mjs";
import { MODULES, OVERSIZE_REASONS } from "./m1-lower-modules-modules.mjs";
import { REPOINTS } from "./m1-lower-modules-repoints.mjs";

const LOWERING = "packages/compiler/src/frontend/lowering";

runModuleSplit({
  tag: "m1",
  base: LOWERING,
  src: join(LOWERING, "lower-modules.ts"),
  out: join(LOWERING, "modules"),
  modules: MODULES,
  oversizeReasons: OVERSIZE_REASONS,
  repoints: REPOINTS,
  /* No top-level statement reads an import while its module evaluates
   * (jsonRefsMemo is a `new WeakMap()`). */
  safeSources: [],
});
