/* The memory between lowering passes, and what a pass added to it.
 *
 * lower-entry.ts leaves a repeated pass out when no answer it would get can
 * differ from the one before (array-extras/live-types.ts). That takes more
 * than equal questions to the set that grew: the repeated pass must also start
 * from what the pass before it started from. Most of what a pass knows hangs
 * on its Lowerer and goes with it. Some tables do not: they are kept by syntax
 * node, checker type or source place, for all passes of a build. Where a pass
 * can look there, find nothing, and fill the place later, the next pass finds
 * it from its start, and may lower another program.
 *
 * SO EVERY SUCH TABLE TELLS OF ITS NEW ENTRIES HERE (notePassMemory), and a
 * pass that added one is made again, as it always was. That costs time and is
 * never wrong; the first pass or discovery has usually filled the tables.
 *
 * AND EACH IS A RoundTable, empty again in every round of a refused program
 * (lowering/lowering-rounds.ts). The rounds differ in what types map to, so an
 * entry of one can be false in the next: a type too large to map only while the
 * types of the program's `declare module` blocks are its own. What a round comes
 * to must not depend on which others ran before it. ("arm failure" is no such
 * table: its map is made anew for each lowering.)
 *
 * ADDING A MODULE-LEVEL TABLE, or a field to one of the objects all passes
 * share (LowererMode)? test/pass-memory-tables.test.ts lists the tables of
 * lowering/ and types/ and fails for a new one until it has a line with its
 * reason; a field, or a table elsewhere, nothing will point out. It needs no
 * call only if one of these is true:
 *  - its entries hang on the Lowerer, or on the IR of one pass;
 *  - an entry is a function of the source and the checker alone, and is read
 *    only through the function that makes it (a memo);
 *  - what is put in during a pass is taken out again before the pass ends, on
 *    a throw as well: a refusal is a throw that the pass outlives, and an entry
 *    it leaves behind answers in the next pass with a node of this one's IR;
 *  - no pass reads it: only what comes after the lowering does, and it gets the
 *    same from one pass as from two equal ones. */

/** The tables that tell. */
export type PassMemory =
  | "arm failure"
  | "exhausted type"
  | "record group mapped per path"
  | "thenable's then"
  | "iterator function"
  | "walk that takes the position";

let round = 0;

/** What the tables below hold is forgotten: another round begins. */
export function startRoundMemory(): void {
  round++;
}

/** A table by syntax node or checker type for all passes of one round (the
 * header). `tells`: the name its new entries are told under. */
export class RoundTable<K extends WeakKey, V = true> {
  private entries = new WeakMap<K, V>();
  private madeIn = round;

  constructor(private readonly tells: PassMemory) {}

  private get now(): WeakMap<K, V> {
    if (this.madeIn !== round) {
      this.madeIn = round;
      this.entries = new WeakMap();
    }
    return this.entries;
  }

  has(key: K): boolean {
    return this.now.has(key);
  }

  get(key: K): V | undefined {
    return this.now.get(key);
  }

  set(key: K, value: V): void {
    if (!this.has(key)) notePassMemory(this.tells);
    this.now.set(key, value);
  }
}

let entries = 0;
let last: PassMemory | null = null;

/** `table` got an entry that the running pass may have looked for before. */
export function notePassMemory(table: PassMemory): void {
  entries++;
  last = table;
}

/** Moves with every entry. */
export const passMemorySize = (): number => entries;

/** The table that got an entry last since passMemorySize() answered `before`,
 * or null where none did. */
export const passMemoryGrown = (before: number): PassMemory | null => (entries === before ? null : last);
