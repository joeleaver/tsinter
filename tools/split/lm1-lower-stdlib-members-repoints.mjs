/* Unit LM1's comment repoints (tools/split/lm1-lower-stdlib-members.mjs):
 * [file, exact text, replacement]. Each text must occur exactly once. A
 * comment that named lower-stdlib-members.ts names the module now holding
 * the code it means (`stdlib-members/<module>.ts` from inside
 * frontend/lowering/, `lowering/stdlib-members/` from elsewhere), or the
 * `stdlib-members/` directory when it means the whole Step 2B lowering.
 * Earlier units' codemods are left as written. */
const LOWERING = "packages/compiler/src/frontend/lowering";

export const REPOINTS = [
  [`${LOWERING}/calls/call-inner.ts`, "// own, desugared onto existing ones (lower-stdlib-members.ts).",
    "// own, desugared onto existing ones (stdlib-members/)."],
  [`${LOWERING}/calls/has-own.ts`, "// names plus the overflow keys (lower-stdlib-members.ts).",
    "// names plus the overflow keys (stdlib-members/object-statics.ts)."],
  [`${LOWERING}/calls/proto-methods.ts`, "// `n.toString(radix)` — Step 2B (lower-stdlib-members.ts).",
    "// `n.toString(radix)` — Step 2B (stdlib-members/numbers.ts)."],
  [`${LOWERING}/classes/new.ts`, "// Step 2B: any other iterable seed [...x] reads (lower-stdlib-members.ts).",
    "// Step 2B: any other iterable seed [...x] reads (stdlib-members/iterables.ts)."],
  [`${LOWERING}/containers/array-from.ts`, "// Step 2B: iterable sources, with or without a mapper (lower-stdlib-members.ts).",
    "// Step 2B: iterable sources, with or without a mapper (stdlib-members/iterables.ts)."],
  ["packages/compiler/test/wasm-stdlib-members.test.ts", " * lowered in lower-stdlib-members.ts and their neighbours — string",
    " * lowered in lowering/stdlib-members/ and their neighbours — string"],
];
