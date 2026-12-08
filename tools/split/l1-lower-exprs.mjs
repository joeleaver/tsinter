#!/usr/bin/env node
/* Unit L1 of the oversize-file split: frontend/lowering/lower-exprs.ts
 * (15,237 lines of top-level functions) becomes the `exprs/` directory,
 * one module per responsibility, and is deleted (no facade: every
 * importer is repointed at the module that now holds each name).
 *
 * A pure move, run by lib/module-split-unit.mjs (its header says what it
 * edits and what it refuses). This unit's tables:
 *   - MODULES (l1-lower-exprs-modules.mjs): each module's header and
 *     declarations;
 *   - OVERSIZE_REASONS: the three modules that hold one function each too
 *     long for any module, listed on SIZE_PENDING in lower-exprs.ts's
 *     place;
 *   - REPOINTS (l1-lower-exprs-repoints.mjs): comments and SEMANTICS.md
 *     entries that named lower-exprs.ts name the module now holding the
 *     code they mean. Dated design docs and survey results (docs/design/,
 *     tests/real-apps-round3/) cite line numbers of their day and are left
 *     as written.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/l1-lower-exprs.mjs
 * On a tree where the split is already applied (lower-exprs.ts gone,
 * exprs/ present) it does nothing. */
import { join } from "node:path";
import { runModuleSplit } from "./lib/module-split-unit.mjs";
import { MODULES, OVERSIZE_REASONS } from "./l1-lower-exprs-modules.mjs";
import { REPOINTS } from "./l1-lower-exprs-repoints.mjs";

const LOWERING = "packages/compiler/src/frontend/lowering";

runModuleSplit({
  tag: "l1",
  base: LOWERING,
  src: join(LOWERING, "lower-exprs.ts"),
  out: join(LOWERING, "exprs"),
  modules: MODULES,
  oversizeReasons: OVERSIZE_REASONS,
  repoints: REPOINTS,
  /* Import specifiers (as lower-exprs.ts writes them) a top-level
   * statement may read while its module evaluates: ir/nodes never imports
   * frontend/, so it has always finished evaluating first. */
  safeSources: ["../../ir/nodes.js"],
});
