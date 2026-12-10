#!/usr/bin/env node
/* Unit CC1 of the oversize-file split: backend/cc.ts (1,597 lines of
 * top-level declarations: the native C driver) becomes the `cc/`
 * directory, one module per responsibility, and is deleted (no facade:
 * every importer is repointed at the module that now holds each name).
 *
 * A pure move, run by lib/module-split-unit.mjs (its header says what it
 * edits and what it refuses). This unit's tables:
 *   - MODULES (cc1-cc-modules.mjs): each module's header and
 *     declarations; every module is within the ceiling, so cc.ts leaves
 *     SIZE_PENDING with nothing in its place;
 *   - REPOINTS (below): the size guard's note that cc.ts outlives N4
 *     names cc/ now, and scripts/gen-openssl-prefix.mjs (which loads
 *     resolveCc from the built dist by path, so no import repoint finds
 *     it) loads it from cc/toolchain.js. Other comments naming cc.ts are
 *     left for a comment-repoint unit.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/cc1-cc.mjs
 * On a tree where the split is already applied (cc.ts gone, cc/
 * present) it does nothing. */
import { join } from "node:path";
import { runModuleSplit } from "./lib/module-split-unit.mjs";
import { MODULES, OVERSIZE_REASONS } from "./cc1-cc-modules.mjs";

const BACKEND = "packages/compiler/src/backend";

const REPOINTS = [
  ["eslint.config.mjs", " * one shrinks under the ceiling first, then). backend/cc.ts is not here:\n",
    " * one shrinks under the ceiling first, then). backend/cc/ is not here:\n"],
  ["scripts/gen-openssl-prefix.mjs", `await import(join(root, "packages/compiler/dist/backend/cc.js"));`,
    `await import(join(root, "packages/compiler/dist/backend/cc/toolchain.js"));`],
];

runModuleSplit({
  tag: "cc1",
  base: BACKEND,
  src: join(BACKEND, "cc.ts"),
  out: join(BACKEND, "cc"),
  modules: MODULES,
  oversizeReasons: OVERSIZE_REASONS,
  repoints: REPOINTS,
  /* execFileAsync reads promisify and execFile while its module
   * evaluates (Node built-ins, which import nothing of ours); the
   * version pins, source lists, Sets and Maps read nothing else, and
   * LIB_RUNTIME_SOURCES's RUNTIME_SOURCES sits in its own module. */
  safeSources: ["node:util", "node:child_process"],
});
