/* GH #312 (SEMANTICS.md S125's GH #312 amendment): a rest that asks its
 * original for the other fields may not stop a program that runs without
 * them. Where some operation the rest, or a value in it, can reach is not
 * known to take what it now holds (src/frontend/lowering/lost-fields/
 * rest-uses.ts), the program is built as without those fields. Both wasm
 * lanes, Node the oracle. */
import { describe, expect, test } from "vitest";
import { checkRow, scratchDir } from "./top10-paperclip-rows.js";
import { check, type Row } from "./two-lane-rows.js";

const scratch = scratchDir("gh312-uses");
const cfg = (more: Record<string, unknown>): string => JSON.stringify({ compilerOptions: { strict: true, skipLibCheck: true, ...more } });

const runs = (id: string, src: string, more: Partial<Row> = {}): Row => ({ id, src: `${src}\nexport {};`, ...more });
/** `const r`, what a copy's rest is of an original that also has `fields`. */
const top = (fields: string, before = ""): string => `${before}const mk = (): { n: number } => { const o = { n: 1, ${fields} }; return o; };\nconst { n, ...r } = mk();\n`;
const SOME = 'e: 2, s: "two", b: true, a: [1, 2], in: { x: 1 }';
const REST_OF = "const f = ({ n, ...r }: { n: number }): object => r;\n";

/** Right without the rest's fields; each stopped with them. */
const NO_NEW_STOP: Row[] = [
  runs("RUN-01 a typed slot the field does not fit", `${top('e: "two"')}const w: { e?: number } = r; console.log(n, w === undefined);`),
  runs("RUN-02 an index signature it does not fit", `${top('e: "two"')}const w: Record<string, number> = r; console.log(n, w["zz"] === undefined);`),
  runs("RUN-03 a typed slot in an object literal", `${top('e: "two"')}const c: { w: { e?: number } } = { w: r }; console.log(n, c.w === undefined);`),
  runs("RUN-04 a typed result", `${top('e: "two"')}const g = (): { e?: number } => r; g(); console.log(n);`),
  runs("RUN-05 the typed result of the function whose rest it is", `${top('e: "two"')}const f = ({ n, ...r }: { n: number }): { e?: number; f?: string } => r; f(mk()); console.log(n);`),
  runs("RUN-06 a typed parameter", `${top('e: "two"')}const g = (q: { e?: number }): number => 1; console.log(g(r));`),
  runs("RUN-07 a field read into a typed slot, and one from a list of the values", `${top('e: "two"')}const go = (): void => { const x: number = (r as any).e + 1; }; try { go(); } catch {}
(Object.values(r) as any).map((x: number) => x + 1); console.log(n);`),
  runs("RUN-08 a list of the keys taken for numbers", `${top(SOME)}const ks: any = Object.keys(r); ks.map((x: number) => x + 1); console.log(n);`),
  runs("RUN-09 through a parameter, a function in a list and one held in dynamic code", `${top('e: "two"')}const g = (q: any): void => { const x: { e?: number } = q; };
g(r); const hs: ((q: any) => void)[] = [g]; for (const h of hs) h(r);
const o: any = { g }; o.g(r); console.log(n);`),
  runs("RUN-10 stored in another object first, and in the rest itself", `${top('e: "two", g: 1')}const o: any = {}; o.g = (r as any).e; const q: any = r; Object.assign(q, { g: q.e });
const go = (y: any): void => { const x: number | undefined = y.g; }; try { go(o); go(q); } catch {} console.log(n);`),
  runs("RUN-11 a clone checked", `${top('e: "two"')}const c: any = structuredClone(r); const go = (): void => { const x: { e?: number } = c; }; go(); console.log(n);`),
  runs("RUN-12 an awaited rest with a then", `${top("then(f: (v: number) => void): void { f(1); }")}const go = async (): Promise<void> => { await r; console.log("after"); }; void go();`),
  runs("RUN-13 a rest with a then, returned by an async function", `${top("then(f: (v: number) => void): void { f(1); }")}const g = async (): Promise<object> => r; const go = async (): Promise<void> => { await g(); console.log("after"); }; void go();`),
  runs("RUN-23 a rest with a then, given to a promise", `${top("then(f: (v: number) => void): void { f(1); }")}Promise.resolve(r).then(() => console.log("b"));`),
  runs("RUN-14 the text of an instance", `import { inspect } from "node:util";\n${top("p: new P()", "class P { x = 1; }\n")}console.log(typeof inspect(r));`, { nodeTypes: true }),
  runs("RUN-15 a clone of a RegExp, where another one is dynamic", `const other: any = /o/; console.log(other);\n${top("re: /x/g")}try { structuredClone(r); } catch {} console.log(n);`),
  runs("RUN-16 a clone of a function, and of a toJSON", `${top("g: (): number => 1, toJSON(): string { return \"j\"; }")}try { structuredClone(r); } catch {} console.log(n);`),
  runs("RUN-17 a write of another type to a nested record", `const o = { n: 1, inner: { x: 1 } };\n${REST_OF}try { (f(o) as any).inner.x = "s"; } catch {} console.log("ok");`),
  runs("RUN-18 a field stored in a typed object's view, and pushed to a typed array's", `${top('e: "two"')}const t = { x: 1 }; const v: any = t; try { v.x = (r as any).e; } catch {}
const l: number[] = [1]; const w: any = l; try { w.push((r as any).e); } catch {} console.log(n);`),
  runs("RUN-19 a carried function called", `${top("g: (a: { x: number }): number => a.x")}try { (r as any).g("no"); } catch {} console.log(n);`),
  runs("RUN-20 a member of a bigint", `${top("g: 10n")}try { (r as any).g.x; } catch {} console.log(n);`),
  runs("RUN-22 its JSON text parsed into a type, and its entries into a callback's", `${top('e: "two"')}const back = JSON.parse(JSON.stringify(r)) as { e?: number }; console.log(n, back !== null);
Object.entries(r).map(([k, v]) => { const m: { q?: number } = { q: v as any }; return m; });`),
  runs("RUN-21 a list of the values with an undefined, once an array has a hole", `${top("u: undefined as number | undefined")}const xs: string[] = []; xs[3] = "q"; const all = Object.values(r); console.log(n, all === null);`),
];

/** Equal to Node: the rest holds the fields. */
const HOLDS: Row[] = [
  runs("RUH-01 printed, alone and with others", `${top(SOME)}console.log(r); console.log(1, r); console.log("x:", r, (r as any).a); console.log("%s and %j", n, r);`),
  runs("RUH-02 serialized", `${top(SOME)}console.log(JSON.stringify(r)); console.log(JSON.stringify(r, null, 1));`),
  runs("RUH-03 keys, values, entries, for-in", `${top(SOME)}console.log(Object.keys(r), Object.values(r)); for (const [k, v] of Object.entries(r)) console.log(k, v);
for (const k in r) console.log(k, (r as any)[k]);`),
  runs("RUH-04 the lists' methods", `${top(SOME)}console.log(Object.entries(r).map(([k, v]) => k + "=" + v).join("&"));
console.log(Object.keys(r).map((k) => k.length).join(), Object.keys(r).filter((k) => k !== "e"), Object.keys(r).includes("e"));`),
  runs("RUH-05 spread and assigned", `${top(SOME)}const d: object = { ...r }; console.log(d); const q: any = { ...r, k: 1 }; console.log(q, q.e); console.log(Object.assign({}, r));`),
  runs("RUH-06 members at any depth", `${top(`${SOME}, d: { b: { c: [{ k: 1 }, { k: 2 }] } }`)}const q: any = r; console.log(q.e, q.s, q.a[0], q.in.x, q.zz, q.a.length, q.d.b.c[1].k, "e" in r, q?.in?.x ?? 7);
for (const x of q.a) console.log(x); const x: number = q.e; const s: string = q.s; console.log(x + 1, s.length);`),
  runs("RUH-07 in text", `${top(SOME)}const q: any = r; console.log(\`\${q.e}-\${q.s}-\${q.a}-\${q.in}\`, q.e + 1, q.s + "!", q.e > 1, -q.e, String(r));`),
  runs("RUH-08 pushed, kept in a class, a map and a set", `${top(SOME)}const out: object[] = []; out.push(r); console.log(out, out.length);
class C { held: object; constructor(q: { n: number }) { const { n, ...r } = q; this.held = r; } } console.log(new C(mk()));
const m = new Map<string, object>([["r", r]]); console.log(m); console.log(new Set<object>([r]).has(r));`),
  runs("RUH-09 awaited and settled", `${top(SOME)}Promise.resolve(r).then((x) => console.log(x)); const go = async (): Promise<object> => r; go().then((x) => console.log(x));`),
  runs("RUH-10 passed on", `${top(SOME)}const h = (q: any): void => console.log(q.e, q); h(r); const g = (q: { e?: number }): number => q.e ?? -1; console.log(g(mk2()));
function mk2(): { e?: number } { const { n, ...r } = ((): { n: number } => { const o = { n: 1, e: 5 }; return o; })(); return r; }`),
  runs("RUH-11 typed slots every field fits", `${top('e: 2, k: "k"')}const w: { e?: number; k?: string } = r; console.log(w.e, w.k);`),
  runs("RUH-12 a clone", `${top(SOME)}console.log(structuredClone(r));`),
  runs("RUH-13 a record written after, at the top level", `${top("e: 2")}const w: Record<string, unknown> = r; w.z = 1; console.log(w); console.log(Object.keys(w).join());`),
  runs("RUH-14 a program that parses JSON too", `${top(SOME)}const c = JSON.parse('{"p":1}') as { p: number }; console.log(c.p, r); const back = JSON.parse(JSON.stringify(r)); console.log(back, back.e);`),
  runs("RUH-15 a write that fits, a member added and one deleted", `const o = { n: 1, in: { x: 1 }, a: [1] };\n${REST_OF}const r: any = f(o); r.in.x = 2; r.in = 5; r.e = "s"; delete r.a; console.log(r); console.log(o);`),
  runs("RUH-16 a linked list walked", `interface T { n: number; next: T | null; name: string }
const a: T = { n: 1, next: null, name: "a" }; a.next = { n: 2, next: null, name: "b" };\n${REST_OF}let c: any = f(a); while (c) { console.log(c.name); c = c.next; }`),
  runs("RUH-17 Object.fromEntries", `${top(SOME)}console.log(Object.fromEntries(Object.entries(r)));`),
  runs("RUH-19 callbacks of the lists", `${top(SOME)}Object.entries(r).forEach(([k, v]) => { console.log(k, v); }); Object.keys(r).forEach((k, i) => console.log(i, k));
console.log(Object.fromEntries(Object.entries(r).filter(([k]) => k !== "e")));`),
  // (GH #1051: the build does not know that the add throws, and only the parse after it notices.)
  runs("RUH-20 no call gets a check for an exception it had none for", `${top("e: 2, in: { x: 1 }")}const ws = new WeakSet<object>(); const bad: any = JSON.parse("1"); function add(): void { ws.add(bad); }
function run(m: { h(k: number): number }): void { try { add(); try { m.h(3); } catch { console.log("inner"); } JSON.parse("1"); } catch { console.log("outer"); } }
run({ h: (k) => k + 1 }); console.log("end", r);`),
  runs("RUH-18 functions and a bigint, listed, and the bigint printed", `${top("g(): number { return 1; }, h: (a: number): number => a, i: 10n")}console.log(Object.keys(r), typeof (r as any).g, typeof (r as any).h, (r as any).i, JSON.stringify({ g: (r as any).g }));`),
  runs("RUH-21 beside a record that lost a key and an undefined stored under a computed key", `interface Q { a: number; b: string }
interface R { q: Q; [k: string]: unknown }
const rec: R = { q: { a: 0, b: "x" } }; const k: string = ["q"][0]!; const v: unknown = JSON.parse('{"a":1}'); rec[k] = v;
const s: { n: number; [k: string]: unknown } = { n: 1 }; const kn: string = ["n"][0]!; s[kn] = undefined;
${top(SOME)}console.log(n, r, Object.keys(r).join()); console.log(rec.q, "b" in rec.q, JSON.stringify(rec.q));`),
];

/** Less than Node, as before: some use may stop (GH #1061). */
const SILENT: { id: string; src: string; node: string; stdout: string }[] = [
  { id: "RUS-01 an instance printed", src: `${top("p: new P(), e: 1", "class P { x = 1; }\n")}console.log(r);`, node: "{ p: P { x: 1 }, e: 1 }\n", stdout: "{}\n" },
  { id: "RUS-02 a typed slot that does not name every field", src: `${top("e: 2, z: 3")}const w: { e?: number } = r; console.log(w.e, w);`, node: "2 { e: 2, z: 3 }\n", stdout: "undefined {}\n" },
  { id: "RUS-03 an array that may have a hole", src: `const o = { n: 1, a: [1, 2] }; o.a[4] = 9;\n${REST_OF}console.log(f(o));`, node: "{ a: [ 1, 2, <2 empty items>, 9 ] }\n", stdout: "{}\n" },
  { id: "RUS-04 a carried function called", src: `${top("g: (): number => 5")}const h: any = (r as any).g; try { h(); console.log("called"); } catch { console.log("none"); }`, node: "called\n", stdout: "none\n" },
  { id: "RUS-05 a clone and a %j of what can hold itself", src: `interface T { n: number; me: T | null }\nconst a: T = { n: 1, me: null }; a.me = a;\n${REST_OF}console.log("%j", f(a));`, node: "[Circular]\n", stdout: "{}\n" },
  { id: "RUS-06 the statics of a class", src: `class K { static n = 1; static e = 2; }\n${REST_OF}console.log(f(K));`, node: "{ e: 2 }\n", stdout: "{}\n" },
  { id: "RUS-07 a record written after, whose fields are objects", src: `${top("e: 2, a: [1]")}const w: Record<string, unknown> = r; w.z = 1; console.log(Object.keys(w).join());`, node: "e,a,z\n", stdout: "z\n" },
  { id: "RUS-09 its JSON text parsed into a type", src: `${top("e: 2")}const back = JSON.parse(JSON.stringify(r)) as { e: number }; console.log(back.e, r);`, node: "2 { e: 2 }\n", stdout: "undefined {}\n" },
  { id: "RUS-10 the rest frozen, in a program that adds to typed arrays", src: `${top("e: 2, a: [1]")}const z: any = Object.freeze(r); const l: number[] = []; l.push(1); console.log(z, l);`, node: "{ e: 2, a: [ 1 ] } [ 1 ]\n", stdout: "{} [ 1 ]\n" },
  { id: "RUS-08 a rest assigned to a typed variable", src: `const mk = (): { n: number } => { const o = { n: 1, e: 2 }; return o; };\nlet n: number; let r: { e?: number }; ({ n, ...r } = mk()); console.log(r);`, node: "{ e: 2 }\n", stdout: "{}\n" },
  // (Their names can be wrong: GH #312's rows RBW-01 and 02.)
  { id: "RUS-11 a function printed", src: `${top("g(): number { return 1; }, e: 2")}console.log(r);`, node: "{ g: [Function: g], e: 2 }\n", stdout: "{}\n" },
];

describe.each(["wasm", "wasm-native"] as const)("GH #312, uses of a rest, %s", (backend) => {
  test.each([...NO_NEW_STOP, ...HOLDS].map((r) => [r.id, r] as const))("%s", (_, row) => check(row, backend), 120_000);

  test("RUT-01 a rest in a package with a tsconfig of its own", () => checkRow(scratch, {
    id: "RUT-01",
    nodeTypes: false,
    files: {
      "tsconfig.json": cfg({ noUncheckedIndexedAccess: true, exactOptionalPropertyTypes: true }),
      "lib/tsconfig.json": cfg({}),
      "lib/drop.ts": "const unused = [1][0];\nexport const drop = ({ n, ...r }: { n: number }): object => r;",
      "main.ts": 'import { drop } from "./lib/drop.ts";\nconst o = { n: 1, e: 2, a: ["x"] };\nconsole.log(drop(o));',
    },
  }, backend), 120_000);

  test.each(SILENT.map((l) => [l.id, l] as const))("%s", async (_, l) => {
    // Node's side, then this one's.
    const pinned = await check(runs(l.id.split(" ")[0]!, l.src), backend).then(() => null, (e: { actual?: unknown; expected?: unknown }) => e);
    expect(pinned?.expected, "Node").toMatchObject({ stdout: l.node });
    expect(pinned?.actual, "here").toMatchObject({ stdout: l.stdout, exitCode: 0 });
  }, 120_000);
});
