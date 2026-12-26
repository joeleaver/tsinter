/* The width family's cycle guard, and what it has worked out of late.
 *
 * Whether one type converts into another asks the same of every pair of
 * types inside, and a pair that two fields lead to is asked about twice, one
 * that lies two such levels down four times. Where a question is about
 * nested types at every level (adapter-copies.ts), `once` remembers each
 * pair's answer while it is asked. */

/** What working out one pair came to. */
interface Worked {
  readonly answer: boolean;
  /** The pairs it asked `has` about that were in progress outside it, and
   * the ones that were not in progress when it first asked. */
  readonly met: Set<string>;
  readonly unmet: Set<string>;
}

export class WidthPlanning {
  private readonly open = new Set<string>();
  /** The last answer of each pair, inside `once`. */
  private known: Map<string, Worked> | null = null;
  /** What the pairs being worked out inside `once` have asked, outermost
   * first. */
  private readonly asking: { met: Set<string>; unmet: Set<string> }[] = [];

  /** Is the pair in progress? */
  has(key: string): boolean {
    const is = this.open.has(key);
    const at = this.asking[this.asking.length - 1];
    if (at !== undefined) (is ? at.met : at.unmet).add(key);
    return is;
  }

  add(key: string): void {
    this.open.add(key);
  }

  delete(key: string): void {
    this.open.delete(key);
  }

  /** Runs `ask`, which changes no type of the program, with each pair's
   * answer remembered until it is done. */
  once<T>(ask: () => T): T {
    if (this.known !== null) return ask();
    this.known = new Map();
    try {
      return ask();
    } finally {
      this.known = null;
    }
  }

  /** `work()`, which answers for the pair `key`. What it answers depends on
   * the types and on which pairs are in progress (one met again is taken to
   * convert), so an answer is only given again where every pair it asked
   * about is in progress or not as it was then: working it out anew would
   * go through the same steps. One that rested on a pair in progress is
   * therefore never taken for the pair's own. */
  worked(key: string, work: () => boolean): boolean {
    const { known, open, asking } = this;
    if (known === null) return work();
    let had = known.get(key);
    if (had === undefined || [...had.met].some((k) => !open.has(k)) || [...open].some((k) => had!.unmet.has(k))) {
      const asked = { met: new Set<string>(), unmet: new Set<string>() };
      asking.push(asked);
      try {
        const answer = work();
        // (A pair it met that it had itself begun is no matter outside.)
        for (const k of asked.unmet) asked.met.delete(k);
        had = { answer, ...asked };
      } finally {
        asking.pop();
      }
      known.set(key, had);
    }
    const around = asking[asking.length - 1];
    if (around !== undefined) {
      for (const k of had.met) around.met.add(k);
      for (const k of had.unmet) around.unmet.add(k);
    }
    return had.answer;
  }
}
