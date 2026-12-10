#!/usr/bin/env node
/* Unit LE1 of the oversize-file split: frontend/lowering/lower-emitter.ts
 * (1,748 lines of top-level functions) becomes the `events/` directory
 * (node:events, as stream/ is node:stream), one module per
 * responsibility, and is deleted (no facade: every importer is repointed
 * at the module that now holds each name).
 *
 * A pure move, run by lib/module-split-unit.mjs (its header says what it
 * edits and what it refuses). This unit's tables:
 *   - MODULES (le1-lower-emitter-modules.mjs): each module's header and
 *     declarations; every module is within the ceiling, so
 *     lower-emitter.ts leaves SIZE_PENDING with nothing in its place;
 *   - REPOINTS (le1-lower-emitter-repoints.mjs): comments that named
 *     lower-emitter.ts name the module now holding the code.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/le1-lower-emitter.mjs
 * On a tree where the split is already applied (lower-emitter.ts gone,
 * events/ present) it does nothing. */
import { join } from "node:path";
import { runModuleSplit } from "./lib/module-split-unit.mjs";
import { MODULES, OVERSIZE_REASONS } from "./le1-lower-emitter-modules.mjs";
import { REPOINTS } from "./le1-lower-emitter-repoints.mjs";

const LOWERING = "packages/compiler/src/frontend/lowering";

runModuleSplit({
  tag: "le1",
  base: LOWERING,
  src: join(LOWERING, "lower-emitter.ts"),
  out: join(LOWERING, "events"),
  modules: MODULES,
  oversizeReasons: OVERSIZE_REASONS,
  repoints: REPOINTS,
  /* The module-level Sets and the IR shorthands (arrow functions) read
   * nothing while their module evaluates. */
  safeSources: [],
});
