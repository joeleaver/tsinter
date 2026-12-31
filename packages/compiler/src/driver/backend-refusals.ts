/* The WasmGC backend's refusals as diagnostics. */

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

/** What wasmSurvey and the message's tag call a module that does not validate. */
export const INVALID_MODULE_KIND = "wasm:the module does not validate";

/** The `wasm` lane's refusal of a finished module that no engine loads
 * (module-loads.ts): a mistake of the emitter's, in the words of wasm-native. */
export function invalidModuleDiag(entryPath: string): ScrDiagnostic {
  return {
    code: "SC3001",
    message: `the wasm lane cannot run this module yet: the module does not validate (${INVALID_MODULE_KIND})`,
    loc: { file: entryPath, start: 0, end: 0 },
  };
}
