// Array-extending interfaces: printing (named members after the elements,
// one entry list), Object.keys and for-in (indices, then named members),
// JSON (named members ignored), and nesting through the table.
class Obj { readonly id: number; constructor(id: number) { this.id = id; } }
interface Pair extends ReadonlyArray<Obj> { readonly 0: Obj; readonly 1: Obj; readonly length: 2; readonly impulse: number; readonly surfaces: readonly [string | null, string | null] }
const p: [Obj, Obj] = [new Obj(0), new Obj(1)];
const pair: Pair = Object.assign(p, { impulse: 0, surfaces: ["grass", null] as readonly [string | null, string | null] });
console.log(pair);
const t = Object.assign([1, 2], { k: 3 });
console.log(t);
console.log([t, t]);
const e = [5] as number[] & { k?: number };
console.log(e);
console.log(JSON.stringify(t));
interface Inner extends Array<number> { tag: string }
interface Outer extends Array<string> { inner: Inner }
const inner2: Inner = Object.assign([1, 2], { tag: "t" });
const o2: Outer = Object.assign(["a"], { inner: inner2 });
console.log(o2);
console.log(o2.inner === inner2, o2.inner.tag);
const t5 = Object.assign([1, 2], { k: 3, j: "x" });
console.log(Object.keys(t5));
for (const k in t5) console.log(k);
const u = Object.assign([4, "four"] as [number, string], { label: "L" });
console.log(Object.keys(u));
