// Spreading iterables whose [Symbol.iterator]() answers a generator — an
// iterable record (an Iterator<T> method or a generator method), a class with
// a generator method, and a generator itself — runs the protocol to
// exhaustion into a fresh array: next() until done, never return().
interface Range {
  readonly lo: number;
  readonly hi: number;
  [Symbol.iterator](): Iterator<number>;
}

const log: string[] = [];

function range(lo: number, hi: number): Range {
  const r: Range = {
    lo,
    hi,
    [Symbol.iterator]() {
      log.push("open " + r.lo + ".." + r.hi);
      let i = r.lo;
      return {
        next: () => (i < r.hi ? { value: i++, done: false } : { value: undefined, done: true }),
        return: () => {
          log.push("return");
          return { value: undefined, done: true };
        },
      };
    },
  };
  return r;
}

const r = range(1, 4);
console.log([...r]);
console.log([0, ...r, ...range(10, 12), 99]);
console.log([...range(5, 5)].length);
console.log(log.join(" | "));

// A generator method spells the iterator directly.
interface Letters {
  readonly word: string;
  [Symbol.iterator](): IterableIterator<string>;
}
const letters: Letters = {
  word: "abc",
  *[Symbol.iterator]() {
    for (const ch of letters.word) yield ch.toUpperCase();
  },
};
console.log([...letters].join("-"));

// Mixed element types into a union-typed literal.
function* nums(): Generator<number> {
  yield 7;
  yield 8;
}
const mixed: (number | string)[] = [...nums(), ...letters, ...r];
console.log(mixed);

// A class with a generator [Symbol.iterator]() spreads the same way.
class Ring {
  readonly items: string[];
  constructor(items: string[]) {
    this.items = items;
  }
  *[Symbol.iterator](): Generator<string> {
    for (const it of this.items) yield it;
  }
}
console.log([...new Ring(["x", "y"]), ...letters]);

// yield* delegates to the record's iterator; spreading the delegating
// generator drains both.
function* framed(): Generator<number | string> {
  yield "[";
  yield* r;
  yield* letters;
  yield "]";
}
console.log([...framed()].join(" "));

// A generator of closures spreads into an array of functions; each keeps
// its own captures, and a partly consumed generator spreads what is left.
function* adders(base: number): Generator<(n: number) => number, void, unknown> {
  yield (n) => n + base;
  yield (n) => n * base;
  const last = (n: number): number => n - base;
  yield last;
}
console.log([...adders(3)].map((f) => f(10)).join(","));
const rest = adders(2);
rest.next();
console.log([...rest].map((f) => f(5)).join(","), [...rest].length);

// A spread after a throwing step: the error propagates and nothing is built.
const broken: Range = {
  lo: 0,
  hi: 3,
  [Symbol.iterator]() {
    let i = 0;
    return {
      next: () => {
        if (i === 2) throw new Error("step " + i);
        return { value: i++, done: false };
      },
    };
  },
};
try {
  const all = [...broken];
  console.log("unreachable", all);
} catch (e) {
  console.log("spread failed:", (e as Error).message);
}
