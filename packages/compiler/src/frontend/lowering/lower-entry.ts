/* lowerToIr, the lowering's entry point: the narrowing set-up, then
 * the discovery, emit (arm rounds) and coverage-remainder passes, each a
 * fresh Lowerer over the same program. */
import { extrasCoreKeys, extrasGrew, notedExtrasCores } from "./array-extras/live.js";
import { LiveTypes } from "./array-extras/live-types.js";
import { type LoweredPass, passCheck } from "./pass-check.js";
import { passMemoryGrown, passMemorySize } from "../types/pass-memory.js";
import { orderedShape } from "./record-order/shape.js";
import { lateFields } from "./record-order/undecided.js";
import { notedIndexTargets } from "./index-targets.js";
import { notedKeyedIndex } from "./record-attrs/live.js";
import { noteLiteralExits } from "./record-order/exits.js";
import { grownOrderShapes } from "./record-order/live.js";
import { dropMarks } from "./record-order/makers.js";
import { LateRounds, type LatePass } from "./record-order/late-rounds.js";
import { matchRowsNoted } from "./regex/match-crossing.js";
import * as ts from "../ts7/adapter.js";
import { type ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import { unsupportedDiag } from "../../diagnostics/registry/unsupported.js";
import { FenceLedger } from "./fence-accounting.js";
import { setUpNarrowing, uncheckedRead, type NarrowingSetup } from "./narrowing-setup.js";
import { uncheckedReads } from "./narrowing-owed.js";
import type { PutBack } from "../overlay/put-back.js";
import { programHasJsFile } from "../program.js";
import { lowerAgain } from "../lib-host.js";
import { passValid } from "./pass-valid.js";
import { appendDynamicImportModules } from "./modules/files.js";
import { GenericLowering } from "./calls/generic-lowering.js";
import { wholeProgramOf } from "./ambient-union-rounds.js";
import { restKeyRound, type RestKeys, type RestKeyStep } from "./rest-keys.js";
import { runArmRounds, type ArmPass, type ArmPassFn } from "./arm-rounds.js";
import { chooseLowering, type LowerSettings } from "./lowering-choice.js";
import { laterStep, lastStep, RefusedRound, type SlotsOf } from "./last-step.js";
import { familyConversions, stampLostKeys, unsafeFamilies } from "./record-families.js";
import { ClosedSlotChoice, hasLiteralMembers } from "./closed-slot-choice.js";
import { chooseKeepingDefaults, KeptDefaults, type KeepingSettings } from "./keep-default.js";
import { TestedInterfaces } from "../types/sole-class.js";
import { lowerInRounds, type RoundSettings } from "./lowering-rounds.js";
import type { AllSteps, StepLowerings } from "./round-steps.js";
import { seeingThroughNoInfer } from "../ts7/no-infer.js";
import type { ArmFailures } from "./arm-failures.js";
import { usesClassUnions } from "../../ir/class-unions.js";
import { hasSharedChecks, runsEngine } from "../../ir/shared-checks.js";
import type { LowerResult, LowerOptions } from "./lower-api.js";
import { Lowerer } from "./lowerer.js";
import { MissingTests } from "./missing-tests.js";

/** Does a --dynamic program carry a JavaScript source: a .js/.cjs/.mjs
 * file of the program, or any file of an npm package it loaded (package
 * code is embedded and runs as JavaScript; `@types` and the TypeScript
 * libraries are declarations of nothing embedded)? */
function programHasJsSource(program: ts.Program, moduleOrder: ts.SourceFile[]): boolean {
  if (programHasJsFile(program, moduleOrder)) return true;
  return program.getSourceFiles().some((sf) => {
    const f = sf.fileName.replace(/\\/g, "/");
    return /\/node_modules\//.test(f) && !/\/node_modules\/(@types|typescript|@typescript)\//.test(f) && !/\/lib\.[^/]*\.d\.ts$/.test(f);
  });
}

/** Does the program hold JavaScript, in the sense its mode asks for? */
function hasJs(program: ts.Program, moduleOrder: ts.SourceFile[], options: LowerOptions): boolean {
  return (options.dynamic ?? false) ? programHasJsSource(program, moduleOrder) : programHasJsFile(program, moduleOrder);
}

/** Build lowering runs in two passes over the same ts.Program:
 *
 * 1. DISCOVERY — a worklist computes the set of reachable bodies. Seeds are
 *    the per-file init bodies (module top-level statements always run, in
 *    import order); lowering a body yields IR whose call/closure/new/
 *    virtualCall nodes are the edges that enqueue further bodies. The
 *    pass's IR, diagnostics, and stats are discarded — it exists only to
 *    answer "which bodies does the entry reach?".
 * 2. EMIT — a fresh Lowerer lowers in the HISTORICAL order (per file:
 *    function declarations, then class members; then file inits, %main,
 *    generic instances, lifted lambdas), skipping bodies the discovery
 *    pass did not mark. Keeping the emit order (and lambda/instance
 *    numbering) identical to the pre-reachability compiler means a fully
 *    reachable program emits byte-identical C. An emit pass that
 *    references a body discovery did not mark (an arm round's class view,
 *    lowered only there) re-runs discovery seeded with it and lowers again.
 *
 * `coverage: true` adds a third pass — the REMAINDER — that lowers only
 * the bodies discovery did NOT mark (plus deferred collection diagnostics
 * nothing flushed), reported separately: whole-program analysis without
 * letting unreached code fail builds. */
export function lowerToIr(
  program: ts.Program,
  entry: ts.SourceFile,
  moduleOrder: ts.SourceFile[],
  options: LowerOptions = {},
): LowerResult {
  // The inadmissible cycles of the modules only a dynamic import() reaches:
  // the first lowering adds those modules to the shared moduleOrder, once,
  // and a second one gets the same diagnostics.
  const cycles: { diags: ScrDiagnostic[] | null } = { diags: null };
  // A refused program is lowered again with more switched on; each time with
  // all the choices below.
  const js = (): boolean => hasJs(program, moduleOrder, options);
  const lower = (settings: KeepingSettings, round: RoundSettings): LowerResult =>
    lowerValues(program, entry, moduleOrder, options, cycles, { ...settings, ...round });
  /** What each round leaves for the step after the last one (last-step.ts). */
  const left = new Map<RoundSettings, RefusedRound>();
  const inStep = (round: RoundSettings) => (settings: LowerSettings): LowerResult => lower({ ...settings, keptDefaults: new KeptDefaults(false) }, round);
  /** `run`, its types seen as the round's lifts have it. */
  const seeing = <T>(round: RoundSettings, run: () => T): T => seeingThroughNoInfer(round.refusalLifts.lifted(NO_INFER), run);
  /** The step's module, or null where it counts as refused. */
  const whole = (round: RoundSettings, built: LowerResult | null): LowerResult | null =>
    built === null || refusedForNoInfer(options, round, built).module === null ? null : built;
  const stepsOf = (literals: boolean): StepLowerings => {
    const slotsIn = (round: RoundSettings): SlotsOf => (plain, copies, leftOut) => ClosedSlotChoice.levels(program, plain, copies, leftOut, round.ownModules, literals);
    return {
      first: (round, as) => {
        const step = seeing(round, () => lastStep(options, left.get(as)!, inStep(round), slotsIn(round)));
        return { ...step, built: whole(round, step.built) };
      },
      later: (later, round, as) => whole(round, seeing(round, () => laterStep(later, left.get(as)!, inStep(round), slotsIn(round)))),
    };
  };
  const steps: AllSteps = { ...stepsOf(false), withLiterals: () => (hasLiteralMembers(program) ? stepsOf(true) : null) };
  return lowerInRounds(program, options, () => options.dynamic !== true && !js(), (round) => {
    const refused = new RefusedRound();
    left.set(round, refused);
    return refusedForNoInfer(options, round, seeing(round, () =>
      chooseKeepingDefaults(options, (one) => chooseLowering(options, js, one, refused), (settings) => lower(settings, round))));
  }, steps);
}

const NO_INFER = "type inside a NoInfer";

/** `lowered`, refused if it lacks an export of a library and met a `NoInfer`.
 * Nothing in the program calls an export, so a `NoInfer` in its signature only
 * leaves it out, and the driver refuses the module. Refused here, the program
 * is lowered again with the lift. What is wrong with it is still the driver's
 * to say, of this module where no other takes its place. */
function refusedForNoInfer(options: LowerOptions, round: RoundSettings, lowered: LowerResult): LowerResult {
  if (options.libRoots === undefined || lowered.module === null || !round.refusalLifts.asked.has(NO_INFER)) return lowered;
  const there = new Set(lowered.module.functions.map((f) => f.name));
  if (options.libRoots.every((name) => there.has(name))) return lowered;
  return { module: null, diagnostics: [], runtimeFences: lowered.runtimeFences, stats: lowered.stats, lacksExports: lowered };
}

/** What is on in one lowering, for every pass of it (LowererMode). */
type PassSettings = KeepingSettings & RoundSettings;

/** The program with the generic functions its `any` slots take, or without
 * them where that is not whole. */
function lowerValues(
  program: ts.Program,
  entry: ts.SourceFile,
  moduleOrder: ts.SourceFile[],
  options: LowerOptions,
  cycles: { diags: ScrDiagnostic[] | null },
  settings: PassSettings,
): LowerResult {
  // GH #870: first without the generic functions `any` slots take, as a
  // program that has none lowers.
  const without = new GenericLowering(false);
  const base = settings.refusalLifts.settled(lowerKept(program, entry, moduleOrder, options, cycles, without, settings));
  settings.closedSlots.leftOut = without.leftOut;
  // A program refused without them stays refused, with these diagnostics:
  // built with them, it could reach a silent wrong answer (GH #1009). This is
  // the one place that says so.
  if (base.module === null) return base;
  // Nor does one that builds only with closed slots take them (S173): there
  // a slot that could take one holds undefined, so it does not count.
  if (settings.closedSlots.on) {
    settings.closedSlots.lost = without.losesAny() || without.sites.size > 0;
    return base;
  }
  if (options.genericValues === false || without.sites.size === 0) return base;
  // A program with JavaScript in it stays as it is too: there a refusal is a
  // stop at run time, in a module that builds, so `base` does not say that
  // the program was refused.
  if (hasJs(program, moduleOrder, options)) return base;
  // Then with them, where a slot could take one. That lowering is used only
  // as a whole (calls/generic-lowering.ts).
  const values = new GenericLowering(true);
  return lowerAgain(() => {
    const result = settings.refusalLifts.settled(lowerKept(program, entry, moduleOrder, options, cycles, values, settings));
    return values.isWhole(result, base) ? { ...result, withoutGenericValues: base } : null;
  }) ?? base;
}

function lowerKept(
  program: ts.Program,
  entry: ts.SourceFile,
  moduleOrder: ts.SourceFile[],
  options: LowerOptions,
  cycles: { diags: ScrDiagnostic[] | null },
  generics: GenericLowering,
  settings: PassSettings,
): LowerResult {
  // SEMANTICS.md S157: a data interface the program asks for its class is
  // stored as that class where the source shows nothing else entering it
  // (types/sole-class.ts). A lowering that meets another type's value
  // entering one anyway lowers again with it kept as its record; the kept
  // set only grows, so this ends.
  const kept = new Map<string, string>();
  for (;;) {
    const tested = new TestedInterfaces(new Set(kept.keys()));
    const r = lowerNarrowed(program, entry, moduleOrder, options, cycles, tested, generics, settings);
    if (tested.conflicts.size === 0) return kept.size === 0 ? r : { ...r, recordsKept: [...kept.values()] };
    for (const [key, name] of tested.conflicts) kept.set(key, name);
  }
}

function lowerNarrowed(
  program: ts.Program,
  entry: ts.SourceFile,
  moduleOrder: ts.SourceFile[],
  options: LowerOptions,
  cycles: { diags: ScrDiagnostic[] | null },
  tested: TestedInterfaces,
  generics: GenericLowering,
  settings: PassSettings,
): LowerResult {
  // Narrowing after calls (narrowing-setup.ts): with the overlay on, every
  // pass below lowers the overlay's program. A lowering that refuses what
  // the widened reads made of the code lowers again with the reads behind
  // its refusals put back (unit N4, §5.2 of
  // docs/design/narrowing-after-calls.md): each round puts back at least
  // one read, so the rounds end, at the latest with every read put back.
  let narrowing = setUpNarrowing(program, options);
  // --dynamic: modules reachable only through dynamic import() of the
  // program's own files join the compiled graph here, ONCE, before any
  // pass constructs (nothing calls their %init at startup — the import()
  // site's namespace builder does, on the engine microtask, Node's
  // evaluation point for them). Inadmissible static cycles inside the
  // added subgraph are minted here and handed to the EMIT pass: the
  // discovery pass's diagnostics are discarded by design, and after this
  // extension of the shared array no later pass re-walks the subgraph —
  // nor does a second lowering (lowerToIr; the overlay's program shares the
  // original's source files, so the subgraph is the same in every round),
  // which gets these same diagnostics.
  const extend = cycles.diags === null && (options.dynamic ?? false);
  const dynamicCycleDiags = (cycles.diags ??= []);
  if (extend) {
    try {
      appendDynamicImportModules(narrowing.program, moduleOrder, (cycle, reason) => {
        dynamicCycleDiags.push(
          unsupportedDiag("SC1016", { file: entry.fileName, start: 0, end: 0 }, `circular imports (${cycle}; ${reason})`),
        );
      });
    } catch (e) {
      narrowing.dispose();
      throw e;
    }
  }
  for (;;) {
    let back: PutBack = new Map();
    try {
      const { result, unchecked } = lowerSetUp(narrowing, entry, moduleOrder, dynamicCycleDiags, options, tested, generics, settings);
      const r = unchecked.length === 0 ? result : { ...result, module: null, diagnostics: unchecked.map(uncheckedRead) };
      // Refused with its lost defaults kept, the program is lowered without them
      // (keep-default.ts): no other read changes for them.
      if (r.module === null && unchecked.length === 0 && !settings.keptDefaults.on) back = narrowing.putBackFor(r.diagnostics);
      if (back.size === 0) return narrowing.overlayStats === undefined ? r : { ...r, narrowingOverlay: narrowing.overlayStats };
    } finally {
      narrowing.dispose();
    }
    narrowing = narrowing.next(back);
  }
}

/** Does the emitter check class unions in `m` (usesClassUnions, over every
 * function, which holds the reachable ones it asks about)? */
function checksClassUnions(m: NonNullable<LowerResult["module"]>): boolean {
  return usesClassUnions(m, () => new Set(m.functions.map((f) => f.name)));
}

function lowerSetUp(
  narrowing: NarrowingSetup,
  entry: ts.SourceFile,
  moduleOrder: ts.SourceFile[],
  dynamicCycleDiags: readonly ScrDiagnostic[],
  options: LowerOptions,
  testedInterfaces: TestedInterfaces,
  generics: GenericLowering,
  settings: PassSettings,
): { result: LowerResult; unchecked: readonly ts.Node[] } {
  const program = narrowing.program;
  const dynamic = options.dynamic ?? false;
  // The one dynamic world (units U1a/U1b): `any`, `unknown` and `object`
  // are one island value in every program, JavaScript sources included
  // (SEMANTICS.md S014's amendments) — except under --dynamic, where a
  // program with a JavaScript source (its own .js/.cjs/.mjs file, or an
  // embedded npm package) keeps the pre-U1 checked-dynamic world whole
  // (S014's U1b amendment): the engine-mode JS paths were never ported to
  // the one world.
  const sharedDynamic = !(dynamic && programHasJsSource(program, moduleOrder));
  const startupCrash = options.startupCrash ?? null;
  const narrowingFacts = narrowing.facts;
  // The shapes laid out as index records (index-targets.ts, GH #1135), kept
  // for all that follows: the casts that ask for them stay in the program.
  let indexTargets: ReadonlySet<string> = new Set();
  // (Its own count of tests: nothing it lowers is kept, and it looks at reads
  // before the dead-zone analysis has shown which ones need none.)
  const discovery = (): Lowerer => new Lowerer(program, entry, moduleOrder, dynamic, {
    indexTargets,
    sharedDynamic,
    generics,
    ...settings,
    missingTests: new MissingTests(settings.missingTests.on),
    testedInterfaces,
  });
  let reachRoots = [...(options.libRoots ?? [])];
  let reachable = discovery().discover(reachRoots);
  const armFailures: ArmFailures = new Map();
  // The shapes found to need each record's own key order (GH #633), kept
  // across the arm rounds: a choice of layout, right for every round.
  let orderLive: ReadonlySet<string> = new Set();
  // S162 item 8 (events/dyn-family.ts): the emitter families every later
  // pass keeps static, grown by passes whose dynamic mode refused them
  // where the family rule could not know it would (it only grows, so the
  // passes it adds end).
  let emitterStatic: ReadonlySet<string> = new Set();
  const pass: ArmPassFn = (dynArmSites, noSpec, exactSites) => {
    // GH #171 (SEMANTICS.md S122): a program is lowered as main lowered it
    // first. Only if that lowering met a class-union construct (a program
    // main refused) does it lower again with every class-union narrowing a
    // check no fold drops (ordinary unions' narrowings stay pure): whether
    // the emitter checks class unions is known only from the lowered
    // program, and every fold already happened in it.
    let classUnionChecks = false;
    // A program that answered a class question develop refused checks its
    // subclass downcasts too (S122), from a lowering that marks them.
    let subclassChecks = false;
    // THE ONE PLACE that decides whether the program tests for a missing Map,
    // Set, bigint or symbol (GH #1199, SEMANTICS.md S119): not where it is
    // built without the shared checks (S175), which only a lowered program
    // shows. exprs/present.ts and the emitter follow it.
    let uncheckedMissing = !settings.missingTests.on;
    let extrasLive = new LiveTypes();
    let matchRows = false;
    let keyedLive: ReadonlySet<string> = new Set();
    // GH #307 (rest-keys.ts): the slots the last pass's object rests asked
    // for, the pass lowered with none, and how many passes had some.
    let restKeys: RestKeys | null = null;
    let restBase: ArmPass | null = null;
    let restRounds = 0;
    // The fields whose `?` came after code that took them for keys of every
    // record (GH #1066). Each arm round finds its own, from a pass without
    // them, and so does each round of restKeyRound below (GH #1140): a pass that
    // has them is compared with that one. Not where develop's lowerings build a
    // program: there the key stays lost.
    const checksLate = settings.closedSlots.on || settings.recordFamilies.on;
    let late = new LateRounds(checksLate);
    let beforeLate: LatePass | null = null;
    for (;;) {
      const lowerPass = (live: LiveTypes): LoweredPass => {
        const emit = new Lowerer(program, entry, moduleOrder, dynamic, {
          reachable,
          classUnionChecks,
          uncheckedMissing,
          extrasLive: live,
          matchRows,
          keyedLive,
          indexTargets,
          orderLive,
          optionalLive: late.live,
          restKeys,
          narrowingFacts,
          narrowingMarks: narrowing.marks,
          narrowingOwed: narrowing.owed,
          sharedDynamic,
          startupCrash,
          dynArmSites,
          noSpec,
          exactSites,
          armFailures,
          emitterStatic,
          generics,
          ...settings,
          externalFns: options.libRoots ?? [],
          subclassChecks,
          testedInterfaces,
        });
        for (const d of dynamicCycleDiags) emit.pushDiag(d);
        const result = emit.run();
        emit.shapes.recallOptional();
        return { emit, result };
      };
      const memoryBefore = passMemorySize();
      let { emit: l, result: r } = lowerPass(extrasLive);
      const check = passCheck();
      if (check !== null) check.passes++;
      // A family dynamic only through unproven event names whose dynamic
      // mode refused a use the family rule could not judge before lowering
      // (events/dyn-family.ts): lower again with it static. Whether the
      // module built does not matter — a JavaScript statement's refusal is
      // a run-time stop in a module that builds (stmts/dispatch.ts).
      if ([...l.emitterStaticRetry].some((k) => !emitterStatic.has(k))) {
        emitterStatic = new Set([...emitterStatic, ...l.emitterStaticRetry]);
        continue;
      }
      // An index record refused in a slot with fixed fields: lower again with
      // the slot's shape laid out as one (a body reached only now: below).
      if (extrasGrew(indexTargets, notedIndexTargets(l))) {
        indexTargets = new Set([...indexTargets, ...notedIndexTargets(l)]);
        continue;
      }
      // The pass referenced a body discovery never reached: discovery
      // lowers with no arm, so a class instance stored into an armed slot
      // reaches its members only through the slot's class view (S125
      // amendment (K)). Those bodies join the reachable set, from a fresh
      // discovery seeded with them, and the pass lowers again.
      if (l.missedEdges.size > 0) {
        reachRoots.push(...l.missedEdges);
        reachable = discovery().discover(reachRoots);
        continue;
      }
      // The emitter's test (usesClassUnions) over every function, which
      // holds the reachable ones it asks about: a program it checks is
      // always one lowered for it.
      const lowered = r.module;
      // The marks add class-union constructs, never take one away: a
      // program checked already stays checked.
      // An interface stored as its class for a question answers it too: a
      // subclass narrowed out of it is a downcast of that class.
      const answered = l.answeredClassQuestion || (l.typeCtx.soleClass?.storedByTest.size ?? 0) > 0;
      if (!subclassChecks && lowered !== null && answered) {
        subclassChecks = true;
        classUnionChecks ||= checksClassUnions(lowered);
        continue;
      }
      if (!classUnionChecks && lowered !== null && checksClassUnions(lowered)) {
        classUnionChecks = true;
        continue;
      }
      if (!uncheckedMissing && lowered !== null && !hasSharedChecks(lowered, () => runsEngine(lowered))) {
        uncheckedMissing = true;
        continue;
      }
      // A core given named members that this pass's printers and key
      // lists did not know (array-extras/live.ts): lower again with it, where
      // it was asked for.
      if (sharedDynamic) {
        // A match shared with dynamic code (regex/match-extras.ts): every
        // match row then carries its named members.
        if (!matchRows && matchRowsNoted(l, lowered)) {
          matchRows = true;
          continue;
        }
        const found = new Set([...(lowered !== null ? extrasCoreKeys(lowered) : []), ...notedExtrasCores(l)]);
        if (!extrasLive.holdsAll(found)) {
          // Not where that pass would be this one again. It would be if this
          // one was never told "no" about a type of `found` (LiveTypes.grow),
          // and left nothing for the next in the memory that all passes share
          // and read (types/pass-memory.ts). WHOEVER KEEPS SOMETHING NEW
          // BETWEEN PASSES, in a module-level table or in one of the objects
          // handed to lowerPass above, breaks the second half unseen, unless it
          // reports there.
          const again = extrasLive.with(found);
          const kept = { emit: l, result: r };
          const why = passMemoryGrown(memoryBefore) ?? l.extrasLive.grow(found);
          const leftOut = check === null ? why === null : check.leavesOut(why, kept, () => lowerPass(again));
          extrasLive = again;
          if (!leftOut) continue;
          // `l` stands for the pass left out from here on. Its own set has
          // grown, for the coverage lowering below.
        }
        // An index value Object.defineProperty met that this pass's
        // shapes did not key (record-attrs/live.ts): lower again with it.
        const keyed = notedKeyedIndex(l);
        if (extrasGrew(keyedLive, keyed)) {
          keyedLive = new Set([...keyedLive, ...keyed]);
          continue;
        }
      }
      // A spread literal whose key order its shape cannot answer
      // (record-order/live.ts): lower again with the order slot.
      // (the module's list copies the shapes of prototype literals)
      if (l.sharedDynamic && !l.engine && lowered !== null) noteLiteralExits(l, lowered);
      const grown = grownOrderShapes(l, orderLive, [...l.shapes.shapes, ...(lowered?.records ?? [])], (s) => orderedShape(l, s.id) !== null);
      if (grown !== null) {
        orderLive = grown;
        continue;
      }
      // A field that got its `?` after code had taken it for a key of every
      // record (record-order/late-rounds.ts): with closed slots,
      // lower again with it known, to see whether it changes anything.
      const settled = late.next({ emit: l, result: r }, beforeLate);
      if (settled === "again") {
        beforeLate = { emit: l, result: r };
        continue;
      }
      beforeLate = null;
      ({ emit: l, result: r } = settled);
      // A pass that took either arm must also validate: an IR mismatch it
      // made falls back like a refusal.
      const took = dynArmSites.size > 0 || l.specKeys.size > 0 || noSpec.size > 0 || exactSites.size > 0;
      const ok = r.module !== null && (!took || passValid(r));
      const built: ArmPass = { emit: l, result: r, ok };
      if (r.module !== null) familyConversions(l, r.module);
      const step: RestKeyStep = restKeyRound(l, r, restKeys, restBase?.result ?? null, restRounds, checksLate);
      if ("again" in step) {
        restBase ??= built;
        restKeys = step.again;
        restRounds++;
        late = new LateRounds(checksLate);
        continue;
      }
      return step.done === "base" ? restBase! : built;
    }
  };
  let outcome = runArmRounds(pass);
  while (generics.again(outcome.emit, outcome.result)) {
    // Each round starts as the first did.
    armFailures.clear();
    orderLive = new Set();
    emitterStatic = new Set();
    reachRoots = [...(options.libRoots ?? [])];
    reachable = discovery().discover(reachRoots);
    outcome = runArmRounds(pass);
  }
  const { emit, dynArmSites, noSpec, exactSites } = outcome;
  // Only a program with such a use is compared with another lowering of it.
  const compared = settings.ambientUnions.used || settings.keptDefaults.found;
  const lowered = emit.keepsDefault ? { ...outcome.result, keptDefaults: true } : outcome.result;
  const result = compared ? { ...lowered, wholeProgram: wholeProgramOf(outcome, generics, settings) } : lowered;
  settings.closedSlots.late = lateFields(emit)[0] ?? null;
  settings.closedSlots.added = emit.closedSlotKeys.seen;
  if (result.module !== null) {
    settings.recordFamilies.unsafe ??= unsafeFamilies(emit, result.module, settings.closedSlots.late !== null);
    stampLostKeys(emit, result.module);
    dropMarks(result.module);
  }
  testedInterfaces.conflicts.clear();
  for (const [key, name] of emit.typeCtx.soleClass?.conflicts ?? []) testedInterfaces.conflicts.set(key, name);
  const unchecked = result.module === null ? [] : uncheckedReads(emit, result.module);
  if (options.coverage !== true) return { result, unchecked };
  generics.settle();
  const remainder = new Lowerer(program, entry, moduleOrder, dynamic, {
    reachable,
    remainder: true,
    alreadyFlushed: emit.flushedSymbols,
    classUnionChecks: emit.classUnionChecks,
    uncheckedMissing: emit.uncheckedMissing,
    extrasLive: emit.extrasLive,
    matchRows: emit.matchRows,
    keyedLive: emit.keyedLive,
    indexTargets,
    orderLive: emit.orderLive,
    optionalLive: emit.optionalLive,
    sharedDynamic,
    dynArmSites,
    noSpec,
    exactSites,
    armFailures,
    emitterStatic,
    generics,
    ...settings,
    subclassChecks: emit.subclassChecks,
    testedInterfaces,
  });
  const rem = remainder.run();
  const uncounted = FenceLedger.uncountedRejections(
    [emit.runtimeFences, remainder.runtimeFences],
    [...result.diagnostics, ...rem.diagnostics],
  );
  return { unchecked, result: { ...result, unreached: { diagnostics: [...rem.diagnostics, ...uncounted], uncounted, stats: rem.stats } } };
}
