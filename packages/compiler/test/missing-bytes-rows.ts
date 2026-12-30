/* GH #1199: a typed array, Buffer, DataView, ArrayBuffer, URL or
 * URLSearchParams that may be missing (SEMANTICS.md S119): the loops made twice
 * so that one copy needs no test, and one program for each group of methods,
 * the value missing and present. */
import type { Row } from "./two-lane-rows.js";

/** `t` prints what a case gives or throws, `L` when an argument runs. */
const START = `export {};
const L = <T>(s: string, v: T): T => { console.log("  ran", s); return v; };
const t = (n: string, f: () => unknown): void => { try { const v = f(); console.log(n, v === undefined ? "undef" : v); } catch (e) { console.log(n, (e as Error).name, (e as NodeJS.ErrnoException).code ?? "-", (e as Error).message); } };
const bn: Buffer[] = [], un: Uint8Array[] = [], sn: string[] = [];
class C { b!: Buffer; u!: URL; p!: URLSearchParams; a!: ArrayBuffer; v!: DataView } const c = new C();
let A0: ArrayBuffer; const readA = (): ArrayBuffer => A0; if (process.argv.length > 9) A0 = new ArrayBuffer(1);
const ok = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9]), u8 = new Uint8Array([3, 1, 2]), okU = new URL("https://a.b:81/p?x=1&y=2#h"), okA = new ArrayBuffer(8);
`;
const row = (id: string, cases: readonly string[]): Row =>
  ({ id, nodeTypes: true, src: START + cases.map((c, i) => `t("${i}", () => ${c});`).join("\n") });

/** Loops over one that is held, or read again in each round. */
export const LOOPS: readonly Row[] = [
  {
    id: "def-basic: a field: never set, set, and set to a missing value",
    src: `export {};
const L = (s: string): number => { console.log(s); return 3; };
const t = (n: string, f: () => unknown): void => { try { console.log(n, f()); } catch (e) { console.log(n, (e as Error).name, (e as Error).message); } };
const mk = (n: number, v: number): Uint8Array => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = v + i; return b; };
const none: Uint8Array[] = [];
class H { b!: Uint8Array; k = 0; set(v: Uint8Array): void { this.b = v; } sum(n: number): number { let t = 0; for (let i = 0; i < n; i++) t += this.b[i]!; return t; } fill(n: number, v: number): void { for (let i = 0; i < n; i++) this.b[i] = v + i; } all(): number { let t = 0; for (let i = 0; i < this.b.length; i++) t += this.b[i]!; return t; }
}
const h = new H(); t('a', () => h.sum(0)); t('b', () => h.sum(2)); t('c', () => h.fill(0, 1)); t('d', () => h.fill(2, 1)); t('e', () => h.all()); h.set(mk(4, 1)); t('f', () => h.sum(4)); t('g', () => h.fill(4, 7)); t('h', () => h.all()); h.set(none[0]!); t('i', () => h.all()); t('j', () => h.sum(1));`,
  },
  {
    id: "held-nest: one loop in another",
    src: `export {};
const L = (s: string): number => { console.log(s); return 3; };
const t = (n: string, f: () => unknown): void => { try { console.log(n, f()); } catch (e) { console.log(n, (e as Error).name, (e as Error).message); } };
const mk = (n: number, v: number): Uint8Array => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = v + i; return b; };
const none: Uint8Array[] = [];
const rows: Uint8Array[] = [mk(3, 1), mk(3, 10), mk(3, 20)];
function f(r: Uint8Array[], n: number): number { let t = 0; for (let y = 0; y < n; y++) { for (let x = 0; x < 3; x++) { t += r[y]![x]!; r[y]![x] = t; for (let z = 0; z < 2; z++) t += r[y]![z]! + r[0]![z]!; } } return t; }
t('a', () => f(rows, 3)); t('b', () => f(rows, 4)); t('c', () => f([], 1)); t('d', () => f([], 0)); rows[1] = none[0]!; t('e', () => f(rows, 3)); const rr: Uint8Array[][] = []; t('f', () => f(rr[0]!, 2)); t('g', () => f(rr[0]!, 0)); t('h', () => rows[0]!.join());`,
  },
  {
    id: "held-closure: closures made in the loop",
    src: `export {};
const L = (s: string): number => { console.log(s); return 3; };
const t = (n: string, f: () => unknown): void => { try { console.log(n, f()); } catch (e) { console.log(n, (e as Error).name, (e as Error).message); } };
const mk = (n: number, v: number): Uint8Array => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = v + i; return b; };
const none: Uint8Array[] = [];
function f(rows: Uint8Array[]): (() => number)[] { const out: (() => number)[] = []; for (let y = 0; y < 2; y++) { let t = 0; for (let x = 0; x < 2; x++) t += rows[y]![x]!; out.push(() => { let s = t; for (let x = 0; x < 2; x++) s += rows[y]![x]!; return s; }); } return out; }
const r = [mk(2, 1), mk(2, 5)]; const g = f(r); t('a', () => g[0]!()); r[1] = mk(2, 50); t('b', () => g[1]!()); r[1] = none[0]!; t('c', () => g[1]!()); t('d', () => f(r).length);`,
  },
  {
    id: "try-inside: try and catch in the loop",
    src: `export {};
const l: Uint8Array[] = []; const L = (s: string): number => { console.log(s); return 3; };
const t = (n: string, f: () => unknown): void => { try { console.log(n, f()); } catch (e) { console.log(n, (e as Error).name, (e as Error).message); } };
function f(b: Uint8Array): number { let c = 0; for (let i = 0; i < 3; i++) { try { c += b[i]!; } catch (e) { L((e as Error).message); c += 100; } finally { c++; } } return c; }
t('a', () => f(l[0]!)); t('b', () => f(new Uint8Array(3)));`,
  },
  {
    id: "break-continue: break and continue",
    src: `export {};
const l: Uint8Array[] = []; const L = (s: string): number => { console.log(s); return 3; };
const t = (n: string, f: () => unknown): void => { try { console.log(n, f()); } catch (e) { console.log(n, (e as Error).name, (e as Error).message); } };
function f(b: Uint8Array): number { let c = 0; outer: for (let j = 0; j < 3; j++) { for (let i = 0; i < 4; i++) { if (i === 1) continue; if (i === 3) continue outer; if (j === 2) break outer; if (j === 1) c += b[i]!; c++; } } return c; }
t('a', () => f(l[0]!)); t('b', () => f(new Uint8Array([3, 3, 3, 3])));`,
  },
  {
    id: "clear-call: the loop calls what clears the field",
    src: `export {};
const l: Uint8Array[] = []; const L = (s: string): number => { console.log(s); return 3; };
const t = (n: string, f: () => unknown): void => { try { console.log(n, f()); } catch (e) { console.log(n, (e as Error).name, (e as Error).message); } };
const mk = (n: number, v: number): Uint8Array => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = v + i; return b; };
class H { b!: Uint8Array; clr(i: number): void { if (i === 1) this.b = l[0]!; } run(n: number): number { let q = 0; for (let i = 0; i < n; i++) { q += this.b[i]!; console.log(q); this.clr(i); } return q; } }
const h = new H(); h.b = mk(5, 1); t('b', () => h.run(4)); t('c', () => h.run(0));`,
  },
  {
    id: "rows-change: a list whose rows change",
    src: `export {};
const l: Uint8Array[] = []; const L = (s: string): number => { console.log(s); return 3; };
const t = (n: string, f: () => unknown): void => { try { console.log(n, f()); } catch (e) { console.log(n, (e as Error).name, (e as Error).message); } };
const mk = (n: number, v: number): Uint8Array => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = v + i; return b; };
const rows = [mk(3, 1), mk(3, 2)]; const f = (n: number, how: (x: number) => void): number => { let q = 0; for (let x = 0; x < n; x++) { q += rows[1]![x]!; console.log(q); how(x); } return q; }; t('a', () => f(3, () => {})); t('b', () => f(3, (x) => { if (x === 1) rows.pop(); })); rows.push(mk(3, 4));
t('c', () => { let q = 0; for (let x = 0; x < 3; x++) { q += rows[1]![x]!; if (x === 0) rows.length = 1; } return q; }); rows.push(mk(3, 4)); t('d', () => { let q = 0; for (let x = 0; x < 3; x++) { q += rows[1]![x]!; if (x === 0) rows[1] = l[0]!; } return q; }); rows[1] = mk(3, 4); t('e', () => { let q = 0; let y = 0; for (let x = 0; x < 3; x++) { q += rows[y]![x]!; y++; } return q; });`,
  },
  {
    id: "before-loop: what Node does before the loop first reads the value",
    src: `export {};
const none: Uint8Array[] = []; const A = new Uint8Array([1, 2, 3]);
const t = (n: string, f: () => unknown): void => { try { console.log(n, f()); } catch (e) { console.log(n, (e as Error).name, (e as Error).message); } };
const early = (b: Uint8Array): number => { const g = (): number => { let s = 0; for (let i = k; i < b.length; i++) s++; return s; }; if (b !== A) return g(); const k = Number("1"); return g(); };
t('a', () => early(A)); t('b', () => early(none[0]!));
const start = (b: Uint8Array): string => { let i = 7; try { for (i = 0; i < b.length; i++) if (b[i] === 2) break; } catch { return "caught at " + i; } return "at " + i; };
t('c', () => start(A)); t('d', () => start(none[0]!));`,
  },
  {
    id: "goes-on: a use that takes a missing value says nothing about the next",
    src: `export {};
const none: Uint8Array[] = []; const t = (n: string, f: () => unknown): void => { try { console.log(n, f()); } catch (e) { console.log(n, (e as Error).name, (e as Error).message); } };
const read = (u: Uint8Array): number => { console.log(new Uint8Array(u).length); return u.length; };
const loop = (u: Uint8Array): number => { console.log(new Uint8Array(u).length); let s = 0; for (let i = 0; i < 2; i++) s += u[i]!; return s; };
for (const u of [new Uint8Array([4, 5]), none[0]!]) { t('a', () => read(u)); t('b', () => loop(u)); }`,
  },
];

export const METHODS: readonly Row[] = [
  row("buffer-reads: a Buffer that is read", [
    `bn[0]!.toString("hex", L("a", 1))`,
    `c.b.readUInt8(L("a", 0))`,
    `bn[0]!.indexOf(L("a", 2))`,
    `bn[0]!.equals(L("a", ok))`,
    `bn[0]!.slice(L("a", 1))`,
    `ok.toString("hex", 7)`,
    `ok.readInt16LE(L("a", 1))`,
  ]),
  row("buffer-writes: a Buffer that is written", [
    `bn[0]!.writeInt32BE(L("a", 1), L("b", 0))`,
    `bn[0]!.write(L("a", "hey"))`,
    `c.b.fill(L("a", 1))`,
    `bn[0]!.copy(L("a", ok))`,
    `Buffer.alloc(4).writeInt32BE(L("a", 7), L("b", 0))`,
  ]),
  row("buffer-arguments: a Buffer as an argument", [
    `ok.equals(L("a", bn[0]!))`,
    `ok.compare(bn[0]!, L("b", 1))`,
    `ok.copy(bn[0]!, L("b", 1))`,
    `ok.indexOf(bn[0]!)`,
    `Buffer.compare(ok, bn[0]!)`,
    `Buffer.concat([ok, bn[0]!])`,
    `Buffer.concat([ok, u8]).length`,
    `Buffer.from(un[0]!)`,
    `ok.write(sn[0]!)`,
    `ok.write(sn[0]!, L("b", 99))`,
  ]),
  row("typed-array: a typed array", [
    `un[0]!.subarray(L("a", 1))`,
    `un[0]!.set(L("a", u8), L("b", 1))`,
    `u8.set(un[0]!, L("b", 0))`,
    `u8.set(un[0]!, L("b", -1))`,
    `un[0]!.slice(L("a", 1))`,
    `un[0]!.join(L("a", "-"))`,
    `u8.join("-")`,
    `Uint8Array.from(un[0]!)`,
    `new Uint8Array(un[0]!).length`,
    `((): unknown => { let s = 0; for (const x of un[0]!) s += x; return s; })()`,
  ]),
  row("views: a DataView and an ArrayBuffer", [
    `c.v.getInt16(L("a", 0), true)`,
    `c.v.setFloat64(L("a", 0), L("b", 1))`,
    `readA().byteLength`,
    `c.a.slice(L("a", 1))`,
    `new DataView(readA(), L("b", 1))`,
    `new DataView(okA, L("b", 1)).byteLength`,
    `new Uint8Array(readA()).length`,
  ]),
  row("url: a URL", [
    `c.u.href`,
    `c.u.searchParams`,
    `c.u.toString()`,
    `c.u.host`,
    `new URL(L("a", "x"), okU).href`,
    `new URL(L("a", "x"), c.u)`,
    `new URL("https://q.r/", c.u).href`,
  ]),
  row("search-params: a URLSearchParams", [
    `c.p.get(L("a", "x"))`,
    `c.p.append(L("a", "x"), L("b", "y"))`,
    `c.p.size`,
    `c.p.has("x")`,
    `((): unknown => { let s = ""; for (const [k, v] of c.p) s += k + v; return s; })()`,
    `okU.searchParams.get("y")`,
  ]),
];
