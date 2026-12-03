// Iterable classes (GH #170): the shapes that stay out of tier, each a
// named fence. The working shapes (a *[Symbol.iterator]() generator, an
// IterableIterator<T> returning an array's values(), a hand-written
// iterator class, destructuring heads over any of them) are corpus 2969-2971.

// A bare Iterator<T> return: a { next } object of any shape has no IR type.
class ProtocolBag {
  constructor(readonly list: number[]) {}
  [Symbol.iterator](): Iterator<number> {
    let i = 0;
    const list = this.list;
    return { next: () => (i < list.length ? { value: list[i++]!, done: false } : { value: undefined, done: true }) };
  }
}
console.log(new ProtocolBag([1]).list.length);

// An unannotated values() return infers ArrayIterator<T>.
class InferredBag {
  constructor(readonly list: number[]) {}
  [Symbol.iterator]() {
    return this.list.values();
  }
}
console.log(new InferredBag([1]).list.length);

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
