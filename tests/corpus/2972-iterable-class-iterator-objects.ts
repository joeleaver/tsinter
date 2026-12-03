// GH #170: a class made iterable by declaring `[Symbol.iterator](): Iterator<T>`
// (or IterableIterator<T>) and returning a hand-written iterator object: an
// object literal whose next() closes over state, or an iterator-class
// instance. Pins Node's protocol: next() once per step and never after done,
// return() only on an early close and only when the iterator has one, an
// exception out of next() propagating without a close, re-iteration, and
// every for-of head shape.

const log: string[] = [];

// The issue's shape: an arrow next over a ternary of two result literals.
class Bag implements Iterable<number> {
  list: number[];
  constructor(list: number[]) {
    this.list = list;
  }
  [Symbol.iterator](): Iterator<number> {
    let i = 0;
    const l = this.list;
    return { next: () => (i < l.length ? { value: l[i++]!, done: false } : { value: undefined, done: true }) };
  }
}
for (const x of new Bag([1, 2, 3])) console.log("bag", x);
// Each loop calls [Symbol.iterator]() again: independent cursors.
const b = new Bag([4, 5]);
for (const x of b) for (const y of b) console.log("nested", x, y);

// Method-form next() and return(): break closes, exhaustion does not, and
// next() is never called after the result that said done.
class Closing {
  n: number;
  constructor(n: number) {
    this.n = n;
  }
  [Symbol.iterator](): Iterator<number> {
    let i = 0;
    const n = this.n;
    return {
      next() {
        log.push(`next ${i}`);
        if (i >= n) return { value: undefined, done: true };
        return { value: i++ * 10, done: false };
      },
      return() {
        log.push("return called");
        return { value: undefined, done: true };
      },
    };
  }
}
for (const x of new Closing(5)) {
  if (x === 10) continue;
  if (x === 30) break;
  console.log("closing", x);
}
console.log(log.join(","));
log.length = 0;
for (const x of new Closing(2)) console.log("exhaust", x);
console.log(log.join(","));
log.length = 0;

// An exception out of next() propagates; the iterator is not closed.
class Throwing {
  [Symbol.iterator](): Iterator<number> {
    let i = 0;
    return {
      next: () => {
        log.push("n" + i);
        if (i === 2) throw new Error("boom at 2");
        return { value: i++, done: false };
      },
      return: () => {
        log.push("ret");
        return { value: undefined, done: true };
      },
    };
  }
}
try {
  for (const x of new Throwing()) console.log("throwing", x);
} catch (e) {
  console.log("caught", (e as Error).message);
}
console.log(log.join(","));
log.length = 0;

// IterableIterator<T> over tuples, with the literal's own (never-called)
// [Symbol.iterator]; destructuring and assignment-pattern heads.
class Pairs {
  [Symbol.iterator](): IterableIterator<[string, number]> {
    let k = 0;
    return {
      next: () => (k < 3 ? { value: ["k" + k, k++] as [string, number], done: false } : { value: undefined, done: true }),
      [Symbol.iterator]() {
        return this;
      },
    };
  }
}
for (const [k, v] of new Pairs()) console.log("pair", k, v);
let kk = "";
let vv = 0;
for ([kk, vv] of new Pairs()) console.log("assign", kk, vv);

// Records as elements, through an object-pattern head.
class Points {
  [Symbol.iterator](): Iterator<{ x: number; y: number }> {
    let j = 0;
    return { next: () => (j < 2 ? { value: { x: j, y: j++ * 2 }, done: false } : { value: undefined, done: true }) };
  }
}
for (const { x, y } of new Points()) console.log("point", x, y);

// An iterator-class instance, its return() called on break.
class Counter {
  i = 0;
  max: number;
  constructor(max: number) {
    this.max = max;
  }
  next(): IteratorResult<number> {
    log.push("Counter.next");
    return this.i < this.max ? { value: this.i++, done: false } : { value: undefined, done: true };
  }
  return(): IteratorResult<number> {
    log.push("Counter.return");
    return { value: undefined, done: true };
  }
}
class ViaCounter {
  [Symbol.iterator](): Iterator<number> {
    return new Counter(4);
  }
}
for (const v of new ViaCounter()) {
  console.log("via", v);
  if (v === 2) break;
}
console.log(log.join(","));
log.length = 0;

// An inherited [Symbol.iterator], a never-done iterator left by break, and
// one that is done at once.
class Base {
  list = [7, 8];
  [Symbol.iterator](): Iterator<number> {
    let i = 0;
    const l = this.list;
    return { next: () => (i < l.length ? { value: l[i++]!, done: false } : { value: undefined, done: true }) };
  }
}
class Derived extends Base {
  extra = 1;
}
for (const x of new Derived()) console.log("derived", x);
let ticks = 0;
class Forever {
  [Symbol.iterator](): Iterator<number> {
    return { next: () => ({ value: ticks++, done: false }) };
  }
}
for (const x of new Forever()) {
  if (x > 2) break;
  console.log("forever", x);
}
class Empty {
  [Symbol.iterator](): Iterator<string> {
    return {
      next() {
        return { value: undefined, done: true };
      },
    };
  }
}
for (const s of new Empty()) console.log("never", s);

// yield* delegates to it; `var` heads; an unannotated values() return.
function* chain() {
  yield* new Bag([11, 12]);
  yield 13;
}
for (const v of chain()) console.log("chain", v);
for (var q of new Bag([14])) console.log("var", q);
class Inferred {
  xs = ["a", "b"];
  [Symbol.iterator]() {
    return this.xs.values();
  }
}
for (const v of new Inferred()) console.log("inferred", v);
// A break labeled with the loop itself calls return() like an unlabeled
// one; jumps to labels inside the body stay inside it (SEMANTICS.md S040).
own: for (const x of new Closing(5)) {
  inner: for (const k of [1, 2]) {
    if (k === 1) continue inner;
    console.log("inner", x, k);
  }
  if (x === 20) break own;
}
console.log(log.join(","));
log.length = 0;
console.log("end");
