/* How many generic instances one lowering of the program makes: functions
 * and classes, all together, over all its passes and the lowerings within it.
 *
 * Only the lowering that puts wrong answers right (correct-lowering.ts) has a
 * most. It is the first to lower the defaults the program lost, and one that
 * calls generic functions at ever-new types makes thousands of instances of
 * each before it is refused (MAX_GENERIC_FN_INSTANCES), for a module that is
 * then not used. */

/** The most for a lowering after one that made `first`. Twice as many, since
 * every pass makes the program's instances anew and the second lowering may
 * need passes the first did not. And 512 more for what the kept defaults call:
 * a library of 20 functions makes 40 instances in the usual two passes, and a
 * program at ever-new types reaches 512 in about a tenth of a second. */
const mostAfter = (first: number): number => 2 * first + 512;

export class InstanceCount {
  private count = 0;

  private constructor(private readonly most: number) {}

  static unbounded(): InstanceCount {
    return new InstanceCount(Infinity);
  }

  /** For the lowering that comes after one that made `first`. */
  static after(first: InstanceCount): InstanceCount {
    return new InstanceCount(mostAfter(first.count));
  }

  /** Did the lowering want more than its most? What it answers then is not to be
   * used: some choices within a lowering go on after an exception. */
  get exceeded(): boolean {
    return this.count > this.most;
  }

  /** One more instance is to be made. Past the most this throws, every time. */
  add(): void {
    this.count++;
    if (this.exceeded) throw new Error(this.why);
  }

  get why(): string {
    return `it makes more than ${this.most} generic instances`;
  }
}
