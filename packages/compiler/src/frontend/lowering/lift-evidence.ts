/* Is a later lift that is on in a walk that built needed? Told from what the
 * walks left behind, so that the walk without it need not be made
 * (lowering-walks.ts, WITHOUT A WALK).
 *
 * A lift L is needed if, in every round of the walk up to the module, one holds:
 *
 *   (a) nothing asked for L there (RefusalLifts.used). Without it that round is
 *       the same lowering, and refused. A proof. It says nothing of the round
 *       that built: what is the same there builds.
 *   (b) a walk without L was refused in that round at a place, for L, and the
 *       lowering of this one that was kept compiled that very place through L.
 *       Strong evidence, no proof: with the other lifts on, a lowering without L
 *       may take another way that avoids the use.
 *
 * And the walk without L goes on after the round that built here. So one refused
 * walk without L must have been refused for it in every later round it made.
 * Where the step after the last round built, any round of a refused walk will do
 * for the module: the step has no refusal of its own, and lifts none that is L's.
 *
 * REFUSED FOR L: L was asked for at the place, no other lift was, and the refusal
 * is not one that names a type or a declaration. That one can be for whatever
 * makes the type, a NoInfer in it, say (ABOUT_A_TYPE).
 *
 * COMPILED THROUGH L is said where the use has been lowered (`compiledBy`), not
 * where `takes` says yes: some ask before they know. A probe does not count. It
 * hangs on the result of the pass (LowerResult.lifted), so what was dropped, a
 * pass, a trial with generic functions (GH #870), a crossing, goes with it.
 * Not seen: a use in a statement that is lowered and then given up within the
 * pass. A place in a generic function counts for all its instances, the refused
 * one and the compiled one alike.
 *
 * A lift that never calls `compiledBy` has no evidence and costs its walk: those
 * without a place, "type inside a NoInfer" and "list of Sets or Maps". */
import type { SrcLoc } from "../../ir/nodes.js";
import type * as ts from "../ts7/adapter.js";
import type { Lowerer } from "./lowerer.js";
import type { Walked } from "./lowering-walks.js";
import { keyOf, type Lift, type LiftPlaces, placeOf } from "./refusal-lifts.js";

/** What a round leaves of the later lifts. */
export interface RoundEvidence {
  /** The lifts on that some lowering of the round asked for. */
  readonly used: ReadonlySet<Lift>;
  /** Where the lowering that was kept compiled a use through one (LowerResult.lifted). */
  readonly compiled: LiftPlaces;
  /** Where the round was refused for one that is off, and for nothing else. */
  readonly refusedFor: LiftPlaces;
}

/** "values of type T cannot be compiled", in its variants (SC2009: a shape over a
 * type that cannot be a part of it), and "uses of x
 * inherit the blocker on its declaration". */
const ABOUT_A_TYPE: ReadonlySet<string> = new Set(["SC2001", "SC2004", "SC2005", "SC2006", "SC2009"]);
/** A search refuses the type of its argument, and says so with SC2001. */
const NAMES_A_TYPE: Lift = "search for a dynamic value";

/** Can a refusal with this code, at a place where only `lift` was asked for, be
 * for it? */
export const canBeFor = (lift: Lift, code: string): boolean => !ABOUT_A_TYPE.has(code) || (lift === NAMES_A_TYPE && code === "SC2001");

/** Notes that the use at `at` was compiled through `lift`. `at`: what `takes` was
 * given for it. */
export function compiledBy(L: Lowerer, lift: Lift, at: readonly ts.Node[]): void {
  if (L.diagSink !== null) return;
  const places = at.map(placeOf).filter((place) => place !== null);
  L.lifted.set(lift, [...(L.lifted.get(lift) ?? []), ...places]);
}

const meet = (a: readonly SrcLoc[] = [], b: readonly SrcLoc[] = []): boolean => {
  const there = new Set(b.map(keyOf));
  return a.some((at) => there.has(keyOf(at)));
};

/** Is `lift`, on in the walk `built`, needed by the evidence of `refused`, walks
 * without it that built nothing? */
export function isNeeded(lift: Lift, built: Walked, refused: readonly Walked[]): boolean {
  const module = built.built?.lifted?.get(lift);
  if (module === undefined || built.seen === undefined) return false;
  const winner = built.seen.find((round) => round.end === "built")?.round;
  /** The places at which `walk` was refused for the lift in round `n`, or in any. */
  const placesIn = (walk: Walked, n?: number): SrcLoc[] =>
    (walk.seen ?? []).filter((r) => r.end === "refused" && (n === undefined || r.round === n)).flatMap((r) => [...(r.evidence?.refusedFor.get(lift) ?? [])]);
  const before = built.seen.filter((r) => r.end !== "built" && (winner === undefined || r.round < winner));
  return refused.some((walk) => meet(module, placesIn(walk, winner)))
    && before.every((r) => r.evidence !== undefined
      && (!r.evidence.used.has(lift) || refused.some((walk) => meet(r.evidence!.compiled.get(lift), placesIn(walk, r.round)))))
    && (winner === undefined || refused.some((walk) => walk.seen !== undefined && walk.seen.every((r) => r.round <= winner || placesIn(walk, r.round).length > 0)));
}
