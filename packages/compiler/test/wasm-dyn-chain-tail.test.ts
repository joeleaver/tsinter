/* The tail of an optional chain over a dynamic value (exprs/dyn-chain.ts):
 * `x?.a.b` answers undefined where `x` is null or undefined, evaluating no
 * key or argument of the tail, and throws Node's catchable TypeError where
 * `x.a` is. Each row equals Node on both WasmGC lanes.
 *
 *   tail-*    the forms a tail takes, over `any` from a parameter, a
 *             property, an element, JSON.parse and a rethrown value, and
 *             over an element an array predicate left `any`;
 *   uses-*    chains inside `??`, `typeof`, conditions and statements;
 *   once-*    receivers, keys and arguments evaluate once and in order;
 *   delete-*  a delete at the end of a chain;
 *   text-*    V8's spelling of a chain in its messages;
 *   json-*    a JSON.parse'd array read past its end (GH #652), its elements
 *             typed as records and unions of records;
 *   call-*    the tail after an optional call of a dynamic value. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const PRE = `const t = (f: () => unknown): void => { try { const v = f(); console.log(typeof v, typeof v === 'object' ? JSON.stringify(v) : v); } catch (e) { console.log(e instanceof TypeError, (e as Error).message); } };
const text = '{"a":{"b":{"c":3}},"l":[[1,2],{"q":4}],"n":5,"s":" hi ","z":null}';
const full: any = JSON.parse(text); full.f = (v: any): any => ({ v }); full.a.g = (p: any, q: any): any => [p, q];
const log: string[] = []; const g = (name: string, v: any): any => { log.push(name); return v; };
const k: string = ['b'][0]!; const one: number = [1][0]!;
`;

/** The tails over the receiver spelled `x`. */
const tails = (x: string): string => [
  `${x}?.a.b`, `${x}?.a.b.c`, `${x}?.a[k].c`, `${x}?.["a"].b.c`, `${x}?.l[0][one]`, `${x}?.l[one].q`, `${x}?.l[9]`, `${x}?.l.length`,
  `${x}?.n.toFixed(1)`, `${x}?.s.trim().toUpperCase()`, `${x}?.l.slice(1).length`, `${x}?.a!.b.c`, `(${x}?.a)!.b`, `(${x}?.a).b`, `(${x}?.a.b).c`,
  `${x}?.a?.b.c`, `${x}?.z?.b.c`, `${x}?.z?.b?.c.d`, `${x}?.zz.c`, `${x}?.zz!.c`, `${x}?.l[9].q`, `${x}?.a.b?.c`, `${x}!?.a.b.c`,
].map((e) => `t(() => ${e});`).join("\n");

const ROWS: Row[] = ([
  { id: "tail-parameter", src: `const go = (x: any): void => {\n${tails("x")}\nt(() => x?.f(2).v); t(() => x?.a.g(1, 2)[1]);\n};\ngo(full); go(undefined); go(null);` },
  { id: "tail-property", src: `class H { constructor(public x: any) {} }\nconst go = (h: H): void => {\n${tails("h.x")}\nt(() => h.x?.f(2).v);\n};\ngo(new H(full)); go(new H(undefined)); go(new H(null));` },
  { id: "tail-element", src: `const m: any[] = [full, null];\nfor (const i of [0, 1, 2]) {\n${tails("m[i]")}\n}` },
  { id: "tail-json", src: `for (const s of [text, 'null', '[]']) { const x = JSON.parse(s);\n${tails("x")}\nt(() => 'p' + x?.s.trim());\n}` },
  { id: "tail-caught", src: `for (const v of [full, undefined, null]) { try { throw v; } catch (err) { const x: any = err;\n${tails("x")}\n} }` },
  {
    id: "tail-narrowed-array",
    src: `type T = { a: { b: { c: number } }; l: (number[] | { q: number })[]; n: number; s: string; z?: { b?: { c: { d: number } } } | null; zz?: { c: number } };
const o: T = { a: { b: { c: 3 } }, l: [[1, 2], { q: 4 }], n: 5, s: ' hi ', z: null };
const go = (p: readonly T[], i: number): void => { if (!Array.isArray(p)) return;\n${["p[i]", "p.at(i)", "p.find((v) => v.n === 5 + i)"].map(tails).join("\n")}\n};\ngo([o], 0); go([o], 1);`,
  },
  {
    id: "uses-operators",
    src: `for (const x of [full, undefined, null] as any[]) {
t(() => x?.a.b ?? 'd'); t(() => x?.a.b.c ?? 'd'); t(() => typeof x?.a.b.c); t(() => (x?.a.b.c ? 'y' : 'n')); t(() => x?.n.toFixed(1) === '5.0'); t(() => x?.a.b === undefined); t(() => \`\${x?.a.b.c}\`);
if (x?.a.b.c > 2) console.log('yes'); else console.log('no');
t(() => ({ v: x?.a.b.c })); t(() => [x?.l.length, x?.s.trim()]); const n: number | undefined = x?.a.b.c; console.log(n);
x?.a.g(1, 2); x?.l.push(7); console.log(x?.l.length); }
t(() => { full?.zz.f(); });`,
  },
  {
    id: "once-effects",
    src: `const show = (v: any): void => { console.log(JSON.stringify(v), log.join()); log.length = 0; };
for (const x of [full, undefined, null] as any[]) {
show(g('r', x)?.a.b.c); show(g('r', x)?.a.g(g('p', 1), g('q', 2)).length); show(g('r', x)?.[g('k', 'a')].b.c); show(g('r', x)?.l[g('i', 0)][g('j', 1)]); show(g('r', x)?.z?.q.r(g('p', 1)));
g('r', x)?.a.g(g('p', 1), 2); show('statement'); show(delete g('r', x)?.l[1][g('k', 'q')]); show(delete g('r', x)?.[g('k', 'nope')]); delete g('r', x)?.a.nope; show('statement');
try { show((g('r', x)?.a).b); } catch (e) { show((e as Error).message); } }`,
  },
  {
    id: "delete-members",
    src: `for (const x of [JSON.parse(text), undefined, null] as any[]) {
t(() => delete x?.a.b.c); t(() => x?.a.b); t(() => delete x?.a[k]); t(() => x?.a); t(() => delete x?.n); t(() => x?.n); t(() => delete x?.a?.b); t(() => delete (x?.a)); t(() => delete x?.z?.q); }
t(() => delete full?.zz.c); t(() => delete (undefined as any)?.["a"]);`,
  },
  {
    id: "text-not-a-function",
    src: `const x = full; t(() => x?.nope()); t(() => x?.a.nope()); t(() => x.a?.nope()); t(() => x?.[k + 'q']()); t(() => x?.["a"].nope()); t(() => x?.l.at(0).nope()); t(() => (x?.a).nope()); t(() => (x?.a as any).nope());
t(() => ((x?.a)).b.nope()); t(() => (x?.a)?.nope()); t(() => x!.a!.nope()); t(() => (x as any).a.nope()); t(() => x?.a!.b!.nope()); t(() => x?.a.b[k]()); t(() => x?.["a"]()); t(() => x?.l[0]()); t(() => x[x?.n].nope()); t(() => x.l[0].nope());`,
  },
  {
    id: "text-not-iterable",
    src: `t(() => [...full?.zz]); t(() => [...full?.a.b.zz]); t(() => [...full.a?.zz]); t(() => [...(full?.a).zz]); t(() => [...full?.z?.l.slice(1)]); t(() => [...full.a.zz]); t(() => [...full?.l].length);`,
  },
  { id: "json-652", src: `type O = { b?: { n: number } }; const j = JSON.parse('[{}]') as O[]; t(() => j[1]?.b!.n); t(() => j[1]?.b); t(() => j[0]?.b); t(() => j[0]?.b!.n);` },
  {
    id: "json-unions",
    src: `type R = { v: number[]; on: boolean } | { v: null; on: boolean }; type S = { v: number } | { v: string }; type O = { v: number };
const r1: R = { v: [1], on: true }; const s1: S = { v: 1 }; const o1: O = { v: 7 };
type B = { b?: R; s?: S; o?: O; m?: Record<string, S> };
const j = JSON.parse('[{"b":{"v":[1],"on":true},"s":{"v":"q"},"o":{"v":3}},{}]') as B[];
for (const i of [0, 1, 2]) { t(() => j[i]?.b!.v); t(() => j[i]?.s!.v); t(() => j[i]?.b!.on); t(() => j[i]?.o!.v); t(() => j[i]?.m!["z"]!.v); }
const parse = (s: string): B | null => JSON.parse(s) as B | null;
for (const s of ["null", "{}", '{"s":{"v":1}}']) { t(() => parse(s)?.s!.v); t(() => parse(s)?.b!.v); }
const y: any = JSON.parse('{"s":{"v":1}}'); const z: any = undefined;
t(() => (y?.s as S | undefined)!.v); t(() => z?.s.v); t(() => y?.t!.v); t(() => (z?.s as S | undefined)!.v);`,
  },
  {
    id: "call-optional",
    src: `const go = (x: any): void => {
t(() => x?.()); t(() => x?.().v); t(() => x?.().v.w); t(() => x?.()!.v); t(() => x?.()["v"]); t(() => x?.().v.toFixed(1)); t(() => x?.()?.v.w); t(() => x?.().v?.w); t(() => (x?.()).v); t(() => x?.().v ?? 'd'); t(() => delete x?.().v);
};
go(undefined); go(null); go(() => undefined); go(() => null); go(() => ({ v: 1 })); go(() => ({})); go(5);
for (const x of [undefined, (p: any) => ({ q: p }), () => undefined] as any[]) { t(() => g('r', x)?.(g('p', 1)).q[g('k', 'z')]); console.log(log.join()); log.length = 0; }
const m = (o: any): void => { t(() => (o.m)?.().v); }; m({}); m({ m: () => undefined }); m({ m: () => ({ v: 1 }) });`,
  },
] satisfies Row[]).map((r) => ({ ...r, src: PRE + r.src }));

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`the tail of an optional chain over a dynamic value (${backend})`, () => {
    for (const row of ROWS) test(row.id, () => check(row, backend), 120_000);
  });
}
