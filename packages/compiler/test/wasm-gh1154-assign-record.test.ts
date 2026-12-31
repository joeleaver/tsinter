/* GH #1154: `Object.assign(record, ...sources)` with an object literal, a
 * source that may be missing, one whose fields enter by a wrap, and several
 * sources (frontend/lowering/calls/object-static-assign-lift.ts). Each row
 * equals Node on both lanes, or stays refused. That a program which builds
 * without the form keeps its bytes: wasm-lowering-rounds.test.ts. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const W = `interface W { w: number; s?: string }
const show = (n: string, r: object): void => { console.log(n, JSON.stringify(r), r, Object.keys(r).join()); };
`;
const row = (id: string, src: string): Row => ({ id, src: `${W}${src}\nexport {};` });

const BUILT: Row[] = [
  row("literal-places a statement writes in place, whatever holds the target", `
const t: W = { w: 1 }; const u = t;
Object.assign(t, { s: "x", w: 2 }); show("local", u);
const up = (r: W, n: number): void => { Object.assign(r, { w: n, s: \`n\${n}\` }); };
up(t, 4); show("parameter", u);
const o: { r: W; k: number } = { r: { w: 1 }, k: 2 }; const v = o.r;
Object.assign(o.r, { s: "f" }); show("field", v); console.log(o, o.r === v);
let m: W = { w: 1 }; const read = (): W => m; const set = (): void => { Object.assign(m, { w: 7 }); };
const x = read(); set(); show("module variable", x); console.log(read() === x);
const all = new Map<string, W>([["a", { w: 1 }]]); const y = all.get("a");
const patch = (k: string, w: number): boolean => { const r = all.get(k); if (!r) return false; Object.assign(r, { w }); return true; };
console.log(patch("a", 5), patch("b", 1), y, all);`),
  row("literal-result the call's value is the target", `
const t: W = { w: 1 };
const f = (r: W): W => { return Object.assign(r, { s: "x" }); };
console.log(f(t) === t, Object.assign(t, { s: "abc" }).s.length);
const r: W = Object.assign(t, { w: 5 }); t.w = 9; console.log(r === t); show("r", r);
Object.assign(Object.assign(t, { w: 6 }), { s: "n" }); show("nested", t);`),
  row("literal-keys an undefined is written, and new keys come last", `
type K = { a?: number; b: number; c?: number };
const t: K = { b: 1 }; Object.assign(t, { c: 3, a: 1, b: 2 }); show("t", t);
const u: K = { c: 0, b: 1 }; Object.assign(u, { a: 1, c: undefined }); show("u", u); console.log("c" in u, u);
const e: { v: string | null; w: number } = { v: "a", w: 1 }; Object.assign(e, { v: null }); show("e", e);`),
  row("literal-values a value is built at the type of its field", `
type P = { p: [number, number]; l: number[]; m: string | null; a: { b: { w?: number }; c?: string } | null };
const t: P = { p: [1, 1], l: [1], m: "a", a: null }; const u = t;
Object.assign(t, { p: [2, 3], l: [], m: null, a: { b: {} } }); u.l.push(4); console.log(t);
Object.assign(t, { a: { b: { w: 2 }, c: "c" }, m: "z" }); console.log(u);
const l = [7]; Object.assign(t, { l, m: null }); l.push(8); console.log(u, u.l === l);`),
  row("helper-names copies into index signatures and into records in one program", `
const m: Record<string, number> = { q: 1 }; const a = { x: 1 }, b = { x: 2, y: 3 }, c = { y: 4, x: 5, z: 6 };
Object.assign(m, a); Object.assign(m, b); Object.assign(m, c); console.log(m);
const t: { x: number; y?: number; z?: number } = { x: 0 };
Object.assign(t, a); Object.assign(t, b); Object.assign(t, c); console.log(t);
Object.assign(t, { z: 7 }); Object.assign(t, { x: 8, y: 9 }); Object.assign(t, { y: 1, z: 2 }); console.log(t, m);`),
  row("literal-order every value is evaluated before the first write", `
const t: { a: number; b: number } = { a: 1, b: 2 }; Object.assign(t, { a: t.b, b: t.a }); console.log(t);
const l: string[] = []; const n = (k: string, v: number): number => { l.push(k); return v; };
const tt: W = { w: 0 }; const target = (): W => { l.push("target"); return tt; };
Object.assign(target(), { w: n("one", 1) }, { w: tt.w + n("two", 2) }); console.log(l.join()); show("tt", tt);
const bad = (): string => { throw new Error("b"); };
try { Object.assign(tt, { w: 8, s: bad() }); } catch (e) { console.log((e as Error).message); } show("tt", tt);`),
  row("record-missing an undefined or null source copies nothing", `
const abs: W = { w: 2 }; const und: W = { w: 4, s: undefined }; const swp: W = { s: "q", w: 5 };
const f = (o?: W | null): void => { const t: W = { w: 0, s: "d" }; Object.assign(t, o); show("t", t); };
f(abs); f(und); f(swp); f(null); f();
const g = (a: W | undefined, b: W | undefined): void => { const t: W = { w: 0 }; Object.assign(t, a, b); show("two", t); };
g(undefined, swp); g(swp, undefined); g(undefined, undefined); g(swp, und);`),
  row("record-parsed a key missing from a parsed value writes nothing", `
type Q = { n: number; a: number; b: string }; const q: Q = JSON.parse('{"n":1,"b":"p"}');
const t: { n?: number; a?: number; b?: string } = { a: 7 }; Object.assign(t, q); show("wrap", t);
const m = (): Q | undefined => q; const u: Q = { n: 0, a: 7, b: "" }; Object.assign(u, m()); show("maybe", u);
Object.assign(u, q, { b: "z" }); show("two", u);`),
  row("record-order new keys come in the source's own order, not its type's", `
type S = { z: number; a: string; m: boolean }; type T = { w: number; a?: string; m?: boolean; z?: number };
const f = (s: S | undefined): void => { const t: T = { w: 1 }; Object.assign(t, s); show("t", t); };
f({ z: 1, a: "a", m: true }); f({ m: true, z: 1, a: "a" }); f(undefined);`),
  row("record-several a later source sees the earlier writes only through the target", `
const t: W = { w: 1 }; const a: W = { w: 5, s: "z" }; const same = t;
Object.assign(t, a, same, { w: same.w }); show("t", t);
const o: { s: string } = { s: "x" }; console.log(Object.assign(t, o).s.length); show("t", t);`),
  row("literal-integer-keys a literal's integer keys are written first, ascending, and evaluated in the text's order", `
type I = { b?: number; "10"?: number; "1"?: number; "01"?: number; z: number };
const l: string[] = []; const n = (k: string, v: number): number => { l.push(k); return v; };
const t = Object.preventExtensions({ "1": 0, "10": 0, z: 1 } as I);
try { Object.assign(t, { z: 2 }, { b: n("b", 1), "10": n("10", 2), "1": n("1", 3) }); } catch (e) { console.log((e as Error).message); }
try { Object.assign(t, { "01": 1, z: 9 }, { "1": 9 }); } catch (e) { console.log((e as Error).message); } console.log(t, l.join());`),
  row("target-parsed a key that a parsed target lacked comes last, and values read off a parsed value are written", `
type Q = { n: number; a: number; b: string }; const t: Q = JSON.parse('{"n":1,"b":"p"}');
const f = (r: Q, a: number): void => { Object.assign(r, { a }, { n: 2 }); }; f(t, 4); show("t", t);
const q: Q = JSON.parse('{"n":7,"b":"q","hid":1}'); const u: W = { w: 1 };
Object.assign(u, { w: q.a, s: q.b }); console.log(u, "w" in u, q);`),
  row("target-throws a frozen target and a missing one throw Node's errors", `
const fz = Object.freeze({ w: 1, s: "a" } as W) as W;
try { Object.assign(fz, { w: 2 }); console.log("no"); } catch (e) { console.log((e as Error).message); }
const none: W[] = []; const n = (): number => { console.log("source"); return 1; };
try { Object.assign(none[2]!, { w: n(), s: "x" }); console.log("no"); } catch (e) { console.log(e instanceof TypeError, (e as Error).message); }`),
];

const PARSED = `const get = <T>(fallback: T): T => JSON.parse('{"w":5,"s":"parsed"}') as T;\n`;
const INDEX = `const t: { [k: string]: unknown } = { a: 1 }; const o: W = { w: 1 };\n`;
const refused = (id: string, src: string): Row => ({ ...row(id, src), refuses: /SC2020/ });
const REFUSED: Row[] = [
  refused("index-result", `${INDEX}const r = Object.assign(t, o); console.log(r);`),
  refused("index-missing", `${INDEX}const f = (x?: W): void => { Object.assign(t, x); console.log(t); }; f(o); f();`),
  refused("index-source", `const o: Record<string, string> = { s: "x" }; const t: W = { w: 1 }; Object.assign(t, o, { w: 2 }); console.log(t);`),
  refused("lost-keys", `${PARSED}const had = get({}); const t: W = { w: 1 }; Object.assign(t, had, { w: 2 }); console.log(t);`),
  refused("lost-keys-within", `${PARSED}const t: { a: { b: { w?: number } }; n: number } = { a: { b: {} }, n: 1 }; Object.assign(t, { a: { b: get({}) } }); console.log(t);`),
  refused("result-copy a result of a narrower type, held under a second name", `const t: W = { w: 1 }; const r = Object.assign(t, { s: "x" }); t.w = 2; console.log(r);`),
  refused("partial", `const f = (o: Partial<{ w: number; n: number }>): void => { const t = { w: 1, n: 1 }; Object.assign(t, o); console.log(t); }; f({ w: 3 });`),
  refused("narrower-field", `const n: number | undefined = [1].find((x) => x > 5); const t: W = { w: 1 }; Object.assign(t, { w: n }); console.log(t);`),
];

for (const [name, rows] of [["equals Node", BUILT], ["stays refused", REFUSED]] as const) {
  describe(name, () => {
    for (const r of rows) for (const backend of ["wasm", "wasm-native"] as const) test(`${r.id} (${backend})`, () => check(r, backend), 120_000);
  });
}
