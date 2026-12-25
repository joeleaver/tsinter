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
 * Over all of these, GH #312 (lost-fields/): where the lowering chosen has an
 * object rest that could show that a copy lost fields of its original, the
 * program is lowered the same way once more, with such rests asking the
 * original. That one is used on 1's terms, with the one chosen first as its
 * baseline and by the same of the four ways. A program without such a rest
 * is not lowered again, and the first lowering only notes that there is one.
 *
 * A lowering that is not kept leaves nothing: each has its own Lowerer and
 * settings, lowerAgain puts the host imports back, and the module order and
 * the cycle diagnostics are settled by the first and the same in all. */
import { lowerAgain } from "../lib-host.js";
import { AmbientUnions, crossedIfWhole, keptIfWhole } from "./ambient-union-rounds.js";
import type { LowerOptions, LowerResult } from "./lower-api.js";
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
export function chooseLowering(options: LowerOptions, hasJs: () => boolean, lower: (settings: LowerSettings) => LowerResult): LowerResult {
  const choose = (lostFields: boolean): LowerResult => chooseWay(options, hasJs, (s) => lower({ ...s, lostFields }));
  const base = choose(false);
  // (Coverage only reports what is refused, and no refusal is new here.)
  if (base.module === null || base.lostFields !== "shown" || options.lostFields === false || options.coverage === true) return base;
  return keptIfWhole(options, base, () => {
    const carried = choose(true);
    return carried.lostFields === "carried" && sameWay(base, carried) ? carried : null;
  }) ?? base;
}

/** Were both lowered by the same of the four ways, and both or neither with
 * their generic function values? */
const sameWay = (a: LowerResult, b: LowerResult): boolean =>
  (["ambientUnions", "refusedAs", "withoutGenericValues"] as const).every((k) => (a[k] === undefined) === (b[k] === undefined));

/** The four ways. */
function chooseWay(options: LowerOptions, hasJs: () => boolean, lower: (settings: Omit<LowerSettings, "lostFields">) => LowerResult): LowerResult {
  const off = new AmbientUnions(false);
  const copies = new TupleArms(false);
  const plain = lower({ ambientUnions: off, tupleArms: copies });
  /** 3 or 4; null where that is not whole. */
  const shared = (ambientUnions: AmbientUnions): LowerResult | null => {
    const tupleArms = new TupleArms(true);
    const result = lower({ ambientUnions, tupleArms });
    return tupleArms.isWhole(result, plain) ? { ...result, refusedAs: plain.diagnostics } : null;
  };
  const mayShare = plain.module === null && !hasJs();
  const baseline = (mayShare && copies.found ? lowerAgain(() => shared(off)) : null) ?? plain;
  if (options.ambientUnions === false || !off.used) return baseline;

  // The code only the crossing compiles can hold a tuple to share too.
  const crossedCopies = new TupleArms(false);
  const crossed = baseline !== plain ? null
    : crossedIfWhole(options, baseline, () => lower({ ambientUnions: new AmbientUnions(true), tupleArms: crossedCopies }));
  if (crossed !== null) return crossed;
  if (!mayShare || !(copies.found || crossedCopies.found)) return baseline;
  return crossedIfWhole(options, baseline, () => shared(new AmbientUnions(true))) ?? baseline;
}
