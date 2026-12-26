/* GH #1051: the findings of follow.ts held against the table of the runtime
 * calls: which entries are wrong, and which calls lack a check. */
import type { RuntimeThrow } from "../../src/backend/shared/runtime-throws/entry.js";
import type { Findings } from "./follow.js";

export interface Verdict {
  /** Calls declared unable to throw whose code gets to a raise. */
  wrong: string[];
  /** The same, but only through a call by reference: the analysis can't
   * tell. Not taken as good: somebody has to read it (known.ts, HARMLESS). */
  undecided: string[];
  /** What leaves an exception untested on some path, by name. */
  declared: Map<string, string>;
  throws: Map<string, string>;
  nodes: Map<string, string>;
  /** The calls of the table that nobody makes. */
  unreached: string[];
}

export function judge(found: Findings, table: Readonly<Record<string, RuntimeThrow>>): Verdict {
  const v: Verdict = { wrong: [], undecided: [], declared: new Map(), throws: new Map(), nodes: new Map(), unreached: [] };
  for (const [name, { isLibCall, raises, unchecked }] of found) {
    const where = unchecked.yes ?? unchecked.maybe;
    if (!isLibCall) {
      if (where !== undefined) v.nodes.set(name, where);
      continue;
    }
    const entry = table[name]!;
    if (typeof entry === "object" && "cannot" in entry) {
      if (raises.yes !== undefined) v.wrong.push(`${name} is declared unable to throw, but: ${raises.yes}`);
      else if (raises.maybe !== undefined) v.undecided.push(`${name} is declared unable to throw, but perhaps: ${raises.maybe}`);
    } else if (where !== undefined && (raises.yes ?? raises.maybe) !== undefined) {
      (typeof entry === "object" ? v.declared : v.throws).set(name, where);
    }
  }
  v.unreached = Object.keys(table).filter((fn) => found.get(fn)?.isLibCall !== true);
  return v;
}

/** What `now` has and `known` lacks, with where it was seen, and the other
 * way round. */
export function against(now: Map<string, string>, known: readonly string[]): string[] {
  return [
    ...[...now].filter(([name]) => !known.includes(name)).map(([name, where]) => `${name} goes on without a check: ${where}`),
    ...known.filter((name) => !now.has(name)).map((name) => `${name} is checked on every path now: take it off the list`),
  ];
}
