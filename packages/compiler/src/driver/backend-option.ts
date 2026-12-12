/* The `backend` option's run-time check. Since N4 (native) the type allows
 * only "wasm" and "wasm-native", but an untyped caller (JavaScript, a cast,
 * a stale harness) can still pass "c" or "llvm". Those are refused by
 * name, in the CLI's words (packages/cli/src/main.ts), never mapped to a
 * WasmGC lane: what a build makes differs. compile() reports the refusal
 * as an SC3001 diagnostic, like its other option refusals; analyze(),
 * whose result has no failure shape, throws it. */

/** The backends N4 (native) removed, and what each was. */
const REMOVED_BACKENDS: Readonly<Record<string, string>> = {
  c: "the C backend",
  llvm: "the LLVM backend",
};

/** A value of any type, printed for a message without throwing (a Symbol
 * or a BigInt defeats JSON.stringify; an object's toString may throw). */
function describeValue(v: unknown): string {
  try {
    return typeof v === "string" ? JSON.stringify(v) : String(v);
  } catch {
    return `a ${typeof v} value`;
  }
}

/** Why `backend` is refused, with its SC3001 kind, or null when it is
 * undefined, "wasm" or "wasm-native". */
export function backendOptionRefusal(backend: unknown): { message: string; kind: string } | null {
  if (backend === undefined || backend === "wasm" || backend === "wasm-native") return null;
  if (typeof backend === "string" && Object.hasOwn(REMOVED_BACKENDS, backend)) {
    return {
      message: `scriptc: backend "${backend}" was removed at N4 (native): ${REMOVED_BACKENDS[backend]} is gone; the native build is wasm-native (the default), and backend takes wasm or wasm-native`,
      kind: "backend:removed",
    };
  }
  return {
    message: `scriptc: unknown backend ${describeValue(backend)} (supported: wasm-native, the default, and wasm)`,
    kind: "backend:unknown",
  };
}

/** Throws the refusal unless `backend` is undefined, "wasm" or
 * "wasm-native" (analyze()). */
export function checkBackendOption(backend: unknown): void {
  const refusal = backendOptionRefusal(backend);
  if (refusal !== null) throw new Error(refusal.message);
}
