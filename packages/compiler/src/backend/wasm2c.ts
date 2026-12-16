/* A WasmGC → C translator: a whole program module the WasmGC backend
 * emits (`wasmModuleToC`, native-runner phase N0) — i32/i64/f32/f64,
 * linear memories (several: an engine-carrying module has two), tables
 * and call_indirect, call_ref, the GC instructions the emitter uses, host
 * imports — translated to one C file that links against the native runner
 * (packages/runtime/src/wasmnative/: the collector, the C host for
 * abi.ts's imports, the driver). Node is the oracle through the wasm
 * module: the C must do exactly what the module does. (A second, regex
 * profile translated the regex engine module for the legacy C runtime; it
 * went with that runtime at N4.)
 *
 * WHAT. A decoder for the module's sections (types incl. rec groups and
 * subtyping, imports, functions, tables, memories, globals, exports, the
 * start function, element and data segments, the name section) and a
 * per-function translator: the operand stack is tracked symbolically as C
 * expressions (pure ones fold, everything with an effect is materialized
 * into a fresh temporary, and a pending expression is materialized before
 * any write it reads from — a local, a global, or memory); control flow
 * lowers to labels and gotos. Anything outside the subset throws, so a
 * backend change that reaches a new instruction fails the native build
 * instead of producing wrong C.
 *
 * SEMANTICS kept. Integer arithmetic wraps (unsigned C arithmetic); shifts
 * take the count mod the width; division traps on zero and on MIN / -1;
 * float→int truncation traps on NaN and out-of-range (the saturating forms
 * clamp); min/max follow wasm (NaN-propagating, -0 < +0) not C's fmin;
 * every array access is bounds- and null-checked and traps as wasm does.
 * EVERY instruction that can trap (a load, a division, a field read, a
 * cast) is materialized where wasm executes it, so a trap can never move
 * past a host call that writes output. Float arithmetic must be compiled
 * without contraction (-ffp-contract=off) and without fast-math; the
 * runner's build line does both.
 *
 * GC. Objects come from the runner's collector (wasmnative/wn_gc.c:
 * non-moving mark-sweep, exact on the heap from the type tables emitted
 * here, conservative on the C stack), which collects inside an allocation
 * once a threshold is crossed. */

/* The translator lives in wasm2c/: c-literals, layout and body-state (shared
 * pieces); whole-program (the entry point); body, control,
 * variables-memory, numeric and gc (the per-function translation). */
export type { HostImportSig, WholeOptions } from "./wasm2c/whole-program.js";
export { RUNNER_ENTRIES, Wasm2cHostImportError, wasmModuleToC } from "./wasm2c/whole-program.js";
export type { AbsHeap, HeapType, Storage, VT } from "./wasm-decode.js";
