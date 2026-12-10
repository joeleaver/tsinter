/* Unit LR1's comment repoints (tools/split/lr1-lower-regex.mjs): [file,
 * exact text, replacement]. Each text must occur exactly once. A comment
 * that named lower-regex.ts names the module now holding the code it
 * means (`regex/<module>.ts` from inside frontend/lowering/,
 * `lowering/regex/<module>.ts` from elsewhere). SEMANTICS.md's entries
 * and earlier units' codemods are left as written. */
const LOWERING = "packages/compiler/src/frontend/lowering";
const SRC = "packages/compiler/src";

export const REPOINTS = [
  [`${SRC}/coverage/surface-manifest.ts`, "// template or function replacement (lower-regex.ts); only other",
    "// template or function replacement (lowering/regex/replace.ts); only other"],
  [`${LOWERING}/lowerer.ts`, "`.groups` live in hidden companions (lower-regex.ts): every write to",
    "`.groups` live in hidden companions (regex/exec-companion.ts): every write to"],
  [`${LOWERING}/containers/string-regex.ts`, "// companions (lower-regex.ts execCompanionFor).",
    "// companions (regex/exec-companion.ts execCompanionFor)."],
  [`${LOWERING}/containers/string-regex.ts`, "// string-pattern template forms — lower-regex.ts.",
    "// string-pattern template forms — regex/replace.ts."],
  [`${LOWERING}/exprs/expr-inner.ts`, "// binding with hidden companions (lower-regex.ts).",
    "// binding with hidden companions (regex/exec-companion.ts)."],
  [`${SRC}/ir/nodes/intrinsics.ts`, "loop the frontend builds (lower-regex.ts), so no backend calls user",
    "loop the frontend builds (lowering/regex/replace.ts), so no backend calls user"],
];
