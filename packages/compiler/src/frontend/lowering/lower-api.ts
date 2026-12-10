/* The lowering's interface: the entry function's name, the build's
 * switches (LowerOptions), one pass's configuration (LowererMode), and
 * the result (LowerResult) with its statement statistics (LowerStats,
 * and stmtUsesIsland, which classifies a lowered statement for them). */
import * as ts from "../ts7/adapter.js";
import type { ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import type { NarrowingAssertStats } from "./narrowing-assert.js";
import type { NarrowingFacts } from "../narrowing/index.js";
import type { OverlayStats } from "../overlay/index.js";
import type { IrFfiImport, IrModule, IrStmt } from "../../ir/nodes.js";
import type { NpmBuiltinUse, NpmLazyTrap } from "../npm.js";
import type { StartupCrash } from "../program.js";
import type { ArmFailures } from "./arm-failures.js";

/** Entry function name. '%' cannot appear in a TS identifier, so a user
 * function can never collide with it (mangling is injective per prefix). */
export const ENTRY_NAME = "%main";

export interface LowerStats {
  /** Statements the lowerer attempted (nested statements count individually;
   * statements inside a poisoned construct were never reached and don't). */
  statementsTotal: number;
  /** Statements with no static lowering, whole or in part: one that lowered
   * around a rejected construct deferred to a runtime fence (an object
   * member, a lambda body) counts here (fence-accounting.ts). */
  statementsFailed: number;
  /** Statements that LOWERED but contain island constructs (jsOp/jsExit —
   * package calls, island-backed lib members): they compile, but their
   * work runs in the embedded engine. Only a --dynamic analysis produces
   * these; coverage renders them as "compile dynamically". */
  statementsIsland: number;
  /** Functions whose signature couldn't be analyzed (bodies not counted). */
  functionsSkipped: number;
}

/** IrStmt discriminants — the island walk below must not descend into
 * NESTED statements (each is counted individually by its own lowerStmts
 * visit; descending would attribute a nested island statement to every
 * enclosing construct too). The top-level statement object itself is
 * always visited. */
export const IR_STMT_KINDS = new Set([
  "varDecl", "assign", "exprStmt", "if", "while", "doWhile", "switch",
  "arraySet", "forOf", "return", "fieldSet", "recordSet", "break",
  "continue", "block", "tryCatch", "throw", "rethrow", "runtimeFence",
]);

/** True when a lowered statement's OWN expressions contain island
 * constructs — a generic JSON walk (like moduleUsesRegex): `kind`
 * discriminants live only on IR objects, so user string values can never
 * false-positive. Nested statements are skipped (counted separately). */
export function stmtUsesIsland(stmts: IrStmt | IrStmt[]): boolean {
  let found = false;
  const visit = (v: unknown, root: boolean): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item, root);
      return;
    }
    const kind = (v as { kind?: unknown }).kind;
    if (!root && typeof kind === "string" && IR_STMT_KINDS.has(kind)) return;
    const fn = (v as { fn?: unknown }).fn;
    if (
      kind === "jsOp" || kind === "jsExit" || kind === "jsBridgePromise" ||
      fn === "island.eval" || fn === "island.import" || fn === "island.importDyn" ||
      fn === "island.caughtToJsval" ||
      fn === "island.castFail"
    ) {
      found = true;
      return;
    }
    for (const value of Object.values(v)) visit(value, false);
  };
  visit(stmts, true);
  return found;
}

export interface LowerResult {
  /** Present iff diagnostics is empty. */
  module: IrModule | null;
  diagnostics: ScrDiagnostic[];
  /** JS statements whose compile fences DEFERRED to runtime (runtimeFence
   * statements in the module) — off the build, on the coverage report. */
  runtimeFences: ScrDiagnostic[];
  stats: LowerStats;
  /** --provenance-sources only: per-file statement attribution (the
   * coverage report aggregates it per provenance package). */
  statsByFile?: Map<string, { total: number; failed: number; island: number }>;
  /** --provenance-sources only: diagnostics of elided pure-annotated dead
   * consts in fetched source modules — off the build, on the report. */
  provenanceElided?: ScrDiagnostic[];
  /** Coverage only (LowerOptions.coverage): the unreached remainder,
   * lowered in a throwaway pass, and (`uncounted`, a part of the same list)
   * the rejections no counted statement answers for (fence-accounting.ts),
   * in reached code or not — neither can ever fail a build. */
  unreached?: { diagnostics: ScrDiagnostic[]; uncounted: ScrDiagnostic[]; stats: LowerStats };
  /** --dynamic only: every Node builtin the embedded npm graph imports,
   * shimmed or not — the coverage report's island honesty. */
  npmBuiltins?: NpmBuiltinUse[];
  /** --dynamic only: unresolvable specifiers reached ONLY by require()/
   * import() edges — the build embeds Node's call-time error as a runtime
   * trap; the coverage report lists them beside the builtins. */
  npmLazyTraps?: NpmLazyTrap[];
  /** LowerOptions.narrowingAssert only: what the emit pass checked. */
  narrowingAssert?: NarrowingAssertStats;
  /** LowerOptions.narrowingOverlay only: what the overlay widened. */
  narrowingOverlay?: OverlayStats;
}

export interface LowerOptions {
  /** --dynamic: the island engine is linked, so island constructs
   * (__island_eval) may lower. Off by default — without it they produce a
   * requires-dynamic diagnostic instead. */
  dynamic?: boolean;
  /** Coverage: additionally lower the unreached remainder (bodies nothing
   * on the entry path reaches) in a throwaway pass and report its
   * diagnostics and stats under `unreached` — the whole-program analysis
   * builds deliberately gave up. */
  coverage?: boolean;
  /** The platform the build TARGETS ("win32" under a windows cross triple,
   * the host platform otherwise — see buildTargetPlatform in driver/target-platform.ts).
   * The whole program compiles for one platform, so the platform-keyed
   * surfaces are compile-time constants: on win32 the bare path module
   * binds path.win32 (Node on Windows IS path.win32) and path.sep /
   * path.delimiter / os.EOL lower as the win32 literals; path.posix and
   * path.win32 keep answering THEIR platform everywhere, like Node's. */
  targetPlatform?: string;
  /** The build's backend supplies `fetch` through its host (the WasmGC
   * tier's one `fetch` import, SEMANTICS.md S098): the fetch slice —
   * fetch(), the AbortSignal statics and the island-backed ambient types
   * (ISLAND_AMBIENT_TYPES) — lowers to its island ops without --dynamic,
   * and the module itself serves them. compile() sets it for the wasm
   * backend only; the native lanes keep the requires-dynamic diagnostic. */
  hostFetch?: boolean;
  /** The build's backend gives every typed slot an `undefined` (the WasmGC
   * lanes — unit U, Joe's 2026-10-28 ruling): undefined flowing into a
   * plain slot lowers to `slotUndef` instead of the stranded-unit throw,
   * and `typeof x` / `x === undefined` / `x == null` / `x ?? d` on a
   * non-union operand test it at run time (`isUndef`) instead of folding.
   * compile() sets it for the wasm backends only; the native lanes keep
   * SEMANTICS.md S003/S006/S032 and their IR is unchanged. */
  undefSlots?: boolean;
  /** One dynamic world (the WasmGC lanes — dynamic-values design §4.1,
   * Joe's ruling J1): `any`, `unknown`, `object` and JS inference residue
   * all lower as the shared island value (jsval) whether or not --dynamic
   * is set; --dynamic then means only "embed the engine for package
   * code". compile() sets it for the wasm backends only; the c and llvm
   * lanes keep the checked-dynamic world (SEMANTICS.md S014/S015/S016/
   * S042) and their IR is unchanged. */
  sharedDynamic?: boolean;
  /** Node's startup refusal (LoadResult.startupCrash — preflight's
   * resolution walk and CJS named-import link check): the program
   * compiles to that startup crash. */
  startupCrash?: StartupCrash | null;
  /** LIBRARY mode's reachability roots: the profile-mapped exports of the
   * entry module. Executable builds root at the entry's top level alone
   * (an unreferenced export dead-strips); a library's exports are called from
   * OUTSIDE the graph, so discovery seeds them alongside the init
   * bodies. Names are the entry file's unqualified declaration names. */
  libRoots?: readonly string[];
  /** Outbound native FFI declarations from a validated format-1 manifest.
   * Calls of their exact ambient TypeScript bindings lower to direct C ABI
   * imports; without this option ambient declarations keep Node's ordinary
   * ReferenceError behavior. */
  ffiImports?: readonly IrFfiImport[];
  /** Narrowing assert mode (CompileOptions.narrowingAssert, the WasmGC
   * lanes only): the narrowing analysis runs once, and the emit pass marks
   * every narrowing bridge over a read it proves fresh for a run-time
   * check (narrowing-assert.ts). Off, the analysis never runs. */
  narrowingAssert?: boolean;
  /** The narrowing overlay (CompileOptions.narrowingOverlay, the WasmGC
   * lanes only): every pass lowers against the checker's answers with the
   * stale narrowed reads widened (frontend/overlay), and the reads it puts
   * back are checked (narrowing-setup.ts). */
  narrowingOverlay?: boolean;
}

/** The Lowerer's pass configuration (see lowerToIr). */
export interface LowererMode {
  /** Names of bodies the discovery pass reached; null lowers everything. */
  reachable?: ReadonlySet<string> | null;
  /** Coverage remainder: lower ONLY bodies outside `reachable`, skip the
   * always-reachable init bodies and module building, and report deferred
   * collection diagnostics nothing flushed. */
  remainder?: boolean;
  /** Symbols whose deferred diagnostics the emit pass already flushed —
   * the remainder must not report them a second time. */
  alreadyFlushed?: ReadonlySet<ts.Symbol>;
  /** The build's target platform (LowerOptions.targetPlatform — lowerToIr
   * passes it to every pass). Defaults to the host. */
  targetPlatform?: string;
  /** LowerOptions.hostFetch — lowerToIr passes it to every pass. */
  hostFetch?: boolean;
  /** LowerOptions.undefSlots — lowerToIr passes it to every pass. */
  undefSlots?: boolean;
  /** LowerOptions.sharedDynamic — lowerToIr passes it to every pass. */
  sharedDynamic?: boolean;
  /** Node's startup refusal (preflight's resolution walk / CJS named-
   * import link check): %main opens with exactly this throw, before any
   * module init — Node refuses the whole graph before anything evaluates,
   * so nothing runs. */
  startupCrash?: StartupCrash | null;
  /** The build's outbound native FFI declarations. */
  ffiImports?: readonly IrFfiImport[];
  /** Program-validated ambient declaration symbols for each FFI name.
   * Undefined in discovery's legacy call-local validation path. */
  ffiBindingSymbols?: ReadonlyMap<string, ReadonlySet<ts.Symbol>>;
  /** Unit U2a: the crossings lowered on the dynamic arm (dyn-arm.ts). */
  dynArmSites?: ReadonlySet<string>;
  /** Unit U2b: the speculative bindings this pass binds eagerly instead. */
  noSpec?: ReadonlySet<string>;
  /** Unit U2: the slots whose arm did not build — exact-fit copies only. */
  exactSites?: ReadonlySet<string>;
  /** Unit S125-J, M0: the failed share attempts by site, one map for every
   * arm round of a build (arm-failures.ts). */
  armFailures?: ArmFailures;
  /** GH #171 (SEMANTICS.md S122): every narrowing the emitter checks (of a
   * class union, ir/class-unions.ts checksNarrowing) is a check that can
   * stop the program, so no fold drops one (exprs/operands.ts,
   * checkedNarrowings); every other narrowing stays the pure read it is on
   * main.
   * lowerToIr sets it for a program whose lowering without it met a class-
   * union construct: one main refused, whose class unions the emitter
   * checks. */
  classUnionChecks?: boolean;
  /** The core types (typeKeys) a previous pass gave named members
   * (array-extras/live.ts): their printers and key lists read the table. */
  extrasLive?: ReadonlySet<string>;
  /** The index value types (types/keyed-index.ts stableTypeKey) a previous
   * pass's Object.defineProperty onto an index-signature record named
   * (record-attrs/live.ts): their shapes take the keyed layout. */
  keyedLive?: ReadonlySet<string>;
  /** LowerOptions.narrowingAssert / narrowingOverlay: the analysis'
   * facts, for the emit passes only (discovery's IR is discarded). */
  narrowingFacts?: NarrowingFacts | null;
  /** With narrowingFacts: mark every bridge for assert mode's check
   * (narrowingAssert); without, only the checked residual is checked
   * (narrowingOverlay alone). */
  narrowingMarks?: boolean;
}
