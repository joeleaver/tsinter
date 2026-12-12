/* The options and results of the package's entry points. */

import type { ScrDiagnostic } from "../diagnostics/registry/diagnostic.js";
import type { CoverageInput } from "../coverage/report.js";
import type { NarrowingAssertStats } from "../frontend/lowering/narrowing-assert.js";
import type { OverlayStats } from "../frontend/overlay/index.js";

export interface CompileOptions {
  /** Output executable path. Default: <outDir>/<stem>. */
  outPath: string;
  /** Where intermediates (program.wasm, program.c, program.ir.json) land. */
  outDir: string;
  /** Write the lowered IR as JSON to <outDir>/<stem>.ir.json and name it
   * in the result's irPath. On the WasmGC lanes it is written whenever the
   * frontend finishes, so a backend refusal carries it too. */
  emitIr?: boolean;
  sanitize?: boolean;
  /** Embed the dynamic-island engine (--dynamic). Off = the static default:
   * island constructs are diagnostics and nothing about codegen or linking
   * changes. */
  dynamic?: boolean;
  /** Code generator. Unset (the default since N4 (native)): `wasm-native`,
   * or `wasm` for a `library` build. Neither lane has a fallback:
   * an out-of-tier program is diagnostic SC3001 naming the construct.
   *
   * `wasm` emits a WebAssembly module (.wasm bytes at outPath) and skips
   * clang and the link entirely.
   *
   * `wasm-native` is the native build: the SAME module `wasm` emits,
   * translated to C by backend/wasm2c.ts and linked with the native runner
   * (packages/runtime/src/wasmnative: collector, C host, driver) into an
   * executable at outPath. A module the translator or the runner's host
   * cannot take (an import the host lacks — `host:<import>` — or an
   * instruction outside the translator's subset — `wasm2c:...`) is SC3001
   * too, by name, and so is a target the runner's host is not ported to
   * (`wasm-native:target`: everything but Linux so far). */
  backend?: "wasm" | "wasm-native";
  /** --npm-static: package names whose shipped, unminified JS compiles
   * STATICALLY as program modules (inference types the bodies; statements
   * the lowering cannot prove become runtime fences). "auto" opts in every
   * directly-imported package passing the eligibility heuristics (own
   * .d.ts, unminified JS, no build-transform markers). A package whose
   * preflight refuses marks itself an offender and falls back to the
   * island (--dynamic) or the requires-dynamic diagnostic (static builds)
   * — never a silent misbuild. Off by default: nothing changes without
   * the flag. */
  npmStatic?: readonly string[] | "auto";
  /** Library mode on the WasmGC lane (docs/design/wasm-library-mode.md):
   * the module exports the entry's `export function`s and imports its host
   * modules instead of running a program. The profile (format 2) is
   * optional; without one, number crosses as f64 and bigint as s64. */
  library?: { profilePath?: string };
  /** Narrowing assert mode (docs/design/narrowing-after-calls.md, unit
   * N1), a testing switch: the narrowing analysis runs, and every narrowed
   * read is checked at run time. One it proves fresh that holds another
   * member stops with SC9003 (a write the analysis missed, or a narrowing
   * that never held: a lying type predicate or assertion, a dynamic value
   * with another discriminant); one it calls stale, with SC9004 (the
   * replacement it warned of). The result
   * counts what was checked (`narrowingAssert`). Off, nothing about the
   * build changes. */
  narrowingAssert?: boolean;
  /** The narrowing overlay (docs/design/narrowing-after-calls.md, unit
   * N3), an internal switch until N4 turns it on: the checker is asked
   * again with every stale narrowed read widened to its declared type, so
   * nothing derived from such a read (a copy, an inferred declaration, a
   * generic instantiation, a callback parameter, a closure) keeps the
   * stale narrowing. A read the checker needs narrowed is put back, and is
   * checked at run time (the checked residual, SC1100). The result counts
   * what the overlay did (`narrowingOverlay`). A program with no stale narrowed
   * read builds byte for byte as with the switch off. */
  narrowingOverlay?: boolean;
}

/** A library-mode build's boundary, as the host sees it (classes in the
 * profile's WIT vocabulary). */
export interface WasmLibContract {
  /** `constant`: the export answers its constant without running module
   * evaluation, on any instance (a constant export — lib-exports.ts). */
  exports: { name: string; params: string[]; result: string | null; constant?: true }[];
  imports: { module: string; name: string; params: string[]; result: string | null; role?: "random" }[];
  alloc: string | null;
  report: { module: string; name: string; prefix: string } | null;
  maxDepth: number;
  /** SEMANTICS.md S153: the execution budget's host-control exports, or
   * null when the profile does not turn the budget on. */
  budget: { set: string; left: string } | null;
}

export type CompileResult =
  /** `cPath` is the generated program TU next to the binary: under
   * wasm-native (the default) the module's C translation — --keep-c in
   * the CLI governs it. `backend` is the code generator that emitted it.
   * Under the wasm backend the module IS the artifact: `binaryPath` and
   * `cPath` name the same .wasm file (no separate TU, no link step), which
   * is also how `--no-keep-c` knows there is nothing to delete. */
  | { ok: true; binaryPath: string; cPath: string; irPath?: string; backend: "wasm" | "wasm-native"; library?: WasmLibContract;
      /** CompileOptions.narrowingAssert only: what assert mode checked. */
      narrowingAssert?: NarrowingAssertStats;
      /** CompileOptions.narrowingOverlay only: what the overlay widened. */
      narrowingOverlay?: OverlayStats }
  /** `wasmSurvey` rides a wasm tier refusal only: EVERY distinct construct
   * the program needs from that backend, not just the first one the
   * refusal names. The diagnostic answers "does it compile?"; the survey
   * answers "what would it take?", which is the differential harness's
   * work queue (a first-refusal census is degenerate while the tier is
   * empty — see backend/wasm/emitter.ts). `irPath` rides a refusal on the
   * WasmGC lanes under `emitIr`: the frontend finished, so its IR was
   * written before the backend refused. */
  | { ok: false; diagnostics: ScrDiagnostic[]; sourceTexts: Map<string, string>; wasmSurvey?: string[]; irPath?: string };

export interface AnalyzeResult {
  coverage: CoverageInput;
  sourceTexts: Map<string, string>;
}

export interface AnalyzeOptions {
  /** Analyze as a --dynamic build (island constructs lower instead of
   * producing requires-dynamic diagnostics). */
  dynamic?: boolean;
  /** --npm-static (see CompileOptions.npmStatic): the analysis compiles
   * opted-in packages' JS as program modules and the coverage report
   * carries each package's static/fallback status. */
  npmStatic?: readonly string[] | "auto";
  /** The lane whose build the report describes. Both WasmGC lanes take
   * the same lowering (one dynamic world, undefined slots, the host's
   * fetch); default: wasm-native, the native build (N4). */
  backend?: "wasm" | "wasm-native";
}
