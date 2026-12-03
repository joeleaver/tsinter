// @transform-types
// GH #170: a class made iterable by returning its array's own iterator
// (`[Symbol.iterator](): IterableIterator<T> { return this.items.values(); }`),
// yield* over arrays, and `const { length } = array`.

class Bag {
  constructor(private items: number[]) {}
  [Symbol.iterator](): IterableIterator<number> {
    return this.items.values();
  }
  push(n: number): void {
    this.items.push(n);
  }
}

// The array iterator reads the length live: a push during the loop is seen.
const b = new Bag([1, 2]);
for (const x of b) {
  console.log(x);
  if (x === 1) b.push(9);
}
for (const x of b) console.log("again", x);
for (const x of b) {
  if (x === 2) break;
  console.log("until two", x);
}

function* viaStar(): Generator<number> {
  yield 0;
  yield* b;
  yield* [7, 8];
  yield 10;
}
for (const x of viaStar()) console.log("star", x);

// Tuple elements destructure in the head.
class Table {
  constructor(private rows: [string, boolean][]) {}
  [Symbol.iterator](): IterableIterator<[string, boolean]> {
    return this.rows.values();
  }
}
for (const [name, on] of new Table([
  ["lamp", true],
  ["fan", false],
])) {
  console.log(name, on ? "on" : "off");
}

// `length` destructures from an array: plain, renamed, with a default
// (never used: length is always present), and in a for-of head.
const arr = ["p", "q"];
const { length } = arr;
const { length: len2 = 99 } = arr;
console.log(length, len2);
function count(xs: string[]): number {
  const { length: n } = xs;
  return n;
}
console.log(count([]), count(["a", "b", "c"]));
let total = 0;
for (const { length: l } of [[1], [2, 3]]) total += l;
console.log(total);

// yield* over an array, driven by hand: the array iterator has no throw(),
// so .throw() during the delegation closes it and raises a TypeError in the
// generator (its finally runs, a catch sees it), and .return() runs the
// finally and finishes with the given value.
function* guarded(): Generator<number, number> {
  try {
    yield* [1, 2];
  } finally {
    console.log("fin");
  }
  return 0;
}
const it = guarded();
console.log(it.next());
try {
  it.throw(new Error("x"));
} catch (e) {
  console.log(String(e));
}
console.log(it.next());
const it2 = guarded();
it2.next();
console.log(it2.return(7));
console.log(it2.next());
function* catching(): Generator<number, number> {
  try {
    yield* [5];
  } catch (e) {
    console.log("caught", String(e));
  }
  return 1;
}
const it3 = catching();
it3.next();
console.log(it3.throw(new Error("y")));
const it4 = catching();
console.log(it4.next(), it4.next(), it4.next());
