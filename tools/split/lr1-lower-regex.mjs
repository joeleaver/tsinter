#!/usr/bin/env node
/* Unit LR1 of the oversize-file split: frontend/lowering/lower-regex.ts
 * (901 lines of top-level functions, board #301's stateful regex surface)
 * becomes the `regex/` directory, one module per responsibility, and is
 * deleted (no facade: every importer is repointed at the module that now
 * holds each name).
 *
 * A pure move, run by lib/module-split-unit.mjs (its header says what it
 * edits and what it refuses). This unit's tables:
 *   - MODULES (lr1-lower-regex-modules.mjs): each module's header and
 *     declarations; every module is within the ceiling, so
 *     lower-regex.ts leaves SIZE_PENDING with nothing in its place;
 *   - REPOINTS (lr1-lower-regex-repoints.mjs): comments that named
 *     lower-regex.ts name the module now holding the code they mean.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/lr1-lower-regex.mjs
 * On a tree where the split is already applied (lower-regex.ts gone,
 * regex/ present) it does nothing. */
import { join } from "node:path";
import { runModuleSplit } from "./lib/module-split-unit.mjs";
import { MODULES, OVERSIZE_REASONS } from "./lr1-lower-regex-modules.mjs";
import { REPOINTS } from "./lr1-lower-regex-repoints.mjs";

const LOWERING = "packages/compiler/src/frontend/lowering";

runModuleSplit({
  tag: "lr1",
  base: LOWERING,
  src: join(LOWERING, "lower-regex.ts"),
  out: join(LOWERING, "regex"),
  modules: MODULES,
  oversizeReasons: OVERSIZE_REASONS,
  repoints: REPOINTS,
  /* Top-level statements that evaluate something: `NUMS` (arrayOf(F64),
   * from the IR nodes module, which imports nothing of the lowering),
   * `companionHelpers` (a WeakMap, a global) and `FLAG_GETTERS` (a
   * literal). */
  safeSources: ["../../ir/nodes.js"],
  /* The regex-fold import crosses the frontend/backend fence on purpose;
   * its reason and eslint-disable line go with it. */
  importComments: ["../../backend/wasm/regex-fold.js"],
});
