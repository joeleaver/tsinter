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

// A labeled break/continue that leaves a for-of over a class iterable
// would skip the loop's iterator close (the generator's finally, the
// iterator's return()): SEMANTICS.md S040. Each jump fences at the jump,
// over every class-iterable form and head, also when it crosses an inner
// loop on its way out. An unlabeled break, a jump labeled with the loop
// itself, and jumps to labels inside the body lower (corpus 2969, 2972).
class GenBag {
  *[Symbol.iterator](): Generator<number> {
    try {
      yield 1;
      yield 2;
    } finally {
      console.log("GenBag finally");
    }
  }
}
outerGen: for (const a of [1]) {
  for (const b of new GenBag()) {
    if (b === a) break outerGen;
  }
}

class LiteralBag {
  [Symbol.iterator](): Iterator<number> {
    let i = 0;
    return {
      next: () => (i < 2 ? { value: i++, done: false } : { value: undefined, done: true }),
      return: () => ({ value: undefined, done: true }),
    };
  }
}
outerLit: for (const a of [1, 2]) {
  for (const b of [0]) {
    for (const x of new LiteralBag()) {
      for (const y of [x, b]) {
        if (y === a) continue outerLit;
      }
    }
  }
}

class ValuesBag {
  constructor(readonly list: [number, string][]) {}
  [Symbol.iterator](): IterableIterator<[number, string]> {
    return this.list.values();
  }
}
outerValues: {
  for (const [n, s] of new ValuesBag([[1, "a"]])) {
    if (n === 1) break outerValues;
    console.log(s);
  }
}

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
