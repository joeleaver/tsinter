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
 *   SC3xxx  backend coverage: the program is compilable (the C backend
 *            builds it) but the selected alternate backend's tier does not
 *            include some IR construct yet (SC3001 — the LLVM backend's
 *            refusal, minted in driver/backend-refusals.ts from LlvmUnsupportedError);
 *            SC3002 — the WasmGC backend's island engine artifact
 *            (vendor/quickjs-ng-wasm/engine.wasm) failed its sha256 or
 *            shape check (engine.ts EngineFormatError): an installation
 *            fault, not a program one; SC3003 — a bigint on the legacy
 *            C/LLVM lanes (driver/backend-refusals.ts legacyBigintRefusal: only the WasmGC
 *            lanes represent BigInt)
 *   SC4xxx  library-mode/profile refusals (the library-emission mode): profile
 *            malformed (SC4001), export unresolved (SC4002), unmappable
 *            signature (SC4003), async/generator export (SC4004), the
 *            async_free graph requirement (SC4005), island/dynamic on the
 *            library path (SC4006), generic export signatures (SC4007),
 *            contract-sidecar projection (SC4009), multi-site type
 *            declarations feeding a tabled type (SC4010), conditional/
 *            mapped types producing a tabled type (SC4011), the
 *            inbound-bytes host-contract runtime trap (SC4012 — a
 *            structured trap-teaching code, not a refusal), the
 *            runtime detected-trap family SC4013–SC4019 (RUNTIME codes
 *            like SC4012, classified by the library trap funnel —
 *            LIB_RUNTIME_TRAP_CODES in library.ts), and npm packages a library
 *            graph imports that fail the npm-static eligibility bar
 *            (SC4020 — static-or-refuse; eligible packages compile
 *            statically instead), the ask-5 determinism fence
 *            denial (SC4008 — a profile-fenced manifest surface reached
 *            by the compiled library module graph), and the ask-4
 *            integer-boundary refusals — one code per failed obligation,
 *            the catch-all-split convention (distinct user stories get
 *            distinct codes): representability (SC4021 — the literal's
 *            source spelling does not round-trip f64), wholeness
 *            (SC4022 — may-be-NaN or may-be-fractional at a declared
 *            i64/u64 slot), and range (SC4023 — the proven interval does
 *            not fit ±(2^53 − 1), or is negative at a u64 slot)
 *            Library mode on the WasmGC lane (docs/design/wasm-library-
 *            mode.md) reuses SC4002/SC4003/SC4004/SC4007 with its own texts
 *            (wasmLib* in wasm-library.ts) and adds: an ambient binding nothing defines
 *            (SC4024), an import over the profile's wasm-arity cap
 *            (SC4025), a capability the closed import world refuses
 *            (SC4026 — a clock, entropy, timers, process, node:*, the
 *            console, GC-timed surface, top-level await, the dynamic
 *            engine), and a malformed format-2 profile (SC4027)
 *   SC5xxx  native FFI: malformed manifests (SC5001), a configured
 *            binding that is not an ambient function declaration
 *            (SC5002), and a TypeScript signature that does not match its
 *            declared native ABI classes (SC5003), and native toolchain
 *            failures while applying a valid profile (SC5004)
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
