#!/usr/bin/env node
/* Unit L2 of the oversize-file split: frontend/lowering/lower-calls.ts
 * (10,940 lines of top-level functions) becomes the `calls/` directory,
 * one module per responsibility, and is deleted (no facade: every
 * importer is repointed at the module that now holds each name).
 *
 * A pure move, run by lib/module-split-unit.mjs (its header says what it
 * edits and what it refuses). This unit's tables:
 *   - MODULES (l2-lower-calls-modules.mjs): each module's header and
 *     declarations;
 *   - OVERSIZE_REASONS: the two modules that hold one function each too
 *     long for any module, listed on SIZE_PENDING in lower-calls.ts's
 *     place;
 *   - REPOINTS (l2-lower-calls-repoints.mjs): comments and SEMANTICS.md
 *     entries that named lower-calls.ts name the module now holding the
 *     code they mean. Dated design docs and survey results cite line
 *     numbers of their day and are left as written.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/l2-lower-calls.mjs
 * On a tree where the split is already applied (lower-calls.ts gone,
 * calls/ present) it does nothing. */
import { join } from "node:path";
import { runModuleSplit } from "./lib/module-split-unit.mjs";
import { MODULES, OVERSIZE_REASONS } from "./l2-lower-calls-modules.mjs";
import { REPOINTS } from "./l2-lower-calls-repoints.mjs";

const LOWERING = "packages/compiler/src/frontend/lowering";

runModuleSplit({
  tag: "l2",
  base: LOWERING,
  src: join(LOWERING, "lower-calls.ts"),
  out: join(LOWERING, "calls"),
  modules: MODULES,
  oversizeReasons: OVERSIZE_REASONS,
  repoints: REPOINTS,
  /* Import specifiers (as lower-calls.ts writes them) a top-level
   * statement may read while its module evaluates: ir/nodes never imports
   * frontend/, so it has always finished evaluating first. */
  safeSources: ["../../ir/nodes.js"],
});
