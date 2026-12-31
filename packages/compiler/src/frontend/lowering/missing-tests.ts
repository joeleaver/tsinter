/* The tests for a missing Map, Set, bigint or symbol (GH #1199, SEMANTICS.md
 * S119) in one lowering of a program: may it make them, and did it? */

export class MissingTests {
  /** Did a pass of the lowering add one, or lower anything otherwise for it?
   * One that was dropped again counts, one of a discovery pass, whose bodies
   * are all dropped, does not (lower-entry.ts). */
  added = false;

  /** `on` false: the program is lowered without them, whatever it is built
   * with (LowererMode.uncheckedMissing). That is only to be compared with
   * another such lowering (ambient-union-rounds.ts judgeAsWithoutTests). */
  constructor(readonly on: boolean) {}
}
