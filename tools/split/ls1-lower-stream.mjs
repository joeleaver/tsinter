#!/usr/bin/env node
/* Unit LS1 of the oversize-file split: frontend/lowering/lower-stream.ts
 * (1,975 lines of top-level functions) becomes the `stream/` directory,
 * one module per responsibility, and is deleted (no facade: every importer
 * is repointed at the module that now holds each name).
 *
 * A pure move, run by lib/module-split-unit.mjs (its header says what it
 * edits and what it refuses). This unit's tables:
 *   - MODULES (ls1-lower-stream-modules.mjs): each module's header and
 *     declarations; every module is within the ceiling, so lower-stream.ts
 *     leaves SIZE_PENDING with nothing in its place;
 *   - REPOINTS (ls1-lower-stream-repoints.mjs): comments that named
 *     lower-stream.ts name the module now holding the code.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/ls1-lower-stream.mjs
 * On a tree where the split is already applied (lower-stream.ts gone,
 * stream/ present) it does nothing. */
import { join } from "node:path";
import { runModuleSplit } from "./lib/module-split-unit.mjs";
import { MODULES, OVERSIZE_REASONS } from "./ls1-lower-stream-modules.mjs";
import { REPOINTS } from "./ls1-lower-stream-repoints.mjs";

const LOWERING = "packages/compiler/src/frontend/lowering";

runModuleSplit({
  tag: "ls1",
  base: LOWERING,
  src: join(LOWERING, "lower-stream.ts"),
  out: join(LOWERING, "stream"),
  modules: MODULES,
  oversizeReasons: OVERSIZE_REASONS,
  repoints: REPOINTS,
  /* BYTES reads bytesOf from the IR module while its module evaluates
   * (the IR nodes module imports no lowering module, so it is always
   * evaluated first); the Sets, the IR shorthands (arrow functions) and
   * PIPELINE_STAGE_EXPECTED read nothing. */
  safeSources: ["../../ir/nodes.js"],
});
