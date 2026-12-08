/* Unit M1's comment repoints (tools/split/m1-lower-modules.mjs): [file,
 * exact text, replacement]. Each text must occur exactly once. A comment
 * that named lower-modules.ts names the module now holding the code it
 * means: `modules/<module>.ts` from frontend/lowering. Dated design docs
 * (docs/design/location-independent-bytes.md's line cites) and earlier
 * units' codemods are left as written. */
const LOWERING = "packages/compiler/src/frontend/lowering";

export const REPOINTS = [
  [`${LOWERING}/erased-default-export.ts`, "Collection (lower-modules.ts collectGlobals) therefore", "Collection (modules/globals.ts collectGlobals) therefore"],
  [`${LOWERING}/fence-accounting.ts`, "sites (lower-modules.ts\n *   deferJsCollectionDiags)", "sites (modules/var-globals.ts\n *   deferJsCollectionDiags)"],
  [`${LOWERING}/classes/decorators.ts`, "the\n   * lower-modules interleave places", "the\n   * modules/file-init.ts interleave places"],
  [`${LOWERING}/lowerer.ts`, "pc-json (lower-modules.ts collectJsonImports)", "pc-json (modules/json-imports.ts collectJsonImports)"],
  [`${LOWERING}/stmts/var-decl.ts`, "and lower-modules'\n    // file-scope evolving-array rule)", "and modules/globals.ts'\n    // file-scope evolving-array rule)"],
];
