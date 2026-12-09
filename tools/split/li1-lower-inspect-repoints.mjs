/* Unit LI1's comment repoints (tools/split/li1-lower-inspect.mjs): [file,
 * exact text, replacement]. Each text must occur exactly once. A comment
 * that named lower-inspect.ts names the module now holding the code it
 * means (`inspect/<module>.ts` from inside frontend/lowering/,
 * `lowering/inspect/<module>.ts` from elsewhere), or the `inspect/`
 * directory when it means the whole spoke or code in several of its
 * modules. Dated design docs and earlier units' codemods are left as
 * written. */
const LOWERING = "packages/compiler/src/frontend/lowering";
const BACKEND = "packages/compiler/src/backend/wasm";

export const REPOINTS = [
  [`${BACKEND}/inspect.ts`, " * (lower-inspect.ts) owns the per-type TRAVERSAL",
    " * (lowering/inspect/) owns the per-type TRAVERSAL"],
  [`${BACKEND}/inspect.ts`, "fenced (lower-inspect.ts refuses accessor-carrying shapes",
    "fenced (lowering/inspect/support.ts refuses accessor-carrying shapes"],
  [`${BACKEND}/inspect.ts`, "frontend guarantees it — lower-inspect.ts concatenates",
    "frontend guarantees it — lowering/inspect/helper.ts concatenates"],
  [`${BACKEND}/assembler/expr/libcall/island-inspect.ts`, "(lower-inspect.ts's isBuffer checker-type gate",
    "(lowering/inspect/'s isBuffer checker-type gate"],
  [`${BACKEND}/emitter.ts`, "(lower-inspect.ts) drive them through", "(lowering/inspect/helper.ts) drive them through"],
  [`${LOWERING}/assert/equal.ts`, "lower-inspect precedent: the runtime", "inspect/ precedent: the runtime"],
  [`${LOWERING}/assert/equal.ts`, "only carrier (the lower-inspect\n", "only carrier (the inspect/\n"],
  [`${LOWERING}/surfaces.ts`, "(lower-inspect.ts: per-type", "(inspect/: per-type"],
  [`${LOWERING}/lowerer.ts`, "The util spoke (lower-inspect.ts):", "The util spoke (inspect/):"],
  [`${LOWERING}/calls/call-inner.ts`, "The util spoke (lower-inspect.ts) owns", "The util spoke (inspect/) owns"],
  ["packages/runtime/src/scr_inspect.c", "(lower-inspect.ts, the", "(lowering/inspect/helper.ts, the"],
  ["tests/harness/wasm-differential.test.ts", "(lower-inspect.ts's own", "(lowering/inspect/'s own"],
];
