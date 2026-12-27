/* Which lowering of a program the build keeps, where more than one may do
 * (lower-entry.ts lowerToIr). The settings:
 *
 *   crossing  the ambient unions cross (ambient-union-rounds.ts, GH #1001)
 *   shared    a tuple in a union arm or under a `??` is the array it enters
 *             (tuple-arms.ts, S164)
 *
 * In this order, each lowering with its generic function values settled:
 *
 *   1. crossing            if it loses nothing against the baseline
 *   2. neither             the plain lowering
 *   3. crossing and shared where 2 is refused, on 1's terms
 *   4. shared              where 2 is refused
 *
 * The BASELINE is the program without the crossing: 2, or 4 where 2 is refused
 * and 4 is whole. It is lowered first, so a program without such an ambient
 * union is lowered as if there were no crossing. Against 4, 1 always loses:
 * it copies the tuples 4 shares. So it is not lowered there, and 3 is next.
 *
 * Where 2 is refused, its diagnostics are the program's: a shared lowering is
 * judged against 2, with the crossing or not (TupleArms.isWhole), and a
 * program refused every way says what 2 says.
 *
 * The lowering chosen may then keep the defaults its `??`s would lose
 * (GH #1026, keep-default.ts), with one lowering more.
 *
 * Over all of these, GH #312 (lost-fields/): where the lowering chosen has an
 * object rest that could show that a copy lost fields of its original, the
 * program is lowered that way, and no other, once more, its kept defaults
 * included, with such rests asking the original. That one is used on 1's
 * terms, with the one chosen first as its baseline, and only if it keeps the
 * same defaults. A program without such a rest is not lowered again, and the
 * first lowering only notes that there is one.
 *
 * So this step comes last, after the defaults: what it falls back to is what
 * the program is without it, whole. Asked the other way round, the defaults
 * would be compared with a lowering that may still be left out (keep-default.ts
 * onlyModule), and would be lost with it.
 *
 * A lowering that is not kept leaves nothing: each has its own Lowerer and
 * settings, lowerAgain puts the host imports back, and the module order and
 * the cycle diagnostics are settled by the first and the same in all. */
import { lowerAgain } from "../lib-host.js";
import { reportFault, RESTS } from "../../internal-faults.js";
import { AmbientUnions, crossedIfWhole, keptIfWhole } from "./ambient-union-rounds.js";
import { chooseKeepingDefaults, KeptDefaults, type DefaultSettings, type KeepingSettings } from "./keep-default.js";
import type { LowerOptions, LowerResult } from "./lower-api.js";
import { liftingRefusals, noLifts } from "./refusal-lifts.js";
import { TupleArms } from "./tuple-arms.js";

/** What is on in one lowering, for every pass of it (LowererMode). */
export interface LowerSettings {
  readonly ambientUnions: AmbientUnions;
  readonly tupleArms: TupleArms;
  readonly lostFields: boolean;
}

/** `lower` lowers the program afresh with the settings given; `hasJs`: does
 * it hold JavaScript? There a refusal is a stop at run time, so 2 does not
 * say that the program was refused, and tuples are never shared. */
export function chooseLowering(options: LowerOptions, hasJs: () => boolean, lower: (settings: KeepingSettings) => LowerResult): LowerResult {
  return liftingRefusals(noLifts(), (refusalLifts) => chooseWithLifts(options, hasJs, (settings) => lower({ ...settings, refusalLifts })));
}

/** All of the above with the refusals `lower` lifts: they are lifted only
 * where it comes to no module without (refusal-lifts.ts). */
function chooseWithLifts(options: LowerOptions, hasJs: () => boolean, lower: (settings: DefaultSettings) => LowerResult): LowerResult {
  let way: Way = () => null;
  const base = chooseKeepingDefaults(options, (lowerWay) => {
    const chosen = chooseWay(options, hasJs, lowerWay);
    way = chosen.again;
    return chosen.result;
  }, lower);
  // (Coverage only reports what is refused, and no refusal is new here.)
  if (base.module === null || base.lostFields !== "shown" || options.lostFields === false || options.coverage === true) return base;
  // (Only 2 can keep defaults.)
  if (base.keptDefaults === true) way = (lostFields) => lower({ ...plainSettings(), lostFields, keptDefaults: new KeptDefaults(true) });
  let marks = {};
  const growth: LowerOptions["emitterGrowth"] = (a, b) => {
    if (options.restsGrowth === undefined) return [];
    const grown = options.restsGrowth(a, b);
    if (grown === null) return null;
    const { crossingOnly, ...more } = grown;
    marks = more;
    return crossingOnly;
  };
  const kept = keptIfWhole({ ...options, emitterGrowth: growth }, base, () => {
    const carried = way(true);
    // (Its defaults and its generic function values are settled as the first's
    // were, or it is another program.)
    const same = carried?.lostFields === "carried" && carried.keptDefaults === base.keptDefaults &&
      (carried.withoutGenericValues === undefined) === (base.withoutGenericValues === undefined);
    return same ? carried : null;
  }, (e) => reportFault(RESTS, e));
  return kept === null || kept.module === null ? base : { ...kept, module: { ...kept.module, ...marks } };
}

const plainSettings = (): Omit<LowerSettings, "lostFields"> => ({ ambientUnions: new AmbientUnions(false), tupleArms: new TupleArms(false) });

/** One of the four ways: the program lowered by it, afresh with each call.
 * Null where that is not whole. */
type Way = (lostFields: boolean) => LowerResult | null;

/** The way the program goes, and what it gave. */
function chooseWay(options: LowerOptions, hasJs: () => boolean, lower: (settings: LowerSettings) => LowerResult): { result: LowerResult; again: Way } {
  const off = new AmbientUnions(false);
  const copies = new TupleArms(false);
  const plain = lower({ ambientUnions: off, tupleArms: copies, lostFields: false });
  /** 3 or 4. */
  const shared = (crossing: boolean): Way => (lostFields) => {
    const tupleArms = new TupleArms(true);
    const result = lower({ ambientUnions: new AmbientUnions(crossing), tupleArms, lostFields });
    return tupleArms.isWhole(result, plain) ? { ...result, refusedAs: plain.diagnostics } : null;
  };
  /** A way with the crossing, marked as one (crossedIfWhole). */
  const crossedBy = (way: Way): Way => (lostFields) => {
    const result = way(lostFields);
    return result === null ? null : { ...result, ambientUnions: true };
  };
  const mayShare = plain.module === null && !hasJs();
  const baseShared = mayShare && copies.found ? lowerAgain(() => shared(false)(false)) : null;
  const baseline = baseShared ?? plain;
  const asBaseline = {
    result: baseline,
    again: baseShared !== null ? shared(false) : (lostFields: boolean) => lower({ ...plainSettings(), lostFields }),
  };
  if (options.ambientUnions === false || !off.used) return asBaseline;

  // The code only the crossing compiles can hold a tuple to share too.
  const crossedCopies = new TupleArms(false);
  const crossed = baseline !== plain ? null
    : crossedIfWhole(options, baseline, () => lower({ ambientUnions: new AmbientUnions(true), tupleArms: crossedCopies, lostFields: false }));
  if (crossed !== null) return { result: crossed, again: crossedBy((lostFields) => lower({ ambientUnions: new AmbientUnions(true), tupleArms: new TupleArms(false), lostFields })) };
  if (!mayShare || !(copies.found || crossedCopies.found)) return asBaseline;
  const both = crossedIfWhole(options, baseline, () => shared(true)(false));
  return both === null ? asBaseline : { result: both, again: crossedBy(shared(true)) };
}
