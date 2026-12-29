/* GH #1137 (SEMANTICS.md S125 (a)): a class instance passed to a parameter
 * that names only its structure is the instance itself inside the called
 * function, which is lowered once per class. Compared with Node byte for
 * byte on the wasm and wasm-native lanes (u3u4-rows.ts); the forms outside
 * the rule refuse by name, and a method that returns what its overload does
 * not say stops by name. */
import { defineRows, type Row } from "./u3u4-rows.js";

const HOST = `class Host { get(f: string): number { return f.length; } }\n`;
const G = `{ get(f: string): number }`;

/** The value a wide implementation returns, by what it is asked. */
const WIDE = `class Wide {
  get(f: "n"): number;
  get(f: "z"): number | null;
  get(f: "s"): string;
  get(f: string): number | string | null { return f === "n" ? 7 : f === "s" ? "text" : null; }
}\n`;
/** An implementation that breaks its own overload. */
const LIAR = `class Liar {
  get(f: "one"): number;
  get(f: "two"): number | null;
  get(f: string): number | string | null { return "not a number " + f; }
}\n`;

const row = (id: string, src: string, more: Partial<Row> = {}): Row => ({ id, entry: "main.ts", src, ...more });

defineRows("S125 (a) a class instance as its structure", [
  row("SC-01 a const arrow, a declaration, a function expression and a generic function", `${HOST}
const arrow = (o: ${G}): void => { console.log("arrow", o.get("ab")); };
function decl(o: ${G}): void { console.log("decl", o.get("abc")); }
const expr = function (o: ${G}): void { console.log("expr", o.get("a")); };
const gen = <F>(o: { get(f: F): number }, f: F): void => { console.log("gen", o.get(f)); };
function genDecl<F, V>(o: { get(f: F): V }, f: F): V { return o.get(f); }
arrow(new Host()); decl(new Host()); expr(new Host()); gen(new Host(), "abcd");
console.log(genDecl(new Host(), "abcde"));`),
  row("SC-02 an interface with no implements clause, and one with it where the structure is written out", `
interface H { get(f: string): number }
class A { get(f: string): number { return f.length; } }
class B implements H { get(f: string): number { return -f.length; } }
const byName = (o: H): number => o.get("ab");
const spelled = (o: ${G}): number => o.get("abc");
console.log(byName(new B()), spelled(new A()), spelled(new B()));`),
  row("SC-03 GH #1137's program: overloads, a generic one, and an override", `
interface Num { readonly at: number; readonly kind: "num" }
interface Text { readonly at: number; readonly kind: "text" }
interface Choice<N extends string> { readonly at: number; readonly kind: "pick"; readonly names: readonly N[] }
interface Thing {
  get(f: Num): number;
  get(f: Text): string | null;
  get<N extends string>(f: Choice<N>): N | null;
  set(f: Num, v: number): void;
  set(f: Text, v: string): void;
}
class Base implements Thing {
  protected nums: number[] = [0, 0];
  protected texts: (string | null)[] = [null, null];
  writes = 0;
  get(f: Num): number;
  get(f: Text): string | null;
  get<N extends string>(f: Choice<N>): N | null;
  get(f: Num | Text | Choice<string>): number | string | null {
    if (f.kind === "num") return this.nums[f.at]!;
    if (f.kind === "text") return this.texts[f.at]!;
    return f.names[this.nums[f.at]!] ?? null;
  }
  set(f: Num, v: number): void;
  set(f: Text, v: string): void;
  set(f: Num | Text, v: number | string): void {
    this.writes += 1;
    if (typeof v === "number") this.nums[f.at] = v; else this.texts[f.at] = v;
  }
}
class Loud extends Base {
  override set(f: Num, v: number): void;
  override set(f: Text, v: string): void;
  override set(f: Num | Text, v: number | string): void {
    console.log("set", f.kind, v);
    if (typeof v === "number") super.set(f as Num, v); else super.set(f as Text, v);
  }
}
const put = <F, V>(o: { get(f: F): V | null; set(f: F, v: V): void }, f: F, v: V): void => {
  if (o.get(f) !== v) o.set(f, v);
};
const speed: Num = { at: 0, kind: "num" };
const name: Text = { at: 1, kind: "text" };
const plain = new Base();
const things: Thing[] = [plain, new Loud()];
for (const t of things) { put<Num, number>(t, speed, 3); put<Num, number>(t, speed, 3); put<Text, string>(t, name, "a"); }
console.log(plain.writes, things.map((t) => t.get(speed)).join(), things[1]!.get(name));`),
  row("SC-04 inherited, overridden in one of two subclasses, private fields and this", `
class Base { #n = 1; constructor(protected k: number) {} get(f: string): number { return this.#n++ * this.k + f.length; } }
class Same extends Base {}
class Other extends Base { override get(f: string): number { return 100 + super.get(f); } }
const twice = (o: ${G}): string => o.get("a") + "," + o.get("a");
const all: Base[] = [new Base(1), new Same(2), new Other(3)];
for (const b of all) console.log(twice(b));
console.log(twice(new Same(5)), twice(new Other(5)));`),
  row("SC-05 it is the same object: ===, a Set and a Map key, printed, frozen", `${HOST}
const h = new Host();
const seen = new Set<object>();
const names = new Map<object, string>([[h, "h"]]);
const look = (o: ${G}, p: ${G}): void => {
  seen.add(o);
  console.log(o === p, o !== p, seen.has(o), names.get(o), seen.size, Object.isFrozen(o));
};
const show = <F>(o: { get(f: F): number }, f: F): void => { console.log(o === h, o, o.get(f)); };
look(h, h); look(new Host(), h); const ice = new Host(); Object.freeze(ice); look(ice, h);
show(h, "a"); show(new Host(), "ab");
console.log(seen.has(h));`),
  row("SC-06 handed on, captured in closures that run later, recursion", `${HOST}
const inner = (o: ${G}): number => o.get("inner");
function inner2(o: ${G}): number { return o.get("in"); }
const outer = (o: ${G}): number => inner(o) * 10 + inner2(o);
const later = (o: ${G}) => () => o.get("ab");
const nested = (o: ${G}): number => { function again(): number { return o.get("abc"); } return again() + [1, 2].map((n) => n * o.get("x")).length; };
const down = (o: ${G}, n: number): number => (n === 0 ? 0 : o.get("a") + down(o, n - 1));
const h = new Host();
console.log(outer(h), later(h)(), nested(h), down(h, 4));`),
  row("SC-07 a data field next to methods: the methods' writes are seen, and the function's", `
class Counter { n = 0; label = "c"; bump(by: number): void { this.n += by; } }
const run = (o: { n: number; bump(by: number): void }): void => { o.bump(2); console.log(o.n); o.n = 10; o.bump(1); o.n++; console.log(o.n); };
const c = new Counter(); run(c); console.log(c.n, c);`),
  row("SC-08 results out of number | string | null, each as promised", `${WIDE}
const num = (o: { get(f: "n"): number }): number => { const r = o.get("n"); return r + 1; };
const nul = (o: { get(f: "z"): number | null }): string => { const r = o.get("z"); return r === null ? "null" : String(r + 1); };
const both = (o: { get(f: "n"): number; }): number[] => [o.get("n"), o.get("n") * 2];
const text = (o: { get(f: "s"): string }): number => o.get("s").length;
const w = new Wide();
console.log(num(w), nul(w), both(w), text(w));`),
  row("SC-09 a result the structure promises more loosely, and none at all", `
class A { get(): number { return 3; } put(v: number): number { console.log("put", v); return v; } }
class P { kind = "p"; } class Q extends P { extra = 1; }
class M { make(): Q { return new Q(); } }
const wide = (o: { get(): number | string }): string => { const r = o.get(); return typeof r === "number" ? "n" + r : r; };
const none = (o: { put(v: number): void }): void => { o.put(4); };
const base = (o: { make(): P }): P => o.make();
console.log(wide(new A())); none(new A()); console.log(base(new M()).kind, base(new M()) instanceof Q);`),
  row("SC-10 an optional method the class has, a surplus default parameter, an optional one", `
class A { get(f: string, times = 2): number { return f.length * times; } opt(a: number, b?: number): string { return a + ":" + b; } }
const f = (o: { get?(f: string): number }): void => { console.log(o.get?.("ab")); };
const g = (o: { get(f: string): number; opt(a: number): string }): void => { console.log(o.get("abc"), o.opt(1)); };
f(new A()); g(new A());`),
  row("SC-11 called before the const is initialised", `${HOST}
function early(): void { use(new Host()); }
try { early(); } catch (e) { console.log((e as Error).name, (e as Error).message); }
const use = (o: ${G}): void => { console.log(o.get("ab")); };
early();
function soon(): void { gen(new Host(), "abc"); }
try { soon(); } catch (e) { console.log((e as Error).name, (e as Error).message); }
const gen = <F>(o: { get(f: F): number }, f: F): void => { console.log(o.get(f)); };
soon();`),
  row("SC-19 recursion of a generic function, and a call of one from another", `${HOST}
const down = <F>(o: { get(f: F): number }, f: F, n: number): number => (n === 0 ? 0 : o.get(f) + down(o, f, n - 1));
const over = <F>(o: { get(f: F): number }, f: F): number => down(o, f, 2) + 1;
function same<V>(o: { get(f: string): V }, was: V): boolean { return o.get("ab") === was; }
console.log(down(new Host(), "abc", 3), over(new Host(), "x"), same(new Host(), 2), same(new Host(), 3));`),
  row("SC-12 evaluation order, an argument with an effect, an error thrown by the method", `
class Host { constructor(private name: string) { console.log("new", name); } get(f: string): number { if (f === "") throw new Error("empty " + this.name); return f.length; } }
const say = (s: string): string => { console.log("arg", s); return s; };
const use = (a: string, o: ${G}, b: string): number => o.get(a) + o.get(b);
console.log(use(say("x"), new Host("one"), say("yy")));
try { use(say("x"), new Host("two"), say("")); } catch (e) { console.log((e as Error).message); }`),
  row("SC-13 several classes, several structures in one call, and a literal beside them", `
class A { get(f: string): number { return 1; } }
class B { get(f: string): number { return 2; } other = "b"; }
const pair = (o: ${G}, p: { get(f: string): number; other: string }): string => o.get("") + p.other + p.get("");
const one = (o: ${G}): number => o.get("abc");
console.log(pair(new A(), new B()), pair(new B(), new B()), one(new A()), one(new B()), one({ get: (f) => f.length }));`),
  row("SC-14 async functions and methods called in a loop", `${HOST}
const slow = async (o: ${G}): Promise<number> => { let t = 0; for (const s of ["a", "bb"]) { await Promise.resolve(); t += o.get(s); } return t; };
slow(new Host()).then((n) => { console.log("then", n); });
console.log("first");`),
  row("SC-15 a generic class, and this", `
class Box<T> { constructor(private v: T) {} get(f: string): T { return this.v; } }
class Me { get(f: string): number { return 5; } go(): void { use(this); } }
class Sub extends Me { override get(f: string): number { return 6; } }
const use = (o: ${G}): void => { console.log(o.get("a")); };
use(new Box(3)); new Me().go(); new Sub().go();`),
  row("SC-16 an imported function and class", `import { use, make } from "./lib.ts";
use(make());`, { files: { "lib.ts": `${HOST}export const make = (): Host => new Host();
export const use = (o: ${G}): void => { console.log(o.get("ab")); };` } }),
  row("SC-17 a method whose parameter is narrower: the arm it takes", `
class A { get(f: string): number { return f.length; } }
const f = (o: { get(f: string | number): number }, v: string | number): void => { console.log(o.get(v)); };
f(new A(), "ab");`),
  row("SC-18 undefined through number | undefined, and an array read past its end", `
class A { get(i: number): number | undefined { return i > 0 ? i : undefined; } at(i: number): number { return [5][i]!; } }
const f = (o: { get(i: number): number | undefined; at(i: number): number | null }, i: number): void => { console.log(o.get(i), o.at(i)); };
f(new A(), 0); f(new A(), 1);`),
  row("SC-23 a default that calls the parameter", `${HOST}
const use = (o: ${G}, n = o.get("abc")): number => n;
console.log(use(new Host()), use(new Host(), 9));`),
  row("SC-24 calls with a cast, a closure and a record as arguments of the method", `
class Bus { log: string[] = []; on(name: string | number, cb: (v: number) => void): number { this.log.push(String(name)); cb(this.log.length); return this.log.length; } send(m: { id: number }): number { return m.id; } }
const use = (o: { on(name: string, cb: (v: number) => void): number; send(m: { id: number }): number }): void => {
  let sum = 0; for (const n of ["a", "b"]) o.on(n, (v) => { sum += v; });
  console.log(sum, o.on("c" as string, () => {}), o.send({ id: 7 }));
};
const b = new Bus(); use(b); console.log(b.log.join());`),
  row("SC-25 a function field that may be missing: unset, set, and unset by its own argument", `
class A { cb?: (n: number) => number; m(): number { return 7; } }
const say = (n: number): number => { console.log("arg", n); return n; };
const f = (o: { cb?: (n: number) => number; m(): number }): void => {
  console.log(o.cb ? "set" : "unset", o.cb !== undefined, o.cb == null, typeof o.cb, o.m());
  console.log(o.cb?.(say(1)) ?? "none"); const r = o.cb?.(say(2)); console.log(r === undefined ? "u" : r + 1);
  o.cb?.(say(3)); console.log((o.cb)?.(say(4)), o.cb!?.(say(5)), o.cb?.(say(6)).toFixed(1));
};
const off = (o: { cb?: (n: number) => number; m(): number }): void => { const drop = (): number => { o.cb = undefined; return o.m(); }; console.log(o.cb?.(drop()), o.cb?.(drop())); };
f(new A()); const a = new A(); a.cb = (n) => n * 10; f(a); off(a); f(a);`),
  row("SC-26 the same with null, and in generic functions", `
class A { cb: ((x: string) => string | null) | null = null; get(k: string): number { return k.length; } }
class H { hook?: (f: string) => void; get(k: string): number { return 3; } }
const say = (s: string): string => { console.log("arg", s); return s; };
const f = <K, V>(o: { get(k: K): V; cb: ((x: string) => string | null) | null }, k: K): V => { console.log(o.cb?.(say("p")) ?? "none"); return o.get(k); };
function g<F>(o: { get(k: string): number; hook?: (f: F) => void }, v: () => F): void { console.log(o.get("a")); o.hook?.(v()); }
const a = new A(); console.log(f(a, "ab")); a.cb = (x) => (x === "p" ? null : x); console.log(f(a, "ab")); a.cb = (x) => x + "!"; console.log(f(a, "ab"));
const h = new H(); g(h, () => say("v")); h.hook = (s) => { console.log("hook", s); }; g(h, () => say("v"));`),
  row("SC-27 optional members the class has as inherited and overridden methods, and as an inherited field", `
class Base { onDone?: (n: number) => void; get(k: string): number { return k.length; } }
class Mid extends Base { more(k: string): number { return k.length + 1; } }
class Low extends Mid { override get(k: string): number { return 50; } }
const say = (n: number): number => { console.log("arg", n); return n; };
const f = (o: { onDone?(n: number): void; get?(k: string): number; more?(k: string): number }): void => { console.log(o.get?.("ab"), o.more?.("ab")); o.onDone?.(say(1)); };
const x = new Low(); f(x); f(new Mid()); x.onDone = (n) => { console.log("done", n); }; f(x);`),
  // Stops by name.
  row("SC-20 an implementation that returns a string under its number overload", `${LIAR}
const f = (o: { get(f: "one"): number }): void => { console.log("before"); const r = o.get("one"); console.log(typeof r); };
f(new Liar());`, { fence: { text: /not representable in the target union/, stdout: "before\n" } }),
  row("SC-21 the same under number | null", `${LIAR}
const f = (o: { get(f: "two"): number | null }): void => { console.log("before"); const r = o.get("two"); console.log(typeof r); };
f(new Liar());`, { fence: { text: /SC1090/, stdout: "before\n" } }),
  row("SC-22 a method whose parameter is narrower: the arm it does not take", `
class A { get(f: string): number { return f.length; } }
const f = (o: { get(f: string | number): number }, v: string | number): void => { console.log("before"); console.log(o.get(v)); };
f(new A(), 3);`, { fence: { text: /not representable in the target union/, stdout: "before\n" } }),
  // Refused by name.
  ...([
    ["an alias", `const f = (o: ${G}): void => { const p = o; console.log(p.get("a")); };`, /used there other than/],
    ["returned", `const f = (o: ${G}): ${G} => o;`, /used there other than/],
    ["stored in a field", `const box: { v: ${G} | null } = { v: null }; const f = (o: ${G}): void => { box.v = o; };`, /used there other than/],
    ["put into an array of the structure", `const all: (${G})[] = []; const f = (o: ${G}): void => { all.push(o); console.log(all[0]!.get("a")); };`, /SC2002/],
    ["destructured", `const f = (o: ${G}): void => { const { get } = o; console.log(get("a")); };`, /used there other than/],
    ["a method as a value", `const f = (o: ${G}): void => { const g = o.get; console.log(g("a")); };`, /'o\.get' is used there as a value/],
    ["cast", `const f = (o: ${G}): void => { console.log((o as Host).get("a")); };`, /used there other than/],
    ["reassigned", `const f = (o: ${G}): void => { o = { get: () => 1 }; console.log(o.get("a")); };`, /used there other than/],
    ["frozen and used", `const f = (o: ${G}): void => { console.log(Object.freeze(o).get("a")); };`, /whose result may hold it/],
    ["an identity function's result", `const id = <T>(x: T): T => x; const f = (o: ${G}): void => { console.log(id(o).get("a")); };`, /SC2002/],
    ["spread", `const f = (o: ${G}): void => { console.log({ ...o }); };`, /used there other than/],
    ["a function passed as a callback", `const f = (o: ${G}): void => { console.log(o.get("a")); }; [new Host()].forEach(f); const h = f;`, /SC2|SC1/],
    ["a method written", `const f = (o: ${G}): void => { o.get = () => 9; console.log(o.get("a")); };`, /'o\.get' is used there as a value/],
    ["the class typed by Readonly", `const f = (o: ${G}): void => { console.log(o.get("a")); }; f(Object.freeze(new Host()));`, /SC2002/],
    ["an arrow inside a function or a namespace", `function f(h: Host): void { const g = (o: ${G}): number => o.get("a"); console.log(g(h)); } namespace N { const g = (o: ${G}): number => o.get("a"); g(new Host()); }`, /SC2002/],
    ["an optional parameter", `const f = (o?: ${G}): void => { console.log(o?.get("a")); };`, /SC200/],
  ] as const).map(([what, src, refused], i) => row(`SC-${30 + i} ${what}`, `${HOST}${src}\nf(new Host());`, { refused })),
  ...([
    ["an optional method the class lacks", `class A { n = 1; get(): number { return 1; } } const f = (o: { get(): number; more?(): void }): void => { o.more?.(); };`, /'A' declares no 'more'/],
    ["a type of the caller's own", `class A<T = number> { constructor(private v?: T) {} get(): number { return 1; } go(): void { f(this); } } const f = (o: { get(): number }): void => { console.log(o.get()); }; new A<number>().go();`, /depends on a type parameter of the caller/],
    ["a generic implementation", `class A { get<T>(x: T): T { return x; } } const f = (o: { get(x: number): number }): void => { console.log(o.get(1)); };`, /implementation of 'A\.get' is generic/],
    ["an async method", `class A { async get(): Promise<number> { return 1; } } const f = (o: { get(): Promise<number> }): void => { o.get().then((n) => { console.log(n); }); };`, /'A\.get' is async/],
    ["a getter", `class A { get n(): number { return 1; } m(): void {} } const f = (o: { n: number; m(): void }): void => { console.log(o.n); };`, /'A\.n' is a getter/],
    ["a method with fewer parameters", `class A { m(): number { return 1; } } const f = (o: { m(x: number): number }): void => { console.log(o.m(5)); };`, /fewer parameters/],
    ["a rest parameter", `class A { m(...xs: number[]): number { return xs.length; } } const f = (o: { m(x: number): number }): void => { console.log(o.m(5)); };`, /rest parameter/],
    ["a field of another type", `class A { n: number = 1; m(): void {} } const f = (o: { readonly n: number | string; m(): void }): void => { console.log(o.n); };`, /the field 'A\.n' has type/],
    ["a result with no conversion", `class A { get(): number { return 1; } } const f = (o: { get(): unknown }): void => { console.log(o.get()); };`, /has no conversion/],
    ["a value returned where void is promised", `class A { put(v: number): number { return v; } } const f = (o: { put(v: number): void }) => o.put(2);`, /'number' values where 'void' is expected/],
    ["a method a subclass replaces by a field", `class A { get(): number { return 1; } } class B extends A { override get = (): number => 2; } const f = (o: { get(): number }): void => { console.log(o.get()); }; f(new B());`, /fields shadowing inherited methods/],
  ] as const).map(([what, src, refused], i) => row(`SC-${50 + i} ${what}`, `${src}\nf(new A());`, { refused })),
  row("SC-62 an abstract method", `abstract class A { abstract get(): number; } class B extends A { get(): number { return 1; } }
const f = (o: { get(): number }): void => { console.log(o.get()); }; const a: A = new B(); f(a);`, { refused: /'A\.get' is abstract/ }),
  row("SC-61 a union of two classes", `class A { get(): number { return 1; } } class B { get(): number { return 2; } }
const f = (o: { get(): number }): void => { console.log(o.get()); }; const a: A | B = Math.random() > 2 ? new A() : new B(); f(a);`, { refused: /SC200/ }),
  // The forms TypeScript itself rejects, let through by `@ts-ignore`.
  ...([
    ["a method a subclass replaces by a getter", `class A { get(): number { return 1; } } class B extends A {
  // @ts-ignore
  get get(): () => number { return () => 2; }
}
const f = (o: { get(): number }): void => { console.log(o.get()); }; const b: A = new B(); f(b);`, /a subclass of 'A' replaces its method 'get' by an accessor/],
    ["a getter in place of the inherited method", `class Base { get(): number { return 1; } } class A extends Base {
  // @ts-ignore
  get get(): () => number { return () => 2; }
}
const f = (o: { get(): number }): void => { console.log(o.get()); };`, /'A\.get' is a getter/],
    ["a method that needs more arguments", `class A { get(a: string, b: number): number { return a.length + (b === undefined ? 100 : b); } }
const f = (o: { get(a: string): number }): void => { console.log(o.get("ab")); };
// @ts-ignore`, /'A\.get' needs more arguments/],
    ["a call with more arguments", `class A { get(a: string): number { return a.length; } }
const f = (o: { get(a: string): number }): void => {
  // @ts-ignore
  console.log(o.get("ab", 1));
};`, /'o\.get' is called there with more arguments/],
    ["a call with type arguments", `class A { get(a: string): number { return a.length; } }
const f = (o: { get(a: string): number }): void => {
  // @ts-ignore
  console.log(o.get<number>("ab"));
};`, /'o\.get' is called there with a spread or type arguments/],
  ] as const).map(([what, src, refused], i) => row(`SC-${70 + i} ${what}`, `${src}\nf(new A());`, { refused })),
  row("SC-75 a method that returns its own class where the structure promises itself", `
class Sum { n = 0; add(k: number): this { this.n += k; return this; } }
interface Chain { n: number; add(k: number): Chain }
const f = (o: Chain): void => { console.log(o.add(1).add(2).n); }; f(new Sum());`, { refused: /'o\.add\(…\)' through the parameter's type \(the method returns/ }),
  row("SC-76 a generic class over a type parameter of the calling function", `
class Box<T> { constructor(readonly v: T) {} get(): number { return 1; } }
const f = (o: { get(): number }): void => { console.log(o.get()); };
const g = <T>(v: T): void => { f(new Box<T>(v)); }; g("a"); g(1);`, { refused: /depends on a type parameter of the caller/ }),
  row("SC-77 a declared function that casts its parameter", `class A { get(k: string | number): number { return 1; } }
function f(o: { get(k: string): number }): void { console.log((o as A).get("a")); }
f(new A());`, { refused: /'o' is used there other than by its members/ }),
  row("SC-78 a declared function that writes its parameter", `class A { get(k: string | number): number { return 1; } }
function f(o: { get(k: string): number }): void { console.log(o.get("a")); o = { get: () => 5 }; console.log(o.get("a")); }
f(new A());`, { refused: /'o' is used there other than by its members/ }),
  row("SC-79 the function reads a union variable before its first assignment (GH #970)", `
class H { get(): number { return 1; } }
const f = (o: { get(): number }): void => { let x: string | string[]; const g = (): void => { console.log(typeof x); }; if (o.get() > 5) x = "a"; g(); };
f(new H());`),
  row("SC-80 the method returns a field of a bigint that is not set (GH #1199)", `
class H { big?: bigint; m = new Map<string, Map<string, number>>(); find(k: string): bigint { return this.big!; } }
const f = (o: { find(k: string): bigint }): void => { try { console.log(o.find("y") + 1n); } catch (e) { console.log("caught", e instanceof TypeError); } };
f(new H());`),
  row("SC-81 the function reads a Map that the instance's record does not have (GH #1199)", `
class H { ms: Record<string, Map<string, number>> = {}; go(): number { return 1; } }
const f = (o: { ms: Record<string, Map<string, number>>; go(): number }): void => { console.log(o.go()); try { console.log(o.ms.y!.size); } catch (e) { console.log("caught", e instanceof TypeError); } };
f(new H());`),
]);
