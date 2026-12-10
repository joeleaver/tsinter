#!/usr/bin/env node
/* Unit IV1 of the oversize-file split: frontend/lowering/island-views.ts
 * (1,193 lines of top-level functions: unit H's typed-composite views and
 * exits, SEMANTICS.md S115) becomes the `island-views/` directory, one
 * module per responsibility, and is deleted (no facade: every importer is
 * repointed at the module that now holds each name).
 *
 * A pure move, run by lib/module-split-unit.mjs (its header says what it
 * edits and what it refuses). This unit's tables:
 *   - MODULES (iv1-island-views-modules.mjs): each module's header and
 *     declarations; every module is within the ceiling, so island-views.ts
 *     leaves SIZE_PENDING with nothing in its place;
 *   - REPOINTS (iv1-island-views-repoints.mjs): comments that named
 *     island-views.ts name the module now holding the code they mean.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/iv1-island-views.mjs
 * On a tree where the split is already applied (island-views.ts gone,
 * island-views/ present) it does nothing. */
import { join } from "node:path";
import { runModuleSplit } from "./lib/module-split-unit.mjs";
import { MODULES, OVERSIZE_REASONS } from "./iv1-island-views-modules.mjs";
import { REPOINTS } from "./iv1-island-views-repoints.mjs";

const LOWERING = "packages/compiler/src/frontend/lowering";

runModuleSplit({
  tag: "iv1",
  base: LOWERING,
  src: join(LOWERING, "island-views.ts"),
  out: join(LOWERING, "island-views"),
  modules: MODULES,
  oversizeReasons: OVERSIZE_REASONS,
  repoints: REPOINTS,
  /* No top-level statement reads an import while its module evaluates
   * (the IR builders are arrow functions; ARRAY_BUILDERS and
   * RECEIVER_RETURNING are Set literals). */
  safeSources: [],
});
