// GH #644, the `any` half: defaults over `any` properties, elements and
// sources. A default that runs code (a call, a binding read) runs at its own
// place in the pattern, only when its value is undefined.
export {};

interface Opts { a?: any; b?: any }

let y = 1;
const log: string[] = [];
function bump(tag: string): any { y += 10; log.push(tag); return tag; }
function key(name: string): string { y += 10; log.push("key " + name); return name; }

// Parameters and declarations.
function fn({ a = 5 as any, b = 2 }: { a?: any; b?: number } = {}): void { console.log("fn", a, b); }
fn(); fn({}); fn({ a: 1 }); fn({ a: undefined }); fn({ a: null });
class Box {
  x: any;
  constructor({ a = y }: Opts = {}) { this.x = a; }
  m({ b = [y] }: Opts): void { console.log("method", this.x, b); }
}
new Box().m({}); new Box({ a: null }).m({ b: 0 });
const { a: n1 = 1 }: Opts = { a: null };
const { a: u1 = 1 }: Opts = { a: undefined };
var { a: v1 = { k: y } }: Opts = {};
console.log("decl", n1, u1, v1);

// An `any` source: `b`'s default reads y after `a`'s default wrote it.
const src: any = { a: undefined, c: null, e: 5 };
const { a = bump("a"), b = y, c = bump("c"), e = bump("e"), d = b + 1 } = src;
console.log("source", a, b, c, e, d, log.join());
const { o: { z = y + 1 } = {}, "q-r": qr = `t${y}`, [bump("e")]: ke = 6, w = (v: number): number => v + y } = src;
console.log(z, qr, ke, w(1));
const { a: ra = y, c: rc = y, ...rest } = src; console.log("rest", ra, rc, rest);
const { [key("c")]: kc = y, ...rest2 } = src; console.log(kc, rest2);
const [i0 = bump("i0"), { j = y, k = i0 } = {} as any, ...more] = [undefined, undefined, 3, 4] as any;
console.log("array", i0, j, k, more);
// A getter that writes the binding a default reads.
const getter: any = { get a(): any { y = 100; return undefined; } };
const { a: g1 = y, b: g2 = y } = getter; console.log("getter", g1, g2);

// Elements, for-of heads.
const [p0 = 1, p1 = 2, p2 = 3]: any[] = [undefined, null]; console.log(p0, p1, p2);
for (const { a = 1, b = y } of [{}, { a: null, b: 0 }] as Opts[]) console.log("of", a, b);
for (const { a = y } of [{}, { a: null }] as any) console.log(a);

// Assignment patterns, a chain included.
let s: any; let t: any; let num = 0; let o: Opts = {};
({ a: s = 5, b: t = 6 } = o); console.log("assign", s, t);
o = { a: null, b: undefined };
({ a: s = bump("s"), b: t = bump("t") } = o); console.log(s, t);
({ zz: num = y } = src); console.log(num);
({ a: s = 1 } = { b: t = 2 } = src); console.log(s, t);

// A nullish argument throws Node's error before any default runs.
function strict({ a = bump("never") }: any): void { console.log(a); }
function plain({ a = 1 }: any): void { console.log(a); }
for (const bad of [undefined, null]) {
  for (const f of [strict, plain]) {
    try { f(bad); } catch (err) { console.log((err as Error).message); }
  }
}
console.log(log.join());
