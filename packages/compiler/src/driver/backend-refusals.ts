/* The WasmGC backend's tier refusal as a diagnostic. */

import { WasmUnsupportedError } from "../backend/wasm/emitter.js";
import type { ScrDiagnostic } from "../diagnostics/registry/diagnostic.js";

/** The wasm tier's refusal as a diagnostic. SC3xxx = backend coverage (the
 * program is fine — the backend doesn't compile it yet); the parenthesized
 * kind tag is machine-readable for the differential harness's histogram. */
export function backendRefusalDiag(err: WasmUnsupportedError, entryPath: string): ScrDiagnostic {
  return {
    code: "SC3001",
    message: err.message,
    loc: err.loc ?? { file: entryPath, start: 0, end: 0 },
  };
}
