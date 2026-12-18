// GH #683: a typed value that is thrown is the caught value, however the
// catch binding is read: records, arrays, tuples, class instances, functions,
// regular expressions and typed arrays, thrown by statements, callbacks and
// generic functions. Identity, writes through either name, rethrow, finally.
import assert from "node:assert";
type Rec = { b: number; a: string; opt?: number; deep: { x: number; y: string[] } };
interface Coded { code: string; n?: number }
function isCoded(u: unknown): u is Coded { return typeof u === "object" && u !== null && "code" in u; }
class Plain { x = 1; private y = "s"; get twice(): number { return this.x * 2; } hi(): string { return "hi" + this.y; } }
class Sub extends Plain { z = [1, 2]; override hi(): string { return "sub"; } }
class Lone { q = 4; toString(): string { return "Lone!" + this.q; } }
function thr<T>(v: T): never { throw v; }
function show(tag: string, f: () => void): void {
  try { f(); console.log(tag, "no throw"); } catch (err) {
    const e: any = err;
    console.log(tag, typeof err, typeof e, JSON.stringify(e), Object.keys(e), err instanceof Error, Array.isArray(e));
  }
}
const r: Rec = { b: 1, a: "q", deep: { x: 2, y: ["m"] } };
const r2: Rec = { b: 1, a: "q", opt: undefined, deep: { x: 2, y: [] } };
const r3: Rec = { b: 1, a: "q", opt: 9, deep: { x: 2, y: [] } };
show("rec", () => { throw r; });
show("rec-undef", () => { throw r2; });
show("rec-set", () => { throw r3; });
show("generic rec", () => { thr(r3); });
show("generic arr", () => { thr([1, [2]]); });
show("tuple", () => { const t: [number, string] = [1, "x"]; throw t; });
show("arr of rec", () => { throw [{ k: 1 }, { k: 2 }]; });
show("plain", () => { throw new Plain(); });
show("sub", () => { throw new Sub(); });
show("lone", () => { throw new Lone(); });
const pick = (n: number): number | string | Rec | number[] | Error | null => n === 0 ? 5 : n === 1 ? "s" : n === 2 ? r3 : n === 3 ? [7] : n === 4 ? new TypeError("te") : null;
for (let i = 0; i < 6; i++) {
  try { throw pick(i); } catch (err) {
    const e: any = err;
    console.log("union", i, typeof err, e instanceof TypeError, String(err), JSON.stringify(e), e === r3);
  }
}
try { throw r; } catch (er0) {
  const err: unknown = er0;
  if (typeof err === "object" && err !== null && "deep" in err) console.log("in", "opt" in err, "b" in err);
  const { b, ...rest } = err as any;
  console.log(b, rest, { ...(err as any), extra: 1 });
  for (const [k, v] of Object.entries(err as any)) console.log(k, v);
  (err as any).b = 77; (err as any).deep.y.push("w");
  console.log(r.b, r.deep.y, err === r);
}
try { throw { code: "E1" }; } catch (er0) { const err: unknown = er0; if (isCoded(err)) console.log("pred", err.code, err.n); }
try { throw new Sub(); } catch (err) {
  console.log(err instanceof Sub, err instanceof Plain, err instanceof Error);
  if (err instanceof Plain) { console.log(err.hi(), err.twice); err.x = 10; console.log(err.twice); }
  const s: any = err; console.log(s.hi(), s.twice, s.x);
}
const lone = new Lone();
try { throw lone; } catch (err) { console.log(String(err), `${err}`, err === lone); }
function named(a: number): number { return a + 1; }
try { throw named; } catch (err) { const f: any = err; console.log(typeof err, f(3), f.name, f.length, f === named, err === named); }
try { throw (x: number) => x * 2; } catch (err) { const f: any = err; console.log(f(3), typeof f, f.name === ""); }
try { throw /a+/gi; } catch (err) { const f: any = err; console.log(f.source, f.flags, String(err)); }
try { throw new Uint8Array([1, 2, 3]); } catch (err) { const f: any = err; console.log(f.length, f[1], String(err)); }
try { throw 10n; } catch (err) { console.log(typeof err, String(err)); }
const sy = Symbol("q");
try { throw sy; } catch (err) { console.log(typeof err, String(err), err === sy); }
// twice, nested, rethrow, finally
const same = { n: 0 };
const seen: unknown[] = [];
for (let i = 0; i < 2; i++) {
  try { try { same.n++; throw same; } catch (e1) { const a1: any = e1; a1.n += 10; throw e1; } finally { same.n += 100; } } catch (e2) { seen.push(e2); console.log(JSON.stringify(e2)); }
}
console.log(seen[0] === seen[1], seen[0] === same, same.n);
try { try { throw same; } finally { throw [same]; } } catch (e) { const a: any = e; console.log(a[0] === same, e); }
console.log([1, 2].some((x) => { try { [3].forEach(() => { throw { x }; }); } catch (e) { const a: any = e; return a.x === 2; } return false; }));
assert.throws(() => { throw { code: "Z", m: 1 }; });
assert.throws(() => { throw new Sub(); }, Sub);
try { throw [3, 4]; } catch (e) { const a: any = e; const [p, ...q] = a; console.log(p, q, String(e), `${e}`); }
// a union throws the arm it holds; an optional member set through the catch
type U = { kind: "a"; v: number } | { kind: "b"; w: string[] };
const us: U[] = [{ kind: "a", v: 1 }, { kind: "b", w: ["t"] }];
for (const u of us) try { throw u; } catch (err) { const e: any = err; console.log(e, e === u); }
const opt: { a?: number; b: string } = { b: "x" };
try { throw opt; } catch (err) { const e: any = err; console.log(e, "a" in e); e.a = 5; console.log(opt.a, opt); }
class A { a = 1; b = 2; }
function ar(x: A): never { const { a, ...o } = x; throw o; }
try { ar(new A()); } catch (err) { const e: any = err; console.log(e); }
