/* The lowering's interface: the entry function's name, the build's
 * switches (LowerOptions), one pass's configuration (LowererMode), and
 * the result (LowerResult) with its statement statistics (LowerStats,
 * and stmtUsesIsland, which classifies a lowered statement for them). */
import type { RestKeys } from "./rest-keys.js";
import * as ts from "../ts7/adapter.js";
import type { ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import type { TestedInterfaces } from "../types/sole-class.js";
import type { NarrowingAssertStats } from "./narrowing-assert.js";
import type { NarrowingFacts } from "../narrowing/index.js";
import type { OverlayStats } from "../overlay/index.js";
import type { IrModule, IrStmt } from "../../ir/nodes.js";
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
 * constructs — a generic JSON walk (like moduleUsesSymbol): `kind`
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
  /** The data interfaces asked `instanceof` that the first lowering stored
   * as their class and a conflict kept as records, by name: the program was
   * lowered again without them (types/sole-class.ts TestedInterfaces). */
  recordsKept?: readonly string[];
  /** SEMANTICS.md S083: what the module does not keep of the values its
   * void calls gave (thenables/void-retry.ts), left out where it keeps them
   * as void mode does without a retry. Such a module may stop by name at run
   * time where Node goes on, and neither `diagnostics` nor `runtimeFences`
   * says so: whoever compares two lowerings of a program has to look here. */
  voidRetry?: VoidRetry;
}

/** LowerResult.voidRetry. */
export interface VoidRetry {
  /** The round that built the module, where its rules are not void mode's
   * own: "S", void mode, where a returned object may be known only as a copy,
   * which compares as its original (`opaque` is true); "L", void mode off,
   * where every void result reads as undefined, whatever was returned. */
  round?: "S" | "L";
  /** How many reads of a void result do not take the value. Each reads
   * undefined whatever was returned (`asBefore`), or stops the program by
   * name on anything else. 0 in round L, where no read takes it. */
  checkedReads: number;
  /** The program builds with void mode off, and its checked reads and the
   * places that hold only undefined read undefined, as there. */
  asBefore?: true;
  /** Every returned object is kept without its dynamic form: a read inside
   * it stops by name. */
  opaque: boolean;
  /** How many forms of a returned value were taken from it alone, with no
   * retry, because the program could have told the form from the value
   * (void-kept.ts keepWithoutForm): a read inside one stops by name. */
  formsTaken: number;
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
  /** One dynamic world (dynamic-values design §4.1, Joe's ruling J1):
   * `any`, `unknown`, `object` and JS inference residue all lower as the
   * shared island value (jsval). lowerToIr turns it off for one program
   * kind only: under --dynamic, a program with a JavaScript source keeps
   * the checked-dynamic world whole (SEMANTICS.md S014's U1b amendment) —
   * the engine-mode JS paths were never ported to the one world. */
  sharedDynamic?: boolean;
  /** Node's startup refusal (preflight's resolution walk / CJS named-
   * import link check): %main opens with exactly this throw, before any
   * module init — Node refuses the whole graph before anything evaluates,
   * so nothing runs. */
  startupCrash?: StartupCrash | null;
  /** Unit U2a: the crossings lowered on the dynamic arm (dyn-arm.ts). */
  dynArmSites?: ReadonlySet<string>;
  /** Unit U2b: the speculative bindings this pass binds eagerly instead. */
  noSpec?: ReadonlySet<string>;
  /** Unit U2: the slots whose arm did not build — exact-fit copies only. */
  exactSites?: ReadonlySet<string>;
  /** Unit S125-J, M0: the failed share attempts by site, one map for every
   * arm round of a build (arm-failures.ts). */
  armFailures?: ArmFailures;
  /** S162 item 8 (events/dyn-family.ts): the emitter families whose
   * unproven names do not make them dynamic, after a pass where dynamic
   * mode refused one of their uses. */
  emitterStatic?: ReadonlySet<string>;
  /** LIBRARY mode's exports (LowerOptions.libRoots): functions called from
   * outside the program, whose throws reach a caller no walk can see
   * (ir/thrown-unseen.ts). */
  externalFns?: readonly string[];
  /** GH #171 (SEMANTICS.md S122): every narrowing the emitter checks (of a
   * class union, ir/class-unions.ts checksNarrowing) is a check that can
   * stop the program, so no fold drops one (exprs/operands.ts,
   * checkedNarrowings); every other narrowing stays the pure read it is on
   * main.
   * lowerToIr sets it for a program whose lowering without it met a class-
   * union construct: one main refused, whose class unions the emitter
   * checks. */
  classUnionChecks?: boolean;
  /** SEMANTICS.md S083: a `() => void` function's kept result is opaque
   * wherever its dynamic form is more than the value itself
   * (thenables/void-kept.ts). lowerToIr sets it for a program refused with
   * those forms, which the program never asked for. */
  keptOpaque?: boolean;
  /** SEMANTICS.md S083, with keptOpaque: a width copy is made of an object
   * that only an opaque result may show, and every copy compares as its
   * original (width-uses.ts seesIdentity). */
  sharesIdentity?: boolean;
  /** SEMANTICS.md S083: the reads of a void result that are checked to be
   * undefined, those an earlier lowering was refused for. */
  checkedReads?: ReadonlySet<string>;
  /** SEMANTICS.md S083: void mode stays off: every void result reads as
   * undefined, as before void mode (thenables/void-retry.ts, round L). */
  voidOff?: boolean;
  /** SEMANTICS.md S083: the program builds with void mode off. A read that
   * cannot take the value a void call gave reads undefined, as there, and
   * does not stop the program (thenables/void-kept.ts keptCheck). */
  readsAsBefore?: boolean;
  /** SEMANTICS.md S122: every subclass downcast of a narrowing
   * (exprs/narrowing.ts) is checked. lowerToIr sets it for a program that
   * answered a class question of a record, a data interface or a mixed
   * union (Lowerer.answeredClassQuestion): one develop refused. */
  subclassChecks?: boolean;
  /** The data interfaces stored as their class for a class question, and
   * the conflicts seen (types/sole-class.ts); left out, a fresh one. */
  testedInterfaces?: TestedInterfaces;
  /** The core types (typeKeys) a previous pass gave named members
   * (array-extras/live.ts): their printers and key lists read the table. */
  extrasLive?: ReadonlySet<string>;
  /** GH #656: a previous pass shared a match result (or matchAll's
   * iterator) with dynamic code, so every match row carries its `index`,
   * `input` and `groups` (regex/match-extras.ts). */
  matchRows?: boolean;
  /** The index value types (types/keyed-index.ts stableTypeKey) a previous
   * pass's Object.defineProperty onto an index-signature record named
   * (record-attrs/live.ts): their shapes take the keyed layout. */
  keyedLive?: ReadonlySet<string>;
  /** The record shapes (record-order/live.ts orderShapeKey) a previous
   * pass found to need each record's own key order. */
  orderLive?: ReadonlySet<string>;
  /** GH #307 (rest-keys.ts): the pass whose object rests asked for slots
   * for a subclass's keys, and the slots; this pass lowers with them. */
  restKeys?: RestKeys | null;
  /** LowerOptions.narrowingAssert / narrowingOverlay: the analysis'
   * facts, for the emit passes only (discovery's IR is discarded). */
  narrowingFacts?: NarrowingFacts | null;
  /** With narrowingFacts: mark every bridge for assert mode's check
   * (narrowingAssert); without, only the checked residual is checked
   * (narrowingOverlay alone). */
  narrowingMarks?: boolean;
  /** With narrowingFacts: the reads whose whole narrowed type is checked
   * (narrowing-owed.ts). */
  narrowingOwed?: ReadonlySet<ts.Node>;
}
