#!/usr/bin/env node
/* Unit LI1 of the oversize-file split: frontend/lowering/lower-inspect.ts
 * (2,532 lines of top-level functions) becomes the `inspect/` directory,
 * one module per responsibility, and is deleted (no facade: every importer
 * is repointed at the module that now holds each name).
 *
 * A pure move, run by lib/module-split-unit.mjs (its header says what it
 * edits and what it refuses). This unit's tables:
 *   - MODULES (li1-lower-inspect-modules.mjs): each module's header and
 *     declarations; every module is within the ceiling, so lower-inspect.ts
 *     leaves SIZE_PENDING with nothing in its place;
 *   - REPOINTS (li1-lower-inspect-repoints.mjs): comments that named
 *     lower-inspect.ts name the module now holding the code.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/li1-lower-inspect.mjs
 * On a tree where the split is already applied (lower-inspect.ts gone,
 * inspect/ present) it does nothing. */
import { join } from "node:path";
import { runModuleSplit } from "./lib/module-split-unit.mjs";
import { MODULES, OVERSIZE_REASONS } from "./li1-lower-inspect-modules.mjs";
import { REPOINTS } from "./li1-lower-inspect-repoints.mjs";

const LOWERING = "packages/compiler/src/frontend/lowering";

runModuleSplit({
  tag: "li1",
  base: LOWERING,
  src: join(LOWERING, "lower-inspect.ts"),
  out: join(LOWERING, "inspect"),
  modules: MODULES,
  oversizeReasons: OVERSIZE_REASONS,
  repoints: REPOINTS,
  /* No top-level statement reads an import while its module evaluates
   * (the IR shorthands are arrow functions; FORMAT_SPECS, STYLE_NAMES and
   * VOID_T are literals). */
  safeSources: [],
});
