// Iterable<T> parameters (calls/iterable-params.ts): each direct call compiles
// the body for its argument's own type, so the callee runs Node's iteration
// protocol on the caller's object: [Symbol.iterator] once per for-of,
// return() on break, a throwing iterator, an array growing mid-loop,
// identity, a generator consumed twice.
const consume = (xs: Iterable<number>, stopAt: number): void => {
  console.log("enter");
  for (const x of xs) {
    console.log("got", x);
    if (x === stopAt) break;
  }
  console.log("leave");
};
class Traced {
  [Symbol.iterator](): Iterator<number> {
    console.log("GetIterator");
    let i = 0;
    return {
      next(): IteratorResult<number> {
        console.log("next", i);
        return i < 3 ? { value: i++, done: false } : { value: undefined, done: true };
      },
      return(): IteratorResult<number> {
        console.log("return()");
        return { value: undefined, done: true };
      },
    };
  }
}
consume(new Traced(), 1);
consume(new Traced(), 99);
class Broken {
  [Symbol.iterator](): Iterator<number> { throw new Error("no iter"); }
}
try { consume(new Broken(), 0); } catch (e) { console.log("caught", (e as Error).message); }
const grow = [1, 2];
const g2 = (xs: Iterable<number>): void => {
  for (const x of xs) { console.log("g", x); if (grow.length < 4) grow.push(x * 10); }
};
g2(grow);
const arr = [10, 11];
const same = (xs: Iterable<number>, other: number[]): boolean => xs === other;
console.log(same(arr, arr), same([10, 11], arr));
function* gen(): Generator<number> {
  try { yield 1; yield 2; } finally { console.log("gen finally"); }
}
const g = gen();
consume(g, 1);
consume(g, 99);
const twice = (xs: Iterable<number>): void => {
  let n = 0;
  for (const x of xs) n += x;
  for (const x of xs) n += x;
  console.log("twice", n);
};
twice(new Traced());
twice([1, 2, 3]);
