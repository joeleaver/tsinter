/* Unit IV1's comment repoints (tools/split/iv1-island-views.mjs): [file,
 * exact text, replacement]. Each text must occur exactly once. A comment
 * that named island-views.ts names the module now holding the code it
 * means (`island-views/<module>.ts` from inside frontend/lowering/,
 * `lowering/island-views/<module>.ts` from elsewhere). Dated design docs,
 * the round-3 survey and earlier units' codemods are left as written. */
const LOWERING = "packages/compiler/src/frontend/lowering";
const TEST = "packages/compiler/test";

export const REPOINTS = [
  ["packages/compiler/src/backend/wasm/dyn.ts", "closures the frontend built per static type (island-views.ts) — for",
    "closures the frontend built per static type (lowering/island-views/view-factory.ts) — for"],
  [`${LOWERING}/width-copy-fresh.ts`, "// (island-views.ts) runs only for a store through that view, which",
    "// (island-views/view-factory.ts) runs only for a store through that view, which"],
  [`${LOWERING}/integrity-views.ts`, "(island-views.ts viewFactory, class-views.ts",
    "(island-views/view-factory.ts viewFactory, class-views.ts"],
  [`${LOWERING}/width-uses.ts`, " * (island-views.ts) — dynamic code reaches it through the view, whose",
    " * (island-views/view-factory.ts) — dynamic code reaches it through the view, whose"],
  [`${LOWERING}/width-uses.ts`, "// A view's own accessors (island-views.ts) write only the fresh",
    "// A view's own accessors (island-views/view-factory.ts) write only the fresh"],
  [`${LOWERING}/class-views.ts`, "(island-views.ts viewFactory) over the",
    "(island-views/view-factory.ts viewFactory) over the"],
  [`${LOWERING}/integrity-writes.ts`, "// The FROZEN view factories (island-views.ts viewFactory), by name.",
    "// The FROZEN view factories (island-views/view-factory.ts viewFactory), by name."],
  [`${TEST}/wasm-smalls-u2.test.ts`, "// copy (island-views.ts); Node answers",
    "// copy (frontend/lowering/island-views/pass.ts); Node answers"],
  [`${TEST}/wasm-top10-rea-recursive-view.test.ts`, "(nestsNodeClassShape, island-views.ts)",
    "(nestsNodeClassShape, frontend/lowering/island-views/view-of.ts)"],
];
