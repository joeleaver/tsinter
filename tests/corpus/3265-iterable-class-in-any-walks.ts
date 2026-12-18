// GH #655: the other places that walk a dynamic value, over an instance of
// a class with `[Symbol.iterator]()`: `yield*`, nested and assigned
// patterns, parameters, spread arguments and Promise.all.
function say(s: string): void {
  console.log(s);
}

class Items {
  items: any[];
  constructor(items: any[]) {
    this.items = items;
  }
  *[Symbol.iterator](): Generator<any> {
    try {
      for (const x of this.items) yield x;
    } finally {
      say(`closed ${this.items.length}`);
    }
  }
}

class Steps {
  [Symbol.iterator]() {
    let i = 0;
    return {
      next(): { value: number; done: boolean } {
        say(`next ${i}`);
        return i < 3 ? { value: i++, done: false } : { value: 9, done: true };
      },
      return(): { value: number | undefined; done: boolean } {
        say("return");
        return { value: undefined, done: true };
      },
    };
  }
}

class Echo {
  *[Symbol.iterator](): Generator<any, void, any> {
    const a: any = yield "first";
    say(`got ${String(a)}`);
    const b: any = yield "second";
    say(`got ${String(b)}`);
  }
}

class NoReturn {
  [Symbol.iterator]() {
    let i = 0;
    return {
      next() {
        return { value: i++, done: i > 3 };
      },
    };
  }
}

// yield*: steps, what the consumer sends, and how the consumer stops.
function* delegates(x: any): Generator<any, void, any> {
  try {
    yield* x;
  } finally {
    say("outer finally");
  }
  say("after");
}
function result(r: { value: any; done?: boolean }): string {
  return `${String(r.value)} ${String(r.done)}`;
}
for (const v of delegates(new Steps())) say(`y ${String(v)}`);
for (const v of delegates(new Steps())) {
  say(`y ${String(v)}`);
  break;
}
{
  const g = delegates(new Echo());
  say(result(g.next()));
  say(result(g.next("A")));
  say(result(g.next("B")));
}
{
  const g = delegates(new Items([1, 2]));
  say(result(g.next()));
  say(result(g.return()));
  say(result(g.next()));
}
{
  const g = delegates(new NoReturn());
  g.next();
  try {
    g.throw(new Error("lost"));
  } catch (e) {
    say(`${(e as Error).name}: ${(e as Error).message}`);
  }
}

// Patterns: nested, holes, defaults, rest, parameters, assignment.
class Deep {
  *[Symbol.iterator](): Generator<any> {
    yield new Items([1, 2]);
    yield { k: "v" };
    yield undefined;
    yield "r1";
    yield "r2";
  }
}
const deep: any = new Deep();
{
  const [[a, b], { k }, d = "default", ...rest] = deep;
  say(`${String(a)} ${String(b)} ${String(k)} ${String(d)} ${String(rest)}`);
}
{
  const [, , , r1] = deep;
  say(String(r1));
  const [] = deep;
}
const holder: any = { c: new Items([4, 5, 6]) };
{
  const { c: [x, ...xs], n = 1 } = holder;
  say(`${String(x)} ${String(xs)} ${String(n)}`);
}
function parameter([a, b = 2]: any, n = 1): void {
  say(`${String(a)} ${String(b)} ${n}`);
}
parameter(new Items([3]));
let p: any;
let q: any;
[p, , q = "filled"] = deep;
say(`${String(p === undefined)} ${String(q)}`);
[[p], q] = deep;
say(`${String(p)} ${JSON.stringify(q)}`);
[p, q] = [q, p];
say(`${JSON.stringify(p)} ${String(q)}`);
for (const [a, b] of new Items([new Items([7, 8])]) as any) say(`${String(a)} ${String(b)}`);

// Spread into an array between others, and into a dynamic call.
const three: any = new Items([7, 8, 9]);
const joined: any[] = [0, ...three, ...three, 1];
say(String(joined));
const add: any = (a: any, b: any) => `${String(a)}+${String(b)}`;
say(String(add(...three)));

const promises: any = new Items([Promise.resolve(1), 2, Promise.resolve(3)]);
Promise.all(promises).then((all) => {
  say(`all ${JSON.stringify(all)}`);
});
