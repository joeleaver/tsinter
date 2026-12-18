// Reads of a union of arrays (`A[] | B[]`): length, index reads and for…of
// answer from the array the value holds, whatever its elements' representation.

type Circle = { kind: "circle"; id: number; r: number };
type Square = { kind: "square"; id: number; side: string };

function samples(which: number): number[] | string[] | boolean[] {
  if (which === 0) return [1.5, 0, -2];
  if (which === 1) return ["a", "", "c", "d"];
  return [true, false];
}

function shapes(round: boolean): readonly Circle[] | readonly Square[] {
  if (round) return [{ kind: "circle", id: 1, r: 2 }, { kind: "circle", id: 2, r: 5 }];
  return [{ kind: "square", id: 7, side: "x" }];
}

// length, index reads, misses.
for (let w = 0; w < 3; w++) {
  const s = samples(w);
  console.log(s.length, s[0], s[s.length - 1]);
  for (const i of [-1, 1.5, NaN, s.length]) console.log(i, s[i] === undefined);
}

// for…of, with control flow and a destructured head.
function firstLong(xs: string[] | number[], limit: number): string | number | null {
  for (const x of xs) {
    if (x === 0) continue;
    if (typeof x === "string" ? x.length > limit : x > limit) return x;
  }
  return null;
}
console.log(firstLong([0, 3, 9], 4), firstLong(["no", "longer"], 4), firstLong([], 1));
for (const { kind, id } of shapes(true)) console.log(kind, id);
for (const s of shapes(false)) console.log(s.kind === "square" ? s.side : s.r);

// An element is the same object, not a copy.
const held = shapes(true);
const second = held[1]!;
let same = 0;
for (const s of held) if (s === second) same++;
console.log(same, held[1] === second);

// The receiver is evaluated once, before the index.
const trace: string[] = [];
const recv = (): number[] | string[] => { trace.push("receiver"); return ["p", "q"]; };
const index = (): number => { trace.push("index"); return 1; };
console.log(recv()[index()], recv().length, trace.join());

// The loop keeps the array it started on, and sees that array's live length.
class Queue {
  items: number[] | string[] = [];
  readonly first: number[] = [1, 2];
  swap(): void { this.items = ["other"]; }
  size(): number { return this.items.length; }
  run(): void {
    this.items = this.first;
    const seen: (() => number | string)[] = [];
    for (const v of this.items as number[] | string[]) {
      seen.push(() => v);
      if (this.first.length < 4) this.first.push(this.first.length * 10);
      this.swap();
    }
    console.log(seen.map((f) => f()).join(), this.size());
  }
}
new Queue().run();

// null beside the arrays, narrowed away.
function count(xs: number[] | string[] | null): number {
  if (xs === null) return -1;
  let n = 0;
  for (const _ of xs) n++;
  return n + xs.length;
}
console.log(count(null), count([4, 5]), count(["z"]));
