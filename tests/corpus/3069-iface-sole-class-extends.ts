// An interface that extends another, implemented by one class
// (SEMANTICS.md S157): values flow through the base interface, callbacks
// typed by either interface, closures, and generic functions.
export {};

interface Named {
  name(): string;
}
interface Timer extends Named {
  readonly elapsed: number;
  tick(dt: number): Timer;
  onFire(fn: (t: Timer) => void): void;
}

class Clock implements Timer {
  #t = 0;
  #limit: number;
  #label: string;
  #handlers: ((t: Timer) => void)[] = [];
  constructor(label: string, limit: number) {
    this.#label = label;
    this.#limit = limit;
  }
  get elapsed(): number {
    return this.#t;
  }
  name(): string {
    return this.#label;
  }
  tick(dt: number): Timer {
    const before = this.#t;
    this.#t += dt;
    if (before < this.#limit && this.#t >= this.#limit) {
      for (const h of this.#handlers) h(this);
    }
    return this;
  }
  onFire(fn: (t: Timer) => void): void {
    this.#handlers.push(fn);
  }
}

function longest<T extends Named>(xs: T[]): T {
  let best = xs[0];
  for (const x of xs) if (x.name().length > best.name().length) best = x;
  return best;
}

function counter(t: Timer): () => number {
  let calls = 0;
  t.onFire(() => calls++);
  return () => calls;
}

const fired: string[] = [];
const a: Timer = new Clock("a", 3);
const b: Timer = new Clock("bee", 1);
const fires = counter(a);
a.onFire((t) => fired.push(t.name() + "@" + t.elapsed));
b.onFire((t) => fired.push(t.name() + "@" + t.elapsed));
a.tick(1).tick(1).tick(2).tick(5);
b.tick(0.5).tick(0.5);
console.log(fired.join(" "), fires());

const named: Named[] = [a, b];
console.log(named.map((n) => n.name()).join("+"), longest(named).name(), longest([a, b]).elapsed);
const pick = (ts: Timer[], f: (t: Timer) => boolean): Timer | undefined => ts.find(f);
console.log(pick([a, b], (t) => t.elapsed > 5)?.name(), pick([a, b], (t) => t.elapsed > 50));
const same: Timer = a.tick(0);
console.log(same === a, named[0] === a, a instanceof Clock);
