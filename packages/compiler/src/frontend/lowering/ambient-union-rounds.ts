/* Which lowering of a program with ambient globals whose declared type is a
 * union of one record, array or tuple with scalars the build keeps
 * (GH #1001, SEMANTICS.md S115).
 *
 * With the crossing (ambient-globals.ts chainUseTypeOf), such a use and the
 * code around it are compiled: its arguments, and what reads its result.
 * Without it, the use only throws Node's ReferenceError, or stops by name
 * once the name is defined, and that code is never looked at. A program that
 * never defines the name must not be refused for code it never reaches, so
 * one refused with the crossing is lowered again without it, and that second
 * lowering, its diagnostics included, is the answer.
 *
 * "Refused" is not only a failed build. In a module that builds, a refused
 * JavaScript statement, member or function body is a stop at run time in its
 * place (fence-accounting.ts), and a stop can stand elsewhere because of what
 * the whole program holds (exprs/other-key.ts) or take the place of a copy
 * (S128's exact fits). Each of them could end a program before its use threw
 * the ReferenceError, or where it never came to one: a lowering with a stop
 * the one without the crossing does not have counts as refused too. */
import type { LowerResult } from "./lower-api.js";
import type { ArmOutcome } from "./arm-rounds.js";
import { lowerAgain } from "../lib-host.js";

/** The crossing, in one lowering of the program (LowererMode.ambientUnions). */
export class AmbientUnions {
  /** Did some use take the crossing, in any pass? One claimed only in a pass
   * that was thrown away costs at most the second lowering. */
  claimed = false;
  private stops: ReadonlySet<string> = new Set();

  /** `on`: do uses of such a type cross? */
  constructor(readonly on: boolean) {}

  /** Notes the stops of the pass the arm rounds kept. */
  settled(o: ArmOutcome): void {
    this.stops = new Set([...o.emit.runtimeFences.stops(), ...[...o.noSpec, ...o.exactSites].map((k) => `exact ${k}`)]);
  }

  get stopsSomewhere(): boolean {
    return this.stops.size > 0;
  }

  /** Does this lowering stop at a place `other` does not? */
  stopsBeyond(other: AmbientUnions): boolean {
    return [...this.stops].some((s) => !other.stops.has(s));
  }
}

/** Lowers with the crossing (`allowed`), and again without it where that
 * decides; the lowering the build keeps. `lower` starts afresh each time. */
export function lowerAmbientUnions<T extends { readonly base: LowerResult }>(allowed: boolean, lower: (unions: AmbientUnions) => T): T {
  const unions = new AmbientUnions(allowed);
  const crossed = lower(unions);
  if (!unions.claimed) return crossed;
  const { base } = crossed;
  const kept: T = { ...crossed, base: { ...base, ambientUnions: true } };
  const refusedUnreached = (base.unreached?.diagnostics.length ?? 0) > 0;
  if (base.module !== null && !unions.stopsSomewhere && !refusedUnreached) return kept;
  let unreached: LowerResult["unreached"];
  const without = lowerAgain(() => {
    const off = new AmbientUnions(false);
    const second = lower(off);
    unreached = second.base.unreached;
    const keep = base.module !== null && (second.base.module === null || !unions.stopsBeyond(off));
    return keep ? null : second;
  });
  if (without !== null) return without;
  // Coverage's report on the code nothing reaches is the one without the
  // crossing: code refused only with it would build, were it reached.
  return unreached === undefined ? kept : { ...kept, base: { ...kept.base, unreached } };
}
