/* Unit LIS1's comment repoints (tools/split/lis1-lower-island.mjs): [file,
 * exact text, replacement]. Each text must occur exactly once. A comment
 * that named lower-island.ts names the module now holding the code it
 * means (`island/<module>.ts` from inside frontend/lowering/,
 * `lowering/island/<module>.ts` from elsewhere), or the `island/`
 * directory when it means the whole island-boundary lowering. A line
 * number into lower-island.ts (already stale) becomes the function it
 * meant; a comment that credited lower-island.ts with code living
 * elsewhere names where that code is. Dated design docs, SEMANTICS.md's
 * site lists and earlier units' codemods are left as written. */
const LOWERING = "packages/compiler/src/frontend/lowering";
const WASM = "packages/compiler/src/backend/wasm";

export const REPOINTS = [
  // Unit A2's Object.create shape is built by calls/object-static.ts.
  [`${WASM}/assembler/ir-facts.ts`, "\"create\" over globalGet(\"Object\"), the shape lower-island.ts builds.",
    "\"create\" over globalGet(\"Object\"), the shape lowering/calls/object-static.ts builds."],
  [`${WASM}/assembler/expr/jsop/call-method.ts`, "// lower-island.ts:365–366): `Promise.resolve()`, ALWAYS",
    "// lowering/island/dynamic-import.ts lowerOwnModuleImport): `Promise.resolve()`, ALWAYS"],
  [`${WASM}/assembler/expr/jsop/call-method.ts`, "// (lower-island.ts:379) — `Promise.resolve().then(builder)`.",
    "// (lowering/island/dynamic-import.ts lowerOwnModuleImport) — `Promise.resolve().then(builder)`."],
  [`${WASM}/emitter.ts`, "`Promise.resolve().then(builder)` (lower-island.ts:365–380) and",
    "`Promise.resolve().then(builder)` (lowering/island/dynamic-import.ts lowerOwnModuleImport) and"],
  [`${WASM}/emitter.ts`, "THE IMPORT SPINE IS HELD FIXED. lower-island.ts's lowerOwnModuleImport",
    "THE IMPORT SPINE IS HELD FIXED. lowering/island/dynamic-import.ts's lowerOwnModuleImport"],
  [`${WASM}/assembler/promise/dyn-adopt.ts`, "step with lower-island.ts's lowerOwnModuleImport.",
    "step with lowering/island/dynamic-import.ts's lowerOwnModuleImport."],
  [`${WASM}/assembler/dyn/from.ts`, "`promise<jsval>` (lower-island.ts:\n        // 371),",
    "`promise<jsval>` (lowering/island/\n        // dynamic-import.ts lowerOwnModuleImport),"],
  [`${WASM}/assembler/expr/libcall/math-string.ts`, "(lower-island.ts's fold, one",
    "(lowering/island/method-calls.ts's fold, one"],
  [`${WASM}/assembler/promise/island-bridge.ts`, "(lower-island.ts:318, :380).",
    "(lowering/island/fetch.ts lowerFetchCall, lowering/island/dynamic-import.ts)."],
  [`${WASM}/assembler/expr/jsop/calls.ts`, "// (lower-island.ts) and the plain spelling",
    "// (lowering/island/marshal-in.ts islandRegexpOf) and the plain spelling"],
  // The engine-destructuring helpers are stmts/jsval-patterns.ts's.
  [`${WASM}/assembler/fn-eval/parser.ts`, "the compiler's OWN synthesis (lower-island.ts's destructuring helpers\n * and trap-fn producer)",
    "the compiler's OWN synthesis (lowering/stmts/jsval-patterns.ts's destructuring\n * helpers and lowering/island/dynamic-import.ts's trap-fn producer)"],
  [`${WASM}/assembler/expr/jsop/values.ts`, "// lower-island.ts's namespace/object-literal builders, all",
    "// lowering/island/'s namespace/object-literal builders, all"],
  [`${WASM}/assembler/expr/jsop/values.ts`, "and lower-island.ts's own \"this",
    "and lowering/island/fetch.ts's own \"this"],
  [`${WASM}/assembler/expr/jsop/values.ts`, "// (lower-island.ts lowerMathArgs, board #263).",
    "// (lowering/island/method-calls.ts lowerMathArgs, board #263)."],
  [`${LOWERING}/fn-box-facts.ts`, "one box per definition (lower-island.ts). */",
    "one box per definition (island/marshal-in.ts). */"],
  [`${LOWERING}/exprs/expr-inner.ts`, "// One stub per definition (lower-island.ts stubByDefinition): the",
    "// One stub per definition (island/marshal-in.ts stubByDefinition): the"],
  [`${LOWERING}/surfaces/math-number.ts`, "arguments answer its ∓Infinity seed, lower-island.ts), hypot is one",
    "arguments answer its ∓Infinity seed, island/method-calls.ts), hypot is one"],
  [`${LOWERING}/server/shared.ts`, "the spoke-module pattern, like lower-island.ts):",
    "the spoke-module pattern, like island/):"],
  [`${LOWERING}/lower-regex.ts`, "(lower-island.ts islandRegexpOf)", "(island/marshal-in.ts islandRegexpOf)"],
  ["tests/harness/wasm-differential.test.ts", "// (lower-island.ts:365–380 — `globalGet(\"Promise\")` →",
    "// (lowering/island/dynamic-import.ts lowerOwnModuleImport — `globalGet(\"Promise\")` →"],
];
