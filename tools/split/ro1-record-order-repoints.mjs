/* Unit RO1's comment repoints (tools/split/ro1-record-order.mjs): [file,
 * exact text, replacement]. Each text must occur exactly once. A comment
 * that named record-order.ts names the module now holding the code it
 * means (`record-order/<module>.ts` from inside frontend/lowering/,
 * `lowering/record-order/<module>.ts` from elsewhere), or the
 * `record-order/` directory when it means GH #132's order bookkeeping as a
 * whole. Earlier units' codemods are left as written. */
const LOWERING = "packages/compiler/src/frontend/lowering";
const SRC = "packages/compiler/src";
const TEST = "packages/compiler/test";

export const REPOINTS = [
  [`${LOWERING}/fresh-literal-keys.ts`, "(record-order.ts orderNoteLiteral):",
    "(record-order/literals.ts orderNoteLiteral):"],
  // The `%ord.<n>` helpers are lifted by every module of record-order/.
  [`${LOWERING}/width-copy-tables.ts`, "own-key order bookkeeping (record-order.ts): it reads",
    "own-key order bookkeeping (record-order/): it reads"],
  [`${LOWERING}/exprs/dispatch.ts`, "Node's (record-order.ts) — the write itself",
    "Node's (record-order/writes.ts) — the write itself"],
  // A literal's order note, spreads included, is record-order/literals.ts's.
  [`${LOWERING}/exprs/object-literal-members.ts`, "included; record-order.ts decides when",
    "included; record-order/literals.ts decides when"],
  [`${LOWERING}/inspect/helper.ts`, "explicit undefined (record-order.ts), so its",
    "explicit undefined (record-order/), so its"],
  // The hybrid's merged walk is orderedFieldStmts's.
  [`${LOWERING}/inspect/helper.ts`, "(record-order.ts's merged walk)",
    "(record-order/key-walk.ts's merged walk)"],
  [`${SRC}/frontend/types/record-type.ts`, "own order (record-order.ts),",
    "own order (lowering/record-order/),"],
  [`${SRC}/ir/nodes/expr/dyn.ts`, "S091 key rule (lowering/record-order.ts).",
    "S091 key rule (lowering/record-order/)."],
  [`${SRC}/ir/nodes/classes.ts`, "(record-order.ts orderedShape;",
    "(lowering/record-order/shape.ts orderedShape;"],
  [`${TEST}/wasm-gh132-optional-key-order.test.ts`, "dynamic view (frontend/lowering/record-order.ts).",
    "dynamic view (frontend/lowering/record-order/)."],
  [`${TEST}/wasm-gh143-optional-undefined-any.test.ts`, "own keys (record-order.ts):",
    "own keys (lowering/record-order/):"],
  [`${TEST}/wasm-gh235-literal-key-order.test.ts`, "key order (record-order.ts), so an",
    "key order (lowering/record-order/), so an"],
  ["SEMANTICS.md", "(`frontend/lowering/record-order.ts`): every key surface",
    "(`frontend/lowering/record-order/`): every key surface"],
  ["SEMANTICS.md", "(`frontend/lowering/record-order.ts`, S041's GH #132 amendment)",
    "(`frontend/lowering/record-order/`, S041's GH #132 amendment)"],
];
