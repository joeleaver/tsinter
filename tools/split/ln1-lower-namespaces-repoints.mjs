/* Unit LN1's comment repoints (tools/split/ln1-lower-namespaces.mjs):
 * [file, exact text, replacement]. Each text must occur exactly once. A
 * comment that named lower-namespaces.ts names the module now holding the
 * code it means (`namespaces/<module>.ts` from inside frontend/lowering/,
 * `lowering/namespaces/<module>.ts` from elsewhere), or the `namespaces/`
 * directory when it means the whole namespace lowering. Earlier units'
 * codemods are left as written. */
const LOWERING = "packages/compiler/src/frontend/lowering";
const PROGRAM = "packages/compiler/src/frontend/program";
const WASM = "packages/compiler/src/backend/wasm";

export const REPOINTS = [
  [`${WASM}/lib-budget.ts`, "/** A namespace member function (lower-namespaces.ts nsPathPrefix): its",
    "/** A namespace member function (lowering/namespaces/collect.ts\n * nsPathPrefix): its"],
  [`${LOWERING}/lowerer.ts`, "   * members keep the ReferenceError/fence paths (lower-namespaces.ts). */",
    "   * members keep the ReferenceError/fence paths (namespaces/). */"],
  [`${LOWERING}/lowerer.ts`, "    // lower-namespaces.ts); a no-op for programs without namespaces.",
    "    // namespaces/order-fences.ts); a no-op for programs without namespaces."],
  [`${LOWERING}/exprs/expr-inner.ts`, "      // every non-import= binding — see lower-namespaces.ts).",
    "      // every non-import= binding — see namespaces/order-fences.ts)."],
  [`${LOWERING}/exprs/expr-inner.ts`, "      // by the namespace source-order fences (lower-namespaces.ts).",
    "      // by the namespace source-order fences (namespaces/order-fences.ts)."],
  [`${LOWERING}/calls/call-inner.ts`, "    // namespace source-order fences (lower-namespaces.ts).",
    "    // namespace source-order fences (namespaces/order-fences.ts)."],
  [`${LOWERING}/classes/new.ts`, "      // namespace source-order fences (lower-namespaces.ts).",
    "      // namespace source-order fences (namespaces/order-fences.ts)."],
  [`${LOWERING}/stmts/dispatch.ts`, "    // and mutable-target aliases fence (lower-namespaces.ts).",
    "    // and mutable-target aliases fence (namespaces/references.ts)."],
  [`${LOWERING}/ambient-globals.ts`, " * lowering of lower-namespaces.ts (nsUndefRead), guarded here: when the",
    " * lowering of namespaces/ambient-reads.ts (nsUndefRead), guarded here: when the"],
  [`${LOWERING}/modules/files.ts`, "        // the init body in source order) — lower-namespaces.ts.",
    "        // the init body in source order) — namespaces/collect.ts."],
  [`${PROGRAM}/module-edges.ts`, "        // fences what it cannot honor (lower-namespaces.ts). Only the",
    "        // fences what it cannot honor (lowering/namespaces/). Only the"],
  [`${PROGRAM}/import-edges.ts`, "      // the exporter's own registrations (lower-namespaces.ts's\n      // module-namespace paths);",
    "      // the exporter's own registrations (lowering/namespaces/\n      // references.ts's module-namespace paths);"],
  ["packages/compiler/test/wasm-undefread.test.ts", " * lower-namespaces.ts, lower-enums.ts) that already lower to",
    " * lowering/namespaces/ambient-reads.ts, lower-enums.ts) that already lower to"],
];
