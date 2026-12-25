/* A tuple that enters an array type inside a union, or through a `??`, is
 * that array (SEMANTICS.md S164; frontend/lowering/tuple-arms.ts), in a
 * program that is refused with a copy there. Every row equals Node on both
 * WasmGC lanes. Conditionals and stops: wasm-tuple-arms-conditional.test.ts;
 * what stays refused: wasm-tuple-arms-refused.test.ts. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const SHARED: Row[] = [
  {
    // Keyed writes that stop for a key their type does not name, with the
    // tuple copied too: `read` copies a Parts in both lowerings (S125).
    id: "beside-a-keyed-write-stop",
    src: `interface Parts { a: number[]; b?: number[]; c?: number[] }
const fill = (p: Parts): Parts => { for (const [key, each] of [["b", 3], ["c", 2]] as const) p[key] = [each]; return p; };
const read = (text: string): Parts => JSON.parse(text) as Parts;
const own: number[] = [0, 1]; const h: [number, number] = [1, 2];
const turn = (t?: [number, number]): number => { const r = t ?? own; r[0] = r[0]! + 5; return r[0]!; };
console.log(turn(h), turn(), h, own, read('{"a":[1]}'));
console.log(fill({ a: [1] }));
const as = <K extends string>(v: string): K => v as K;
const p = fill({ a: [1] }); p[as<"b">("c")] = [4]; console.log(p);`,
    fence: { text: /a keyed write to another field of a record the program copies \(S125\)/, stdout: "6 5 [ 6, 2 ] [ 5, 1 ] { a: [ 1 ] }\n{ a: [ 1 ], b: [ 3 ], c: [ 2 ] }\n" },
  },
  {
    // The same for a record that holds an instance of a generic class, whose
    // type argument holds another and the class itself.
    id: "beside-a-keyed-write-stop-with-a-generic-class",
    src: `class Box<T> { next: Box<T> | null = null; constructor(public v: T) {} }
interface A { d: Box<{ e: Box<string> }>; b?: number[]; c?: number[] }
const as = <K extends string>(v: string): K => v as K;
const put = (p: A, k: string): A => { p[as<"b">(k)] = [7]; return p; };
const cut = (w: A): { d: Box<{ e: Box<string> }> } => w;
const mk = (): A => ({ d: new Box({ e: new Box("x") }) });
const own: number[] = [0, 1]; const h: [number, number] = [1, 2];
const turn = (t?: [number, number]): number => { const r = t ?? own; r[0] = r[0]! + 5; return r[0]!; };
console.log(turn(h), turn(), h, own, cut(mk()).d.v.e.v);
console.log(put(mk(), "b").b);
console.log(put(mk(), "c").c);`,
    fence: { text: /a keyed write to another field of a record the program copies \(S125\)/, stdout: "6 5 [ 6, 2 ] [ 5, 1 ] x\n[ 7 ]\n" },
  },
  {
    id: "a-tuple-or-a-default-array",
    src: `type Q = [number, number, number, number];
const makeQuat = (q: readonly number[]): Q => [q[0]!, q[1]!, q[2]!, q[3]!];
const other: number[] = [9, 8, 7, 6];
const f = (c: boolean, q: readonly number[]): number[] => {
  const rot: Q | undefined = c ? undefined : makeQuat(q);
  const r: number[] = rot ?? other;
  r[0] = r[0]! + 10;
  return r;
};
console.log(f(false, [1, 2, 3, 4]), f(true, []), other, f(true, []) === other);`,
  },
  {
    id: "the-union-is-inferred",
    src: `const makeQuat = (q: readonly number[]): [number, number, number, number] => [q[0]!, q[1]!, q[2]!, q[3]!];
const other: number[] = [9, 8, 7, 6];
const spawn = (c: boolean, q: readonly number[]) => {
  const rot = c ? undefined : makeQuat(q);
  const r: number[] = rot ?? other;
  r.push(5);
  return [rot === undefined ? -1 : rot.length, r.length, other.length];
};
console.log(spawn(false, [1, 2, 3, 4]), spawn(true, []), spawn(true, []));`,
  },
  {
    id: "written-from-either-side",
    src: `type T = [number, number];
const h: T = [1, 2];
const f = (t: T | undefined, d: number[]): number[] => { const r: number[] = t ?? d; r[1] = 50; return r; };
const d = [3, 4];
const a = f(h, d); f(undefined, d);
console.log(h[1], d[1], a);
h[0] = 77; console.log(a[0]);`,
  },
  {
    id: "null-and-undefined-arms",
    src: `type T = [number, number];
const h: T = [1, 2];
const f = (t: T | null | undefined, d: number[]): number[] => { const r: number[] = t ?? d; r.reverse(); return r; };
console.log(f(h, [0]), h, f(null, [5, 6, 7]), f(undefined, [8, 9]));`,
  },
  {
    id: "nullable-array-parameter",
    src: `type T = [number, number];
const g = (a: number[] | null): number => { if (a === null) return -1; a[0] = 7; a.unshift(4); return a.length; };
const h: T = [1, 2];
console.log(g(h), g(null), h.length, h[0], h[1]);`,
  },
  {
    id: "a-union-of-the-tuple-and-the-array",
    src: `type T = [number, number];
const pick = (k: number, t: T, a: number[]): T | number[] | undefined => k === 0 ? t : k === 1 ? a : undefined;
const h: T = [1, 2]; const a = [3, 4, 5]; const d = [0];
for (let k = 0; k < 3; k++) { const r: number[] = pick(k, h, a) ?? d; r[0] = 100 + k; }
console.log(h, a, d);`,
  },
  {
    id: "two-tuples-of-other-lengths",
    src: `type A = [number, number]; type B = [number, number, number];
const h2: A = [1, 2]; const h3: B = [1, 2, 3];
const f = (u: A | B | undefined, d: number[]): number[] => { const r: number[] = u ?? d; r[0] = 9; return r; };
console.log(f(h2, []).length, f(h3, []).length, h2, h3, f(undefined, [4]));`,
  },
  {
    id: "two-tuples-of-other-elements",
    src: `type A = [number, number]; type B = [string, string];
const a: A = [1, 2]; const b: B = ["x", "y"];
const f = (u: A | B | undefined): number[] | string[] | undefined => u;
const r = f(a); if (r) r.reverse(); const s = f(b); if (s) s.pop();
console.log(a, b.length, b[0]);`,
  },
  {
    id: "tuples-that-stay-closed-pass-array-tests",
    src: `type T = [number, number]; type S = [string, string];
const h: T = [1, 2]; const s: S = ["a", "b"]; const s3: [string, string, string] = ["x", "y", "z"];
const f = (t: T | undefined, d: number[]): number[] => { const r: number[] = t ?? d; r[0] = 8; return r; };
f(h, []);
const xs: unknown[] = [s, h, s3, [1], ["q"], 5, null];
for (const x of xs) console.log(Array.isArray(x), Array.isArray(x) ? x.length : "-", JSON.stringify(x));
const j = (v: unknown): string => Array.isArray(v) ? v.join("+") : String(v);
console.log(xs.map(j).join(" "));`,
  },
  {
    id: "a-closed-tuple-cast-to-an-array",
    src: `type T = [number, number]; type P = [number, number, number];
const h: T = [1, 2]; const p: P = [4, 5, 6];
const f = (t: T | undefined, d: number[]): number[] => { const r: number[] = t ?? d; r[0] = 8; return r; };
f(h, []);
const v: unknown = p; const w: unknown = h;
const a = v as number[]; const b = w as number[];
a[0] = 40; b[1] = 20;
console.log(a.length, b.length, p, h);`,
  },
  {
    id: "a-closed-tuple-through-any",
    src: `type T = [number, number]; type P = [number, number, number];
const h: T = [1, 2]; const p: P = [4, 5, 6];
const f = (t: T | undefined, d: number[]): number[] => { const r: number[] = t ?? d; r[0] = 8; return r; };
f(h, []);
const g = (x: any): number => { const n: number[] = x; n[0] = 1000; return n.length; };
console.log(g(p), g(h), g([7]), p, h);`,
  },
  {
    id: "tuple-arms-beside-array-arms",
    src: `type P = [number, number, number]; type T = [number, number];
const h: T = [1, 2]; const p: P = [4, 5, 6];
const f = (t: T | undefined): number[] | undefined => t; f(h)![0] = 8;
const box: { v: number[] | P | undefined }[] = [{ v: p }, { v: [1] }, { v: undefined }];
for (const b of box) console.log(b.v === undefined ? "u" : b.v.length, JSON.stringify(b));
const u: unknown[] = [p, h, f(h)];
console.log(u[1] === u[2], u[0] === p, u.map((x) => (x as number[]).length));`,
  },
  {
    id: "unions-compared",
    src: `type T = [number, number];
const h: T = [1, 2]; const z: T = [1, 2];
const f = (t: T | undefined): number[] | undefined => t;
const a = f(h), b = f(h), c = f(z), d = f(undefined);
a![0] = 6;
console.log(a === b, a === c, d === undefined, a === d, h[0], z[0]);`,
  },
  {
    id: "a-union-compared-with-the-tuple",
    src: `type T = [number, number];
const h: T = [1, 2];
const f = (t: T | undefined): number[] | undefined => t;
const u: T | undefined = [h, undefined][0];
const a = f(u); a![0] = 6;
const o: T | undefined = [h, undefined][0];
console.log(u === o, u === h, h[0]);`,
  },
  {
    id: "searched-for-in-a-list-of-unions",
    src: `type T = [number, number];
const h: T = [1, 2]; const z: T = [1, 2];
const f = (t: T | undefined): number[] | undefined => t;
const list: (number[] | undefined)[] = [f(z), f(h), f(undefined)];
list[1]![0] = 5;
console.log(list.indexOf(f(h)), list.includes(f(z)), list.indexOf(undefined), h);`,
  },
  {
    id: "both-names-as-any",
    src: `type T = [number, number];
const h: T = [1, 2];
const f = (t: T | undefined, d: number[]): number[] => { const r: number[] = t ?? d; return r; };
const r = f(h, []);
const v: any = h; const w: any = r;
v[0] = 30; w[1] = 40;
console.log(h, r, v === w, v.length, w.length, JSON.stringify(v), Object.keys(w));`,
  },
  {
    id: "a-key-of-an-unknown-map",
    src: `type T = [number, number];
const h: T = [1, 2];
const f = (t: T | undefined): number[] | undefined => t;
const m = new Map<unknown, string>(); m.set(h, "h"); f(h)![0] = 3;
console.log(m.get(f(h)), m.get([1, 2]), m.size);`,
  },
  {
    id: "function-results",
    src: `type T = [number, number];
const mk = (n: number): T | undefined => n > 0 ? [n, n + 1] : undefined;
const keep: T[] = [];
const mk2 = (n: number): T | undefined => { const t = mk(n); if (t) keep.push(t); return t; };
function g(n: number, d: number[]): number[] { return mk2(n) ?? d; }
const d = [0]; const r = g(4, d); r[0] = -1; g(0, d)[0] = -2;
console.log(keep, d, r);`,
  },
  {
    id: "arguments",
    src: `type T = [number, number];
const zero = (a: number[]): void => { a[0] = 0; };
const h: T = [5, 6]; const d = [7];
const f = (t: T | undefined): void => zero(t ?? d);
f(h); f(undefined);
console.log(h, d);`,
  },
  {
    id: "optional-and-rest-parameters",
    src: `type T = [number, number];
const zero = (a?: number[], ...b: number[][]): void => { if (a) a[0] = 0; for (const x of b) x[1] = 0; };
const h: T = [5, 6]; const k: T = [5, 6]; const d = [7];
zero(h, k); zero(); zero(undefined, d);
console.log(h, k, d);`,
  },
  {
    id: "class-fields",
    src: `type T = [number, number];
class C { xs: number[]; opt?: number[]; constructor(t: T | undefined, d: number[]) { this.xs = t ?? d; if (t) this.opt = t; } }
const h: T = [5, 6]; const c = new C(h, []); c.xs[0] = 1; c.opt![1] = 2;
console.log(h, c.xs === c.opt, new C(undefined, [3]).opt, c);`,
  },
  {
    id: "record-fields",
    src: `type T = [number, number];
const h: T = [5, 6];
const mk = (t: T | undefined, d: number[]): { p: number[]; n: number } => ({ p: t ?? d, n: 1 });
const o = mk(h, []); o.p[0] = 1; o.p.push(3);
console.log(h.length, h[0], o, mk(undefined, [9]));`,
  },
  {
    id: "a-union-carried-by-a-loop",
    src: `type T = [number, number];
let cur: T | undefined = undefined; const acc: number[] = [100]; const seen: T[] = [];
for (let i = 0; i < 6; i++) {
  const r: number[] = cur ?? acc; r[0] = r[0]! + 1;
  if (i % 3 === 2) cur = undefined; else { const n: T = [i, i]; seen.push(n); cur = n; }
}
console.log(acc, seen, cur);`,
  },
  {
    id: "a-loop-that-grows-it",
    src: `type T = [number, number];
let cur: T | undefined = undefined; const acc: number[] = [100]; const seen: T[] = [];
for (let i = 0; i < 6; i++) {
  const r: number[] = cur ?? acc; r.push(i);
  if (cur !== undefined) console.log("len", cur.length, cur[1]);
  if (i % 3 === 2) cur = undefined; else { const n: T = [i, i]; seen.push(n); cur = n; }
}
console.log(acc, seen.map((s) => s.length));`,
  },
  {
    id: "a-loop-until-null",
    src: `type T = [number, number];
const a: T = [1, 2]; const b: T = [3, 4];
let cur: T | null = a; let n = 0;
while (cur !== null) { const r: number[] | null = cur; r![1] = 90 + n; cur = n++ === 0 ? b : null; }
console.log(a, b, n);`,
  },
  {
    id: "a-length-changed-and-changed-back",
    src: `type T = [number, number];
const h: T = [1, 2];
const f = (t: T | undefined): number[] | undefined => t;
f(h)!.length = 0;
console.log(h.length, h[0]);
f(h)!.push(4, 5);
console.log(h, [...h]);`,
  },
  {
    id: "generic-functions",
    src: `type T = [number, number];
const or = <A>(x: A | undefined, d: A): A => x ?? d;
const h: T = [1, 2]; const d = [3];
const r: number[] = or<number[]>(h, d); r[0] = 11;
const r2 = or<number[]>(undefined, d); r2[0] = 12;
const r3 = or<T>(h, [0, 0]); r3[1] = 13;
console.log(h, d);`,
  },
  {
    id: "a-generic-over-the-element",
    src: `type T = [number, number];
const first = <E>(x: E[] | undefined, y: E[]): E[] => { const r = x ?? y; r.push(y[0]!); return r; };
const h: T = [1, 2];
first(h, [3]); console.log(h.length); first<number>(undefined, [4]); console.log(first(h, [3]).length, h.length);`,
  },
  {
    id: "beside-a-generic-function-in-an-any-slot",
    src: `type T = [number, number];
const h: T = [1, 2];
const f = (t: T | undefined): number[] | undefined => t; f(h)![0] = 5;
const o: { f: any } = { f: <A>(a: A[]): number => a.length };
console.log(o.f(h), o.f(f(h)), o.f([]), h);`,
  },
  {
    id: "awaited-lefts",
    src: `type T = [number, number];
const h: T = [1, 2]; const d = [9];
const get = async (b: boolean): Promise<T | undefined> => { await null; return b ? h : undefined; };
const run = async (): Promise<void> => {
  const r: number[] = (await get(true)) ?? d; await 0; r[0] = 5; r.push(6);
  const q: number[] = (await get(false)) ?? d; q[0] = 7;
  console.log(h.length, h[0], d);
};
run().then(() => console.log("done", h[1]));`,
  },
  {
    id: "a-promise-of-the-union",
    src: `type T = [number, number];
const h: T = [1, 2];
const get = async (b: boolean): Promise<number[] | undefined> => { await null; return b ? h : undefined; };
get(true).then((r) => { r![0] = 5; console.log(h); return get(false); }).then((r) => console.log(r));`,
  },
  {
    id: "generators",
    src: `type T = [number, number];
const h: T = [1, 2]; const d = [3];
function* g(t: T | undefined): Generator<number[]> { const r: number[] = t ?? d; yield r; r[0] = 9; yield r; }
for (const x of g(h)) console.log(x, h[0]);
for (const x of g(undefined)) console.log(x, d[0]);`,
  },
  {
    id: "a-module-tuple-read-too-early",
    src: `type T = [number, number];
const f = (b: boolean): number[] => { const r: number[] = (b ? undefined : h) ?? [1]; r[0] = 3; return r; };
console.log(f(true)); try { f(false); } catch (e) { console.log(String(e)); } const h: T = [1, 2]; f(false); console.log(h);`,
  },
  {
    id: "frozen-through-the-union",
    src: `type T = [number, number];
const h: T = [1, 2];
const f = (t: T | undefined): number[] | undefined => t;
Object.freeze(f(h));
console.log(Object.isFrozen(h)); try { h[0] = 3; } catch (e) { console.log((e as Error).name); }
try { f(h)!.push(1); } catch (e) { console.log((e as Error).name); } console.log(h);`,
  },
  {
    id: "the-default-runs-only-when-asked",
    src: `type T = [number, number];
const h: T = [1, 2];
const l = (b: boolean): T | undefined => { console.log("L"); return b ? h : undefined; };
const d = (): number[] => { console.log("R"); return [0]; };
const f = (b: boolean): number[] => { const r: number[] = l(b) ?? d(); r[0] = r[0]! + 1; return r; };
console.log(f(true), f(false), h);`,
  },
  {
    id: "a-default-that-throws",
    src: `type T = [number, number];
const h: T = [1, 2];
const d = (): number[] => { throw new Error("no default"); };
const f = (t: T | undefined): number[] => { const r: number[] = t ?? d(); r[0] = r[0]! + 1; return r; };
console.log(f(h), h); try { f(undefined); } catch (e) { console.log(String(e)); }`,
  },
  {
    id: "a-chain-of-defaults",
    src: `type T = [number, number];
const h: T = [1, 2]; const k: T = [3, 4]; const d = [5];
const f = (a: T | undefined, b: T | null, c: number[]): number[] => { const r: number[] = a ?? b ?? c; r[0] = 0; return r; };
f(undefined, k, d); f(undefined, null, d); f(h, null, d);
console.log(h, k, d);`,
  },
  {
    id: "an-optional-global",
    src: `type T = [number, number];
const h: T = [1, 2];
let st: number[] | undefined;
const set = (t: T | undefined): boolean => { const n: number[] | undefined = t; const ch = n !== st; st = n; return ch; };
console.log(set(h), set(h), set(undefined), set(undefined), set([1, 2]));`,
  },
  {
    id: "tuples-of-records",
    src: `type O = { v: number }; type T = [O, O];
const h: T = [{ v: 1 }, { v: 2 }];
const f = (t: T | null, d: O[]): O[] => { const r: O[] = t ?? d; r[0] = { v: 9 }; r.sort((a, b) => a.v - b.v); return r; };
console.log(f(h, []), h, f(null, [{ v: 3 }, { v: 1 }]));`,
  },
  {
    id: "assigned-by-nullish-assignment",
    src: `type T = [number, number];
const h: T = [1, 2]; let r: number[] | undefined; 
r ??= h; r[0] = 5; r ??= [3]; console.log(h, r);`,
  },
  {
    id: "a-field-of-a-discriminated-union",
    src: `type T = [number, number];
type M = { k: "a"; p: number[] | null } | { k: "b" };
const h: T = [1, 2]; const m: M = { k: "a", p: h };
const g = (m: M): void => { if (m.k === "a" && m.p) { m.p[0] = 3; m.p.push(4); } }; g(m); g({ k: "b" });
console.log(h.length, h[0], m);`,
  },
  {
    id: "a-function-converted-to-take-the-tuple",
    src: `type T = [number, number];
const g = (x: number[] | undefined): number[] => { if (x) x[0] = 50; return x ?? [1]; };
const f: (t: T | undefined) => number[] = g; const h: T = [1, 2];
console.log(f(h), h, f(undefined));`,
  },
  {
    id: "grown-far-and-cut-back",
    src: `type T = [number, number];
const h: T = [1, 2]; const f = (t: T | undefined): number[] | undefined => t; const a = f(h)!;
for (let i = 0; i < 40; i++) a.push(i);
console.log(h.length, h[1], a[41]); a.length = 2; console.log(h, JSON.stringify(h));`,
  },
  {
    id: "values-of-a-map",
    src: `type T = [number, number];
const m = new Map<string, T>([["a", [1, 2]]]); const d = [0];
const at = (k: string): number[] => { const r: number[] = m.get(k) ?? d; r[0] = 5; return r; };
at("a"); at("b"); console.log(m, d);`,
  },
  {
    id: "an-optional-chain",
    src: `type T = [number, number];
const o: { p?: { t: T } } = { p: { t: [1, 2] } }; const n: { p?: { t: T } } = {}; const d = [0];
const f = (x: { p?: { t: T } }): number[] => { const r: number[] = x.p?.t ?? d; r[0] = 5; return r; };
f(o); f(n); console.log(o, n, d);`,
  },
  {
    id: "an-optional-interface-field",
    src: `interface P { rot?: [number, number, number, number]; pos: [number, number, number] }
const def: number[] = [0, 0, 0, 1];
const apply = (p: P): number[] => { const r: number[] = p.rot ?? def; r[3] = 2; const s: number[] = p.pos; s[0] = 5; return r; };
const p: P = { rot: [1, 0, 0, 0], pos: [1, 1, 1] }; const q: P = { pos: [2, 2, 2] };
apply(p); apply(q); console.log(p, q, def);`,
  },
  {
    id: "beside-an-operand-without-effects",
    src: `import { Writable } from "node:stream";
type T = [number, number];
const h: T = [1, 2]; const d = [0];
const f = (t: T | undefined): number[] => { const r: number[] = t ?? d; r[0] = 5; return r; };
const a = f(h); a.push(3);
const w = new Writable({ write(c: any, e: any, cb: () => void) { cb(); } }); w.write("x", "utf8");
console.log(h.length);`,
  },
];

/** A tuple and its array, shared by a `??` that is refused with copies. */
const HEAD = `type P = [number, number]; type U = number[] | P | string;
const keep: P = [2, 1]; const none: number[] = [9]; const mk = (c: boolean): P | undefined => c ? keep : undefined;
const arr: number[] = mk(true) ?? none; arr[0] = 5;
`;

/** Beside what wasm-tuple-arms-refused.test.ts refuses, and what
 * wasm-union-shared-arms.test.ts compares: not by the arms of a union that
 * names both; a cast, but no default lost. */
const BESIDE: Row[] = [
  { id: "a-list-of-both-arms-not-compared", src: `${HEAD}const l: U[] = [keep, arr, "s"]; for (const x of l) console.log(typeof x === "string" ? x : x.length); console.log(JSON.stringify(l));` },
  { id: "both-arms-compared-with-a-text", src: `${HEAD}const f = (x: U): boolean => x === "all"; console.log(f("all"), f(keep), f(arr));` },
  { id: "both-arms-switched-on-texts", src: `${HEAD}const f = (x: U): string => { switch (x) { case "a": return "A"; case "b": return "B"; default: return "o"; } }; console.log(f("a"), f(keep), f(arr));` },
  { id: "both-arms-tested-for-undefined", src: `${HEAD}const f = (x: number[] | P | undefined): boolean => x === undefined; console.log(f(keep), f(arr), f(undefined));` },
  { id: "a-set-that-names-only-the-array", src: `${HEAD}const s = new Set<number[] | string>(); s.add(keep); s.add(arr); console.log(s.size, s.has(keep)); const l: (number[] | string)[] = [keep]; console.log(l.includes(arr), l.indexOf(arr));` },
  { id: "a-set-that-names-only-the-tuple", src: `${HEAD}const s = new Set<P | string>(); s.add(keep); console.log(s.size, s.has(keep), s.has("x"));` },
  { id: "a-set-of-an-inferred-element", src: `${HEAD}const t: P = [1, 2]; const a: number[] = t; console.log(new Set([t, a]).size);` },
  { id: "a-set-of-unknown", src: `${HEAD}const s = new Set<unknown>(); s.add(keep); console.log(s.has(arr)); s.add(arr); console.log(s.size);` },
  { id: "compared-as-unknown", src: `${HEAD}const f = (x: unknown, y: unknown): boolean => x === y; console.log(f(keep, arr));` },
  { id: "searched-for-as-unknown", src: `${HEAD}const l: unknown[] = [keep]; console.log(l.includes(arr), l.indexOf(arr), l.lastIndexOf(arr));` },
  { id: "a-set-of-two-tuple-types", src: `${HEAD}type Q = [number, number, number]; const q: Q = [1, 2, 3]; const s = new Set<P | Q>(); s.add(keep); s.add(q); console.log(s.size, s.has(keep), s.has(q));` },
  { id: "deep-equal-as-unknown", src: `${HEAD}import * as assert from "node:assert"; const f = (x: unknown, y: unknown): string => { try { assert.deepStrictEqual(x, y); return "same"; } catch { return "differ"; } }; console.log(f(keep, arr), f(keep, [5, 1]), f(keep, [5, 2]));` },
  { id: "deep-equal-as-arrays", src: `${HEAD}import * as assert from "node:assert"; const f = (x: number[], y: number[]): string => { try { assert.deepStrictEqual(x, y); return "same"; } catch { return "differ"; } }; console.log(f(keep, arr), f(keep, [5, 1]), f(keep, [5, 2]));` },
  { id: "deep-equal-with-only-the-array-named", src: `${HEAD}import * as assert from "node:assert"; const f = (x: number[] | string, y: number[] | string): string => { try { assert.deepStrictEqual(x, y); return "same"; } catch { return "differ"; } }; console.log(f(keep, arr), f(keep, [5, 1]), f(keep, "x"));` },
  { id: "deep-equal-with-only-the-tuple-named", src: `${HEAD}import * as assert from "node:assert"; const f = (x: P | string, y: P | string): string => { try { assert.deepStrictEqual(x, y); return "same"; } catch { return "differ"; } }; console.log(f(keep, [5, 1]), f(keep, "x"));` },
  { id: "a-cast-value-kept-in-a-variable", src: `${HEAD}let t: P | undefined; const clear = (): void => { t = undefined; }; t = [1, 2]; clear(); const u = t as P | undefined; const z: number[] = u ?? none; console.log(z === none);` },
  { id: "a-cast-value-tested", src: `${HEAD}let t: P | undefined; const clear = (): void => { t = undefined; }; t = [1, 2]; clear(); const z: number[] = (t as P | undefined) ? t : none; console.log(z === none);` },
  { id: "a-cast-value-with-a-tuple-default", src: `${HEAD}let t: P | undefined; const clear = (): void => { t = undefined; }; t = [1, 2]; clear(); const z: P = (t as P | undefined) ?? keep; console.log(z === keep);` },
];

describe.each(["wasm", "wasm-native"] as const)("tuples in a union's array arm (%s)", (backend) => {
  for (const row of [...SHARED, ...BESIDE]) test(row.id, { timeout: 120_000 }, () => check(row, backend));
});
