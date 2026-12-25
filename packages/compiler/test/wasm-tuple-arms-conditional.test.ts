/* A conditional with a tuple beside an array, stored where an array is
 * declared (SEMANTICS.md S164; frontend/lowering/tuple-arms.ts), and the stops
 * of programs that share a tuple through a union, a `??` or a conditional.
 * Rows without `fence` equal Node on both WasmGC lanes. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const SHARED: Row[] = [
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

describe.each(["wasm", "wasm-native"] as const)("tuples in a conditional, and stops (%s)", (backend) => {
  for (const row of [...SHARED, ...STOPS, ...KEPT]) test(row.id, { timeout: 120_000 }, () => check(row, backend));
});
