/* Diagnostic codes live in ONE registry, this directory (this module
 * holds the diagnostic type). Message strings are never inlined
 * at rejection sites — every "not supported yet" the compiler can produce is
 * enumerable here, which is the seed of the future coverage report
 * ("N constructs prevented static compilation, grouped by code").
 *
 * Code bands:
 *   SC0xxx  preflight gates: TypeScript errors passed through (SC0001),
 *            project-config incompatibilities (SC0002), malformed imported
 *            JSON modules (SC0003), upstream tsgo checker panics
 *            surfaced as source-anchored diagnostics (SC0004), and an
 *            entry file the checker's program does not contain (SC0005), and
 *            a site valid under its own package's tsconfig whose types the
 *            lowering cannot rely on (SC0006, SEMANTICS.md S136)
 *   SC1xxx  supported-TypeScript-not-yet: valid TS outside the current subset
 *   SC2xxx  scriptc type rules (types we cannot compile yet)
 *   SC3xxx  backend coverage: the program is valid but the WasmGC tier
 *            does not include some IR construct yet (SC3001 — minted in
 *            driver/backend-refusals.ts from WasmUnsupportedError and for a
 *            module that does not validate (`wasm` lane), and by
 *            driver/compile.ts for what the wasm-native translator, the
 *            runner's host or the target cannot take); SC3002 — the WasmGC
 *            backend's island engine artifact
 *            (vendor/quickjs-ng-wasm/engine.wasm) failed its sha256 or
 *            shape check (engine.ts EngineFormatError): an installation
 *            fault, not a program one. SC3003 (a bigint on the legacy
 *            C/LLVM lanes) — retired at N4 with those lanes, do not reuse.
 *   SC4xxx  library mode (docs/design/wasm-library-mode.md, the WasmGC
 *            lane's): export unresolved (SC4002), a boundary signature
 *            that does not fit its classes (SC4003), an async/generator
 *            export (SC4004), a generic export signature (SC4007) — texts
 *            are wasmLib* in wasm-library.ts — an ambient binding nothing
 *            defines (SC4024), an import over the profile's wasm-arity cap
 *            (SC4025), a capability the closed import world refuses
 *            (SC4026 — a clock, entropy, timers, process, node:*, the
 *            console, GC-timed surface, top-level await, the dynamic
 *            engine), and a malformed format-2 profile (SC4027).
 *            SC4001, SC4005, SC4006 and SC4008–SC4023 belonged to the
 *            legacy C-archive library mode (format-1 profiles, the
 *            contract sidecar, its runtime trap codes and integer slots)
 *            — retired at N4 with it, do not reuse. SC4002/SC4003/SC4004/
 *            SC4007 keep only their WasmGC library-mode meaning.
 *   SC5xxx  native FFI (SC5001–SC5004) — retired at N4 with the C/LLVM
 *            lanes and FFI, do not reuse the band's codes.
 *   SC9xxx  internal compiler errors (still source-anchored): SC9001 a
 *            compiler bug found at compile time, SC9002 a body's missing
 *            return reached at run time, SC9003 a narrowing assert mode's
 *            run-time stop (CompileOptions.narrowingAssert: a read the
 *            narrowing analysis proved fresh holds another member — the
 *            analysis missed a write, or the narrowing never held: a type
 *            predicate or assertion that lied, a dynamic value with
 *            another discriminant), SC9004 its stop at a read the
 *            analysis called stale (the replacement it warned of)
 */
import type { SrcLoc } from "../../ir/nodes.js";

/* Internal prioritization buckets. NEVER rendered to users — user-facing
 * output says only what is and isn't supported (plus hints); scheduling is
 * maintainer business. Used to order blockers in the coverage report. */
export type Milestone = "M1" | "M2" | "M3" | "M4" | "M5" | "later";

export interface ScrDiagnostic {
  code: `SC${number}`;
  message: string;
  loc: SrcLoc;
  milestone?: Milestone;
  hint?: string;
  /** Embedder-authored guidance riding a refusal (the ask-5 teaching
   * surface): rendered as its own visibly-attributed trailing line, so the
   * tool's message and hint stay the tool's and the profile's text is
   * recognizably the profile's. Only library-mode refusals carry one —
   * the text always arrives prefixed `from the '<profile name>' profile:`. */
  note?: string;
}
