/* The process-level diagnostics, which report problems rather than
 * language surface: the preflight gates (SC0xxx: TypeScript errors
 * passed through, upstream checker panics, an entry the program does
 * not contain, a malformed JSON module, a package's relaxed typing, a
 * tsconfig without strictNullChecks), comptime evaluation failures
 * (SC1110) and internal compiler errors (SC9001). */
import type { SrcLoc } from "../../ir/nodes.js";
import type { ScrDiagnostic } from "./diagnostic.js";

export function tscPassthroughDiag(message: string, loc: SrcLoc): ScrDiagnostic {
  return { code: "SC0001", message, loc };
}

/** The project's tsconfig disables strictNullChecks, which scriptc cannot
 * adopt: null and undefined are DISTINCT STATIC TYPES in the value model
 * (union arms with their own runtime representation) — with the knob off,
 * every type silently includes them and nothing about the model holds. The
 * config gate fails loudly instead of silently re-enabling the knob. */
/** True for the sync channel's surfaced Go panics: typescript-go wraps a
 * server-side panic into a thrown Error whose message starts "panic:" and
 * keeps the server intact (the prefetch fence's original finding). The
 * 2026-07-19 sweep's three upstream panics — the TupleType interface
 * conversion, the import.defer Debug failure, the 1e999 JSON marshal — all
 * arrive in this shape. */
export function isCheckerPanic(e: unknown): e is Error {
  return e instanceof Error && e.message.startsWith("panic:");
}

/** A Go panic inside the typescript-go checker reached through a query
 * about this source position. Upstream bugs from scriptc's point of view —
 * but scriptc still owes a source-anchored diagnostic, never a crashed
 * CLI. */
export function checkerPanicDiag(detail: string, loc: SrcLoc): ScrDiagnostic {
  // Go's encoding/json/v2 Hyrum-proofs its error strings: each process
  // coin-flips between "cannot" and "unable to" as the modal verb
  // (errorModalVerb over randomized map iteration), so the same panic
  // renders two ways across tsgo spawns. scriptc's output is deterministic;
  // pin one spelling before relaying.
  const stable = detail.replace(/\bunable to (marshal|unmarshal|handle)\b/g, "cannot $1");
  return {
    code: "SC0004",
    message: `the TypeScript checker crashed answering a query here (an upstream typescript-go bug): ${stable}`,
    loc,
  };
}

/** The entry file is not a source of the program the checker builds for
 * it (program/load-result.ts EntryLoadError): a file that does not exist, or a
 * declaration file inside node_modules — a library's type surface, which
 * tsgo never takes as a program source. A gate, never a thrown error. */
export function entryLoadDiag(entryPath: string, exists: boolean): ScrDiagnostic {
  const isDts = /\.d\.[cm]?ts$|\.d\.[^./]+\.ts$/.test(entryPath);
  const why = !exists
    ? "the file does not exist"
    : isDts
      ? "it is a declaration file (.d.ts) the TypeScript checker did not load as a program source (inside node_modules it is a library's type surface); it has no code to compile"
      : "the TypeScript checker did not include it in the program it built for it";
  return {
    code: "SC0005",
    message: `the entry '${entryPath}' cannot be compiled: ${why}`,
    loc: { file: entryPath, start: 0, end: 0 },
  };
}

/** An imported .json module whose text strict JSON.parse rejects (a leading
 * `//` comment line — the importAttributes11 shape). tsgo tolerates it, so
 * the SC0001 passthrough never fires; Node itself refuses to import such a
 * module at runtime, and the honest answer is a source-anchored gate at the
 * import, never an uncaught parse throw. */
export function invalidJsonModuleDiag(fileName: string, detail: string, loc: SrcLoc): ScrDiagnostic {
  return {
    code: "SC0003",
    message: `imported JSON module '${fileName}' is not valid JSON (${detail})`,
    loc,
  };
}

/** SEMANTICS.md S136: a site that type-checks under its own package's
 * tsconfig but not under the knobs the whole program is LOWERED with
 * (strictNullChecks, strictFunctionTypes, ...): the lowering's static
 * types do not hold there, so the site refuses by name instead of
 * compiling on them. `lowered` is the lowering program's own error. */
export function packageTypingDiag(lowered: ScrDiagnostic): ScrDiagnostic {
  return {
    code: "SC0006",
    message:
      "this code type-checks under its own package's tsconfig, but tsinter lowers the whole " +
      `program under the entry's type-shaping options and declaration order, where it does not: ${lowered.message}`,
    loc: lowered.loc,
    hint:
      "the package's tsconfig relaxes an option that changes types (strictNullChecks, strictFunctionTypes, " +
      "strictBindCallApply, useUnknownInCatchVariables, strictBuiltinIteratorReturn), or lists declaration files " +
      "in another order than the entry's; SEMANTICS.md S136",
  };
}

export function strictNullChecksFloorDiag(configFile: string): ScrDiagnostic {
  return {
    code: "SC0002",
    message:
      "this project's tsconfig disables strictNullChecks, which tsinter requires " +
      "(null and undefined are modeled as distinct static types; without the knob " +
      "every type silently includes them)",
    loc: { file: configFile, start: 0, end: 0 },
    hint: 'set "strictNullChecks": true (or "strict": true) in the project tsconfig',
  };
}

/** comptime went wrong at evaluation time. The callback runs in an isolated
 * `node:vm` context inside the compiler's own Node process and its RESULT is
 * baked into the binary as a literal — everything that can fail at that
 * stage lands here with a specific detail: the callback threw, evaluation
 * exceeded the compile-time budget, or the returned value cannot be written
 * as a literal of the expected type (NaN/Infinity, undefined/null/functions,
 * shape mismatches — the detail names the offending path, dynCheck-style). */
export function comptimeFailedDiag(detail: string, loc: SrcLoc): ScrDiagnostic {
  return {
    code: "SC1110",
    message: `comptime evaluation failed: ${detail}`,
    loc,
  };
}

export function iceDiag(message: string, loc: SrcLoc): ScrDiagnostic {
  return {
    code: "SC9001",
    message: `internal compiler error: ${message} — please report this`,
    loc,
  };
}
