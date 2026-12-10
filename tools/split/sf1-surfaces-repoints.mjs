/* Unit SF1's comment repoints (tools/split/sf1-surfaces.mjs): [file, exact
 * text, replacement]. Each text must occur exactly once. A comment that
 * named surfaces.ts names the module now holding the code it means
 * (`surfaces/<module>.ts` from inside frontend/lowering/,
 * `lowering/surfaces/<module>.ts` from elsewhere). A comment that named a
 * line range of surfaces.ts names the modules holding what it meant.
 * SEMANTICS.md's dated register entries, comments inside the moved
 * declarations (a pure move leaves their text alone), and earlier units'
 * codemods are left as written. */
const SRC = "packages/compiler/src";
const LOWERING = `${SRC}/frontend/lowering`;
const BACKEND = `${SRC}/backend/wasm`;
const INVOKE_RAW = `${BACKEND}/dynb/invoke-raw.ts`;
const NET = `${LOWERING}/server/net-module.ts`;

export const REPOINTS = [
  [`${BACKEND}/typed-equals.ts`, "(surfaces.ts's ASSERT_LOOSE_HINT)", "(lowering/surfaces/fence-hints.ts's ASSERT_LOOSE_HINT)"],
  [`${BACKEND}/dyn.ts`, "— surfaces.ts's ISLAND_SURFACE table declares", "— lowering/surfaces/island.ts's ISLAND_SURFACE table declares"],
  [`${BACKEND}/assembler/coerce/to-number.ts`, "— surfaces.ts's own note,", "— lowering/surfaces/island.ts's own note,"],
  [`${BACKEND}/assembler/expr/jsop/calls.ts`, "— surfaces.ts's own\n", "— lowering/surfaces/island.ts's own\n"],
  [INVOKE_RAW, "out-of-range → undefined — surfaces.ts's own note:", "out-of-range → undefined — lowering/surfaces/island.ts's own note:"],
  [INVOKE_RAW, "// surfaces.ts's ISLAND_SURFACE table declares", "// lowering/surfaces/island.ts's ISLAND_SURFACE table declares"],
  [`${LOWERING}/lowerer.ts`, "builtinModuleConstOf in surfaces.ts).", "builtinModuleConstOf in surfaces/module-lookup.ts)."],
  [`${SRC}/coverage/surface-manifest.ts`, "(lowering/surfaces.ts), and", "(lowering/surfaces/ambient.ts), and"],
  [`${SRC}/library/fence-eval.ts`, "(frontend/lowering/surfaces.ts), so", "(frontend/lowering/surfaces/ambient.ts), so"],
  [`${LOWERING}/island-views.ts`, "(surfaces.ts's\n", "(surfaces/provenance.ts's\n"],
  [`${LOWERING}/stub-builtins.ts`, "(surfaces.ts's stdlib alias)", "(surfaces/provenance.ts's stdlib alias)"],
  [`${LOWERING}/lower-objmodel.ts`, "`const g = globalThis`, surfaces.ts\n", "`const g = globalThis`, surfaces/provenance.ts\n"],
  [`${SRC}/frontend/program/import-targets.ts`, "(surfaces.ts registers it;", "(lowering/surfaces/provenance.ts registers it;"],
  [`${LOWERING}/lower-regex.ts`, "second half (surfaces.ts).", "second half (surfaces/provenance.ts)."],
  [`${LOWERING}/lower-dgram.ts`, "— the surfaces.ts\n", "— the surfaces/module-fns.ts\n"],
  [NET, "— the surfaces.ts table's", "— the surfaces/module-fns.ts table's"],
  [NET, "ordinary surfaces.ts table entries", "ordinary surfaces/module-fns.ts table entries"],
  [`${LOWERING}/lower-assert.ts`, "with the surfaces.ts hints)", "with the surfaces/fence-hints.ts hints)"],
  [`${SRC}/ir/nodes/types.ts`, "+ surfaces.ts:1407-1412 +", "+ lowering/surfaces/fence-hints.ts + surfaces/provenance.ts +"],
  ["tests/harness/island-surface.test.ts", "(frontend/lowering/surfaces.ts)", "(frontend/lowering/surfaces/island.ts)"],
];
