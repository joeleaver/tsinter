#!/usr/bin/env node
/* Unit SV1 of the oversize-file split: frontend/lowering/lower-server.ts
 * (4,740 lines of top-level functions) becomes the `server/` directory,
 * one module per responsibility, and is deleted (no facade: every importer
 * is repointed at the module that now holds each name).
 *
 * A pure move, run by lib/module-split-unit.mjs (its header says what it
 * edits and what it refuses). This unit's tables:
 *   - MODULES (sv1-lower-server-modules.mjs): each module's header and
 *     declarations; every module is within the ceiling, so lower-server.ts
 *     leaves SIZE_PENDING with nothing in its place;
 *   - REPOINTS (sv1-lower-server-repoints.mjs): comments that named
 *     lower-server.ts name the module now holding the code they mean.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/sv1-lower-server.mjs
 * On a tree where the split is already applied (lower-server.ts gone,
 * server/ present) it does nothing. */
import { join } from "node:path";
import { runModuleSplit } from "./lib/module-split-unit.mjs";
import { MODULES, OVERSIZE_REASONS } from "./sv1-lower-server-modules.mjs";
import { REPOINTS } from "./sv1-lower-server-repoints.mjs";

const LOWERING = "packages/compiler/src/frontend/lowering";

runModuleSplit({
  tag: "sv1",
  base: LOWERING,
  src: join(LOWERING, "lower-server.ts"),
  out: join(LOWERING, "server"),
  modules: MODULES,
  oversizeReasons: OVERSIZE_REASONS,
  repoints: REPOINTS,
  /* No top-level statement reads an import while its module evaluates
   * (the Sets, hints and ERROR_T are literals). */
  safeSources: [],
});
