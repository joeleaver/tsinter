#!/usr/bin/env node
/* Unit SF1 of the oversize-file split: frontend/lowering/surfaces.ts
 * (1,788 lines of tables and predicates) becomes the `surfaces/`
 * directory, one module per responsibility, and is deleted (no facade:
 * every importer is repointed at the module that now holds each name).
 *
 * A pure move, run by lib/module-split-unit.mjs (its header says what it
 * edits and what it refuses). This unit's tables:
 *   - MODULES (sf1-surfaces-modules.mjs): each module's header and
 *     declarations; every module is within the ceiling, so surfaces.ts
 *     leaves SIZE_PENDING with nothing in its place;
 *   - REPOINTS (sf1-surfaces-repoints.mjs): comments that named
 *     surfaces.ts name the module now holding the code.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/sf1-surfaces.mjs
 * On a tree where the split is already applied (surfaces.ts gone,
 * surfaces/ present) it does nothing. */
import { join } from "node:path";
import { runModuleSplit } from "./lib/module-split-unit.mjs";
import { MODULES, OVERSIZE_REASONS } from "./sf1-surfaces-modules.mjs";
import { REPOINTS } from "./sf1-surfaces-repoints.mjs";

const LOWERING = "packages/compiler/src/frontend/lowering";

runModuleSplit({
  tag: "sf1",
  base: LOWERING,
  src: join(LOWERING, "surfaces.ts"),
  out: join(LOWERING, "surfaces"),
  modules: MODULES,
  oversizeReasons: OVERSIZE_REASONS,
  repoints: REPOINTS,
  /* The tables read IR type constants (F64, STRING, URL_T, ...) and
   * ts.SyntaxKind members while their modules evaluate. Neither the IR
   * nodes module nor the TS7 adapter imports any lowering module, so both
   * are always evaluated first; every other initializer (the Sets, the
   * hint strings, the island entries, the arrow-function messages) reads
   * only its own module's bindings. */
  safeSources: ["../../ir/nodes.js", "../ts7/adapter.js"],
});
