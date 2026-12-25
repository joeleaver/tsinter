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
 * else, and the baseline is the answer, its diagnostics included.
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
}

/** The passes' other settings only grow, and only add to a value something
 * its readers find missing where nothing put it (a record's own key order, an
 * array's named members, a match's `index`, the keys of an index signature
 * given attributes), so they are not among the choices. */
export function wholeProgramOf(o: ArmOutcome, generics: GenericLowering, unions: AmbientUnions): WholeProgram {
  const { emit, result } = o;
  const missing = emit.runtimeFences.stops();
  for (const n of generics.sites) missing.add(`${GENERIC} ${locOf(n).file} ${locOf(n).start}`);
  const choices = new Set<string>();
  const slots = (kind: string, keys: Iterable<string>): void => {
    for (const k of keys) if (!unions.holdsSlot(k)) choices.add(`${kind} ${k}`);
  };
  slots("arm", o.dynArmSites);
  slots("copy", o.noSpec);
  slots("exact", o.exactSites);
  for (const k of emit.emitterStatic) choices.add(`static emitter ${k}`);
  for (const i of emit.typeCtx.soleClass?.storedByTest ?? []) choices.add(`class for ${i.name}`);
  for (const n of generics.twins) choices.add(`twin ${locOf(n).file} ${locOf(n).start}`);
  if (emit.classUnionChecks) choices.add("class union checks");
  if (emit.subclassChecks) choices.add("subclass checks");
  if (emit.restKeysOn) choices.add("rest keys");
  const m = result.module;
  for (const part of ["objModel", "errViews", "dynamicGiven", "dynamicResolve", "settleChecks"] as const) {
    if (m?.[part] !== undefined) choices.add(part);
  }
  return { missing, choices };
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

/** `lower`'s lowering, one with the crossing, if it is as whole as `baseline`;
 * else null, and it leaves nothing. `lower` answers null where its lowering
 * is no answer for another reason. */
export function crossedIfWhole(options: LowerOptions, baseline: LowerResult, lower: () => LowerResult | null): LowerResult | null {
  const crossed = keptIfWhole(options, baseline, lower, false);
  return crossed === null ? null : { ...crossed, ambientUnions: true };
}

/** The same for any lowering that compiles more than `baseline`: GH #312's
 * too (lowering-choice.ts), which also may let no function throw that did not
 * (`sameThrows`). Its baseline may have the crossing: what only that turned on
 * stays marked so, and what the rests turn on is marked with it, so that the
 * emitter keeps to the baseline for both. */
export function keptIfWhole(options: LowerOptions, baseline: LowerResult, lower: () => LowerResult | null, sameThrows: boolean): LowerResult | null {
  const names = hostNames();
  return lowerAgain(() => {
    let crossed: LowerResult | null;
    try {
      crossed = lower();
      if (crossed === null || !asWhole(crossed, baseline)) return null;
      // Without a baseline there is nothing to keep: no crossingOnly.
      if (crossed.module !== null && baseline.module !== null && options.emitterGrowth !== undefined) {
        const grown = options.emitterGrowth(baseline.module, crossed.module, sameThrows);
        if (grown === null) return null;
        const crossingOnly = [...new Set([...(baseline.module.crossingOnly ?? []), ...(grown.crossingOnly ?? [])])];
        crossed = { ...crossed, module: { ...crossed.module, ...grown, crossingOnly } };
      }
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
