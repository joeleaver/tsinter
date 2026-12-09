/* Unit TY1's comment repoints (tools/split/ty1-types.mjs): [file, exact
 * text, replacement]. Each text must occur exactly once. A comment that
 * names frontend/types.ts together with the declaration it means names the
 * module now holding it: `frontend/types/<module>.ts`. Comments that say
 * only "types.ts maps X" (the mapper as a whole) are left for the C1
 * stale-comment pass, as are design docs and earlier units' codemods. */
const SRC = "packages/compiler/src";
const STACK = "tests/real-apps-top10/harness/stack-sample.mjs";

export const REPOINTS = [
  [`${SRC}/backend/wasm/generators.ts`, "`computeGenResultArms`\n * (frontend/types.ts)",
    "`computeGenResultArms`\n * (frontend/types/generators.ts)"],
  [`${SRC}/backend/wasm/generators.ts`, "`genResultRecord` (frontend/types.ts)",
    "`genResultRecord` (frontend/types/generators.ts)"],
  [`${SRC}/backend/wasm/generators.ts`, "mapType's own generator arm (types.ts)",
    "mapType's own generator arm (frontend/types/map-type.ts)"],
  [`${SRC}/diagnostics/diagnostic.ts`, "describeRecordMemberBlocker in frontend/types.ts",
    "describeRecordMemberBlocker in frontend/types/blockers.ts"],
  [`${SRC}/frontend/lowering/containers/bytes-new.ts`, "(frontend/types.ts maps it there alone)",
    "(frontend/types/map-type.ts maps it there alone)"],
  [`${SRC}/frontend/lowering/lowerer.ts`, "inside withMapperHook (types.ts)",
    "inside withMapperHook (types/record-groups.ts)"],
  // The stack sampler collapses the type mapper's frames by file path: the
  // mapper is now every module under frontend/types/.
  [STACK, "// frontend/types.js with counts between;", "// frontend/types/ with counts between;"],
  [STACK, "url.includes(\"frontend/types.js\")", "url.includes(\"frontend/types/\")"],
  [STACK, "{ console.log(`  … ${skipped} frames in frontend/types.js`); skipped = 0; }",
    "{ console.log(`  … ${skipped} frames in frontend/types/`); skipped = 0; }"],
  [STACK, "if (skipped > 0) console.log(`  … ${skipped} frames in frontend/types.js`);\n",
    "if (skipped > 0) console.log(`  … ${skipped} frames in frontend/types/`);\n"],
];
