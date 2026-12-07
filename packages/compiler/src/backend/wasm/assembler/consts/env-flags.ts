/* Debug and A/B switches of the wasm emitter, read from the environment
 * once, when the compiler loads. */

/** TSINTER_WASM_FLAT_CHECK=1: every no-test read of a filled flat shadow
 * also re-flattens the binding and traps unless the two agree — the
 * debug check that no write skipped the bindingSet funnel. */
export const FLAT_CHECK = process.env["TSINTER_WASM_FLAT_CHECK"] === "1";

/** Perf unit P1: SCRIPTC_WASM_NO_LITPOOL=1 builds each string literal at
 * every evaluation again (A/B). */
export const NO_LITPOOL = process.env["SCRIPTC_WASM_NO_LITPOOL"] === "1";

/** Perf unit P1: SCRIPTC_WASM_NO_I32=1 turns integer lowering off (A/B). */
export const NO_I32 = process.env["SCRIPTC_WASM_NO_I32"] === "1";

/** Perf unit P1's pooled-literal audit (pushStrLitInto). */
export const LIT_CHECK = process.env["SCRIPTC_WASM_LIT_CHECK"] === "1";
