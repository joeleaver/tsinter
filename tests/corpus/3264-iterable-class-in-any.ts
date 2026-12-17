// GH #655: an instance of a class with `[Symbol.iterator]()` held in an
// `any` or `unknown` iterates: for-of, spread, array destructuring, as a
// generator method, a hand-written iterator and an inherited one, closed
// where Node closes it. A class without one keeps Node's TypeError.
function say(s: string): void {
  console.log(s);
}

class Gen {
  *[Symbol.iterator](): Generator<number> {
    try {
      yield 1;
      yield 2;
      yield 3;
    } finally {
      say("gen closed");
    }
  }
}

class Hand {
  n: number;
  tag: string;
  constructor(n: number, tag: string) {
    this.n = n;
    this.tag = tag;
  }
  [Symbol.iterator]() {
    let i = 0;
    const n = this.n;
    const tag = this.tag;
    return {
      next(): { value: number; done: boolean } {
        say(`${tag} next ${i}`);
        return i < n ? { value: i++, done: false } : { value: -1, done: true };
      },
      return(): { value: number; done: boolean } {
        say(`${tag} return`);
        return { value: 0, done: true };
      },
    };
  }
}

const live: number[] = [1, 2];
class Live {
  [Symbol.iterator](): Iterator<number> {
    return live.values();
  }
}

class Declared implements Iterable<number> {
  [Symbol.iterator](): Iterator<number> {
    let i = 0;
    return { next: (): IteratorResult<number> => (i < 2 ? { value: i++, done: false } : { value: undefined, done: true }) };
  }
}

class Own {
  i = 0;
  [Symbol.iterator]() {
    return this;
  }
  next(): { value: number; done: boolean } {
    return { value: this.i++, done: this.i > 2 };
  }
}

class Base {
  *[Symbol.iterator](): Generator<string> {
    yield "base";
  }
}
class Inherits extends Base {
  x = 1;
}
class DeclaredOver extends Declared {
  [Symbol.iterator](): Iterator<number> {
    return [7, 8, 9].values();
  }
}
class Plain {
  x = 1;
}
class OnlyHere extends Plain {
  *[Symbol.iterator](): Generator<string> {
    yield "only here";
  }
}
class OnlyStatic {
  static *[Symbol.iterator](): Generator<number> {
    yield 1;
  }
}

class NextThrows {
  [Symbol.iterator]() {
    let i = 0;
    return {
      next(): { value: number; done: boolean } {
        if (i === 2) throw new Error("boom");
        return { value: i++, done: false };
      },
      return(): { value: number; done: boolean } {
        say("never: an iterator whose next() threw is not closed");
        return { value: 0, done: true };
      },
    };
  }
}
class ReturnThrows {
  [Symbol.iterator]() {
    return {
      next(): { value: number; done: boolean } {
        return { value: 1, done: false };
      },
      return(): { value: number; done: boolean } {
        throw new Error("from return");
      },
    };
  }
}
class WalkedError extends Error {
  *[Symbol.iterator](): Generator<string> {
    yield this.message;
    yield "!";
  }
}

function attempt(label: string, f: () => void): void {
  try {
    f();
  } catch (e) {
    say(`${label} threw ${(e as Error).name}: ${(e as Error).message}`);
  }
}

function walk(label: string, c: any): void {
  attempt(label, () => {
    const out: string[] = [];
    for (const v of c) out.push(String(v));
    say(`${label}: ${out.join(",")}`);
  });
  attempt(`${label} spread`, () => {
    const s: any[] = ["<", ...c, ">"];
    say(`${label} spread ${s.length} ${String(s)}`);
  });
  attempt(`${label} rest`, () => {
    const [a, b = "default", ...r] = c;
    say(`${label} rest ${String(a)} ${String(b)} ${r.length}`);
  });
  attempt(`${label} first`, () => {
    const [a] = c;
    say(`${label} first ${String(a)}`);
  });
}

walk("gen", new Gen());
walk("hand", new Hand(2, "hand"));
walk("live", new Live());
walk("declared", new Declared());
walk("own", new Own());
walk("inherits", new Inherits());
walk("over", new DeclaredOver());
walk("plain", new Plain());
walk("only here", new OnlyHere());
walk("only static", new OnlyStatic());
walk("next throws", new NextThrows());
walk("error", new WalkedError("m"));
walk("array", [1, 2, 3]);
walk("string", "x\u{1F600}");
walk("undefined", undefined);

// How a loop ends, and what closes.
const c: any = new Hand(3, "c");
const d: any = new Hand(2, "d");
const bad: any = new ReturnThrows();
for (const v of c) {
  if (v === 0) continue;
  say(`v ${String(v)}`);
  if (v === 1) break;
}
outer: for (const v of c) {
  for (const w of d) {
    if (w === 1) continue outer;
    if (v === 1) break outer;
    say(`${String(v)}:${String(w)}`);
  }
}
let turns = 0;
spin: while (turns < 3) {
  turns++;
  for (const v of d) {
    if (turns === 2) break spin;
    if (v === 0) continue spin;
  }
  say("never");
}
block: {
  for (const v of c) if (v === 0) break block;
  say("never");
}
function returns(x: any): string {
  for (const v of x) if (v === 1) return `returned ${String(v)}`;
  return "ran out";
}
say(returns(c));
say(returns(new Hand(1, "short")));
attempt("body", () => {
  for (const v of c) throw new Error(`body ${String(v)}`);
});
attempt("body wins", () => {
  for (const v of bad) throw new Error(`body ${String(v)}`);
});
attempt("return throws", () => {
  for (const v of bad) if (v === 1) break;
});

// The walk is live.
for (const v of new Live() as any) {
  if (live.length < 5) live.push(v * 10);
  say(`live ${String(v)}`);
}

// From a generator and an async function, and out of an `unknown`.
function* through(x: any): Generator<string> {
  for (const v of x) yield `through ${String(v)}`;
}
for (const s of through(c)) {
  say(s);
  if (s === "through 1") break;
}
async function awaits(x: any): Promise<string> {
  let s = "";
  for (const v of x) {
    await Promise.resolve();
    s += String(v);
    if (v === 1) break;
  }
  return s;
}
const held: unknown = new Gen();
for (const v of held as any) say(`held ${String(v)}`);
awaits(c).then((s) => {
  say(`awaits ${s}`);
});
