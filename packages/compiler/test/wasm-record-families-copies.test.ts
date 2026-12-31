/* A fresh object made of a record of a family by a rest, a spread or
 * Object.assign (SEMANTICS.md S179, GH #1163). The type the program gives it
 * names the fields of ONE type of the family; the record may have those of the
 * others too, and Node copies them. `a` is an A that is held as a B as well,
 * and has the field `s` that only B declares. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const row = (id: string, src: string, more: Partial<Row> = {}): Row => ({ id, src: `${src}\nexport {};\n`, ...more });

const family = (s: string, value: string): string => `interface A { w: number; k: number }
interface B { w: number; k: number; s?: ${s} }
const a: A = { w: 1, k: 2 };
const list: B[] = [];
list.push(a);
list[0]!.s = ${value};
`;
const refused: Partial<Row> = { refuses: /SC1090/, refusesText: /the slot would hold a COPY/ };
const PAIR = family("string", `"S"`);
const NUMBERS = family("number", "3");
const RESULT = `interface Handle { name: string; width: number; action?: number }
interface Choice<C extends string> { name: string; width: number; names?: C }
interface Api { choice<C extends string>(name: C): Choice<C>; version: number }
const kept: Handle = { name: "k", width: 1, action: 3 };
const api: Api = { choice(name: string) { return kept; }, version: 1 };
`;
const LATER = `interface Handle { name: string; width: number }
interface Choice<C extends string> { name: string; width: number; names?: C }
interface Api { choice<const C extends string>(name: string, choices: readonly C[]): Choice<C>; version: number }
`;

/** Where a rest may stand. */
const RESTS: Row[] = [
  row("rest-of-a-result", `${RESULT}const { name, ...r } = api.choice("x");\nconsole.log(name, r, Object.keys(r), JSON.stringify(r), "action" in r);`),
  // The mark that a class's `toString` is defined (GH #1317) makes no record.
  row("rest-of-a-result-beside-a-toString-field", `${RESULT}class C { h: Handle = kept; o: { u?: number; w: number } = { u: undefined, w: 1 }; toString!: () => string; }
const c = new C();
const { name, ...r } = api.choice("x");
console.log(name, r, c.h === kept, c.o);`),
  row("rest-of-a-field-written-later", `${LATER}const all: Handle[] = [{ name: "k", width: 1 }, { width: 2, name: "l" }];
const api: Api = { choice(name: string, choices: readonly string[]) { return all[choices.length - 1]!; }, version: 1 };
const d = api.choice("a", ["x", "y"]);
d.names = "y";
for (const h of all) { const { name, ...r } = h; console.log(name, r, Object.keys(r), { ...h }); }`),
  row("rest-of-json", `${LATER}const cache = new Map<string, Handle>();
const api: Api = { choice(name: string, choices: readonly string[]) { return cache.get(name)!; }, version: 1 };
cache.set("j", JSON.parse('{"name":"j","width":4,"names":"blue"}'));
const j = api.choice("j", ["red", "blue"]);
const { name, ...r } = cache.get("j")!;
console.log(j.names, r);`),
  row("rest-of-a-pair", `interface A { w: number; k: number }
interface B { w: number; k: number; s?: string }
const b: B = { w: 1, k: 2, s: "S" };
const l: A[] = [b];
b.w = 9;
const { w, ...r } = l[0]!;
let { k, ...q } = l[0]!;
console.log(w, r, k, q, l[0] === b);`),
  row("rest-in-parameters", `${PAIR}const f = ({ w, ...r }: A) => r;
function g({ w, ...r }: A, n = 1): string { return JSON.stringify(r) + n; }
class C { m({ w, ...r }: A) { return r; } }
const h = <T extends A>({ w, ...r }: T) => r;
const d = ({ w, ...r }: A = a) => r;
console.log(f(a), g(a), new C().m(a), h(a), h(list[0]!), d(), f({ w: 5, k: 6 }));
console.log([a].map(({ k, ...r }) => r));
[a].forEach(({ w, ...r }) => console.log(r));`),
  row("rest-in-nested-patterns", `${PAIR}const { h: { w, ...r }, l: [{ k, ...q }] } = { h: a, l: [a] as [A] };
const { o: { w: v, ...z } = a }: { o?: A } = {};
console.log(r, q, z);`),
  row("rest-in-loops", `${PAIR}for (const { w, ...r } of [a, list[0]!]) console.log(r);
for (const [key, { w, ...r }] of new Map([["x", a]])) console.log(key, r);
let w = 0, r: { k: number; s?: string } = { k: 0 };
for ({ w, ...r } of [a]) console.log(w, r);`),
  row("rest-of-an-awaited", `${PAIR}Promise.resolve(a).then(({ w, ...r }) => console.log(r));
const { w, ...r } = await Promise.resolve(a);
console.log(r);`),
  row("rest-of-a-nullable", `${PAIR}const get = (n: number): A | undefined => (n > 0 ? a : undefined);
const { w, ...r } = get(1)!;
const x = get(1);
if (x) { const { w, ...q } = x; console.log(q); }
const { k, ...z } = get(1) ?? { w: 0, k: 0 };
console.log(r, z);`),
  row("rest-by-other-keys", `${PAIR}const key = "w", own = "s";
const { [key]: v, ...r } = a;
const { "w": u, ...q } = a;
const { [own]: t, ...p } = list[0]!;
const { s, ...o } = list[0]!;
console.log(v, r, u, q, t, p, s, o, "s" in o);`),
  row("rest-of-a-frozen", `${PAIR}const { w, ...r } = Object.freeze(a);\nconsole.log(r, Object.isFrozen(r));`),
  row("rest-of-three-fields", `interface A { w: number; k: number }
interface B { w: number; k: number; on?: boolean; xs?: number[]; n?: string | null; b?: bigint }
const a: A = { w: 1, k: 2 };
const list: B[] = [];
list.push(a);
const l = list[0]!, xs = [1, 2];
l.on = false; l.xs = xs; l.n = null; l.b = 5n;
const { w, ...r } = a;
xs.push(3);
console.log(r, Object.keys(r));`),
  // Assignment patterns took the record's own fields already.
  row("rest-in-an-assignment", `${PAIR}let w = 0, r: { k: number } = { k: 0 };
const box: { r: { k: number } } = { r: { k: 0 } };
({ w, ...r } = a);
({ w, ...box.r } = a);
console.log(w, r, box);`),
];

/** What the rest's record owes the program: its keys, their order and what they hold. */
const USES: Row[] = [
  row("rest-holds-undefined", `${PAIR}list[0]!.s = undefined;
const { w, ...r } = a;
const { k, ...q } = r;
const x: any = r;
console.log(r, Object.keys(r), "s" in r, JSON.stringify(r), { ...r }, q, x, Object.keys(x));`),
  row("rest-without-the-key", `${PAIR}delete list[0]!.s;
const { w, ...r } = a;
const x: any = r;
console.log(r, Object.keys(r), "s" in r, JSON.stringify(r), { ...r }, x, Object.keys(x));`),
  row("rest-key-order", `${PAIR}const own: B = { s: "x", k: 1, w: 2 };
list.push(own);
const as: A[] = list;
for (const h of as) { const { w, ...r } = h; console.log(r, Object.keys(r)); for (const k in r) console.log(k); }`),
  row("rest-copied-on", `${PAIR}const { w, ...r } = a;
const x: any = r;
console.log({ ...r, z: 1 }, { z: 1, ...r }, JSON.parse(JSON.stringify(r)), x.s, x);`),
  row("rest-values", `${NUMBERS}const { w, ...r } = a;\nconsole.log(Object.values(r), Object.entries(r));`),
  row("rest-with-undefined-over-another", `${NUMBERS}list[0]!.s = undefined;
const { w, ...r } = a;
const d: { s?: number; k: number } = { s: 9, k: 0 };
const c = { ...d, ...r };
console.log(c, c.s, Object.keys(c));`),
  row("rest-of-one-shape-with-others", `${PAIR}const z: { k: number } = { k: 4 };
const zs = [z, { k: 7 }];
const { w, ...r } = a;
zs.push(r);
console.log(z, zs, Object.keys(z), JSON.stringify(zs), "s" in z);`),
  row("rest-of-two-families", `${PAIR}interface C { w: number; k: number; t: number }
interface D { w: number; k: number; t: number; s?: number }
const c: C = { w: 1, k: 2, t: 0 };
const ds: D[] = [];
ds.push(c);
ds[0]!.s = 7;
const { w, ...r } = a;
const { w: v, t, ...q } = c;
console.log(r, q);`),
  // The rest's own type is of a family: it has no key the pattern takes.
  row("rest-is-of-a-family", `interface A { w: number; k: number; t: number }
interface B { w: number; k: number; t: number; s?: string }
interface K { k: number; t: number }
interface K2 { k: number; t: number; s?: string }
const a: A = { w: 1, k: 2, t: 3 };
const list: B[] = [];
list.push(a);
list[0]!.s = "S";
const k: K = { k: 5, t: 6 };
const ks: K2[] = [];
ks.push(k);
k.k = 8;
const { w, ...r } = a;
const { w: w2, s, ...q } = list[0]!;
let w3 = 0, s3: string | undefined, q3: K = k;
({ w: w3, s: s3, ...q3 } = list[0]!);
console.log(r, q, Object.keys(q), s, q3, Object.keys(q3), ks[0] === k);`),
  row("rest-is-of-another-family", `${PAIR}interface K { k: number }
interface K2 { k: number; z?: string }
const k: K = { k: 5 };
const ks: K2[] = [];
ks.push(k);
k.k = 8;
ks[0]!.z = "Z";
const { w, ...r } = a;
console.log(r, Object.keys(r), k, ks[0] === k);`),
  // Every field the type names is taken: `r` has the type {}.
  row("rest-of-all-declared", `${PAIR}const { w, k, ...r } = a;
list[0]!.s = undefined;
const { w: w1, k: k1, ...q } = a;
delete list[0]!.s;
const { w: w2, k: k2, ...p } = a;
console.log(r, Object.keys(r), q, Object.keys(q), JSON.stringify(q), p, Object.keys(p));`),
];

const COPIES: Row[] = [
  // Refused before, not lost: the literal has no slot for the field.
  row("spread-into-a-wider", `${PAIR}const f = (x: A) => ({ ...x, z: 1 });
const b2: A = { w: 7, k: 8 };
const c = f(a), x: any = { ...a, z: 2 };
console.log(c, Object.keys(c), JSON.stringify(c), f(b2), x, { ...b2, ...a, z: 1 }, { ...a, ...b2, z: 1 });
list[0]!.s = undefined;
const u = f(a);
console.log(u, Object.keys(u), "s" in u);`),
  row("spread-of-a-nullable", `${PAIR}const get = (n: number): A | undefined => (n > 0 ? a : undefined);
const m = get(1), n = get(0);
console.log({ ...m, z: 1 }, { ...n, z: 1 });`),
  row("spread-by-its-own-type", `${PAIR}const c = { ...a }, d: A = { ...a, w: 9 }, e = { ...a, s: "new", z: 1 };\nconsole.log(c, d, e, c === a);`),
  row("assign-into-a-fresh", `${PAIR}const c = Object.assign({ z: 1 }, a);
const f = (x: A) => Object.assign({ z: 1 }, x);
const get = (n: number): A | undefined => (n > 0 ? a : undefined);
console.log(c, Object.keys(c), JSON.stringify(c), c.z + c.k, f(a), f({ w: 5, k: 6 }));
console.log(Object.assign({}, a, { z: 1 }), Object.assign({ z: 1 }, get(1), get(0)), Object.assign({}, a));
list[0]!.s = undefined;
const u = f(a);
console.log(u, Object.keys(u), "s" in u);`),
  row("assign-into-a-record", `${PAIR}const t: A = { w: 0, k: 0 };
console.log(Object.assign(t, a) === t, t);
list[0]!.s = undefined;
console.log(Object.assign(t, a), Object.keys(t));`),
  row("assign-into-an-index", `type A = { w: number; k: number };
type B = { w: number; k: number; s?: number };
const a: A = { w: 1, k: 2 };
const list: B[] = [];
list.push(a);
list[0]!.s = 3;
const x: Record<string, number> = { ...a, z: 1 };
const y: Record<string, number> = Object.assign({}, x, a);
const z: Record<string, number> = {};
Object.assign(z, a);
console.log(x, y, z);`),
  row("cloned", `${PAIR}const c = structuredClone(a);
console.log(c, c === a, Object.keys(c));
list[0]!.s = undefined;
console.log(structuredClone(a));`),
  row("read-by-the-other-type", `${PAIR}console.log(a, [a], { a }, JSON.stringify([a]), Object.keys(a), "s" in a);
for (const k in a) console.log(k);`),
  row("values-of-the-other-type", `${NUMBERS}console.log(Object.values(a), Object.entries(a), Object.fromEntries(Object.entries(a)));\nfor (const [k, v] of Object.entries(a)) console.log(k, v);`),
];

const STOPS = { text: /a record gives undefined where its type says a value/, stdout: "" };
const FENCED: Row[] = [
  // A list of numbers has no place for the undefined the copy holds.
  row("entries-of-a-rest-with-undefined", `${NUMBERS}list[0]!.s = undefined;
const { w, ...r } = a;
for (const [k, v] of Object.entries(r)) if (v !== undefined) console.log(k, v);`, { fence: STOPS }),
];

/** The copy cannot get a slot for the field: refused, as without families. */
const REFUSED: Row[] = [
  row("rest-over-a-value", `${NUMBERS}const { w, ...r } = a;\nconst c = { s: 9, ...r };\nconsole.log(c, c.s + 1);`, refused),
  row("rest-with-undefined-over-a-value", `${NUMBERS}list[0]!.s = undefined;\nconst { w, ...r } = a;\nconst c = { s: 9, ...r };\nconsole.log(c, c.s + 1);`, refused),
  row("clone-of-a-rest", `${PAIR}const { w, ...r } = a;\nconsole.log(structuredClone(r));`, refused),
  row("entries-of-a-rest", `${PAIR}const { w, ...r } = a;\nconsole.log(Object.entries(r));`, refused),
];

describe.each(["wasm", "wasm-native"] as const)("copies of records of a family on %s", (backend) => {
  test.each([...RESTS, ...USES, ...COPIES])("$id matches Node", (r) => check(r, backend), 120_000);
  test.each(REFUSED)("$id is still refused", (r) => check(r, backend), 120_000);
  test.each(FENCED)("$id stops by name", (r) => check(r, backend), 120_000);
});
