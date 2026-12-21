// GH #633: a spread literal over a record built in another order than its
// type lists its keys in the order Node creates them wherever it lands in a
// dynamic slot: an unknown binding, a property or element of an any or
// unknown container, an argument, a return value, a default, a class field,
// a generic's any, a pushed element. The copy is its own object afterwards:
// writes to its source do not reach it, and keys added to it stay on it.
interface T { t1: number; t2: string }
const src: T = { t2: "b", t1: 1 };
const keep: T = { t2: "k", t1: 7 };
const on = src.t2 === "b";
const seen: any[] = [];
function read(n: string, v: any): void {
  seen.push(v);
  console.log(n, v, JSON.stringify(v), v !== null && typeof v === "object" ? Object.keys(v).join() : "-");
}
function grow(n: string, v: any): void {
  v.add = 1;
  v.t2 = "w";
  console.log(n, v, JSON.stringify(v), Object.keys(v).join(), keep.t2);
}
{ // unknown and any bindings and containers
  const a: unknown = on ? { ...src, k: 1 } : null; read("unknown binding", a);
  const b: any = { w: on ? { ...src, k: 1 } : null }; read("any container", b.w); read("any container whole", b);
  const c: { w: number | unknown } = { w: on ? { ...src, k: 1 } : null }; read("number or unknown", c.w);
  const d: any[] = [0, on ? { ...src, k: 1 } : null]; read("any element", d[1]);
  const e: unknown[] = [0, on ? { in: { ...src, k: 1 } } : null]; read("unknown element, nested", e[1]);
  const f: [number, unknown] = [1, on ? { ...src, k: 1 } : null]; read("unknown tuple slot", f[1]);
  const s: unknown = { w: on ? { ...src, k: 1 } : null }; read("unknown container", (s as any).w);
  const q: { w?: any } = { w: on ? { ...src, k: 1 } : null }; read("optional any property", q.w);
  const r: { n: number; w: any; s: string } = { n: 1, w: { ...src, k: 1 }, s: "s" }; read("among typed properties", r.w);
  const m: Record<string, any> = { a: on ? { ...src, k: 1 } : null }; read("record of any", m["a"]);
}
{ // calls, returns, defaults, assignments
  const g = (o: unknown): unknown => o; read("unknown argument", g(on ? { ...src, k: 1 } : null));
  function h(): any { return on ? { ...src, k: 1 } : null; } read("any return", h());
  function hu(): unknown { return on ? { in: { ...src } } : null; } read("unknown return, nested", hu());
  function i(o: any = on ? { ...src, k: 1 } : null): any { return o; } read("parameter default", i());
  const o0: { w?: any } = {}; const { w = on ? { ...src, k: 1 } : null } = o0; read("destructuring default", w);
  let j: any = 0; j = on ? { ...src, k: 1 } : null; read("assignment", j);
  const p: any[] = []; p.push(on ? { ...src, k: 1 } : null); read("pushed", p[0]);
}
// class fields and generics
class Holder { w: any = on ? { ...src, k: 1 } : null; u: unknown = { ...src }; }
function id<X>(x: X): X { return x; }
const held = new Holder();
read("any field", held.w); read("unknown field", held.u);
read("generic any", id<any>(on ? { ...src, k: 1 } : null)); read("generic any, plain", id<any>({ ...src }));
// the copies are their own objects
keep.t1 = 99; src.t1 = 98;
console.log(src, keep, JSON.stringify(seen.filter((v) => v !== null && v.t1 === 98)));
for (const v of [held.w, id<any>({ ...src, k: 2 })]) grow("grown", v);
const u: unknown = on ? { ...src, k: 3 } : null; grow("grown unknown", u);
const any1: any = { w: on ? { ...src } : null }; grow("grown in any", any1.w); console.log(any1, src);
