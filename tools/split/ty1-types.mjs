#!/usr/bin/env node
/* Unit TY1 of the oversize-file split: frontend/types.ts (4,688 lines of
 * top-level declarations: the registries, the formatter and the type
 * mapper) becomes the `types/` directory, one module per responsibility,
 * and is deleted (no facade: every importer is repointed at the module that
 * now holds each name, and typeKey, which types.ts only re-exported, is
 * imported from ir/nodes.ts where it lives).
 *
 * A pure move, run by lib/module-split-unit.mjs (its header says what it
 * edits and what it refuses). This unit's tables:
 *   - MODULES (ty1-types-modules.mjs): each module's header and
 *     declarations; types/map-type.ts holds one 2100-line function
 *     (mapTypeInner) with the functions that share its module-level `let`
 *     state and stays on SIZE_PENDING in types.ts's place, every other
 *     module is within the ceiling;
 *   - REPOINTS (ty1-types-repoints.mjs): comments that named types.ts name
 *     the module now holding the code they mean.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/ty1-types.mjs
 * On a tree where the split is already applied (types.ts gone, types/
 * present) it does nothing. */
import { join } from "node:path";
import { runModuleSplit } from "./lib/module-split-unit.mjs";
import { MODULES, OVERSIZE_REASONS } from "./ty1-types-modules.mjs";
import { REPOINTS } from "./ty1-types-repoints.mjs";

const FRONTEND = "packages/compiler/src/frontend";

runModuleSplit({
  tag: "ty1",
  base: FRONTEND,
  src: join(FRONTEND, "types.ts"),
  out: join(FRONTEND, "types"),
  modules: MODULES,
  oversizeReasons: OVERSIZE_REASONS,
  repoints: REPOINTS,
  /* No top-level statement of types.ts reads an import while it evaluates. */
  safeSources: [],
});
