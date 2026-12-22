// Iterable classes (GH #170): the shapes that stay out of tier, each a
// named fence. The working shapes (a *[Symbol.iterator]() generator, an
// IterableIterator<T> returning an array's values(), a hand-written
// iterator class, an Iterator<T> returning an iterator object, destructuring
// heads over any of them) are corpus 2969-2972.

// Hand-written iterator objects (corpus 2972 holds the working shapes):
// a next() that reads `this` (the iterator object itself, which is never
// built), one taking parameters, a runtime-keyed member, a value that is
// no iterator object, a declared return channel, and an iterator class
// whose next() takes parameters.
class ThisNext {
  [Symbol.iterator](): Iterator<number> {
    let i = 0;
    return {
      next() {
        return this === undefined ? { value: i, done: true } : { value: i++, done: i > 2 };
      },
    };
  }
}
for (const x of new ThisNext()) console.log(x);

class ParamNext {
  [Symbol.iterator](): Iterator<number> {
    return { next: (step?: number) => ({ value: step ?? 0, done: true }) };
  }
}
for (const x of new ParamNext()) console.log(x);

const key = "next";
class ComputedNext {
  [Symbol.iterator](): Iterator<number> {
    return { [key]: () => ({ value: 1, done: true }) };
  }
}
for (const x of new ComputedNext()) console.log(x);

const shared = { next: (): IteratorResult<number> => ({ value: 1, done: true }) };
class SharedIterator {
  [Symbol.iterator](): Iterator<number> {
    return shared;
  }
}
for (const x of new SharedIterator()) console.log(x);

class ReturnChannel {
  [Symbol.iterator](): Iterator<number, string> {
    return { next: () => ({ value: "done", done: true }) };
  }
}
console.log(typeof ReturnChannel);

class StepIterator {
  next(by: number): IteratorResult<number> {
    return { value: by, done: true };
  }
}
class ViaStep {
  [Symbol.iterator](): Iterator<number> {
    return new StepIterator();
  }
}
for (const x of new ViaStep()) console.log(x);

// values() as an iterator over a wider element type would hand the loop
// array elements typed as the wider union.
class WiderBag {
  constructor(readonly list: number[]) {}
  [Symbol.iterator](): IterableIterator<number | string> {
    return this.list.values();
  }
}
for (const x of new WiderBag([1])) console.log(x);

// Public generator methods other than *[Symbol.iterator]() stay fenced.
class Named {
  constructor(readonly list: number[]) {}
  *items(): Generator<number> {
    yield* this.list;
  }
}
console.log(new Named([1]).list.length);

// Generator methods dispatch statically: an override chain fences.
class Base {
  *[Symbol.iterator](): Generator<number> {
    yield 1;
  }
}
class Derived extends Base {
  override *[Symbol.iterator](): Generator<number> {
    yield 2;
  }
}
console.log(new Derived() instanceof Base);

// Object patterns over arrays lower `length` only.
const arr = [1, 2, 3];
const { 0: first } = arr;
const { map } = arr;
const { ...rest } = arr;
console.log(first, map, rest);

// An undeclared [Symbol.iterator]() returning an iterator class with a
// return(): only the declared Iterator<T> form closes it.
class ClosingIt {
  i = 0;
  next(): IteratorResult<number> {
    return this.i < 2 ? { value: this.i++, done: false } : { value: undefined, done: true };
  }
  return(): IteratorResult<number> {
    return { value: undefined, done: true };
  }
}
class Undeclared {
  [Symbol.iterator]() {
    return new ClosingIt();
  }
}
for (const x of new Undeclared()) console.log(x);
