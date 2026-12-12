/* The `backend` option's run-time check. Since N4 (native) the type allows
 * only "wasm" and "wasm-native", but an untyped caller (JavaScript, a cast,
 * a stale harness) can still pass "c" or "llvm". Those are refused by
 * name, in the CLI's words (packages/cli/src/main.ts), never mapped to a
 * WasmGC lane: what a build makes differs. */

/** The backends N4 (native) removed, and what each was. */
const REMOVED_BACKENDS: Readonly<Record<string, string>> = {
  c: "the C backend",
  llvm: "the LLVM backend",
};

/** Throws unless `backend` is undefined, "wasm" or "wasm-native". */
export function checkBackendOption(backend: unknown): void {
  if (backend === undefined || backend === "wasm" || backend === "wasm-native") return;
  if (typeof backend === "string" && Object.hasOwn(REMOVED_BACKENDS, backend)) {
    throw new Error(
      `scriptc: backend "${backend}" was removed at N4 (native): ${REMOVED_BACKENDS[backend]} is gone; the native build is wasm-native (the default), and backend takes wasm or wasm-native`,
    );
  }
  throw new Error(`scriptc: unknown backend ${JSON.stringify(backend)} (supported: wasm-native, the default, and wasm)`);
}
