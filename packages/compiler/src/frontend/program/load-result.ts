/* What a program load answers (LoadResult), and how a load or Node's startup can
 * refuse. */

import * as ts from "../ts7/adapter.js";
import type { ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import type { AdoptedOptions } from "../package-options.js";

/** One check-only program of a mixed project: the files of one option set. */
export interface CheckWorld {
  program: ts.Program;
  owns: (file: string | undefined) => boolean;
  /** The same files and options with the roots in the order `config` lists
   * them, as `tsc -p` loads them; null when that is this program's order. */
  inOrderOf: (config: string) => ts.Program | null;
}

export interface LoadResult {
  program: ts.Program;
  entry: ts.SourceFile;
  /** User source files in Node's evaluation order: depth-first postorder
   * of the import graph from the entry, each module once. The entry is
   * last. Empty until checkPreflight runs (and empty when preflight fails
   * structurally). */
  moduleOrder: ts.SourceFile[];
  /** Node's startup refusal, when the graph carries an import edge Node
   * rejects before ANY module evaluates — a RESOLUTION refusal (a bare
   * specifier nothing installed resolves, an exports/imports map that
   * refuses the subpath or names a missing file, an invalid "#"
   * specifier: fetch/resolve phase, ERR_MODULE_NOT_FOUND and friends) or
   * the module-LINK SyntaxError (a named import of a CommonJS export
   * Node's lexer cannot detect: instantiate phase). Either way Node
   * refuses the whole program before evaluation, so the lowering compiles
   * the program to exactly that startup crash (buildMain); resolution
   * refusals win over the link SyntaxError because Node's fetch phase
   * runs first. Null when the graph resolves and links clean. Set by
   * checkPreflight. */
  startupCrash?: StartupCrash | null;
  configDiags: ScrDiagnostic[];
  projectWorld: () => ts.Program;
  /** SEMANTICS.md S136, set only when the project's files carry more than
   * one adopted option set: the lowering program's own set (check-only
   * knobs relaxed), each file's set, and one check-only program per set
   * (built lazily) whose diagnostics gate the files it owns. */
  packageChecks?: {
    loweringSet: AdoptedOptions;
    setOf: (file: string) => AdoptedOptions;
    /** The tsconfig that governs a file: its nearest, else the entry's. */
    configOf: (file: string | undefined) => string | null;
    worlds: () => CheckWorld[];
    /** Another lowering program (and its project world), with noImplicitAny
     * on. Only then does tsc type `const a = []` and `let x = null` by what
     * the code stores in them; without it they are `never[]` and `null`, and
     * the stores are errors no package's own check has. Undefined when some
     * file outside node_modules has the option off in its own set, and once
     * the load has it. Preflight takes it when the first lowering program
     * refuses with SC0006, and a build that is refused later is built again
     * with it (preflightWrittenTypes). */
    typedByWrites: (() => Pick<LoadResult, "program" | "entry" | "projectWorld">) | undefined;
    /** Every error the lowering program alone has refuses, whether files were
     * checked again or not (runTscGate). */
    strict?: boolean;
  };
}

/** See LoadResult.startupCrash: Node's exact error message, the IR error
 * class that carries it (a RUNTIME_ERROR_CLASSES name — %Error for the
 * resolver's ERR_MODULE_NOT_FOUND family, %TypeError for invalid-specifier
 * refusals, %SyntaxError for the CJS link check), and the source position
 * of the refused edge. */
export interface StartupCrash {
  message: string;
  className: "%Error" | "%TypeError" | "%SyntaxError";
  loc: { file: string; start: number; end: number };
}

/** The entry is not a source file of the program tsgo builds for it — a
 * missing file, or a declaration file under node_modules (a library's
 * type surface: tsgo never makes one a program source). compile() and
 * analyze() report it as SC0005 (entryLoadDiag), never a thrown error
 * (GH #107: the survey's `.d.ts` entries crashed analyze()). */
export class EntryLoadError extends Error {
  constructor(readonly entryPath: string) {
    super(`could not load ${entryPath}`);
  }
}
