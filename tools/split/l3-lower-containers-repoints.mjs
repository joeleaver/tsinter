/* Unit L3's comment repoints (tools/split/l3-lower-containers.mjs): [file,
 * exact text, replacement]. Each text must occur exactly once. A comment
 * that named lower-containers.ts names the module now holding the code it
 * means: `containers/<module>.ts` from frontend/lowering,
 * `lowering/containers/…` from anywhere else. lower-dyn-walks.ts's note
 * that it was moved OUT of lower-containers.ts is history and stays. */
const BACKEND = "packages/compiler/src/backend";
const LOWERING = "packages/compiler/src/frontend/lowering";

export const REPOINTS = [
  [`${BACKEND}/wasm/arrays.ts`, "join element fence (lower-containers.ts) —", "join element fence (lowering/containers/array-method.ts) —"],
  [`${BACKEND}/wasm/arrays.ts`, "(lower-containers.ts's toSpliced lowering:", "(lowering/containers/array-method.ts's toSpliced lowering:"],
  [`${BACKEND}/wasm/assembler/expr/generators-regex.ts`, "regex is args[0] — lower-containers.ts's own construction,", "regex is args[0] — lowering/containers/string-regex.ts's own construction,"],
  [`${BACKEND}/wasm/assembler/libcall-node/buffer.ts`, "strLit (lower-containers.ts's bufEncoding fence)", "strLit (lowering/containers/buffer-instance.ts's bufEncoding fence)"],
  [`${BACKEND}/wasm/assembler/walk/function.ts`, "`Array.from(s)`, lower-containers.ts buildStrCharsFn", "`Array.from(s)`, lowering/containers/array-from.ts buildStrCharsFn"],
  [`${BACKEND}/wasm/stream.ts`, "spellings lower-containers.ts's `knownBufEncoding`", "spellings lowering/containers/buffer-instance.ts's `knownBufEncoding`"],
  [`${BACKEND}/wasm/typed/data-view.ts`, "own `le` field in lower-containers.ts). */", "own `le` field in lowering/containers/bytes-methods.ts). */"],
  [`${LOWERING}/calls/object-static.ts`, "returning the target — lower-containers owns the matrix.", "returning the target — containers/index-capture.ts owns the matrix."],
  [`${LOWERING}/calls/object-static.ts`, "(lowerObjectIterOverIndexShape in lower-containers).", "(lowerObjectIterOverIndexShape in containers/object-iter.ts)."],
  [`${LOWERING}/dyn-copy-fresh.ts`, "The dynamic Object.fromEntries (lower-containers.ts) builds", "The dynamic Object.fromEntries (containers/from-entries.ts) builds"],
  [`${LOWERING}/exprs/intrinsic-property.ts`, "slice is a call (lower-containers.ts).", "slice is a call (containers/bytes-methods.ts)."],
  [`${LOWERING}/exprs/regex-groups.ts`, "the claim lower-containers\n    // makes)", "the claim containers/string-regex.ts\n    // makes)"],
  [`${LOWERING}/lower-builtins.ts`, "erased at construction (lower-containers.ts), so", "erased at construction (containers/bytes-new.ts), so"],
  [`${LOWERING}/lower-dyn-walks.ts`, "other dyn method receivers in lower-containers.ts. Moved out of", "other dyn method receivers in containers/dyn-receivers.ts. Moved out of"],
  [`${LOWERING}/lowerer.ts`, "in lower-containers.ts): lowerMemberRecv", "in containers/tuple-receivers.ts): lowerMemberRecv"],
  [`${LOWERING}/stmts/for-of.ts`, "the index or the [index, element] pair (lower-containers).", "the index or the [index, element] pair (containers/for-of-iters.ts)."],
  [`${LOWERING}/stmts/for-of.ts`, "live-iteration contract (lower-containers).", "live-iteration contract (containers/for-of-map-set.ts)."],
  [`${LOWERING}/stmts/for-of.ts`, "index walk (lower-containers).", "index walk (containers/for-of-iters.ts)."],
  [`${LOWERING}/tuple-array-casts.ts`, "a receiver lower-containers.ts already proved", "a receiver containers/array-method.ts already proved"],
  [`${LOWERING}/width-instances.ts`, "the same way, lower-containers.ts hofCallbackArg.", "the same way, containers/hof.ts hofCallbackArg."],
  ["packages/compiler/test/wasm-emitter.test.ts", "real TS source (lower-containers.ts's\n", "real TS source (lowering/containers/string-regex.ts's\n"],
  ["tests/harness/wasm-differential.test.ts",
    "file: \"packages/compiler/src/frontend/lowering/lower-containers.ts\",",
    "file: \"packages/compiler/src/frontend/lowering/containers/object-iter.ts\","],
];
