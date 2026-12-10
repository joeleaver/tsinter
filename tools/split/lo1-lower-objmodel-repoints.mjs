/* Unit LO1's comment repoints (tools/split/lo1-lower-objmodel.mjs): [file,
 * exact text, replacement]. Each text must occur exactly once. A comment
 * that named lower-objmodel.ts names the module now holding the code it
 * means (`objmodel/<module>.ts` from inside frontend/lowering/,
 * `lowering/objmodel/<module>.ts` from elsewhere), or the `objmodel/`
 * directory when it means the whole object-model lowering. Dated design
 * docs, SEMANTICS.md's site lists and earlier units' codemods are left as
 * written. */
const LOWERING = "packages/compiler/src/frontend/lowering";
const TYPES = "packages/compiler/src/frontend/types";

export const REPOINTS = [
  ["packages/compiler/src/backend/wasm/dynb/keys-order.ts", "in some module — lower-objmodel.ts guardDynKey",
    "in some module — lowering/objmodel/keys.ts guardDynKey"],
  [`${LOWERING}/ambient-globals.ts`, "(lower-objmodel.ts omActive):", "(objmodel/shared.ts omActive):"],
  [`${LOWERING}/integrity-views.ts`, "`om.delete` (lower-objmodel.ts)", "`om.delete` (objmodel/operators.ts)"],
  [`${LOWERING}/lower-integrity.ts`, "(lower-objmodel.ts, units U3 + U4)", "(objmodel/, units U3 + U4)"],
  [`${LOWERING}/exprs/expr-inner.ts`, "SEMANTICS.md S132 and units U3 + U4 (lower-objmodel.ts).",
    "SEMANTICS.md S132 and units U3 + U4 (objmodel/)."],
  [`${LOWERING}/exprs/expr-inner.ts`, "(lower-objmodel.ts collectEs5)", "(objmodel/es5-analysis.ts collectEs5)"],
  [`${LOWERING}/exprs/instanceof.ts`, "a dynamic constructor on the right (lower-objmodel.ts).",
    "a dynamic constructor on the right (objmodel/operators.ts)."],
  [`${LOWERING}/exprs/instanceof.ts`, "`Error` here is its dynamic value (lower-objmodel.ts).",
    "`Error` here is its dynamic value (objmodel/builtin-box.ts)."],
  [`${LOWERING}/lowerer.ts`, "// Symbol keys (lower-objmodel.ts): a program string LITERAL",
    "// Symbol keys (objmodel/keys.ts): a program string LITERAL"],
  [`${LOWERING}/lowerer.ts`, "Units U3 + U4 (lower-objmodel.ts): what the program's",
    "Units U3 + U4 (objmodel/es5-analysis.ts): what the program's"],
  [`${LOWERING}/lowerer.ts`, "// Symbol keys (lower-objmodel.ts): `Object.getOwnPropertySymbols(o)`",
    "// Symbol keys (objmodel/statics.ts): `Object.getOwnPropertySymbols(o)`"],
  [`${LOWERING}/exprs/element-access.ts`, "(lower-objmodel.ts symbolKeyOf;", "(objmodel/keys.ts symbolKeyOf;"],
  [`${LOWERING}/calls/signatures.ts`, "(lower-objmodel.ts collectWidenedArrays)",
    "(objmodel/widened-arrays.ts collectWidenedArrays)"],
  [`${LOWERING}/exprs/keyed-reads.ts`, "(lower-objmodel.ts guardDynKey;", "(objmodel/keys.ts guardDynKey;"],
  [`${TYPES}/mapper-ctx.ts`, "Units U3 + U4 (lower-objmodel.ts): the program's",
    "Units U3 + U4 (lowering/objmodel/es5-analysis.ts): the program's"],
  [`${TYPES}/mapper-ctx.ts`, "(collected before lowering, lower-objmodel.ts)",
    "(collected before lowering, lowering/objmodel/es5-analysis.ts)"],
  [`${TYPES}/map-type.ts`, "(lower-objmodel.ts builtinBoxPosition)",
    "(lowering/objmodel/builtin-box.ts builtinBoxPosition)"],
];
