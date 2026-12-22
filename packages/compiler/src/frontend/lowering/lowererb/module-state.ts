/* Lowerer state base: the program and its modules (lowerer.ts's Lowerer
 * extends the chain module-state → class-fn-state → type-state): the
 * diagnostics and their deferral, statistics and provenance, the
 * reachability edges, globals, module inits and guards, npm, JSON and
 * dynamic imports, the ambient declaration files, stdlib aliases, CJS
 * interop and the stub index. Every initializer is inert
 * (tools/split/lib/state-bases.mjs), so it runs here, before the
 * Lowerer's own fields, with nothing to observe the difference. */
import * as ts from "../../ts7/adapter.js";
import type { ScrDiagnostic } from "../../../diagnostics/registry/diagnostic.js";
import type { IrGlobal, IrModule, IrStmt, IrType } from "../../../ir/nodes.js";
import type { DynamicImportResolution, NpmBuiltinUse, NpmLazyTrap } from "../../npm.js";
import { ambientDtsPath, fallbackDtsPath, fetchInitDtsPath, overridesDtsPath } from "../../program.js";
import { ModuleTdz } from "../module-tdz.js";
import type { StubIndex } from "../stub-builtins.js";
import type { LowerStats } from "../lower-api.js";

export class LowererModuleState {
  readonly diags: ScrDiagnostic[] = [];
  /** True while re-lowering a base function's 2nd+ instance: the same source
   * statements were already counted for the first instance. */
  suppressStats = false;
  /** Symbols bound by `const x = promisify(execFile)` — the one lowered
   * util.promisify shape. Declarations register here and emit nothing;
   * calls through the binding lower (lowerExecFileAsyncCall) and value
   * uses fence. */
  readonly promisifiedExecFile = new Set<ts.Symbol>();
  /** Symbols bound by `const process = globalThis.process` (and the other
   * stdlib-global snapshot spellings): pure alias plumbing — receiver
   * checks resolve through this map (stdlibGlobalNameOf), declarations
   * emit nothing. */
  readonly stdlibGlobalAliases = new Map<ts.Symbol, string>();
  /** CJS export-table ACCESSORS (`module.exports = { get path() {...} }`),
   * lifted lazily as module-level functions and interned per accessor
   * declaration: member reads call the getter (exprs/module-reads.ts). */
  readonly cjsAccessorFns = new Map<ts.Node, { fnName: string; type: IrType & { kind: "func" } }>();
  readonly globalsBySymbol = new Map<ts.Symbol, IrGlobal>();
  /** CJS export globals ALSO key by their declaration NODE: the checker
   * hands importers a distinct (late-bound) symbol for `module.exports`
   * property exports — different object, same declaration — so globalOf
   * falls back through the shared node (collectGlobals registers both). */
  readonly globalsByDeclNode = new Map<ts.Node, IrGlobal>();
  /** GH #111: files whose parse-time duplicate-declaration errors were reported (splitFiles may run per pass). */
  readonly syntaxErrorChecked = new Set<ts.SourceFile>();
  readonly globalsList: IrGlobal[] = [];
  /** The module-scope TDZ analysis (module-tdz.ts), computed once per
   * pass after collection; null until run() reaches it. */
  moduleTdz: ModuleTdz | null = null;
  /** npm-import init statements (--dynamic), keyed by file AND import
   * declaration: the island.import assignments/side-effect loads for that
   * statement. lowerFileInit splices them into the importing file's %init
   * header at the statement's position — Node evaluates each imported
   * module (island packages included) where the import appears, so an
   * `import "polyfill"` before an `import "./app.js"` runs the package
   * top-level BEFORE app's init, not after. */
  readonly npmInitActions = new Map<ts.SourceFile, Map<ts.Statement, IrStmt[]>>();
  /** Per-file %init PRELUDE statements for JSON imports: bakeable DATA
   * assignments with no observable evaluation order of their own —
   * prepended by lowerFileInit so the bindings are live before any
   * top-level statement runs. */
  /** JSON default imports: the import STATEMENT → its JSON module's
   * evaluation (a call of the module's run-once loader), placed in the
   * importer's %init header at the statement's request position — Node
   * evaluates a JSON module like any dependency, once, and every importer
   * shares the one object. */
  readonly jsonInitActions = new Map<ts.Statement, IrStmt[]>();
  /** JSON module (its symbol) → its loader function name. */
  readonly jsonLoaderOf = new Map<ts.Symbol, string>();
  /** JSON module (its symbol) → its run-once loaded flag and the file
   * that imports it first (module-tdz's cycle mode guards reads before the
   * module evaluated). */
  readonly jsonLoadedFlagOf = new Map<ts.Symbol, { flag: IrGlobal; importer: ts.SourceFile }>();
  /** The embedded npm runtime graph (collectNpmImports), attached to the
   * emitted module. Null without npm imports or without --dynamic. */
  npmEmbedded: IrModule["embedded"] | null = null;
  npmBuiltins: NpmBuiltinUse[] | null = null;
  npmLazyTraps: NpmLazyTrap[] | null = null;
  /** Dynamic `import("literal")` resolutions, keyed
   * `fileName\u0000specifier` (collectDynamicImports fills it during npm
   * collection; lowerDynamicImportCall reads it per site). */
  readonly dynImports = new Map<string, DynamicImportResolution>();
  /** createRequire-require resolutions of BARE npm specifiers, keyed
   * `fileName\u0000specifier` (collectCreateRequires fills it during npm
   * collection under --dynamic — the require-condition entry key plus its
   * embedded format; lowerCreateRequireCall reads it per site; "" marks a
   * failed resolution already reported at collection). */
  readonly createRequireImports = new Map<string, { entryKey: string; format: "esm" | "cjs" | "json" } | "">();
  /** Module → the name of its synthesized namespace-BUILDER function
   * (lowerOwnModuleImport): every `import()` of the same program module
   * shares one builder. */
  readonly dynNsBuilders = new Map<ts.SourceFile, string>();
  /** pc-json (modules/json-imports.ts collectJsonImports): JSON default-import
   * bindings (their import ALIAS symbols) holding the dynamic value of a
   * document with no static representation. Like a `const` typed `any`,
   * every expression rooted at one answers `any` (typeOf), whatever
   * structural type the checker spelled for the document. */
  readonly dynJsonImportSyms = new Set<ts.Symbol>();
  /** Their documents (the aliased symbols): a binding re-exported under
   * another name (`export { doc as D }`, `export default doc`, `export {
   * default as D } from "./d.json"`) is an alias resolving to one. */
  readonly dynJsonTargets = new Set<ts.Symbol>();
  /** Their parsed documents, by document symbol: the build-time check that
   * a cast copying one keeps every key (exprs/as-expression.ts jsonDocCopyDrops). */
  readonly dynJsonDocs = new Map<ts.Symbol, unknown>();
  /** File → qualifier prefix: "" for the entry, "%mI." otherwise. */
  readonly fileTag = new Map<ts.SourceFile, string>();
  /** Namespace ModuleBlocks this program lowers, filled by splitFiles:
   * "flattened" — an instantiated namespace whose body joined the file's
   * parts (members resolve statically); "typeOnly" — a skipped
   * non-instantiated one (its only value members are import= aliases,
   * still resolved statically). Ambient blocks never register — their
   * members keep the ReferenceError/fence paths (namespaces/). */
  readonly nsBlocks = new Map<ts.Node, "flattened" | "typeOnly">();
  /** File → its %init function name, filled by prepareModuleInits before
   * any body lowers: import headers and inline require statements call
   * dependency inits by these names. */
  readonly initNameOf = new Map<ts.SourceFile, string>();
  /** File → the id of its run-once guard global (a bool module global,
   * false at program start). Every non-entry module gets one: its %init
   * may be called from several importers/requirers, and the guard is what
   * makes each call after the first a Node-style cache hit. The entry has
   * none — %main calls it exactly once (a dependency edge back to the
   * entry would be a fenced cycle). */
  readonly moduleGuardOf = new Map<ts.SourceFile, string>();
  /** Files whose module evaluation is asynchronous: direct top-level
   * await/for-await modules plus their static ESM importers. Their %init
   * bodies run on fibers and every async dependency edge awaits the
   * dependency promise before the importer body starts. Synchronous files
   * stay synchronous — adding even an already-settled await would insert
   * an observable microtask hop. */
  readonly asyncInitFiles = new Set<ts.SourceFile>();
  /** Async module → its cached evaluation-promise global. The emitted
   * spawn wrapper fills this on first evaluation and returns a retained
   * reference on cache hits, matching Node's one ModuleJob promise per
   * module even across diamonds and concurrent dynamic imports. */
  readonly modulePromiseOf = new Map<ts.SourceFile, string>();
  /** Async import-cycle member → the cycle's deterministic graph
   * representative. Used to recognize internal SCC edges; this is NOT
   * necessarily the runtime evaluation root, because a dynamically-only
   * cycle can first be entered through any member. */
  readonly asyncCycleRepresentativeOf = new Map<ts.SourceFile, ts.SourceFile>();
  /** Async import-cycle member → the shared completion-promise global for
   * its SCC. Every member's spawn wrapper temporarily publishes its own
   * promise while eager recursive evaluation unwinds; the outermost
   * wrapper (the member actually requested first at runtime) writes last
   * and therefore becomes the cycle's evaluation root. Dynamic imports
   * wait on this shared verdict rather than a build-time-selected member. */
  readonly asyncCyclePromiseOf = new Map<ts.SourceFile, string>();
  readonly ambient = ambientDtsPath();
  readonly overridesAmbient = overridesDtsPath();
  readonly fallbackAmbient = fallbackDtsPath();
  readonly fetchInitAmbient = fetchInitDtsPath();
  readonly stats: LowerStats = {
    statementsTotal: 0,
    statementsFailed: 0,
    statementsIsland: 0,
    functionsSkipped: 0,
  };
  /** Discovery-pass edge sink (null in the emit pass): every resolution of
   * a reference to a lowerable body reports its name here — recorded even
   * when the enclosing statement later poisons. */
  onEdge: ((name: string) => void) | null = null;
  /** Emit-pass edges to bodies outside `reachable` (see noteEdge):
   * lowerToIr extends reachability with them and lowers the pass again. */
  readonly missedEdges = new Set<string>();
  /* `var` hoisting and forward-hoisted nested function declarations are
   * tracked per function context: FnCtx.hoistedVars / hoistedFnDecls. */
  /** Per-file `var` module globals whose type carries an undefined arm:
   * lowerFileInit assigns them the interned undefined right after the
   * run-once guard — JS hoists module vars to `undefined` at entry, so a
   * function called above the declaration statement reads that, never a
   * NULL slot. Filled by collectGlobals. */
  readonly varGlobalEntryInits = new Map<ts.SourceFile, IrGlobal[]>();
  /** Module globals declared by `let` or `const` without a value: their
   * slots hold undefined until the first write (empty-slots.ts). */
  readonly emptyGlobals = new Set<IrGlobal>();
  /** Deferred collection diagnostics (failed signatures/class shapes) by
   * declaration symbol: an unreached declaration must not fail the build,
   * so its diagnostics wait until a reference makes them relevant. */
  readonly deferredDiags = new Map<ts.Symbol, ScrDiagnostic[]>();
  /** Deferred classes by qualified IR name — for flush sites that only
   * know the class name (typed receivers, module class retention). */
  readonly deferredClassByName = new Map<string, ts.Symbol>();
  /** Symbols whose deferred diagnostics THIS pass flushed (handed to the
   * coverage remainder as alreadyFlushed). */
  readonly flushedSymbols = new Set<ts.Symbol>();
  /** Outbound native bindings by their source-level ambient name. */
  /** Symbols a POISONED declaration statement would have bound: the
   * declaration's own diagnostic is already recorded, and no local/global
   * registered, so later references fall through every resolution step —
   * the fallthroughs report the inherited-blocker cascade (SC2004)
   * instead of misattributing the reference. */
  readonly blockedBindings = new Set<ts.Symbol>();
  /** R2 (SEMANTICS.md S129, stub-builtins.ts): the stub-binding index
   * (built on first use), the keys of the diagnostics that are stub
   * touches (or their SC2004 cascades), and the bindings whose
   * declaration became a stub fence. */
  stubIndex: StubIndex | null = null;
  readonly stubFenceKeys = new Set<string>();
  readonly stubBlocked = new Set<ts.Symbol>();
  /** True while collectProgram runs: resolution helpers must not flush
   * deferred diagnostics (collection itself resolves symbols — extends
   * clauses — and collection order must not decide what reports). */
  collecting = false;
  /** Non-null redirects pushDiag into a capture buffer (the deferred
   * collection wrapper). */
  diagSink: ScrDiagnostic[] | null = null;
  /** --provenance-sources: diagnostics of ELIDED pure-annotated dead
   * consts in fetched source modules (lowerStmts's elision rule) — off
   * the build entirely (the statement lowers to its poisoned bindings and
   * nothing throws), preserved for the coverage report's provenance
   * section. */
  readonly provenanceElided: ScrDiagnostic[] = [];
  /** --provenance-sources: per-file statement attribution (mirrors the
   * stats counters, keyed by fileName) so the coverage report can answer
   * "did the PACKAGE's statements compile static?" per provenance
   * package. Only populated while the registry is active; the remainder
   * pass skips it (attribution describes the build). */
  readonly statsByFile = new Map<string, { total: number; failed: number; island: number }>();
  readonly cjsInteropDefaultAliases = new Map<ts.Symbol, boolean>();
  readonly errProtoFiles = new Map<ts.SourceFile, boolean>();
  readonly ownSymbolsFiles = new Map<ts.SourceFile, boolean>();
}
