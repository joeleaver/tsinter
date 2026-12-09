/* Unit B1's comment repoints (tools/split/b1-lower-builtins.mjs): [file,
 * exact text, replacement]. Each text must occur exactly once. A comment
 * that named lower-builtins.ts names the module now holding the code it
 * means: `lowering/builtins/<module>.ts`. Dated design docs (their line
 * cites), SEMANTICS.md's site lists, test names and earlier units'
 * codemods are left as written. */
const BACKEND = "packages/compiler/src/backend/wasm";
const TEST = "packages/compiler/test";

export const REPOINTS = [
  [`${BACKEND}/strings.ts`, "spread both lower to `array<f64>` — lower-builtins.ts)",
    "spread both lower to `array<f64>` — lowering/builtins/string-statics.ts)"],
  [`${BACKEND}/strings.ts`, "exists: lower-builtins.ts's own \"lastIndexOf with a fromIndex",
    "exists: lowering/builtins/string-statics.ts's own \"lastIndexOf with a fromIndex"],
  [`${BACKEND}/fs-ladders.ts`, "(lower-builtins.ts's \"mkdtemp\" case)", "(lowering/builtins/fs-ladder.ts's \"mkdtemp\" case)"],
  [`${BACKEND}/fs-ladders.ts`, "(lower-builtins.ts's \"read\" case)", "(lowering/builtins/fs-ladder.ts's \"read\" case)"],
  [`${BACKEND}/assembler/expr/libcall/errors-regex.ts`, "(lower-builtins.ts's lowerErrorCodeProperty)",
    "(lowering/builtins/extra-properties.ts's lowerErrorCodeProperty)"],
  [`${BACKEND}/json.ts`, "is FRONTEND-fenced (lower-builtins.ts, \"JSON.parse with a reviver\")",
    "is FRONTEND-fenced (lowering/builtins/json.ts, \"JSON.parse with a reviver\")"],
  [`${BACKEND}/json.ts`, "both stay FRONTEND-fenced (lower-builtins.ts)", "both stay FRONTEND-fenced (lowering/builtins/json.ts)"],
  [`${BACKEND}/jsonb/cursor.ts`, "FRONTEND-fenced (lower-builtins.ts, \"JSON.parse with a reviver\")",
    "FRONTEND-fenced (lowering/builtins/json.ts, \"JSON.parse with a reviver\")"],
  ["packages/compiler/ambient/scriptc-node-fallback.d.ts", "reads of it in lower-builtins.ts)",
    "reads of it in lowering/builtins/fs-watch-dirent.ts)"],
  [`${TEST}/wasm-host-ladders-p6.test.ts`, "(lower-builtins.ts's `lowerFsLadderCall`)",
    "(lowering/builtins/fs-ladder.ts's `lowerFsLadderCall`)"],
  [`${TEST}/wasm-host-process-p3.test.ts`, "(lower-builtins.ts's own\n  // \"process.isTTY\" libCall",
    "(lowering/builtins/process-properties.ts's own\n  // \"process.isTTY\" libCall"],
];
