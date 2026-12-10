// Iterable records nested in other values and built in each member form:
// a record whose iterator yields records, iterables stored in arrays and Maps
// and passed through functions, accessors beside the iterator (the
// matched-set shape of a scripting API), a function-expression member, and a
// literal whose later [Symbol.iterator] definition replaces a spread's.
interface Item {
  readonly id: number;
  readonly name: string;
}
interface Shelf {
  readonly label: string;
  [Symbol.iterator](): Iterator<Item>;
}

function shelf(label: string, names: string[]): Shelf {
  return {
    label,
    [Symbol.iterator]() {
      let i = 0;
      return {
        next: () => (i < names.length ? { value: { id: i, name: names[i++]! }, done: false } : { value: undefined, done: true }),
      };
    },
  };
}

const shelves: Shelf[] = [shelf("fruit", ["apple", "pear"]), shelf("empty", []), shelf("veg", ["leek"])];
for (const s of shelves) {
  const names: string[] = [];
  for (const item of s) names.push(item.id + ":" + item.name);
  console.log(s.label, names.length, names.join(","));
}

const byLabel = new Map<string, Shelf>();
for (const s of shelves) byLabel.set(s.label, s);
console.log([...byLabel.get("fruit")!].map((it) => it.name));

function countAll(...all: Shelf[]): number {
  let n = 0;
  for (const s of all) for (const _ of s) n++;
  return n;
}
console.log("count", countAll(...shelves));

// Getters beside the iterator: the iterator reads them live, and a lazy
// count is computed once.
interface Matched {
  get count(): number;
  get dt(): number;
  scale(k: number): void;
  [Symbol.iterator](): Iterator<Item>;
}
function matched(names: string[], dt: number): Matched {
  let count = -1;
  let factor = 1;
  const at = (i: number): Item => ({ id: i * factor, name: names[i]! });
  const m: Matched = {
    get count() {
      if (count < 0) {
        console.log("(counting)");
        count = names.length;
      }
      return count;
    },
    get dt() {
      return dt * factor;
    },
    scale(k) {
      factor = k;
    },
    [Symbol.iterator]() {
      const n = m.count;
      let i = 0;
      return { next: () => (i < n ? { value: at(i++), done: false } : { value: undefined, done: true }) };
    },
  };
  return m;
}
const m = matched(["a", "b", "c"], 0.5);
for (const o of m) console.log("o", o.id, o.name);
m.scale(10);
console.log(m.dt, [...m].map((o) => o.id).join(","), m.count);

// A function expression as the member, and a later definition replacing an
// earlier one that a spread copied in.
interface Twice {
  readonly n: number;
  [Symbol.iterator](): Iterator<number>;
}
const base: Twice = {
  n: 2,
  [Symbol.iterator]: function () {
    let k = 0;
    return { next: () => (k < 2 ? { value: k++, done: false } : { value: undefined, done: true }) };
  },
};
const copy: Twice = { ...base };
const shadowed: Twice = {
  ...base,
  *[Symbol.iterator]() {
    yield 100;
  },
};
console.log([...base], [...copy], [...shadowed]);
