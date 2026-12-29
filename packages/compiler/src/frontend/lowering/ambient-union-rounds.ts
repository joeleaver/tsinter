/* Which lowering of a program with ambient globals whose declared type is a
 * union of one record, array or tuple with scalars the build keeps
 * (GH #1001, SEMANTICS.md S115).
 *
 * With the crossing (ambient-globals.ts chainUseTypeOf), such a use and the
 * code around it are compiled: its arguments, and the functions only they
 * reach. Without it, the use only throws Node's ReferenceError, or stops by
 * name once the name is defined, and that code is never looked at. A program
 * that never defines the name must not change for code it never runs.
 *
 * So the program is first lowered without the crossing, all the way. Where no
 * use would have crossed, that is the answer. Where one would, it is the
 * BASELINE, and a lowering with the crossing is used only if it is at least as
 * whole on every count (asWhole, crossedIfWhole). It must lower without an
 * exception, hold no stop and miss no generic function the baseline does not,
 * and agree with the baseline on everything the whole program decides about
 * code both hold: the lowering's choices (WholeProgram), the shapes' layout
 * (shape-agreement.ts) and the emitter's (LowerOptions.emitterGrowth). Anything
 * else, and the baseline is the answer, its diagnostics included. Where one of
 * them tests for missing values, two without the tests are compared in their
 * place (judgeAsWithoutTests).
 * lowering-choice.ts has the order, with the program's other settings.
 *
 * What comes after the lowering can fail too: the drivers' checks, the
 * backend, an exception in either. driver/ambient-union-build.ts is that
 * half of the same rule. */
import { libHost, lowerAgain } from "../lib-host.js";
import { locOf } from "../program.js";
import type * as ts from "../ts7/adapter.js";
import type { ArmOutcome } from "./arm-rounds.js";
import type { GenericLowering } from "./calls/generic-lowering.js";
import type { LowerOptions, LowerResult } from "./lower-api.js";
import type { MissingTests } from "./missing-tests.js";
import { shapesAgree } from "./shape-agreement.js";

/** The crossing, in the lowerings of one program with or without it
 * (LowererMode.ambientUnions). */
export class AmbientUnions {
  /** The uses that crossed, or would have (`on` false), in any pass. */
  private readonly uses = new Map<string, readonly { start: number; end: number }[]>();

  /** `on`: do uses of such a type cross? */
  constructor(readonly on: boolean) {}

  get used(): boolean {
    return this.uses.size > 0;
  }

  noteUse(e: ts.Expression): void {
    const file = e.getSourceFile().fileName;
    const at = { start: e.getStart(), end: e.end };
    const known = this.uses.get(file) ?? [];
    if (!known.some((u) => u.start === at.start && u.end === at.end)) this.uses.set(file, [...known, at]);
  }

  /** Is the slot of the arm rounds with this key (dyn-arm.ts dynArmKey, after
   * a prefix) written inside a use? Then it is no slot of the baseline. */
  holdsSlot(key: string): boolean {
    const m = /^(?:[a-z]+:)?(.*):(\d+):(\d+)$/.exec(key);
    return m !== null && (this.uses.get(m[1]!) ?? []).some((u) => u.start <= Number(m[2]) && Number(m[3]) <= u.end);
  }
}

/** What a lowering decided for the program as a whole, by keys that are the
 * same in every lowering of it. */
export interface WholeProgram {
  /** Stops, and code whose generic function values were left out
   * (GenericLowering.sites): a lowering may have fewer than the baseline. */
  readonly missing: ReadonlySet<string>;
  /** Choices that change how code already compiled runs, or add a check that
   * can stop it: these must be the baseline's. */
  readonly choices: ReadonlySet<string>;
  /** Did the lowering add a test for a missing Map, Set, bigint or symbol
   * (MissingTests.added)? Nothing to compare: it says how to. */
  readonly testsMissing: boolean;
}

/** The passes' other settings only grow, and only add to a value something
 * its readers find missing where nothing put it (a record's own key order, an
 * array's named members, a match's `index`, the keys of an index signature
 * given attributes), so they are not among the choices. */
export function wholeProgramOf(o: ArmOutcome, generics: GenericLowering, settings: { readonly ambientUnions: AmbientUnions; readonly missingTests: MissingTests }): WholeProgram {
  const { emit, result } = o;
  const missing = emit.runtimeFences.stops();
  for (const n of generics.sites) missing.add(`${GENERIC} ${locOf(n).file} ${locOf(n).start}`);
  const choices = new Set<string>();
  const slots = (kind: string, keys: Iterable<string>): void => {
    for (const k of keys) if (!settings.ambientUnions.holdsSlot(k)) choices.add(`${kind} ${k}`);
  };
  slots("arm", o.dynArmSites);
  slots("copy", o.noSpec);
  slots("exact", o.exactSites);
  for (const k of emit.emitterStatic) choices.add(`static emitter ${k}`);
  for (const i of emit.typeCtx.soleClass?.storedByTest ?? []) choices.add(`class for ${i.name}`);
  for (const n of generics.twins) choices.add(`twin ${locOf(n).file} ${locOf(n).start}`);
  if (emit.classUnionChecks) choices.add("class union checks");
  // (Never what tells two apart: judgeAsWithoutTests compares only lowerings
  // alike in it.)
  if (emit.uncheckedMissing) choices.add("missing values unchecked");
  if (emit.subclassChecks) choices.add("subclass checks");
  if (emit.restKeysOn) choices.add("rest keys");
  const m = result.module;
  for (const part of ["objModel", "errViews", "dynamicGiven", "dynamicResolve", "settleChecks"] as const) {
    if (m?.[part] !== undefined) choices.add(part);
  }
  return { missing, choices, testsMissing: settings.missingTests.added };
}

const GENERIC = "generic";

const within = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => [...a].every((k) => b.has(k));

/** The other things a lowering settles outside its passes, as one text: the
 * interfaces kept as records (S157), and what the narrowing overlay did. */
function setUpOf(r: LowerResult): string {
  return JSON.stringify([[...(r.recordsKept ?? [])].sort(), r.narrowingOverlay ?? null]);
}

/** Is `crossed` at least as whole as `baseline` (the header)? One the
 * baseline refuses is more. */
function asWhole(crossed: LowerResult, baseline: LowerResult): boolean {
  if (crossed.module === null) return false;
  if (baseline.module === null) return true;
  const c = crossed.wholeProgram;
  const b = baseline.wholeProgram;
  if (c === undefined || b === undefined) return false;
  if (!within(c.missing, b.missing) || !within(c.choices, b.choices) || !within(b.choices, c.choices)) return false;
  if (setUpOf(crossed) !== setUpOf(baseline)) return false;
  // The generic values the baseline has; and none it tried and had to leave
  // out, for a reason the crossing cannot have taken away.
  const [has, had] = [crossed, baseline].map((r) => r.withoutGenericValues !== undefined);
  if (has !== had && (had || [...b.missing].some((k) => k.startsWith(`${GENERIC} `)))) return false;
  return shapesAgree(baseline.module, crossed.module);
}

/** The host functions a library module names to its host: a new one would
 * be an import the host does not have. (With a profile, they are the
 * profile's in every lowering.) */
function hostNames(): string {
  return JSON.stringify((libHost()?.imports() ?? []).map((i) => `${i.module}.${i.name}`).sort());
}

/** Two lowerings of one program to compare, each made afresh. `untested`:
 * without a test for a missing value (missing-tests.ts). */
export interface Compared {
  /** The one that is there already. */
  readonly baseline: (untested: boolean) => LowerResult;
  /** The one that compiles more; null where it is no answer for another
   * reason, `baseline` beside it. */
  readonly crossed: (untested: boolean, baseline: LowerResult) => LowerResult | null;
}

/** The lowering with the crossing, if it is as whole as `baseline`; else
 * null, and it leaves nothing. */
export function crossedIfWhole(options: LowerOptions, baseline: LowerResult, compared: Compared): LowerResult | null {
  const crossed = keptIfWhole(options, baseline, compared);
  return crossed === null ? null : { ...crossed, ambientUnions: true };
}

/** Is `crossed` as whole as `baseline`, the emitter's part included? Then the
 * gates only it has on, or none known; else null. */
function judge(options: LowerOptions, baseline: LowerResult, crossed: LowerResult): { readonly crossingOnly?: readonly string[] } | null {
  if (!asWhole(crossed, baseline)) return null;
  // Without a baseline there is nothing to keep: no crossingOnly.
  if (crossed.module === null || baseline.module === null || options.emitterGrowth === undefined) return {};
  const crossingOnly = options.emitterGrowth(baseline.module, crossed.module);
  return crossingOnly === null ? null : { crossingOnly };
}

const isUntested = (r: LowerResult): boolean => r.module?.uncheckedMissing === true;

/** Has the module of `r` a test for a missing Map, Set, bigint or symbol, or
 * will the emitter give it one? */
const hasTests = (options: LowerOptions, r: LowerResult): boolean =>
  r.module !== null && !isUntested(r) && (r.wholeProgram?.testsMissing === true || options.emitterTestsMissing?.(r.module) === true);

/** judge, on the two lowerings as they are without a test for a missing Map,
 * Set, bigint or symbol (GH #1199). Such tests change what is compared here,
 * and nothing the choice is about: a crossing can have others than the
 * baseline (a variable one more closure captures is no longer known to be
 * set), or be built without any (SEMANTICS.md S175) for code no use of the
 * globals runs. So where either has some, or only one is built without them,
 * two more lowerings are made, without any, and only for this. */
function judgeAsWithoutTests(options: LowerOptions, baseline: LowerResult, crossed: LowerResult, compared: Compared): ReturnType<typeof judge> {
  const asTheyAre = isUntested(baseline) === isUntested(crossed) && !hasTests(options, baseline) && !hasTests(options, crossed);
  if (baseline.module === null || asTheyAre) return judge(options, baseline, crossed);
  let verdict: ReturnType<typeof judge> = null;
  // Null: the host imports stay those of `crossed`.
  lowerAgain(() => {
    const b = isUntested(baseline) ? baseline : compared.baseline(true);
    const c = isUntested(crossed) ? crossed : compared.crossed(true, b);
    if (b.module !== null && c !== null) verdict = judge(options, b, c);
    return null;
  });
  return verdict;
}

/** The same for any lowering that compiles more than `baseline`: GH #1026's
 * too (keep-default.ts). */
export function keptIfWhole(options: LowerOptions, baseline: LowerResult, compared: Compared): LowerResult | null {
  const names = hostNames();
  return lowerAgain(() => {
    let crossed: LowerResult | null;
    try {
      crossed = compared.crossed(false, baseline);
      if (crossed === null || crossed.module === null) return null;
      const verdict = judgeAsWithoutTests(options, baseline, crossed, compared);
      if (verdict === null) return null;
      // (Else the very module that was lowered: opened-choice.ts knows it by
      // identity.)
      if (verdict.crossingOnly !== undefined) crossed = { ...crossed, module: { ...crossed.module, ...verdict } };
    } catch {
      // Whatever this lowering died of, the program has its baseline. An
      // exception of the baseline itself was thrown before.
      return null;
    }
    if (baseline.module !== null && hostNames() !== names) return null;
    // Coverage's report on the code nothing reaches is the baseline's where
    // the crossing refuses some of it: that code would build, were it reached.
    const refusedUnreached = (crossed.unreached?.diagnostics.length ?? 0) > 0;
    return { ...crossed, ...(refusedUnreached ? { unreached: baseline.unreached! } : {}) };
  });
}
