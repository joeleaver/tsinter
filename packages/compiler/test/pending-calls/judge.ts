/* GH #1051: the findings of follow.ts held against the table of the runtime
 * calls and the lists of what is known: which entries are wrong, and which
 * calls lack a check. */
import type { RuntimeThrow } from "../../src/backend/shared/runtime-throws/entry.js";
import type { Findings } from "./follow.js";
import type { Harmless } from "./module.js";

export interface Verdict {
  /** Calls declared unable to throw whose code gets to a raise. */
  wrong: string[];
  /** The same, but only through a call by reference: the analysis can't
   * tell. Not taken as good: somebody has to read it (known.ts, HARMLESS). */
  undecided: string[];
  /** What goes on untested, "<kind>: <where the exception comes from>; then
   * <what comes instead of the test>", with an example. */
  gaps: Map<string, string>;
  /** The calls that are made, not declared unable to throw, and raise in no
   * program: a `cannot` for one of them would go unnoticed. */
  neverSeenRaising: string[];
  /** The calls of the table that nobody makes. */
  unreached: string[];
}

const cannotThrow = (entry: RuntimeThrow): boolean => typeof entry === "object" && "cannot" in entry;

export function judge(found: Findings, table: Readonly<Record<string, RuntimeThrow>>): Verdict {
  const v: Verdict = { wrong: [], undecided: [], gaps: new Map(), neverSeenRaising: [], unreached: [] };
  for (const [name, { gaps }] of found) for (const [gap, way] of gaps) v.gaps.set(`${name}: ${gap}`, way);
  for (const [name, entry] of Object.entries(table)) {
    const seen = found.get(name);
    if (seen?.isLibCall !== true) { v.unreached.push(name); continue; }
    const { yes, maybe } = seen.raises;
    if (!cannotThrow(entry)) { if ((yes ?? maybe) === undefined) v.neverSeenRaising.push(name); }
    else if (yes !== undefined) v.wrong.push(`${name} is declared unable to throw, but: ${yes}`);
    else if (maybe !== undefined) v.undecided.push(`${name} is declared unable to throw, but perhaps: ${maybe}`);
  }
  return v;
}

/** What `now` has and `known` lacks, with where it was seen, and the other
 * way round. */
export function against(now: Map<string, string>, known: ReadonlySet<string>): string[] {
  return [
    ...[...now].filter(([gap]) => !known.has(gap)).map(([gap, way]) => `goes on without a check: ${gap}. Seen in ${way}`),
    ...[...known].filter((gap) => !now.has(gap)).map((gap) => `is no gap any more, take it off the list: ${gap}`),
  ];
}

/** Places of HARMLESS that hide something nobody has read them for, and what
 * stands there for nothing. */
export function beyondHarmless(used: ReadonlyMap<Harmless, ReadonlySet<string>>, harmless: readonly Harmless[]): { hidden: string[]; idle: string[] } {
  const place = (h: Harmless): string => `${h.from} > ${h.to}`;
  return {
    hidden: harmless.flatMap((h) => [...used.get(h) ?? []].filter((s) => !h.raises.includes(s)).map((s) => `${place(h)}: ${s}`)),
    idle: harmless.flatMap((h) => (used.has(h) ? h.raises.filter((s) => !used.get(h)!.has(s)).map((s) => `${place(h)}: ${s}`) : [place(h)])),
  };
}
