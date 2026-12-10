/* Unit DI1's comment repoints (tools/split/di1-diagnostic.mjs): [file,
 * exact text, replacement]. Each text must occur exactly once. A comment
 * that named diagnostics/diagnostic.ts names the module now holding what
 * it means, or the `diagnostics/registry/` directory when it means the
 * whole registry. Earlier units' codemods are left as written. */
export const REPOINTS = [
  ["packages/compiler/src/coverage/surface-manifest.ts", "the diagnostics registry (diagnostic.ts), the",
    "the diagnostics registry (diagnostics/registry/), the"],
  ["packages/runtime/src/scr_library.c", "(diagnostics/diagnostic.ts —",
    "(diagnostics/registry/library.ts —"],
  ["SEMANTICS.md", "`.code` \"SC1090\" — diagnostic.ts's own \"generic fallback;",
    "`.code` \"SC1090\" — diagnostics/registry/unsupported.ts's own \"generic fallback;"],
];
