// An interface implemented by one class is that class (SEMANTICS.md S157):
// overloaded and generic methods, a getter over a private field, and a
// constructor that freezes the instance, all reached through the
// interface type, with the instance's own identity.
export {};

interface NumField { readonly kind: "num"; readonly id: number }
interface VecField { readonly kind: "vec"; readonly id: number }
interface Thing {
  readonly index: number;
  get(f: NumField): number;
  get(f: VecField): [number, number];
  pick<T extends string>(xs: T[]): T;
  label(): string;
}

class Impl implements Thing {
  #idx: number;
  #reads = 0;
  note = "";
  constructor(i: number) {
    this.#idx = i;
    Object.freeze(this);
  }
  get index(): number {
    return this.#idx;
  }
  get(f: NumField): number;
  get(f: VecField): [number, number];
  get(f: NumField | VecField): number | [number, number] {
    this.#reads++;
    return f.kind === "num" ? f.id * this.#idx : [f.id, this.#idx];
  }
  pick<T extends string>(xs: T[]): T {
    return xs[this.#idx % xs.length]!;
  }
  label(): string {
    return "impl#" + this.#idx + " reads=" + this.#reads;
  }
}

const N: NumField = { kind: "num", id: 3 };
const V: VecField = { kind: "vec", id: 4 };

function use(t: Thing): void {
  const n: number = t.get(N);
  const v: [number, number] = t.get(V);
  const p: "a" | "b" = t.pick(["a", "b"]);
  console.log(t.index, n, v, p, t.label());
}

const a: Thing = new Impl(1);
const b = new Impl(2);
use(a);
use(b);
use(a);

const xs: Thing[] = [a, b, new Impl(3)];
for (const x of xs) console.log(x.label());
console.log(xs[0] === a, xs[1] === a, xs.indexOf(b), xs.includes(a));
console.log(Object.isFrozen(a), Object.isFrozen(xs[2]));
console.log(a instanceof Impl, typeof a);

// The instance froze itself, so a field write throws (strict code).
try {
  (a as Impl).note = "x";
  console.log("written");
} catch (e) {
  console.log(e instanceof TypeError, JSON.stringify((a as Impl).note));
}

// Returned and reassigned through the interface type.
function biggest(ts: Thing[]): Thing {
  let best = ts[0]!;
  for (const t of ts) if (t.index > best.index) best = t;
  return best;
}
let cur: Thing = biggest(xs);
console.log(cur.label(), cur === xs[2]);
cur = a;
console.log(cur.label());
