/* Unit LC1's comment repoints (tools/split/lc1-lower-child-options.mjs):
 * [file, exact text, replacement]. Each text must occur exactly once. A
 * comment that named lower-child-options.ts names the module now holding
 * the code it means (`child-options/<module>.ts` from inside
 * frontend/lowering/, `lowering/child-options/<module>.ts` from
 * elsewhere), or the `child-options/` directory when it means the readers
 * as a whole. Dated design docs and earlier units' codemods are left as
 * written. */
const P = "packages/compiler/src";
const LOWERING = `${P}/frontend/lowering`;
const CP = `${P}/backend/wasm/assembler/expr/libcall/child-process.ts`;

export const REPOINTS = [
  [`${P}/backend/emission/emit-exprs.ts`, "// (lower-child-options.ts) are lowered for the WasmGC lanes only.",
    "// (lowering/child-options/) are lowered for the WasmGC lanes only."],
  [CP, "// raw) — lower-child-options.ts builds the rejection.",
    "// raw) — lowering/child-options/exec-file-async.ts builds the rejection."],
  [CP, "// (lower-child-options.ts) fences \"pipe\", so none of the",
    "// (lowering/child-options/spawn.ts) fences \"pipe\", so none of the"],
  [`${P}/backend/wasm/childprocb/exec-file.ts`, "* option VALUES (lower-child-options.ts): Node's synchronous checks in",
    "* option VALUES (lowering/child-options/): Node's synchronous checks in"],
  [`${LOWERING}/builtins/exec-file.ts`,
    "    // take) is read at run time (lower-child-options.ts), and every call\n" +
    "    // settles through that module's helper, so the rejection carries\n",
    "    // take) is read at run time (child-options/exec-file-norm.ts), and\n" +
    "    // every call settles through child-options/exec-file-async.ts's\n" +
    "    // helper, so the rejection carries\n"],
  [`${LOWERING}/builtins/exec-sync.ts`, "// overrides) is read at run time (lower-child-options.ts).",
    "// overrides) is read at run time (child-options/exec-sync.ts)."],
  [`${LOWERING}/builtins/spawn.ts`, "// with overrides) is read at run time (lower-child-options.ts).",
    "// with overrides) is read at run time (child-options/spawn.ts)."],
  [`${P}/frontend/types/node-options.ts`, " * when present (lower-child-options.ts). Keyed by ambient module. */",
    " * when present (lowering/child-options/). Keyed by ambient module. */"],
  [`${P}/frontend/types/map-type.ts`, "  // error's dynamic value (lower-child-options.ts lowerExecErrorMember).",
    "  // error's dynamic value (lowering/child-options/exec-error.ts,\n  // lowerExecErrorMember)."],
  [`${P}/ir/nodes/lib-fn/buffer-process.ts`, "   * rejection with its properties (lower-child-options.ts). `raw`",
    "   * rejection with its properties\n   * (lowering/child-options/exec-file-async.ts). `raw`"],
  [`${P}/ir/nodes/lib-fn/fs-sync-cp.ts`, "   * whose options are a record VALUE (lower-child-options.ts). */",
    "   * whose options are a record VALUE (lowering/child-options/spawn.ts). */"],
];
