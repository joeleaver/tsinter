/* A backend's refusals as diagnostics. */

import { CcCompileError } from "../backend/cc/options.js";
import { LlvmUnsupportedError } from "../backend/llvm/emitter.js";
import { WasmUnsupportedError } from "../backend/wasm/emitter.js";
import type { ScrDiagnostic } from "../diagnostics/registry/diagnostic.js";
import { firstBigintSite, moduleUsesBigint, type IrModule, type SrcLoc } from "../ir/nodes.js";

/** An alternate backend's tier refusal as a diagnostic — LLVM's and
 * wasm's are the same story and share the code. SC3xxx = backend coverage
 * (the program is fine — this backend doesn't compile it yet); the
 * parenthesized kind tag is machine-readable for the differential
 * harness's histogram, and each backend's tags are its own namespace. */
export function backendRefusalDiag(err: LlvmUnsupportedError | WasmUnsupportedError, entryPath: string): ScrDiagnostic {
  return {
    code: "SC3001",
    message: err.message,
    loc: err.loc ?? { file: entryPath, start: 0, end: 0 },
  };
}

/** BigInt on the legacy C/LLVM lanes: SC3003, by name, at the first
 * bigint site. Only the WasmGC lanes (wasm, wasm-native) carry the bigint
 * representation; the legacy lanes retire at N4. */
export function legacyBigintRefusal(mod: IrModule, entryPath: string): ScrDiagnostic | null {
  const loc = firstBigintSite(mod);
  if (loc === null && !moduleUsesBigint(mod)) return null;
  return {
    code: "SC3003",
    message: "bigint values, the full fs.Stats record and fs/promises FileHandle are not supported on the legacy C and LLVM backends; build with --backend wasm or --backend wasm-native",
    loc: loc ?? { file: entryPath, start: 0, end: 0 },
  };
}

/** A regex literal outside the tier, on the native lanes: SC3001 with the
 * wasm tier's own key (`expr:regexLit:<key>`), so the census and the
 * refusal read the same on every lane (SEMANTICS.md S102). */
export function nativeRegexRefusalDiag(r: { kind: string; loc: SrcLoc }, entryPath: string): ScrDiagnostic {
  // A pattern Node itself rejects is not a coverage gap: say so.
  const head = r.kind.endsWith(":invalid-pattern")
    ? `this regular expression is invalid — Node rejects it with a SyntaxError before the program runs (${r.kind})`
    : `the native backends do not support this construct yet (${r.kind})`;
  return {
    code: "SC3001",
    message: `${head}; the wasm backend refuses it the same way (one regex compiler on every lane)`,
    loc: r.loc ?? { file: entryPath, start: 0, end: 0 },
  };
}

/** Clang may print every warning from the generated/runtime translation
 * units before the actionable linker failure. Keep the source diagnostic
 * precise by starting at the first portable linker marker; if the driver
 * supplied no recognizable marker, retain only its bounded tail. */
export function ffiNativeBuildDetail(err: CcCompileError): string {
  const lines = err.stderr.trim().split(/\r?\n/);
  const linkerMarker = lines.findIndex((line) =>
    /(?:Undefined symbols|undefined reference to|unresolved external symbol|duplicate symbol|library not found for|cannot find -l|unable to find library|file format not recognized|linker command failed|fatal error LNK|lld-link: error)/i.test(line)
  );
  const relevant = linkerMarker >= 0 ? lines.slice(linkerMarker) : lines.slice(-40);
  const output = relevant.join("\n").trim();
  return (
    `${err.driver} ${linkerMarker >= 0 ? "could not link the generated program" : "failed while building the generated program"}` +
    (output.length > 0 ? `:\n${output}` : "")
  );
}
