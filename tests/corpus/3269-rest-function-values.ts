// GH #725: functions with a rest parameter are values. Returned, stored in
// locals, fields, arrays, records and Maps, passed as arguments, put on the
// global object or into an `any` and called from dynamic code with any
// number of arguments, and called directly — for number[], string[], tuple,
// unknown[], any[] and generic T[] rests, with leading fixed and optional
// parameters, spreads, closures and `length`.
// returned rest functions
const mk = (k: number) => (...xs: number[]): number => xs.reduce((s, x) => s + x, k);
console.log(mk(1)(2, 3), mk(10)(), mk(0)(5));
const add = mk(100);
const nums78 = [7, 8]; const nums23 = [2, 3];
console.log(add(1, 2, 3, 4), add(...nums78), add(1, ...nums23));

// string[] with a leading fixed param, captured mutable state
let calls = 0;
const joiner = (sep: string) => (head: string, ...rest: string[]): string => {
  calls++;
  return [head, ...rest].join(sep) + "#" + rest.length;
};
const j = joiner("-");
console.log(j("a"), j("a", "b"), j("a", "b", "c"), calls);

// optional before rest
const opt = (a: number, b?: number, ...more: number[]): string => `${a}|${b}|${more.length}|${more.join(",")}`;
console.log(opt(1), opt(1, 2), opt(1, 2, 3, 4));
const optV: (a: number, b?: number, ...more: number[]) => string = opt;
console.log(optV(5), optV(5, undefined, 6));

// tuple rest
const tup = (...args: [number, string]): string => args[1].repeat(args[0]) + args.length;
const tupV = tup;
console.log(tupV(3, "ab"));

// unknown[] and any[]
const str = (v: unknown): string => (typeof v === "string" ? v : JSON.stringify(v) ?? String(v));
const emitAt = (lvl: string) => (...args: unknown[]): void => console.log(lvl + " " + args.map(str).join(" "));
const anyRest = (...args: any[]): number => args.length;
emitAt("I")("x", 1, true, null);
emitAt("W")();
console.log(anyRest(), anyRest(1, "a", [2]));

// stored in fields, arrays, records, maps
interface Logger { log: (...args: unknown[]) => void; n: number }
const lg: Logger = { log: emitAt("R"), n: 1 };
lg.log("rec", 2);
const arr: ((...xs: number[]) => number)[] = [mk(0), mk(1), (...xs) => xs.length];
console.log(arr.map((f) => f(1, 2, 3)).join(","));
const m = new Map<string, (...xs: string[]) => string>();
m.set("j", (...xs) => xs.join("+"));
console.log(m.get("j")!("p", "q"));
class Holder { f: (...xs: number[]) => number; constructor(f: (...xs: number[]) => number) { this.f = f; } run(): number { return this.f(4, 5); } }
console.log(new Holder(mk(1)).run());

// passed as arguments
function apply(f: (...xs: number[]) => number, ...vals: number[]): number { return f(...vals); }
console.log(apply(mk(2), 1, 2), apply((...xs) => xs.length));
// into a fixed-arity slot
const two: (a: number, b: number) => number = mk(0);
console.log(two(3, 4));

// generic T[]
function lister<T>(show: (x: T) => string) { return (...items: T[]): string => items.map(show).join(";"); }
const ln = lister<number>((x) => x.toFixed(1));
console.log(ln(1, 2.5));
const ls = lister((s: string) => s.toUpperCase());
console.log(ls("a", "b"), ls());

// stored on the global object / any, called dynamically
const G = globalThis as any;
G.pw_log = emitAt("I");
G.my = { log: emitAt("L"), warn: emitAt("W") };
G.pw_log();
G.pw_log("one");
G.pw_log("a", 2, false, undefined, [1, 2], { k: 1 });
G.my.log("x");
G.my.warn(1, 2, 3);
const anyF: any = mk(5);
console.log(anyF(), anyF(1), anyF(1, 2, 3));
const u: unknown = j;
console.log((u as any)("q", "r"));
const dynJ: any = joiner(",");
console.log(dynJ("x"), dynJ("x", "y", "z"));
console.log(typeof G.pw_log, G.pw_log.length, anyF.length, dynJ.length);

// closures over later-assigned state, nested declarations, methods, optional calls
let base = 1;
const late = (...xs: number[]): number => base + xs.length;
base = 5;
console.log(late(1), late());
function outer(): number {
  function inner(...xs: number[]): number { return xs.length; }
  const fs = [inner];
  return inner(1, 2) * 10 + fs[0]!(3, 4, 5);
}
console.log(outer());
const o = { sum(...xs: number[]): number { return xs.reduce((a, b) => a + b, 0); } };
console.log(o.sum(1, 2, 3));
let maybe: ((...xs: string[]) => string) | undefined;
console.log(maybe?.("a"));
maybe = (...xs) => xs.join("&");
console.log(maybe?.("a", "b"));
console.log([3, 1, 2].sort((...xs: number[]) => xs[0]! - xs[1]!).join(","));
const tupF = (...args: [string, number]): string => args[0] + args[1];
const holder = { f: tupF };
console.log(holder.f("n", 1));
const viaAny: any = tupF;
console.log(viaAny("m", 2));
function takesRest(cb: (head: string, ...tail: number[]) => string): string { return cb("h") + cb("i", 1) + cb("j", 1, 2); }
console.log(takesRest((h, ...t) => h + t.length));
const recs: Record<string, (...xs: number[]) => number> = { a: (...xs) => xs.length, b: (...xs) => Math.max(...xs) };
console.log(recs["a"]!(1, 2), recs.b!(4, 9, 2));
const back = (globalThis as any).fn = (...xs: number[]): string => xs.map((x) => x * 2).join(" ");
console.log((globalThis as any).fn(1, 2, 3), back(4));

// any[] rests through values and the global object
function fd(...args: any[]): number { return args.length; }
console.log(fd(), fd(1, "a"));
const anyRest2 = (...args: any[]): number => args.length;
console.log(anyRest2(1));
const av = anyRest2;
console.log(av(1, 2, 3), anyRest2(), anyRest2("a", [1], { k: 2 }));
const G2 = globalThis as any;
G2.ar = anyRest2;
console.log(G2.ar(1, 2));

// a rest function as a Function value, and into a fixed-arity slot
function a2(head: number, ...r: number[]) { return head + r.length; }
const d2: Function = a2;
console.log(d2.length, d2(1, 2, 3), d2(5));
type Handler = (a: string, b: number, c: number) => void;
function withRest(a: string, ...nums: number[]): void { console.log(a, nums.length, nums.join("+")); }
const h: Handler = withRest;
h("x", 1, 2);
[1, 2].forEach((v) => G.pw_log("each", v));
