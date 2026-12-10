// SEMANTICS.md S157: values of an interface represented by its one class,
// held in record fields, optional fields, Maps, Sets, nullable unions and
// nested arrays. Every slot holds the instance itself: a change through
// one is seen through all, and identity survives each container.
export {};

interface Counter {
  readonly count: number;
  bump(by?: number): Counter;
  toString(): string;
}

class Tally implements Counter {
  #n = 0;
  readonly tag: string;
  constructor(tag: string) {
    this.tag = tag;
  }
  get count(): number {
    return this.#n;
  }
  bump(by = 1): Counter {
    this.#n += by;
    return this;
  }
  toString(): string {
    return this.tag + "=" + this.#n;
  }
}

interface Slot {
  main: Counter;
  spare?: Counter;
  maybe: Counter | null;
}

const t1 = new Tally("a");
const t2 = new Tally("b");
const slot: Slot = { main: t1, maybe: null };
slot.main.bump().bump(2);
console.log(t1.count, slot.main === t1, slot.spare === undefined, slot.maybe);
slot.spare = t2;
slot.maybe = t1;
slot.spare.bump(5);
console.log(t2.toString(), slot.maybe === slot.main, slot.maybe === null ? "none" : slot.maybe.toString());

const byName = new Map<string, Counter>();
byName.set("a", t1);
byName.set("b", t2);
byName.get("b")!.bump(10);
console.log(t2.count, byName.get("a") === t1, [...byName.values()].map((c) => c.count));

const seen = new Set<Counter>([t1, t2, t1]);
console.log(seen.size, seen.has(t2), seen.has(new Tally("a")));

const grid: Counter[][] = [[t1], [t2, t1]];
grid[1]![1]!.bump(100);
console.log(grid[0]!.concat(grid[1]!).map((c) => c.toString()).join(" "), grid[0]![0] === grid[1]![1]);

function find(xs: Counter[], min: number): Counter | null {
  for (const x of xs) if (x.count >= min) return x;
  return null;
}
const hit = find([t1, t2], 50);
console.log(hit === null ? "none" : hit.toString(), find([t1, t2], 1000));
const chained = t2.bump().bump();
console.log(chained === t2, chained.count);
