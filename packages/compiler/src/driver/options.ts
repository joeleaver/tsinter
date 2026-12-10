/* The options and results of the package's entry points. */

import type { ScrDiagnostic } from "../diagnostics/registry/diagnostic.js";
import type { CoverageInput } from "../coverage/report.js";
import type { NarrowingAssertStats } from "../frontend/lowering/narrowing-assert.js";
import type { OverlayStats } from "../frontend/overlay/index.js";

export interface CompileOptions {
  /** Output executable path. Default: <outDir>/<stem>. */
  outPath: string;
  /** Where intermediates (program.c, program.ir.json) land. */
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
  /** Code generator for the program TU. Unset (the release default): the
   * LLVM backend emits LLVM IR text (.ll) that rides the SAME clang
   * command line in the program-TU seat, and a program outside the LLVM
   * tier falls back to the reference C backend transparently — the IR is
   * backend-agnostic, so only the emit retries; CompileResult records the
   * lane (`backend`, plus `llvmRefusal` when the fallback engaged). ONLY a
   * tier refusal (LlvmUnsupportedError) falls back — every real diagnostic
   * and every ICE fails the build on either lane. Explicit `llvm` is the
   * debugging/CI pin and keeps the fail-loudly contract: an out-of-tier
   * program is diagnostic SC3001 naming the first unsupported construct,
   * never a silent lane change. Explicit `c` pins the C backend.
   *
   * `wasm` is an EXPLICIT PIN ONLY and joins no fallback chain in either
   * direction: it emits a WebAssembly module (.wasm bytes at outPath) and
   * skips clang and the link entirely, so there is no native executable
   * for the C backend to stand in for and nothing it could fall back to.
   * Every out-of-tier program is SC3001, unconditionally.
   *
   * `wasm-native` (native-runner phase N0, an explicit pin, no fallback) is
   * the wasm module itself made native: the SAME module `wasm` emits,
   * translated to C by backend/wasm2c.ts and linked with the native runner
   * (packages/runtime/src/wasmnative: collector, C host, driver) into an
   * executable at outPath. Out of tier is SC3001 exactly as for `wasm`;
   * a module the translator or the runner's host cannot take (an import
   * the host lacks — `host:<import>` — or an instruction outside the
   * translator's subset — `wasm2c:...`) is SC3001 too, by name. */
  backend?: "c" | "llvm" | "wasm" | "wasm-native";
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
  /** Outbound native FFI manifest. Its signature-only TypeScript bindings
   * lower to direct C ABI calls, and its archive/system-library inputs are
   * appended to the executable link. */
  ffiProfilePath?: string;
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
   * counts what was checked (`narrowingAssert`). The WasmGC lanes only:
   * on `c`/`llvm` (or no backend) it is SC3001, by name. Off, nothing
   * about the build changes. */
  narrowingAssert?: boolean;
  /** The narrowing overlay (docs/design/narrowing-after-calls.md, unit
   * N3), an internal switch until N4 turns it on: the checker is asked
   * again with every stale narrowed read widened to its declared type, so
   * nothing derived from such a read (a copy, an inferred declaration, a
   * generic instantiation, a callback parameter, a closure) keeps the
   * stale narrowing. A read the checker needs narrowed is put back, and is
   * checked at run time (the checked residual, SC1100). The result counts
   * what the overlay did (`narrowingOverlay`). The WasmGC lanes only: on
   * `c`/`llvm` it is SC3001, by name. A program with no stale narrowed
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
  /** `cPath` is the generated program TU next to the binary: the .ll under
   * the LLVM backend (the default lane), the .c under the C backend (same
   * seat, same lifecycle — --keep-c in the CLI governs both). `backend` is
   * the code generator that ACTUALLY emitted the TU; `llvmRefusal` is
   * present iff the default lane fell back to C, carrying the tier
   * refusal's machine-readable kind tag ("npmEmbedding", "stmt:...", ...).
   * Under the wasm backend the module IS the artifact: `binaryPath` and
   * `cPath` name the same .wasm file (no separate TU, no link step), which
   * is also how `--no-keep-c` knows there is nothing to delete. */
  | { ok: true; binaryPath: string; cPath: string; irPath?: string; backend: "c" | "llvm" | "wasm" | "wasm-native"; llvmRefusal?: string; library?: WasmLibContract;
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
  /** Analyze with the outbound native bindings from this FFI manifest. */
  ffiProfilePath?: string;
  /** Lower as this backend's build does: "wasm"/"wasm-native" take the
   * WasmGC lanes' lowering (one dynamic world, undefined slots, the host's
   * fetch) so the report names what those builds would; default: the
   * legacy lanes' lowering, as before. */
  backend?: "wasm" | "wasm-native";
}

/* ── library emission mode ───────────────────────────────────────────────
 * `scriptc build --lib --profile <file>`: compile the profile's ONE entry module
 * to a linkable static archive (<name>.lib.a) exporting exactly the
 * profile-declared C-ABI symbols — no main, no event loop, no signal
 * handlers, traps to the host's registered sink. The profile pins the
 * emission; there is no fallback concept on this path (an out-of-tier
 * program under emission "llvm" is SC3001, fail-loudly). */

export interface CompileLibraryOptions {
  profilePath: string;
  /** Where the archive and the kept program TU land. */
  outDir: string;
  /** Archive path. Default: <outDir>/<stem>.lib.a. */
  outPath?: string;
  emitIr?: boolean;
  sanitize?: boolean;
}

export type CompileLibraryResult =
  /** `sidecarPath` is present exactly when the profile declares a
   * `sidecar` section: the contract JSON written beside the archive by
   * the same invocation (ask 2). */
  | { ok: true; archivePath: string; cPath: string; backend: "c" | "llvm"; irPath?: string; sidecarPath?: string }
  | { ok: false; diagnostics: ScrDiagnostic[]; sourceTexts: Map<string, string> };
