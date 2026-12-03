// @transform-types
// GH #170: array-pattern destructuring in for-of heads over every
// iterable the tier walks — Map, Map.entries(), Set, string, tuple
// arrays, array.entries(), generators, and hand-written iterator classes.

const m = new Map<string, number>([
  ["a", 1],
  ["b", 2],
]);
for (const [k, v] of m) console.log(k, v);
for (const [k, v] of m.entries()) console.log("entries", k, v);
const s = new Set<string>(["xy", "zw"]);
for (const [a, b] of s) console.log(a, b);
for (const [a, b] of "ab") console.log(a, b);
const ps: [string, number][] = [["p", 1]];
for (const [a, b] of ps) console.log(a, b);
for (const [i, x] of ["q", "r"].entries()) console.log(i, x);

function* pairs(): Generator<[string, number]> {
  yield ["g", 1];
  yield ["h", 2];
}
for (const [a, b] of pairs()) console.log(a, b);
for (let [a, b] of pairs()) {
  b *= 10;
  console.log(a, b);
}
for (var [va, vb] of pairs()) console.log(va, vb);
let x1 = "";
let x2 = 0;
for ([x1, x2] of pairs()) console.log("assign", x1, x2);
console.log(x1, x2);

function* points(): Generator<{ x: number; y: number }> {
  yield { x: 1, y: 2 };
  yield { x: 3, y: 4 };
}
for (const { x, y } of points()) console.log(x + y);

// A hand-written iterator class, destructured per step.
class PairIt {
  i = 0;
  constructor(readonly ps: [string, number][]) {}
  next(): { value: [string, number]; done: boolean } {
    if (this.i < this.ps.length) return { value: this.ps[this.i++]!, done: false };
    return { value: ["", 0], done: true };
  }
}
class Pairs {
  [Symbol.iterator](): PairIt {
    return new PairIt([
      ["a", 1],
      ["b", 2],
    ]);
  }
}
for (const [a, b] of new Pairs()) console.log("class", a, b);
for (const [a] of new Pairs()) console.log("first only", a);
