// GH #740: nested function declarations that call each other. JS
// initializes every function declaration of a scope before any of its
// statements runs, so each sees the others: mutual recursion of two and
// three, calls before the declarations, captures of the enclosing scope,
// several levels deep, in methods, arrows, async functions, generators,
// blocks and switch clauses, as values and under typeof.
function say(s: string): void {
  console.log(s);
}

// The issue's shape.
function outer(): void {
  function a(n: number): void {
    if (n === 0) {
      say("bottom");
      return;
    }
    b(n);
  }
  function b(n: number): void {
    a(n - 1);
  }
  a(1);
}
outer();

// Three in a cycle, called before any of them is declared.
function three(): void {
  say(`three ${isEven3(7)} ${isEven3(9)}`);
  function isEven3(n: number): string {
    return n === 0 ? "even" : step1(n - 1);
  }
  function step1(n: number): string {
    return n === 0 ? "odd" : step2(n - 1);
  }
  function step2(n: number): string {
    return n === 0 ? "even-ish" : isEven3(n - 1);
  }
}
three();

// Inside an arrow function.
const arrow = (): void => {
  function ping(n: number): number {
    return n <= 0 ? 0 : 1 + pong(n - 1);
  }
  function pong(n: number): number {
    return n <= 0 ? 0 : 10 + ping(n - 1);
  }
  say(`arrow ${ping(5)}`);
};
arrow();

// Capturing an outer const, an outer let assigned later, and a let both
// of them write.
function captures(): void {
  const base = 100;
  let scale = 1;
  let calls = 0;
  function a(n: number): number {
    calls++;
    return n === 0 ? base * scale : b(n - 1);
  }
  function b(n: number): number {
    calls++;
    return a(n) + 1;
  }
  scale = 2;
  say(`captures ${a(3)} ${calls}`);
  scale = 3;
  say(`captures ${b(1)} ${calls}`);
}
captures();

// A const declared after the functions: read once it is initialized.
function laterConst(): void {
  function a(n: number): number {
    return n === 0 ? K : b(n - 1);
  }
  function b(n: number): number {
    return a(n) * 2;
  }
  const K = 3;
  say(`laterConst ${a(2)}`);
}
laterConst();

// Several levels deep: an inner pair calling back out to the outer one.
function deep(): void {
  function lvl1(n: number): string {
    function inA(k: number): string {
      return k === 0 ? "A" + n : inB(k - 1);
    }
    function inB(k: number): string {
      return k === 0 ? "B" + n + top(0) : inA(k - 1);
    }
    return n === 0 ? inA(3) : lvl2(n - 1);
  }
  function lvl2(n: number): string {
    return lvl1(n) + "/" + n;
  }
  function top(z: number): string {
    return z > 0 ? lvl1(0) : "T";
  }
  say(`deep ${lvl1(2)}`);
}
deep();

// A function nested in one declaration calls a later sibling of it.
function crossFn(): void {
  function F(n: number): number {
    function X(k: number): number {
      return G(k);
    }
    return n <= 0 ? 0 : X(n);
  }
  function G(n: number): number {
    return 1 + F(n - 1);
  }
  say(`crossFn ${F(4)}`);
}
crossFn();

// In methods: instance, static and a getter.
class K {
  v = 7;
  run(): void {
    function a(n: number): void {
      if (n === 0) {
        say("method bottom");
        return;
      }
      b(n);
    }
    function b(n: number): void {
      a(n - 1);
    }
    a(2);
  }
  static s(): number {
    function a(n: number): number {
      return n === 0 ? 42 : b(n);
    }
    function b(n: number): number {
      return a(n - 1);
    }
    return a(3);
  }
  get g(): number {
    const self = this;
    function a(n: number): number {
      return n === 0 ? self.v : b(n);
    }
    function b(n: number): number {
      return a(n - 1);
    }
    return a(2);
  }
}
new K().run();
say(`static ${K.s()} getter ${new K().g}`);

// In a generator, and generators that delegate to each other.
function* gen(): Generator<number> {
  function a(n: number): number {
    return n === 0 ? 1 : b(n);
  }
  function b(n: number): number {
    return 3 * a(n - 1);
  }
  yield a(1);
  yield a(2);
}
for (const v of gen()) say(`gen ${v}`);
function genPair(): void {
  function* a(n: number): Generator<number> {
    yield n;
    if (n > 0) yield* b(n - 1);
  }
  function* b(n: number): Generator<number> {
    yield -n;
    if (n > 0) yield* a(n - 1);
  }
  say(`genPair ${[...a(3)].join(",")}`);
}
genPair();

// One stored as a value, and typeof, before the declarations.
function asValue(): void {
  const f = b;
  say(`typeof ${typeof b} ${typeof a}`);
  function a(n: number): number {
    return n === 0 ? 0 : f(n - 1) + 1;
  }
  function b(n: number): number {
    return n === 0 ? 0 : a(n - 1) + 1;
  }
  say(`asValue ${f(5)}`);
}
asValue();

// Taken as values inside each other.
function viaValue(): void {
  function a(n: number): number {
    const g = b;
    return n === 0 ? 9 : g(n - 1);
  }
  function b(n: number): number {
    const h = a;
    return h(n);
  }
  say(`viaValue ${a(4)}`);
}
viaValue();

// Declared in a block (block-scoped: TypeScript modules are strict), at
// the top level, in a loop body, and in switch clauses calling across.
function blocks(flag: boolean): void {
  if (flag) {
    function f(n: number): number {
      return n === 0 ? 7 : g(n - 1);
    }
    function g(n: number): number {
      return f(n);
    }
    say(`block ${f(3)}`);
  }
}
blocks(true);
{
  function ta(n: number): number {
    return n === 0 ? 0 : tb(n - 1) + 1;
  }
  function tb(n: number): number {
    return n === 0 ? 0 : ta(n - 1) + 1;
  }
  say(`top block ${ta(5)}`);
}
function loops(): void {
  for (let i = 0; i < 3; i++) {
    function a(n: number): number {
      return n === 0 ? i : b(n - 1);
    }
    function b(n: number): number {
      return a(n) + 100;
    }
    say(`loop ${a(1)}`);
  }
}
loops();
function sw(k: number): void {
  switch (k) {
    case 1:
      function p(n: number): number {
        return n <= 0 ? 0 : 1 + q(n - 1);
      }
      say(`switch one ${p(3)}`);
      break;
    case 2:
      function q(n: number): number {
        return n <= 0 ? 0 : 10 + p(n - 1);
      }
      say(`switch two ${q(3)}`);
      break;
  }
}
sw(1);
sw(2);

// Recursion that throws, caught outside.
function throwing(): void {
  function a(n: number): number {
    if (n === 0) throw new Error("hit bottom");
    return b(n - 1);
  }
  function b(n: number): number {
    return a(n);
  }
  try {
    a(3);
  } catch (e) {
    say(`caught ${(e as Error).message}`);
  }
}
throwing();

// In async functions, including two async declarations awaiting each other.
async function asy(): Promise<void> {
  function a(n: number): number {
    return n === 0 ? 1 : b(n);
  }
  function b(n: number): number {
    return 2 * a(n - 1);
  }
  await Promise.resolve();
  say(`async ${a(4)}`);
}
async function asyncPair(): Promise<void> {
  async function a(n: number): Promise<number> {
    if (n === 0) return 1;
    return await b(n);
  }
  async function b(n: number): Promise<number> {
    return 2 + (await a(n - 1));
  }
  say(`asyncPair ${await a(3)}`);
}
asy()
  .then(() => asyncPair())
  .then(() => say("done"));
