// GH #627: a spread literal crossing into an `any` slot holds its members
// in hidden locals when its key order is not its evaluation order. Where
// console.log takes the literal, the crossing is built by a pass over the
// finished functions, so each place a literal can stand is tried here.
const base = { port: 80, host: "x" };
const extra = { zed: 1, host: "h", abc: [1, 2] };
// top level
console.log({ ...base, host: "t" });
const top: any = { ...extra, host: "o", port: 3 };
console.log(top, Object.keys(top));
// class field initialisers, static fields, constructor-less subclass
class A {
  f: any = { ...base, host: "field" };
  static s: any = { ...extra, zed: 9 };
  #p: unknown = { ...base, port: 1 };
  p(): unknown { return this.#p; }
}
class B extends A { g: any = { ...extra, abc: [3] }; }
console.log(new A().f, A.s, new A().p());
const b = new B();
console.log(b.f, b.g);
// default parameters
function d(x: any = { ...base, host: "def" }, y: unknown = { ...extra, host: "yy" }): void { console.log(x, y); }
d(); d(1); d(1, 2);
const arrow = (x: any = { ...base, port: 7 }) => x;
console.log(arrow());
class M {
  q: any;
  constructor(q: any = { ...base, host: "ctor" }) { this.q = q; }
  m(x: any = { ...base, host: "m" }): any { return x; }
}
console.log(new M().m(), new M().q);
// generics, twice
function g<T>(v: T): any { const o = { ...base, host: "g" }; console.log(o, { ...base, host: "g2" }); return v; }
g(1); g("a");
// two in one function, nested, in a loop, a closure, a generator, async
for (let i = 0; i < 2; i++) console.log({ ...base, host: "l" + i }, [{ ...base, host: "n" }], { k: { ...extra, zed: i } });
async function as(): Promise<void> { const o: any = { ...base, port: await Promise.resolve(5) }; console.log(o, { ...extra, zed: await Promise.resolve(6) }); }
// evaluation order and overrides
function say(n: number): number { console.log("ev", n); return n; }
const ev: any = { ...extra, zed: say(1), b: say(2), host: String(say(3)) };
console.log(ev);
switch (base.port) { case 80: console.log({ ...base, host: "sw" }); }
as();
const h = [1, 2].map((n) => { const o: any = { ...base, port: n }; console.log(o); return n; });
function* gen(): Generator<number> { console.log({ ...base, host: "y" }); yield 1; console.log({ ...extra, abc: [0] }); yield 2; }
for (const v of gen()) console.log(v, h.length);
let tern: any;
if (base.port > 1) tern = { ...base, host: "c" };
console.log(tern);
