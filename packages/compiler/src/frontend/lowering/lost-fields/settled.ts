/* Answers to many questions that ask each other, in circles too: what a
 * binding holds depends on what its assignments give it, and those may read
 * the binding (`c = c.next`).
 *
 * Each question is worked out once and remembered, however many ways lead to
 * it, and without a call per step from one to the next: a chain is as long as
 * the program.
 *
 * A question asked while it is being worked out answers `unknown`, which says
 * nothing and so is never wrong. What rested on that is worked out again when
 * the question has its answer, and again for as long as that changes
 * something. So at any time each answer held was worked out from ones that
 * were right, and is right itself; working it out again can only say more.
 * That is why it may stop after TRIES times, and why no answer is taken for
 * final that a later one could contradict. */

/** `work` asks the others through `Settled.ask`, and changes nothing. It
 * should ask all it may need before it looks at the answers: it is run again
 * when they are there. */
export interface Question<A> {
  readonly work: () => A;
}

const TRIES = 16;

export class Settled<A> {
  private readonly held = new Map<Question<A>, A>();
  /** Those worked out at least once with an answer to all they asked. */
  private readonly done = new Set<Question<A>>();
  private readonly askers = new Map<Question<A>, Set<Question<A>>>();
  /** The question being worked out, and what it asked that nobody has yet. */
  private at: { q: Question<A>; missing: Question<A>[] } | null = null;

  constructor(private readonly unknown: A, private readonly same: (a: A, b: A) => boolean) {}

  /** Forgets every answer: what they were worked out from has changed. */
  clear(): void {
    this.held.clear();
    this.done.clear();
    this.askers.clear();
  }

  ask(q: Question<A>): A {
    const { at } = this;
    if (at === null) {
      if (!this.done.has(q)) this.settle(q);
      return this.held.get(q)!;
    }
    let askers = this.askers.get(q);
    if (askers === undefined) this.askers.set(q, (askers = new Set()));
    askers.add(at.q);
    if (this.held.has(q)) return this.held.get(q)!;
    at.missing.push(q);
    return this.unknown;
  }

  private settle(root: Question<A>): void {
    const open = [root];
    const again = new Set<Question<A>>();
    const tries = new Map<Question<A>, number>();
    for (;;) {
      const q = open[open.length - 1];
      if (q !== undefined) {
        if (this.done.has(q)) {
          open.pop();
          continue;
        }
        if (!this.held.has(q)) this.held.set(q, this.unknown);
        if (this.step(q, open, again)) {
          this.done.add(q);
          open.pop();
        }
        continue;
      }
      const [next] = again;
      if (next === undefined) return;
      again.delete(next);
      const n = tries.get(next) ?? 0;
      if (n === TRIES) continue;
      if (this.step(next, open, again)) tries.set(next, n + 1);
      else again.add(next);
    }
  }

  /** Works `q` out; false: not before the questions it put on `open`. */
  private step(q: Question<A>, open: Question<A>[], again: Set<Question<A>>): boolean {
    const missing: Question<A>[] = [];
    this.at = { q, missing };
    let answer: A;
    try {
      answer = q.work();
    } finally {
      this.at = null;
    }
    if (missing.length > 0) {
      for (const m of missing) open.push(m);
      return false;
    }
    if (this.same(this.held.get(q)!, answer)) return true;
    this.held.set(q, answer);
    for (const asker of this.askers.get(q) ?? []) if (this.done.has(asker)) again.add(asker);
    return true;
  }
}
