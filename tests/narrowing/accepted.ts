/* The right programs `pnpm narrowing gate --overlay` accepts as a named stop: the case Joe decided on 2026-12-17
 * (docs/design/narrowing-after-calls.md §8, decision 1; SEMANTICS.md S122). The program narrows a value to one arm or
 * subclass, the value is replaced, and the program then reads a member the new value lacks: Node gives `undefined`,
 * the overlay's checked read stops by name.
 *
 * An entry is for a stop at such a read only. Before adding one, build the program and look at the line it stops at: a
 * stop where the program only copies, passes, compares or tests the value again is a bug of the overlay, not this
 * case, and stays LOST. No test proves that for you: tests/harness/narrowing.test.ts checks only that the line names a
 * member of `ref`, not that the replaced value lacks it (`v0.k`, which both arms have, would pass). */
import type { Sweep } from "./sweeps.js";

export interface AcceptedStop {
  sweep: Sweep;
  /** the program's exact name */
  name: string;
  /** the narrowed reference, as the stop spells it: `v0`, `this.f0` */
  ref: string;
  /** the type it was narrowed to, as the stop spells it */
  assumed: string;
  /** the line of the program (from 1) whose member read stops */
  line: number;
  /** which read it is, and what Node answers there */
  reason: string;
}

/** None. The seven `random` programs the decision was asked about (0099, 0169, 0413, 0553, 0651, 0670, 0698) are not
 * this case: each stops where it copies or tests the value again, because the overlay's put-back is too wide there, and
 * Node prints `undefined` in none of them. */
export const ACCEPTED: readonly AcceptedStop[] = [];

/** Whether `stop`, the line a program ended with, is the one the entry accepts. */
export function isAcceptedStop(entry: AcceptedStop, stop: string | undefined): boolean {
  const { ref, assumed, line } = entry;
  const message =
    `tsinter: unsupported: '${ref}' was narrowed to '${assumed}', and a write the checker did not track (such as one inside a called function) ` +
    `replaced it with a value this use cannot read as '${assumed}' (SEMANTICS.md S122) [SC1100 at `;
  return stop !== undefined && stop.startsWith(message) && stop.endsWith(`/main.ts:${line}]`);
}

/** The entries whose sweep is none of `sweeps`: no sweep's run would ever look at them. */
export const withoutSweep = (accepted: readonly AcceptedStop[], sweeps: readonly string[]): AcceptedStop[] =>
  accepted.filter((a) => !sweeps.includes(a.sweep));

/** The entries whose program the sweep's generator does not make. */
export const withoutProgram = (accepted: readonly AcceptedStop[], programs: ReadonlyMap<string, unknown>): AcceptedStop[] =>
  accepted.filter((a) => !programs.has(a.name));
