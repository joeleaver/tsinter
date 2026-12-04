// @transform-types
// GH #170: a class made iterable with a *[Symbol.iterator]() generator
// method. The generator body runs lazily (at the first next()), each
// for-of re-opens it, break closes it (its finally runs), and yield*
// delegates to it. Destructuring heads bind from each yielded value.

class World {
  private objects: string[] = [];
  add(o: string): void {
    this.objects.push(o);
  }
  *[Symbol.iterator](): Generator<string> {
    console.log("open");
    try {
      for (const o of this.objects) {
        console.log("yield", o);
        yield o;
      }
    } finally {
      console.log("close");
    }
  }
}

const w = new World();
w.add("a");
w.add("b");
w.add("c");
for (const o of w) console.log("got", o);
for (const o of w) {
  console.log("first", o);
  break;
}
let n = 0;
for (const o of w) {
  n++;
  if (o === "b") continue;
  console.log("loop", o);
}
console.log(n);
// A break labeled with the loop itself closes it like an unlabeled one;
// jumps to labels inside the body stay inside it (SEMANTICS.md S040).
own: for (const o of w) {
  inner: for (const k of [1, 2, 3]) {
    if (k === 2) continue inner;
    if (k === 3) break inner;
    console.log("inner", o, k);
  }
  block: {
    if (o === "a") break block;
    console.log("past block", o);
  }
  if (o === "b") break own;
}

// A loop variable declared outside the loop, and a var binding.
let k = "";
for (k of w) console.log("pre", k);
console.log(k);
var v: string | undefined;
for (v of w) {}
console.log(v);

// yield* over the class, and a generator method iterating another class.
function* outer(): Generator<string> {
  yield "x";
  yield* w;
  yield "y";
}
for (const s of outer()) console.log("outer", s);
class Upper {
  constructor(private inner: World) {}
  *[Symbol.iterator](): Generator<string> {
    for (const s of this.inner) yield s.toUpperCase();
  }
}
for (const s of new Upper(w)) console.log(s);

// The playweft shapes: yield* over a field, a return out of the loop, and
// a destructuring head over [key, value] pairs.
class Contacts {
  constructor(private pairs: [string, number][]) {}
  *[Symbol.iterator](): Generator<[string, number]> {
    yield* this.pairs;
  }
}
const contacts = new Contacts([
  ["gold", 1],
  ["silver", 2],
]);
for (const [coin, player] of contacts) console.log(coin, player);
function owner(c: Contacts, coin: string): number {
  for (const [name, player] of c) if (name === coin) return player;
  return -1;
}
console.log(owner(contacts, "silver"), owner(contacts, "bronze"));
let total = 0;
for (const [, player] of contacts) total += player;
console.log(total);

// Laziness: nothing runs until the loop asks for the first value.
class Noisy {
  *[Symbol.iterator](): Generator<number> {
    console.log("body starts");
    yield 1;
  }
}
const noisy = new Noisy();
console.log("before loop");
for (const x of noisy) console.log("noisy", x);

// An inherited *[Symbol.iterator]() iterates a subclass instance.
class Range {
  constructor(protected lo: number, protected hi: number) {}
  *[Symbol.iterator](): Generator<number> {
    for (let i = this.lo; i < this.hi; i++) yield i;
  }
}
class Evens extends Range {
  describe(): string {
    return `${this.lo}..${this.hi}`;
  }
}
const evens = new Evens(2, 5);
for (const i of evens) console.log(evens.describe(), i);
