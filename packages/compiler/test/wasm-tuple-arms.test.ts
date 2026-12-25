/* A tuple that enters an array type inside a union, or through a `??` or a
 * conditional that converts one side, is that array (SEMANTICS.md S164;
 * frontend/lowering/tuple-arms.ts), in a program that is refused with a copy
 * there. Rows without `refuses` or `fence` equal Node on both WasmGC
 * lanes. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { check, type Row } from "./two-lane-rows.js";

/** What a program refused with copies says: also where the lowering that
 * shares its tuples is refused in turn. */
const NULLISH = /'\?\?' where the default changes the result type \(left is '\[number, number\] \| undefined'/;

const SHARED: Row[] = [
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
  {
    id: "conditional-with-array-literals",
    src: `type T = [number, number];
const h: T = [1, 2]; const u: T | undefined = [h, undefined][0]; const d = [6];
const z: number[] | undefined = u; z![1] = 40;
const f = (k: number): number[] => { const r: number[] = k === 0 ? h : k === 1 ? [] : k === 2 ? d : [k, k]; r[0] = -k; return r; };
console.log(f(0), f(1), f(2), f(3), h, d);`,
  },
  {
    id: "default-of-an-empty-literal",
    src: `type T = [number, number];
const h: T = [1, 2]; const u: T | undefined = [h, undefined][0];
const f = (t: T | undefined): number[] => { const r: number[] = (t ?? ([])); r[0] = 5; return r; };
const g = (t: T | undefined): number => { let r: number[] = []; r = t ?? []; return r.length; };
const z: number[] | undefined = u; z![1] = 40;
console.log(f(h), f(undefined), g(h), g(undefined), h);`,
  },
  {
    id: "conditional-on-array-isarray",
    src: `type T = [number, number];
const h: T = [1, 2]; const u: T | number | undefined = [h, 5, undefined][0];
const f = (x: T | number | undefined): number[] => { const r: number[] = Array.isArray(x) ? x : typeof x === "number" ? [x] : []; r[0] = 9; return r; };
const z = (t: T | undefined): number[] | undefined => t; z(h)![1] = 7;
console.log(f(u), f(5), f(undefined), h);`,
  },
  {
    id: "conditional-on-not-array-isarray",
    src: `type T = [number, number];
const h: T = [1, 2];
const f = (x: T | number | undefined): number[] => { const r: number[] = !Array.isArray(x) ? [] : x; r[0] = 9; return r; };
const z = (t: T | undefined): number[] | undefined => t; z(h)![1] = 7;
console.log(f(h), f(5), f(undefined), h);`,
  },
  {
    id: "conditional-with-an-any-arm",
    src: `type T = [number, number];
const h: T = [1, 2]; const a: any = h; const v: any = [8, 8];
const f = (b: boolean): number[] => { const r: number[] = b ? h : v; r[0] = 9; return r; };
const z = (t: T | undefined): number[] | undefined => t; z(h)![1] = 7;
console.log(f(true), f(false), h, a, v);`,
  },
  {
    id: "stored-in-fields-and-returned",
    src: `type T = [number, number];
const h: T = [1, 2]; const z = (t: T | undefined): number[] | undefined => t; z(h)![1] = 7;
class C { r: number[] = []; n = 0; get me(): C { this.n++; return this; } set(b: boolean): void { this.me.r = b ? h : []; } }
const c = new C(); c.set(true); c.r[0] = 5; console.log(c.r, h, c.n); c.set(false); c.r.push(1); console.log(c.r, h, c.n);
const f = (b: boolean): number[] => b ? h : [];
const g = (t?: T): number[] => { return t ?? []; };
f(true)[0] = 3; g(h)[1] = 4; console.log(h, f(false), g(), f(true) === g(h));
let r: number[] = [0]; const q = (r = f(true).length > 1 ? h : []); r[0] = 8; console.log(q, h, q === r);`,
  },
  {
    id: "conditional-runs-its-test-once",
    src: `type T = [number, number];
const h: T = [1, 2]; let n = 0;
const c = (b: boolean): boolean => { n++; console.log("c", n); return b; };
const f = (b: boolean): number[] => { const r: number[] = c(b) ? h : []; r[0] = n; return r; };
const z = (t: T | undefined): number[] | undefined => t; z(h)![1] = 7;
console.log(f(true), f(false), h, n);`,
  },
  {
    id: "conditionals-as-arguments",
    src: `type T = [number, number];
const h: T = [1, 2]; const zero = (r: number[]): number => { r[0] = 0; return r.length; };
const z = (t: T | undefined): number[] | undefined => t; z(h)![1] = 7;
const f = (b: boolean, t: T | undefined): void => console.log(zero(b ? h : []), zero(t ?? []), zero(t ?? [1]));
f(true, h); f(false, undefined); console.log(h);`,
  },
  {
    id: "nullish-assignment-of-the-union",
    src: `type T = [number, number];
const h: T = [1, 2]; const o: { a?: number[] } = {}; const u: T | undefined = [h, undefined][0];
o.a ??= u; o.a![0] = 5; o.a ??= [1]; console.log(h, o);`,
  },
  {
    id: "a-parameter-default",
    src: `type T = [number, number];
const h: T = [1, 2]; const f = (x: number[] | undefined = h): number[] => { x[0] = 7; return x; };
const u: T | undefined = [h, undefined][0]; f(u); console.log(h, f(), f([1]));`,
  },
];

/** Shared, and then the length its type states is not the one it has. */
const STOPS: Row[] = [
  {
    id: "printed-after-it-grew",
    src: `type T = [number, number];
const h: T = [1, 2];
const f = (t: T | undefined, d: number[]): number[] => { const r: number[] = t ?? d; r.push(1); return r; };
f(h, []); console.log(h.length, h[1]);
try { console.log(h); } catch (e) { console.log("caught"); }`,
    fence: { text: /whole tuple of 2 elements whose length an array alias changed .*S164/, stdout: "3 2\n" },
  },
  {
    id: "destructured-after-it-shrank",
    src: `type T = [number, number];
const h: T = [1, 2]; const z: T = [7, 8];
const f = (t: T | undefined): number[] | undefined => t;
const u: T | undefined = [h, undefined][0];
f(u)!.pop();
console.log(u!.length, u![0], u![1]);
if (u) { const [p, q] = u; console.log(p, q); }`,
    fence: { text: /whole tuple of 2 elements whose length an array alias changed .*S164/, stdout: "1 1 undefined\n" },
  },
  {
    id: "cloned-after-it-grew",
    src: `type T = [number, number];
const h: T = [1, 2]; const f = (t: T | undefined): number[] | undefined => t; f(h)!.push(4);
console.log(structuredClone(h).length);`,
    fence: { text: /whole tuple of 2 elements whose length an array alias changed .*S164/, stdout: "" },
  },
  {
    id: "told-apart-by-a-length-it-lost",
    src: `type A = [number, number]; type B = [number, number, number];
const a: A = [1, 2]; const b: B = [1, 2, 3];
const f = (u: A | B | undefined): number[] | undefined => u;
f(a)!.push(3); f(b)!.pop();
const show = (u: A | B): void => { if (u.length === 3) console.log("3", u[2]); else console.log("2", u[1]); };
show(b); show(a);`,
    fence: { text: /a value narrowed to one member of a union holds another member/, stdout: "" },
  },
];

/** Refused with the tuples shared too: with the first lowering's text. */
const REFUSED: Row[] = [
  {
    id: "beside-an-operand-that-is-left-out",
    src: `import { execSync } from "node:child_process";
type T = [number, number];
const h: T = [1, 2]; const d = [0];
const f = (t: T | undefined): number => { const r: number[] = t ?? d; return r.length; };
const say = (): number => { console.log("said"); return 2; };
execSync("true", { windowsHide: say() > 1 });
console.log(f(h), f(undefined));`,
    nodeTypes: true,
    refuses: /SC1090/,
    refusesWith: NULLISH,
  },
  {
    id: "a-lost-operand-may-change-the-length",
    src: `import { execSync } from "node:child_process";
type T = [number, number];
const h: T = [1, 2]; const d = [0];
const f = (t: T | undefined): number[] => { const r: number[] = t ?? d; r[0] = 5; return r; };
const a = f(h);
const push = (): number => { a.push(3); return 2; };
execSync("true", { windowsHide: push() > 1 });
console.log(h.length);`,
    nodeTypes: true,
    refuses: /SC1090/,
    refusesWith: NULLISH,
  },
  {
    id: "elements-stored-otherwise",
    src: `type T = [number, number];
const h: T = [1, 2]; const d: (number | string)[] = ["x"];
const f = (t: T | undefined): (number | string)[] => { const r: (number | string)[] = t ?? d; r[0] = "w"; return r; };
console.log(f(h), h);`,
    refuses: /SC1090/,
    refusesText: /'\?\?' where the default changes the result type/,
  },
  {
    id: "another-copy-that-is-seen",
    src: `type T = [number, number];
const h: T = [1, 2]; const o: { t: T } = { t: h }; const e = [4];
const g = (t: T | undefined): number[] => { const r: number[] = t ?? e; r[1] = 44; return r; }; g(h);
const w: { t: number[] } = o; w.t[0] = 7;
console.log(h, o.t);`,
    refuses: /SC1090 SC1090/,
    refusesText: /'\{ t: \[number, number\] \}' value where '\{ t: number\[\] \}' is expected/,
  },
  {
    id: "a-list-of-unions-is-rebuilt",
    src: `type T = [number, number];
const h: T = [1, 2]; const l: (T | undefined)[] = [h, undefined]; const e = [4];
const g = (t: T | undefined): number[] => { const r: number[] = t ?? e; r[1] = 44; return r; }; g(h);
const w: (number[] | undefined)[] = l; w[0]![0] = 7;
console.log(h, l);`,
    refuses: /SC1090/,
    refusesText: NULLISH,
  },
  {
    id: "a-copy-of-a-copy-compared",
    src: `const keep: [number, number] = [2, 1]; const d: number[] = [3];
const t: [number, number] | undefined = [keep, undefined][0];
const l: unknown[] = [keep];
const r: number[] = t ?? d;
const w: readonly (number | string)[] = r;
const z: readonly (number | string | boolean)[] = w;
console.log(l[0] === z);`,
    refuses: /SC1090/,
    refusesWith: NULLISH,
  },
  {
    id: "a-copy-of-a-copy-as-a-key",
    src: `const keep: [number, number] = [2, 1]; const d: number[] = [3];
const t: [number, number] | undefined = [keep, undefined][0];
const l = new Set<unknown>([keep]);
const r: number[] = t ?? d;
const w: readonly (number | string)[] = r;
const z: readonly (number | string | boolean)[] = w;
console.log(l.has(z));`,
    refuses: /SC1090/,
    refusesWith: NULLISH,
  },
  {
    // There a refusal is a stop at run time, so nothing is lowered again.
    id: "a-program-with-javascript-in-it",
    src: `import { one } from "./one.js";
type T = [number, number];
const h: T = [1, 2]; const d = [one];
const f = (t: T | undefined): number[] | undefined => t;
f(h)![0] = 5; console.log(h, d);`,
    files: { "one.js": "export const one = 1;\n", "package.json": '{"type":"module"}' },
    tsconfig: '{"compilerOptions":{"strict":true,"allowJs":true,"checkJs":false}}',
    refuses: /SC1090/,
    refusesText: /'\[number, number\]' value where 'number\[\]' is expected: the slot would hold a COPY/,
  },
];

/** A program that builds with its copies keeps them (GH #658). */
const KEPT: Row[] = [
  {
    id: "a-program-that-builds-keeps-its-stop",
    src: `const mk = (b: boolean): [number, number] | undefined => b ? [1, 2] : undefined;
const f = (b: boolean): number[] => mk(b) ?? [];
console.log(f(false)); console.log(f(true));`,
    fence: { text: /not representable in the target union/, stdout: "[]\n" },
  },
];

describe.each(["wasm", "wasm-native"] as const)("tuples in a union's array arm (%s)", (backend) => {
  for (const row of [...SHARED, ...STOPS, ...REFUSED, ...KEPT]) test(row.id, { timeout: 120_000 }, () => check(row, backend));
});

const scratch = mkdtempSync(join(tmpdir(), "tsinter-tuple-arms-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

async function library(name: string, src: string) {
  const entry = join(scratch, `${name}.ts`);
  writeFileSync(entry, src);
  return compile(entry, { backend: "wasm", outPath: join(scratch, `${name}.wasm`), outDir: scratch, library: {} });
}

const QUAT = `type Q = [number, number, number, number];
const makeQuat = (x: number): Q => [x, 2, 3, 4];
const other: number[] = [9, 8, 7, 6];
`;

test("a library build shares them too", async () => {
  const src = `${QUAT}export function spawn(c: boolean, x: number): number {
  const rot = c ? undefined : makeQuat(x);
  const r: number[] = rot ?? other;
  r[0] = r[0]! + 10;
  return rot === undefined ? other[0]! : rot[0];
}
`;
  const res = await library("shares", src);
  if (!res.ok) throw new Error(res.diagnostics.map((d) => `${d.code} ${d.message}`).join("\n"));
  const { instance } = (await WebAssembly.instantiate(await readFile(res.binaryPath!), {})) as unknown as { instance: WebAssembly.Instance };
  const { _initialize, spawn } = instance.exports as Record<string, (...a: number[]) => number>;
  _initialize!();
  expect([spawn!(0, 1), spawn!(1, 1), spawn!(1, 1)]).toEqual([11, 19, 29]);
});

test("a library that is refused either way says what it said", async () => {
  const src = `${QUAT}export function spawn(c: boolean, xs: number[][]): number {
  const rot = c ? undefined : makeQuat(1);
  const r: number[] = rot ?? other;
  r[0] = xs.length;
  return rot === undefined ? other[0]! : rot[0];
}
`;
  const res = await library("refused", src);
  expect(res.ok ? [] : res.diagnostics.map((d) => `${d.code} ${d.message}`)).toEqual([expect.stringMatching(/^SC1090 '\?\?' where the default changes the result type/)]);
});
