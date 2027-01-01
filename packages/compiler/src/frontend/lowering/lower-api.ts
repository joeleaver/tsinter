/* The lowering's interface: the entry function's name, the build's
 * switches (LowerOptions), one pass's configuration (LowererMode), and
 * the result (LowerResult) with its statement statistics (LowerStats,
 * and stmtUsesIsland, which classifies a lowered statement for them). */
import type { RecordFamilies } from "../types/record-families.js";
import type { GenericLowering } from "./calls/generic-lowering.js";
import type { AmbientUnions, WholeProgram } from "./ambient-union-rounds.js";
import type { TupleArms } from "./tuple-arms.js";
import type { ClosedSlots } from "./closed-slot-choice.js";
import type { KeptDefaults } from "./keep-default.js";
import type { MissingTests } from "./missing-tests.js";
import type { LiftPlaces, RefusalLifts } from "./refusal-lifts.js";
import type { RestKeys } from "./rest-keys.js";
import * as ts from "../ts7/adapter.js";
import type { ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import type { TestedInterfaces } from "../types/sole-class.js";
import type { OwnModules } from "../types/own-modules.js";
import type { NarrowingAssertStats } from "./narrowing-assert.js";
import type { NarrowingFacts } from "../narrowing/index.js";
import type { OverlayStats } from "../overlay/index.js";
import type { IrModule, IrStmt } from "../../ir/nodes.js";
import type { NpmBuiltinUse, NpmLazyTrap } from "../npm.js";
import type { StartupCrash } from "../program.js";
import type { ArmFailures } from "./arm-failures.js";
import type { LiveTypes } from "./array-extras/live-types.js";
import type { StoreStops } from "./pass-valid.js";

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
  /** The stops made to take the place of a keyed write into a copied record
   * (settleOtherKeys): see passValid. */
  storeStops?: StoreStops;
  stats: LowerStats;
  /** With TSINTER_COPY_PROOF=1: the lines on the program's copies
   * (lowering/copy-proof.ts). */
  copyProof?: readonly string[];
  /** With TSINTER_CARRY_SCAN=1: the lines of lowering/carried-scan.ts. */
  carryScan?: readonly string[];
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
  /** GH #870: what the program lowers to without the generic functions this
   * module's `any` slots hold, for a module that is refused after the
   * lowering. */
  withoutGenericValues?: LowerResult;
  /** GH #1001: the module was lowered with the crossing of ambient unions
   * (ambient-union-rounds.ts). One that fails after the lowering is built
   * again without it (LowerOptions.ambientUnions). */
  ambientUnions?: boolean;
  /** In a program with a use such a crossing would take, or a default that
   * could be kept: what this lowering is compared with the other one by
   * (ambient-union-rounds.ts). */
  wholeProgram?: WholeProgram;
  /** GH #1026: the module keeps a default a `??` would lose
   * (keep-default.ts). One that fails after the lowering is built again
   * without (LowerOptions.keptDefaults). */
  keptDefaults?: boolean;
  /** Set beside keptDefaults: the lowering this one was compared with, which
   * loses those defaults. */
  withoutKeptDefaults?: LowerResult;
  /** The lowering loses a default that keep-default.ts looked at keeping. */
  lostDefaults?: boolean;
  /** Set on the module of a refused program that was lowered again with
   * shared tuples (lowering-choice.ts), closed slots or record families
   * (last-step.ts): what the program is refused with without them, for a
   * module refused after the lowering. */
  refusedAs?: ScrDiagnostic[];
  /** Where the pass that gave this compiled a use through a refusal lift
   * (lift-evidence.ts); left out: nowhere. */
  lifted?: LiftPlaces;
  /** Set on a refusal that is the driver's to word: the module, which lacks
   * exports of the library (lower-entry.ts refusedForNoInfer). */
  lacksExports?: LowerResult;
  /** Set on a module of a round newer than the oldest four
   * (lowering-rounds.ts): the number of the round to go on from if the module
   * fails after the lowering (LowerOptions.fromRound), as tryWalks counts them
   * (lowering-walks.ts): the second of the module's own pair, or one past the
   * last of a walk where that is not left to try. */
  nextRound?: number;
  /** Set beside nextRound by a lowering from the first round on: what the
   * program is refused with in the rounds before the module's, for a failure
   * after the lowering. For a module of the new forms' pair or of a later
   * one, in the rounds before that pair. Left out where that is an exception, or
   * a module that lacks exports. One with `lift` set says it only where that is
   * the driver's to word. */
  refusedBefore?: ScrDiagnostic[];
  /** Set on a module of the new forms' pair of rounds or of a later one
   * (lowering-rounds.ts). */
  newForms?: true;
  /** A lowering of the program was refused and asked for the phantom fields: if
   * the whole build comes to nothing, it is worth one with them
   * (LowerOptions.phantomFields). */
  asksPhantoms?: true;
  /** Set on a module that only a later lift gave (lowering-walks.ts), which an
   * engine must take. `older`: how many later lifts there were before the
   * newest that came on (LowerOptions.laterLifts). `driverSays`: the program
   * was refused only for a module that lacks exports. `together`: the lifts it
   * lacked came on together, and if the module fails, the program is to be built
   * with LowerOptions.liftsTogether false. */
  lift?: { readonly older: number; readonly driverSays: boolean; readonly together?: true };
}

/** Lists under a tuple type (refusal-lifts.ts, GH #1318), in one build. */
export interface TupleLists {
  /** Are they compiled? */
  readonly on: boolean;
  /** Set by a lowering that met one and did not compile it, also by one that
   * then threw. */
  asked: boolean;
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
   * compiles to that startup crash, and has no new forms
   * (lowering-rounds.ts). */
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
  /** GH #870: false for a module without the generic functions its `any`
   * slots would take. */
  genericValues?: boolean;
  /** GH #1001: false for a module whose ambient unions do not cross. */
  ambientUnions?: boolean;
  /** GH #1026: false for a module that loses such defaults. */
  keptDefaults?: boolean;
  /** How many of the later lifts there are (lowering-rounds.ts LATER, from its
   * start); left out, all. */
  laterLifts?: number;
  /** False where the later lifts come on one by one only (lowering-walks.ts). */
  liftsTogether?: false;
  /** The number of the first round to try (lowering-rounds.ts), for a program
   * whose module of an earlier round failed: that one and what follows it in
   * its pair, no other. Left out, all rounds from the first. */
  fromRound?: number;
  /** False where the step after the last round (last-step.ts) has to wait: an
   * earlier module failed after the lowering and left rounds to go on from. */
  lastStep?: false;
  /** False for a program without the rounds that have a new form: a module of an
   * earlier round has failed, and this is the build without what its lowering
   * added: the crossing, the kept defaults or a library's generic values
   * (lowering-rounds.ts). */
  newForms?: boolean;
  /** Every lowering has the phantom fields on: the last whole build of a program
   * that comes to nothing without them (lowering-rounds.ts). */
  phantomFields?: boolean;
  /** Left out, lists under a tuple type are not compiled. */
  tupleLists?: TupleLists;
  /** GH #1001: does the backend make the same choices for both modules, of
   * those it makes for a module as a whole (ambient-union-rounds.ts)? Null
   * where it does not; else the gates only `crossed` has on, which may be. */
  emitterGrowth?: (baseline: IrModule, crossed: IrModule) => readonly string[] | null;
  /** GH #1026: does the backend decide the same for the module with the kept
   * defaults as for the one without (keep-default.ts)? */
  emittedAlike?: (without: IrModule, kept: IrModule, library: boolean) => boolean;
  /** GH #1199: does the backend add tests for a missing Map, Set, bigint or
   * symbol to the module, or drop the lowering's (ambient-union-rounds.ts)? */
  emitterTestsMissing?: (mod: IrModule) => boolean;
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
  /** GH #870 (calls/generic-lowering.ts): what this lowering does with the
   * generic functions of `any` slots; left out, develop's nothing. */
  generics?: GenericLowering;
  /** GH #1001 (ambient-union-rounds.ts): does an ambient global's union of
   * one object with scalars cross? Left out, no. */
  ambientUnions?: AmbientUnions;
  /** Whether this lowering shares a tuple a union arm or a `??` puts into an
   * array slot (tuple-arms.ts); left out, it is a copy. */
  tupleArms?: TupleArms;
  /** The record families this lowering has, and the pairs it finds
   * (types/record-families.ts); left out, none. */
  recordFamilies?: RecordFamilies;
  /** Which interface members that one literal implements have a closed slot
   * (closed-slot-choice.ts); left out, none. */
  closedSlots?: ClosedSlots;
  /** GH #1026 (keep-default.ts): does a `??` that would lose its default
   * keep it where it can? Left out, no. */
  keptDefaults?: KeptDefaults;
  /** GH #1106 (types/own-modules.ts): are the types of a `declare module` block
   * whose module the program implements its own? Left out, no. */
  ownModules?: OwnModules;
  /** The refusals this lowering lifts (refusal-lifts.ts); left out, none. */
  refusalLifts?: RefusalLifts;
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
  /** SEMANTICS.md S175: no test for a missing Map, Set, bigint or symbol
   * (exprs/present.ts testsMissing). lowerToIr sets it for a program whose
   * lowering with the tests shows that it is built without the shared checks
   * (ir/shared-checks.ts). */
  uncheckedMissing?: boolean;
  /** Did any pass of this lowering add such a test (missing-tests.ts)? */
  missingTests?: MissingTests;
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
  extrasLive?: LiveTypes;
  /** GH #656: a previous pass shared a match result (or matchAll's
   * iterator) with dynamic code, so every match row carries its `index`,
   * `input` and `groups` (regex/match-extras.ts). */
  matchRows?: boolean;
  /** The index value types (types/keyed-index.ts stableTypeKey) a previous
   * pass's Object.defineProperty onto an index-signature record named
   * (record-attrs/live.ts): their shapes take the keyed layout. */
  keyedLive?: ReadonlySet<string>;
  /** The shapes with fixed fields that take the layout of an index record: a
   * previous pass refused one in a slot of theirs (index-targets.ts). */
  indexTargets?: ReadonlySet<string>;
  /** The record shapes (record-order/live.ts orderShapeKey) a previous
   * pass found to need each record's own key order. */
  orderLive?: ReadonlySet<string>;
  /** The fields (types/known-optional.ts optionalFieldKey) that got their `?`
   * in a previous pass only after code had taken them for keys of every
   * record (record-order/undecided.ts): optional from the start in this one. */
  optionalLive?: ReadonlySet<string>;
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
