/* A WasmGC → C translator. ONE translator, two profiles over the same
 * decoder and the same per-function translation:
 *
 *  - the REGEX profile (`wasmToC`, follow-up unit D, "native regex =
 *    wasm"): the small, closed subset the regex engine module uses (i32 and
 *    references only, no imports, passive data, function exports), emitted
 *    against the RxObj object model below. Its output is checked in
 *    (packages/runtime/src/scr_regex_engine.h, the legacy C runtime's
 *    regex engine). Its generator and drift test went with the C and
 *    LLVM backends at N4; the profile and the header go with the C
 *    runtime.
 *
 *  - the WHOLE-PROGRAM profile (`wasmModuleToC`, native-runner phase N0):
 *    a whole program module the WasmGC backend emits — i32/i64/f32/f64,
 *    linear memories (several: an engine-carrying module has two), tables
 *    and call_indirect, call_ref, the GC instructions the emitter uses,
 *    host imports — translated to one C file that links against the
 *    native runner (packages/runtime/src/wasmnative/: the collector, the
 *    C host for abi.ts's imports, the driver). Node is the oracle through
 *    the wasm module: the C must do exactly what the module does.
 *
 * WHY (regex). The WasmGC tier's regex compiler and matcher are wasm
 * functions built by this package (regex-compiler.ts, regex-interpreter.ts);
 * the build time runs them in-process (regex-buildtime.ts). The native lanes
 * need the SAME verdicts, messages, .source/.flags and match results, so
 * instead of a second, hand-written C engine they compile the very same
 * module's functions, translated here. One source of truth: an edit to the
 * wasm builders changes the native engine too.
 *
 * WHAT. A decoder for the module's sections (types incl. rec groups and
 * subtyping, imports, functions, tables, memories, globals, exports, the
 * start function, element and data segments, the name section) and a
 * per-function translator: the operand stack is tracked symbolically as C
 * expressions (pure ones fold, everything with an effect is materialized
 * into a fresh temporary, and a pending expression is materialized before
 * any write it reads from — a local, a global, or memory); control flow
 * lowers to labels and gotos. Anything outside a profile's subset throws,
 * so a builder change that reaches a new instruction fails the generator
 * (and the drift test, and the native lane's build) instead of producing
 * wrong C.
 *
 * SEMANTICS kept. Integer arithmetic wraps (unsigned C arithmetic); shifts
 * take the count mod the width; division traps on zero and on MIN / -1;
 * float→int truncation traps on NaN and out-of-range (the saturating forms
 * clamp); min/max follow wasm (NaN-propagating, -0 < +0) not C's fmin;
 * every array access is bounds- and null-checked and traps as wasm does.
 * In the whole-program profile EVERY instruction that can trap (a load, a
 * division, a field read, a cast) is materialized where wasm executes it,
 * so a trap can never move past a host call that writes output. Float
 * arithmetic must be compiled without contraction (-ffp-contract=off) and
 * without fast-math; the runner's build line does both.
 *
 * GC (regex). Objects live in one allocation list with a mark-and-sweep
 * collector the host calls at safe points (roots: the module's reference
 * globals). A trap calls the host's `scr_rx_trap()`.
 * GC (whole program). Objects come from the runner's collector
 * (wasmnative/wn_gc.c: non-moving mark-sweep, exact on the heap from the
 * type tables emitted here, conservative on the C stack), which collects
 * inside an allocation once a threshold is crossed. */

/* The translator lives in wasm2c/: c-literals, layout and body-state (shared
 * pieces); regex-subset, regex-profile and regex-prelude (the regex profile);
 * whole-program (the whole-program profile); body, control,
 * variables-memory, numeric and gc (the per-function translation). */
export type { Wasm2cOptions, Wasm2cResult } from "./wasm2c/regex-profile.js";
export { wasmToC } from "./wasm2c/regex-profile.js";
export type { HostImportSig, WholeOptions } from "./wasm2c/whole-program.js";
export { Wasm2cHostImportError, wasmModuleToC } from "./wasm2c/whole-program.js";
export type { AbsHeap, HeapType, Storage, VT } from "./wasm-decode.js";
