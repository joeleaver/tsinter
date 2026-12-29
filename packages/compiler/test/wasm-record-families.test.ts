/* Record families (SEMANTICS.md S179, GH #993, #994): record types of scalars
 * and arrays of scalars that differ only in optional fields are one shape, in a
 * program every other lowering refuses (frontend/lowering/record-family-choice.ts).
 * Those with an array: wasm-record-families-arrays.test.ts. */
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { compile } from "../src/index.js";
import { RecordFamilies } from "../src/frontend/types/record-families.js";
import type { IrModule, IrRecordShape } from "../src/ir/nodes.js";
import { AmbientUnions } from "../src/frontend/lowering/ambient-union-rounds.js";
import { ClosedSlotChoice, ClosedSlots } from "../src/frontend/lowering/closed-slot-choice.js";
import type { LowerResult } from "../src/frontend/lowering/lower-api.js";
import type { Lowerer } from "../src/frontend/lowering/lowerer.js";
import type { LowerSettings } from "../src/frontend/lowering/lowering-choice.js";
import { unsafeFamilies } from "../src/frontend/lowering/record-families.js";
import { FamilyChoice } from "../src/frontend/lowering/record-family-choice.js";
import { TupleArms } from "../src/frontend/lowering/tuple-arms.js";
import type * as ts from "../src/frontend/ts7/adapter.js";
import { check, type Row } from "./two-lane-rows.js";

/** How a hand-made lowering ends: "stops-too" where the plain one stops. */
type Said = "builds" | "throws" | "stops" | "stops-too";
const HERE = { file: "main.ts", start: 0, end: 1 };

const row = (id: string, src: string, more: Partial<Row> = {}): Row => ({ id, src: `${src}\nexport {};\n`, ...more });

/** Two types of one family, and a copy that S125 refuses: `list[0]` must be
 * `a` itself, and see what is written to it. */
const TWO = `interface A { w: number }
interface B { w: number; s?: string }
const a: A = { w: 1 };
const list: B[] = [];
list.push(a);
a.w = 5;
console.log(list[0] === a, list[0]);
`;
/** The same where one type requires what the other lets a record lack. */
const REQUIRED = `interface S { w: number; s: string }
interface W { w: number; s?: string }
const e: S = { w: 1, s: "x" };
const out: W[] = [];
out.push(e);
e.w = 5;
console.log(out[0] === e, out[0]);
`;
/** A record without \`s\` that a type guard calls an S. */
const LIE = `${REQUIRED}const isS = (x: W): x is S => x.w > 0;
const bare: W = { w: 7 };
`;
/** The other way to such a record, without a wrong guard or cast. */
const CLEARED = `${REQUIRED}out[0]!.s = undefined;
const d: S = { w: 0, s: "d" };
`;
const LIE_OUT = `true { w: 5, s: 'x' }\n`;
const STOPS = { text: /a record gives undefined where its type says a value/, stdout: LIE_OUT };

const WIDENED = `type A = { enabled?: boolean; n?: number };
type W = A & { max?: number };
const o: A = { enabled: false, n: 1 };
`;
const ITEM = `interface Base { id: string }
interface Item extends Base { label?: string }
const it: Item = { id: "a", label: "L" };
`;

const MATCH: Row[] = [
  // Programs other test files kept as refused for their copy, now one shape.
  row("were-refused-kept-literal", `type Opt = { value: string; label?: string; hint?: string };
let kept: Opt[] = [];
const show: (o: { message: string; options: Opt[] }) => void = (o) => { kept = o.options; };
const opt = { value: "a" as const, label: "A" };
show({ message: "m", options: [opt, { value: "b" as const, label: "B" }] });
opt.label = "Z";
console.log(JSON.stringify(kept));`),
  row("were-refused-set", `${WIDENED}const seen = new Set<object>();
function f(p: W): void { seen.add(p); }
f(o);
console.log(seen.has(o), o, JSON.stringify(o));`),
  row("were-refused-weakmap", `${WIDENED}const wm = new WeakMap<object, number>();
function f(p: W): void { wm.set(p, 7); }
f(o);
console.log(wm.get(o));`),
  row("were-refused-object", `${WIDENED}let last: object | null = null;
function f(p: W): void { last = p; }
function isLast(x: object): boolean { return last === x; }
f(o);
console.log(isLast(o));`),
  { ...row("were-refused-modules", `import { f, isLast, seen, wm } from "./w.ts";
import type { A } from "./types.ts";
const o: A = { enabled: false, n: 1 };
f(o);
console.log(seen.has(o), wm.get(o), isLast(o), o);`), files: {
    "types.ts": "export type A = { enabled?: boolean; n?: number };\nexport type W = A & { max?: number };\n",
    "w.ts": `import type { W } from "./types.ts";
export const seen = new Set<object>();
export const wm = new WeakMap<object, number>();
let last: object | null = null;
export function f(p: W): void { seen.add(p); wm.set(p, 7); last = p; }
export function isLast(x: object): boolean { return last === x; }
`,
  } },
  row("were-refused-local", `type A = { n: number };
type B = { n: number; m?: number };
const a: A = { n: 0 };
const b: B = a;
b.n = 2;
console.log(a.n);`),
  row("were-refused-result", `${ITEM}interface Store { m<T>(t: string): T; n: number }
const s = { m(t: string) { const b: Base = it; return b; }, n: 1 } as Store;
console.log(s.m<Item>("").label ?? "none");`),
  row("were-refused-param-write", `${ITEM}interface Store { set<T extends Base>(x: T): void; n: number }
const s: Store = { set(x: Base) { x.id = "new"; }, n: 1 };
s.set(it);
console.log(it.id);`),
  row("were-refused-param-push", `${ITEM}interface Store { add<T extends Base>(x: T[]): number; n: number }
const s: Store = { add(x: Base[]) { x.push({ id: "z" }); return x.length; }, n: 1 };
const its: Item[] = [it];
console.log(s.add(its), its.length, its);`),
  row("wider", `${TWO}const first = list[0]!;\nconsole.log(Object.keys(first), "s" in first, JSON.stringify(list), { ...first });`),
  row("required", `${REQUIRED}console.log(e.s.length, out[0]!.s?.length);`),
  row("set-of-both", `${TWO}const seen = new Set<B>([a]);\nconsole.log(seen.has(a), seen.has({ w: 5 }), new Map<B, number>([[a, 1]]).get(a));`),
  // A list that may be missing is tested when it is read (GH #1199): the test makes no record (record-order/makers.ts).
  row("in-a-list-that-may-be-missing", `interface A { w: number; n: number[] }
interface B { w: number; n: number[]; s?: string }
const a: A = { w: 1, n: [1] };
const by = new Map<string, B[]>([["m", []]]);
by.get("m")!.push(a);
a.w = 7;
const f = (m: string): string => {
  try { let out = ""; for (const b of by.get(m)!.values()) { b.s = "x"; out += b.w + "/" + (b === a); } return out + by.get(m)!.length; } catch (e) { return (e as Error).name; }
};
console.log(f("m"), f("q"), a);`),
  row("written-through-either", `${TWO}const b = list[0]!;\nb.w = 8;\nb.s = "new";\nconsole.log(a, a.w, Object.keys(a), JSON.stringify(a));`),
  row("explicit-undefined", `${TWO}const u: B = { w: 2, s: undefined };\nlist.push(u);\nconsole.log(list, Object.keys(u), Object.keys(a), "s" in u, "s" in a);`),
  row("frozen", `interface A { readonly w: number }
interface B { readonly w: number; readonly s?: string }
const made = new Map<number, A>();
const get = (w: number): A => { const had = made.get(w); if (had !== undefined) return had; const h: A = Object.freeze({ w }); made.set(w, h); return h; };
const wide = (w: number): B => get(w);
console.log(wide(1) === wide(1), wide(1), Object.isFrozen(wide(2)), Object.keys(wide(2)));`),
  row("listed-keys", `interface Field { readonly name: string; readonly width: number }
interface Choice { readonly name: string; readonly width: number; readonly names?: string }
const describe = (f: Field): string => f.name + " " + Object.keys(f).join(",");
const c: Choice = { name: "team", width: 5, names: "red" };
console.log(describe(c));`),
  row("three-types", `${TWO}interface C { w: number; s?: string; t?: boolean }\nconst c: C[] = [];\nc.push(a);\nconst l: B[] = [];\nconst d: C = { t: true, w: 3 };\nc.push(d);\nfor (const x of c) l.push(x);\nconsole.log(c[0] === a, c, l[1] === d, l);`),
  row("key-order", `interface S { w: number; g?: boolean; s: string }
interface W { s?: string; w: number; g?: boolean }
const p: W = { w: 1, g: true };
const e: S = { ...p, s: "last" };
const out: W[] = [];
out.push(e);
e.w = 4;
console.log(out[0] === e, out, Object.keys(e), JSON.stringify(out));`),
  row("union-of-two", `interface A { n: number }
interface B { n: number; s?: string }
const val = (h: number | A | B): number => (typeof h === "number" ? h : h.n);
const b: B = { n: 2, s: "b" };
console.log(val(1), val({ n: 3 }), val(b));`),
  // The one above builds without a family since GH #1133; this one does not.
  row("union-of-two-told-apart", `interface A { n: number }
interface B { n: number; s?: string }
const val = (h: number | A | B): number => (typeof h === "number" ? h : h.n);
const a: A = { n: 2 };
const list: B[] = [{ n: 1, s: "b" }];
list.push(a);
a.n = 5;
console.log(val(1), val(a), val(list[0]!), val(list[1]!), list[1] === a, list);`),
  row("union-by-a-third-type", `${REQUIRED}interface A { w: number }
const a: A = { w: 2 };
out.push(a);
a.w = 3;
const val = (x: number | A | S): number => (typeof x === "number" ? x : x.w);
console.log(val(1), val(a), val(e), out);`),
  row("union-with-another", `${REQUIRED}interface K { kind: string; k: number }
const isK = (x: W | K): x is K => "kind" in x;
const all: (W | K)[] = [e, { kind: "k", k: 2 }];
for (const x of all) if (isK(x)) console.log(x.k); else console.log(x.w, x === e);`),
  row("destructured", `${REQUIRED}const { s, ...rest } = e;\nconst { s: t = "none", w } = out[0]!;\nlet v = "";\n({ s: v } = e);\nconsole.log(s, rest, t, w, v, Object.values(e), Object.entries(out[0]!).length);`),
  row("spread", `${REQUIRED}interface T { w: number; s: string; x: number }\nconst t: T = { ...e, x: 1 };\nconst o = out[0]!;\nconst u: W = { ...o, w: 0 };\nconsole.log(t, u, { ...u, ...e });`),
  row("compound", `interface S { w: number; n: number }
interface W { w: number; n?: number }
const e: S = { w: 1, n: 1 };
const out: W[] = [];
out.push(e);
e.n += 2;
e.n++;
const k = "n";
e[k] *= 2;
console.log(out[0] === e, out[0]!.n ?? 0, e.n, out);`),
  row("text", `${REQUIRED}console.log(String(e), \`\${e}\`, e !== out[0], out.indexOf(e), out.includes(e));`),
  // Gap 2: one body for both would read \`held\` as the first caller's type.
  ...["show(s); show(w);", "show(w); show(s);"].map((calls, i) => row(`generic-${i}`, `interface S { k: number; held: boolean }
interface W { k: number; held?: boolean }
const s: S = { k: 1, held: true };
const all: W[] = [];
all.push(s);
s.k = 2;
const w: W = { k: 3 };
const show = <T,>(x: { k: number; held: T }): void => { console.log(x.held); };
const pick = <T, K extends keyof T>(x: T, key: K): void => { console.log(x[key]); };
${calls.replace("show(w)", "show(w as { k: number; held: boolean | undefined })")}
pick(w, "held");
pick(s, "held");
console.log(all[0] === s);`)),
  row("in-a-callback", `${REQUIRED}const each = (f: (x: W) => string): string => out.map(f).join();\nconst take = (x: S): string => x.s;\nconsole.log(each((x) => x.s ?? "none"), [e].map(take));`),
  row("cloned", `${REQUIRED}const bare: W = { w: 7 };
const c = structuredClone(bare);
console.log(c, structuredClone(e), structuredClone(out), Object.keys(c), JSON.stringify(c), "s" in c, structuredClone(e).s);`),
  row("as-any", `${TWO}const u: B = { w: 2, s: undefined };
const d: any = a;
const x: any = u;
console.log(d, x, Object.keys(d), Object.keys(x), "s" in d, "s" in x, JSON.stringify([d, x]), d.w);
for (const k in d) console.log(k);`),
  row("key-set-late", `${TWO}const b = list[0]!;
b.s = undefined;
console.log(a, Object.keys(a));
delete b.s;
console.log(a, Object.keys(a));`),
  row("looped", `${REQUIRED}for (const [k, v] of Object.entries(out[0]!)) console.log(k, v);
for (const k in e) console.log(k);
console.log(Object.values(e), Object.entries(e));`),
  row("null-beside", `interface A { w: number; n: string | null }
interface B { w: number; n: string | null; m?: boolean | null }
const a: A = { w: 1, n: null };
const list: B[] = [];
list.push(a);
a.w = 5;
list[0]!.m = null;
console.log(list[0] === a, list, a.n === null, list[0]!.m === null);`),
  row("closed-slot-too", `${TWO}interface Api { get<T extends string>(k: T): B; v: number }
const api: Api = { get(k: string): B { return { w: k.length, s: k }; }, v: 1 };
list.push(api.get("ab"));
console.log(list);`),
  row("crossed-too", `/// <reference path="./g.d.ts" />
${TWO}const made = { n: 4 };
(globalThis as unknown as Record<string, unknown>).f = (x: number): { n: number } | number => (x > 0 ? made : x);
const r = f(1);
const s = f(-2);
if (typeof r !== "number") r.n++;
console.log(r === made, made.n, s);`, { files: { "g.d.ts": "declare function f(x: unknown): { n: number } | number;\n" } }),
  // No lowering may be left out because a TYPE refused the program: the read of
  // the union is refused without sharing, and the lowering that shares the
  // tuple builds, because it puts \`h\` on the dynamic arm.
  row("refused-by-type-then-shared", `interface A { n: number }
interface B { n: number; s?: string }
type U = number | A | B;
const raw: any = JSON.parse(process.argv.length > 50 ? "5" : "{\\"n\\":7}");
type P = [number, number];
const get = (k: number): P | undefined => (k > 0 ? [k, 2] : undefined);
const pick = (xs: number[], v: any): any => (xs.push(1), v);
const h = pick(get(process.argv.length) ?? [3], raw) as U;
if (typeof h !== "number") h.n = 9;
console.log(typeof h === "number" ? h : h.n, raw.n, h === raw);`, { nodeTypes: true }),
  // A key that is there and holds undefined, and one that is not there.
  row("spread-undefined", `${CLEARED}const t = { ...d, ...e };\nconsole.log(t, "s" in t);`),
  row("spread-by-each-type", `${REQUIRED}const d: S = { w: 0, s: "d" };
const u: W = { w: 2, s: undefined };
const m = (a: W, b: W): W => ({ ...a, ...b });
const n = (a: S, b: W): W => ({ ...a, ...b });
const o = (a: W, b: S): W => ({ ...a, ...b });
const p = (a: S, b: W): { w: number; s?: string; x: number } => ({ ...a, ...b, x: 1 });
console.log(m(d, u), n(d, u), o(d, u as S), p(d, u));
console.log(m(d, { w: 3 }), o(d, { w: 4 } as W as S), Object.keys(m({ w: 5 }, { s: undefined, w: 6 })));`),
  row("spread-of-written", `interface Cfg { name: string; size?: number }
interface Full { name: string; size: number }
const base: Full = { name: "d", size: 1 };
const seen: Cfg[] = [];
seen.push(base);
base.size = 2;
const fill = (c: Cfg): Full => ({ ...base, ...c });
console.log(seen[0] === base, fill({ name: "m", size: undefined }), fill({ name: "n" }));`),
  row("spread-partial", `interface Cfg { name: string; size?: number; on?: boolean }
type Full = Required<Cfg>;
const base: Full = { name: "d", size: 1, on: true };
const fill = (c: Cfg): Full => ({ ...base, ...c });
const seen: Cfg[] = [];
seen.push(base);
base.size = 2;
console.log(seen[0] === base, fill({ name: "n" }), fill({ name: "n", size: 5 }));
const z = fill({ name: "m", size: undefined });
console.log(Object.keys(z), z);`),
  row("spread-of-maybe", `${CLEARED}const fill = (o?: W): W => ({ ...d, ...o });
const same = (o?: S): S => ({ ...d, ...o });
console.log(fill(), fill({ w: 2 }), fill({ w: 3, s: "z" }), fill({ w: 4, s: undefined }), same(), same(e));`),
  row("spread-after-maybe", `${CLEARED}const f = (o: W | undefined, x: W): W => ({ ...o, ...x });
const b: W = { w: 3 };
const u: W = { w: 2, s: undefined };
console.log(f(d, b), f(undefined, b), f(d, u));`),
  row("assigned", `${CLEARED}console.log(Object.assign(d, e), Object.keys(d));`),
  row("values-without-the-key", `${LIE}const l = bare as S;\nconsole.log(Object.values(l), Object.entries(l), Object.values(out[0]!));`),
  row("captured-without-the-key", `${LIE.replace(/interface (\w) /g, "type $1 = ")}const keys = (m: Record<string, string | number>): string[] => Object.keys(m);\nconsole.log(keys(bare as S), keys(e));`),
  row("captured-undefined", `type S = { a: string; s: string };
type W = { a: string; s?: string };
const e: S = { a: "1", s: "x" };
const out: W[] = [];
out.push(e);
e.a = "5";
const u: W = { a: "2", s: undefined };
const bare: W = { a: "3" };
const count = (m: Record<string, string | undefined>): number => Object.keys(m).length;
console.log(out[0] === e, count(e), count(u), count(bare));`),
  row("guarded", `${REQUIRED}const bare: W = { w: 7 };
const len = (x: W): number => { if (x.s === undefined) x.s = "new"; return x.s.length; };
const up = (x: W): string => (x.s !== undefined ? x.s.toUpperCase() : "none");
const fill = (x: W): number => { x.s ??= "filled"; return x.s.length; };
console.log(up(bare), up(e), len(bare), len(e), fill({ w: 1 }), fill(e), bare);
const clear = (x: W): void => { x.s = undefined; };
try { if (bare.s !== undefined) { clear(bare); console.log(bare.s.length); } } catch (x) { console.log((x as Error).message); }`),
  row("forwarded-too", `${TWO}interface Api { m<T>(x: T): T; readonly version: number }
const m = <T,>(x: T): T => x;
const api: Api = { get m() { return m; }, version: 1 };
console.log(api.m(3) + 1, api.m(a) === list[0], api.m("a").length);`),
];

const STOP: Row[] = [
  row("read", `${LIE}if (isS(bare)) console.log(bare.s);`, { fence: STOPS }),
  row("read-in-try", `${LIE}try { if (isS(bare)) { const t: string = bare.s; console.log(t); } } catch { console.log("caught"); }`, { fence: STOPS }),
  row("read-by-key", `${LIE}if (isS(bare)) console.log(bare["s"] + "!");`, { fence: STOPS }),
  row("destructured-in-try", `${LIE}try { if (isS(bare)) { const { s } = bare; console.log(s); } } catch { console.log("caught"); }`, { fence: STOPS }),
  row("assigned-pattern", `${LIE}let v = "";\nif (isS(bare)) { ({ s: v } = bare); console.log(v); }`, { fence: STOPS }),
  row("parameter-pattern", `${LIE}const f = ({ s }: S): string => s + "!";\nif (isS(bare)) console.log(f(bare));`, { fence: STOPS }),
  row("spread-into-a-type", `${LIE}interface T { w: number; s: string; x: number }\nif (isS(bare)) { const t: T = { ...bare, x: 1 }; console.log(t); }`, { fence: STOPS }),
  row("compound-write", `${REQUIRED.replaceAll("s: string", "s: string; n: number").replace("s?: string", "s?: string; n?: number").replace('s: "x"', 's: "x", n: 1')}const isS = (x: W): x is S => x.w > 0;
const bare: W = { w: 7 };
const more = (x: S): void => { x.n += 1; };
more(e);
if (isS(bare)) { more(bare); console.log(bare.w); }`, { fence: { ...STOPS, stdout: "true { w: 5, s: 'x', n: 1 }\n" } }),
  row("cloned", `${LIE}if (isS(bare)) { const t: string = structuredClone(bare).s; console.log(t); }`, { fence: STOPS }),
  row("generic", `${LIE}const g = <T extends S>(x: T): string => x.s + "!";\nif (isS(bare)) console.log(g(bare));`, { fence: STOPS }),
  row("through-an-adapter", `${LIE}const take = (x: S): string => x.s + "!";\nconst call = (f: (x: S, n: number) => string | number, x: S): string | number => f(x, 1);\nif (isS(bare)) console.log(call(take, bare));`, { fence: STOPS }),
  row("written-undefined", `${CLEARED}console.log(e.s);`, { fence: STOPS }),
  row("values", `${CLEARED}console.log(Object.values(e).length);`, { fence: STOPS }),
  row("entries", `${CLEARED}for (const [k, v] of Object.entries(e)) console.log(k, v);`, { fence: STOPS }),
  row("values-of-a-guarded", `${LIE}bare.s = undefined;\ntry { if (isS(bare)) console.log(Object.values(bare).length); } catch { console.log("caught"); }`, { fence: STOPS }),
  row("spread-undefined-then-read", `${CLEARED}const t = { ...d, ...e };\nconst n: string = t.s;\nconsole.log(n);`, { fence: STOPS }),
  row("spread-undefined-into-a-type", `${CLEARED}const t: { w: number; s: string; x: number } = { ...d, ...e, x: 1 };\nconsole.log(t);`, { fence: STOPS }),
  row("spread-of-maybe-into-a-type", `${CLEARED}const f = (o?: S): { w: number; s: string; x: number } => ({ ...d, ...o, x: 1 });\nconsole.log(f(e));`, { fence: STOPS }),
  // (a field that no type of the family requires)
  row("spread-undefined-of-an-optional", `${REQUIRED.replaceAll("string }", "string; n?: number }")}const d = { w: 0, s: "d", n: 9, x: 1 };
const f = (o: S): { w: number; s: string; n: number; x: number } => ({ ...d, ...o });
e.n = undefined;
try { console.log(f(e)); } catch { console.log("caught"); }`, { fence: STOPS }),
  row("captured-by-key", `type S = { a: string; s: string };
type W = { a: string; s?: string };
const e: S = { a: "1", s: "x" };
const out: W[] = [];
out.push(e);
e.a = "5";
console.log(out[0] === e);
out[0]!.s = undefined;
const n = (m: Record<string, string>): number => Object.keys(m).length;
console.log(n(e));`, { fence: { ...STOPS, stdout: "true\n" } }),
];

const S125 = /SC1090/;
const REFUSED: Row[] = [
  row("own-toString", `interface A { w: number; toString: string }
interface B { w: number; toString: string; s?: string }
const a: A = { w: 1, toString: "t" };
const list: B[] = [];
list.push(a);
a.w = 5;
console.log(list[0] === a);`, { refuses: S125, refusesText: /would hold a COPY/ }),
  row("two-types-for-one-name", `interface A { w: number; s?: string }
interface B { w: number; s: number }
interface C { w: number }
const a: C = { w: 1 };
const as: A[] = [];
const bs: B[] = [];
as.push(a);
a.w = 5;
const b: B = { w: 1, s: 2 };
const cs: C[] = [];
cs.push(b);
b.w = 6;
console.log(as[0] === a, cs[0] === b, bs.length);`, { refuses: S125, refusesText: /would hold a COPY/ }),
  // The same where both types have the field as optional.
  ...[["", "number", "string"], ["-of-arrays", "number[]", "string[]"], ["-of-nested", "number[]", "number[][]"]].map(([id, one, other]) => row(`two-types-in-two-pairs${id}`, `interface C { w: number }
interface D { w: number; s?: ${one} }
interface A { w: number; s?: ${other} }
const c: C = { w: 1 };
const ds: D[] = [];
const as: A[] = [];
ds.push(c);
as.push(c);
c.w = 5;
console.log(as[0] === c, ds[0] === c, c, as.length, ds[0]!.w);`, { refuses: S125 })),
  row("record-in-a-field", `interface A { w: number; in: { x: number } }
interface B { w: number; in: { x: number }; s?: string }
const a: A = { w: 1, in: { x: 1 } };
const list: B[] = [];
list.push(a);
a.w = 5;
console.log(list[0] === a);`, { refuses: S125, refusesText: /would hold a COPY/ }),
  // A field that may be null, required in one type and optional in the other.
  ...([["null-where-required", "string", "\"x\""], ["null-array-where-required", "number[]", "[1]"]] as const).map(([id, type, value]) => row(id, `interface A { w: number; n: ${type} | null }
interface B { w: number; n?: ${type} | null }
const a: A = { w: 1, n: ${value} };
const list: B[] = [];
list.push(a);
a.w = 5;
console.log(list[0] === a);`, { refuses: S125, refusesText: /would hold a COPY/ })),
  // Array fields whose elements are not of one scalar type, the same in both.
  ...([
    ["elements-of-two-types", "number[]", "(number | null)[]", "[1]"],
    ["array-and-tuple", "[number, number]", "number[]", "[1, 2]"],
    ["nested-of-two-types", "number[][]", "(number | null)[][]", "[[1]]"],
    ["array-of-records", "{ x: number }[]", "{ x: number }[]", "[{ x: 1 }]"],
    ["array-of-unions", "(number | string)[]", "(number | string)[]", "[1]"],
    ["two-arrays", "number[] | string[]", "number[] | string[]", "[1]"],
    ["two-tuples", "[number, string]", "[number, string]", "[1, \"a\"]"],
  ] as const).map(([id, one, other, value]) => row(id, `interface A { w: number; n: ${one} }
interface B { w: number; n: ${other}; s?: string }
const a: A = { w: 1, n: ${value} };
const list: B[] = [];
list.push(a);
a.w = 5;
console.log(list[0] === a);`, { refuses: S125, refusesText: /would hold a COPY/ })),
  // Gap 3: a value that was the other arm's could be taken for the family's.
  row("json-into-a-union", `${REQUIRED}interface O { w: number; o: number }
const x = JSON.parse('{"w":1,"o":2}') as S | O;
console.log("o" in x ? x.o : x.s);`, { refuses: S125, refusesText: /would hold a COPY/ }),
  // The runtime makes the record, with no note of its keys.
  row("made-by-the-runtime", `interface Q { status: string; value: number; note?: string }
const list: Q[] = [];
const [r] = await Promise.allSettled([Promise.resolve(1)]);
if (r!.status === "fulfilled") {
  list.push(r!);
  r!.value = 5;
  console.log(list[0]!.value);
}`, { refuses: S125, refusesText: /would hold a COPY/ }),
];

/** Programs that build without families, one for each lowering that may build
 * them: none may be lowered with families, and none may change. */
const CHOICE = `interface Handle { readonly name: string; readonly width: number }
interface Choice { readonly name: string; readonly width: number; readonly names?: string }
`;
const skipped = (body: string): string => `interface A { n: number }
interface B { n: number; s?: string }
type U = number | A | B;
const raw: any = JSON.parse(process.argv.length > 50 ? "5" : "{\\"n\\":7}");
type P = [number, number];
const get = (k: number): P | undefined => (k > 0 ? [k, 2] : undefined);
const pick = (xs: number[], v: any): any => (xs.push(1), v);
${body}`;
const ENTERS = "const h = pick(get(process.argv.length) ?? [3], raw) as U;";
const LOGS = "console.log(typeof h === \"number\" ? h : h.n, h === raw);";
const KEPT: { id: string; src: string }[] = [
  { id: "a-copy-nobody-sees", src: "interface A { w: number }\ninterface B { w: number; s?: string }\nconst a: A = { w: 1 };\nconst b: B = a;\nconsole.log(b.w);" },
  { id: "an-array-nobody-tells-apart", src: "interface S { w: number; held: boolean[] }\ninterface W { w: number; held?: boolean[] }\nconst e: S = { w: 1, held: [true] };\nconst out: W[] = [];\nout.push(e);\ne.held.push(false);\nconsole.log(out, out[0]!.held === e.held);" },
  // (an `any[]` is no field of a family, and this program needs none)
  { id: "an-array-of-any", src: "interface A { w: number; n: any[] }\ninterface B { w: number; n: any[]; s?: string }\nconst a: A = { w: 1, n: [1] };\nconst list: B[] = [];\nlist.push(a);\na.w = 5;\nconsole.log(list[0] === a);" },
  { id: "a-result-that-stops", src: `${CHOICE}interface Api { choice(name: string): Choice; readonly version: number }
const cache = new Map<string, Handle>();
const handle = (name: string): Handle => {
  const had = cache.get(name); if (had !== undefined) return had;
  const h: Handle = Object.freeze({ name, width: 5 }); cache.set(name, h); return h;
};
const api: Api = { choice(name: string) { return handle(name); }, version: 1 };
const c = api.choice("team");
console.log(c.name, c.width, api.choice("team") === c);` },
  // No lowering may be skipped because a type refused the program: the plain
  // one refuses the read of the union, and the one that shares the tuple builds.
  { id: "shared-d3", src: skipped(`${ENTERS}\nif (typeof h !== "number") h.n = 9;\nconsole.log(typeof h === "number" ? h : h.n, raw.n, h === raw);`) },
  { id: "shared-d4", src: skipped(`${ENTERS}\n${LOGS}`) },
  { id: "shared-d6", src: skipped(`const f = (): void => { ${ENTERS}\n${LOGS} };\nf();`) },
  { id: "closed", src: `${CHOICE}interface Api { get<T extends string>(k: T): Choice; v: number }
const api: Api = { get(k: string) { return { name: k, width: 1 }; }, v: 1 };
const h: Handle = api.get("ab");
console.log(h.name);` },
  { id: "javascript", src: "import { f } from \"./other.js\";\ninterface A { w: number }\ninterface B { w: number; s?: string }\nconst a: A = { w: 1 };\nconst b: B = a;\nconsole.log(f(b.w));" },
];

describe.each(["wasm", "wasm-native"] as const)("record families on %s", (backend) => {
  test.each(MATCH)("$id matches Node", (r) => check(r, backend), 120_000);
  test.each(STOP)("$id stops by name", (r) => check(r, backend), 120_000);
  test.each(REFUSED)("$id is still refused", (r) => check(r, backend), 120_000);
});

describe("which lowering a program gets", () => {
  let dir: string;
  beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "families-")); });
  afterAll(() => rm(dir, { recursive: true, force: true }));
  afterEach(() => vi.restoreAllMocks());

  /** Builds the program; says how many lowerings had families. */
  async function build(id: string, src: string): Promise<{ bytes: Buffer | null; text: string; asked: number }> {
    const entry = join(dir, `${id}.ts`);
    await writeFile(entry, `${src.includes("process.") ? "declare const process: { argv: string[] };\n" : ""}${src}\nexport {};\n`);
    if (id === "javascript") await writeFile(join(dir, "other.js"), "export const f = (x) => x + 1;\n");
    const asked = vi.spyOn(RecordFamilies.prototype, "get");
    const outPath = join(dir, `${id}.wasm`);
    const r = await compile(entry, { outPath, outDir: dir, backend: "wasm" });
    const n = asked.mock.calls.length;
    asked.mockRestore();
    return { bytes: r.ok ? readFileSync(outPath) : null, text: r.ok ? "" : r.diagnostics.map((d) => `${d.message}\n${d.hint}`).join("\n"), asked: n };
  }
  async function without(id: string, src: string): Promise<{ bytes: Buffer | null; text: string }> {
    const off = vi.spyOn(RecordFamilies.prototype, "on", "get").mockReturnValue(false);
    try { return await build(id, src); } finally { off.mockRestore(); }
  }

  test.each(KEPT)("$id is built as without families", async ({ id, src }) => {
    const now = await build(id, src);
    expect(now.text).toBe("");
    expect(now.asked).toBe(0);
    expect((await without(id, src)).bytes!.equals(now.bytes!)).toBe(true);
  }, 240_000);

  test.each(REFUSED)("$id says what it said without families", async ({ id, src }) => {
    const now = await build(id, src);
    expect(now.text).toBe((await without(id, src)).text);
  }, 240_000);

  /** One pair of types, as a refused lowering notes it. */
  function noted(): RecordFamilies {
    const w = { name: "w", type: { kind: "f64" } as const };
    const s = { name: "s", type: { kind: "string" } as const, optional: true as const };
    const shapes: Record<string, IrRecordShape> = { A: { id: "A", fields: [w] }, B: { id: "B", fields: [s, w] } };
    const r = new RecordFamilies(null);
    r.note([["A", "B"]], HERE, { shape: (id) => shapes[id] ?? null, arms: () => null });
    return r;
  }

  /** What FamilyChoice.first asks for and keeps, where `says` has the answer for a
   * lowering with the crossing and for one without. */
  function choose(says: { crossed?: Said; plain?: Said }, ambient: boolean, does?: (s: LowerSettings) => void): { asked: string[]; kept: string | null } {
    const asked: string[] = [];
    const lowered = (name: string, said: Said | undefined): LowerResult => {
      if (said === "throws") throw new Error(name);
      const stop = { code: "SC1090", message: "a stop", loc: { ...HERE, start: said === "stops-too" ? 1 : 2 } };
      return {
        module: said === undefined ? null : { functions: [], records: [], unions: [] },
        diagnostics: said === undefined ? [{ code: "SC1090", message: name, loc: HERE }] : [],
        runtimeFences: said === "stops" || said === "stops-too" ? [stop] : [],
        name,
      } as unknown as LowerResult;
    };
    const plain = { ...lowered("plain", undefined), runtimeFences: lowered("", "stops-too").runtimeFences };
    const off = new AmbientUnions(false);
    if (ambient) off.noteUse({ getSourceFile: () => ({ fileName: "main.ts" }), getStart: () => 0, end: 1 } as unknown as ts.Expression);
    const kept = new FamilyChoice({}, [{ result: plain, tupleArms: new TupleArms(false), crossing: false }], noted(), off).first({ slotsOf: () => [], lower: (s) => {
      expect(s.recordFamilies.on).toBe(true);
      does?.(s);
      asked.push(s.ambientUnions.on ? "crossed" : "plain");
      return lowered(asked.at(-1)!, s.ambientUnions.on ? says.crossed : says.plain);
    } });
    return { asked, kept: (kept as (LowerResult & { name: string }) | null)?.name ?? null };
  }

  test("one lowering with families, or two; with the crossing it only has to be whole by itself", () => {
    expect(choose({ plain: "builds" }, false)).toEqual({ asked: ["plain"], kept: "plain" });
    expect(choose({}, false)).toEqual({ asked: ["plain"], kept: null });
    // Nothing without the crossing is asked for what the crossed one is compared with.
    expect(choose({ crossed: "builds", plain: "builds" }, true)).toEqual({ asked: ["crossed"], kept: "crossed" });
    expect(choose({ plain: "builds" }, true)).toEqual({ asked: ["crossed", "plain"], kept: "plain" });
    expect(choose({}, true)).toEqual({ asked: ["crossed", "plain"], kept: null });
    // A compiler that fails there refuses the program as before.
    expect(choose({ crossed: "throws", plain: "throws" }, true)).toEqual({ asked: ["crossed", "plain"], kept: null });
  });

  test("no stop at run time that the plain lowering has not", () => {
    expect(choose({ plain: "stops" }, false).kept).toBeNull();
    expect(choose({ crossed: "stops", plain: "stops" }, true).kept).toBeNull();
    expect(choose({ plain: "stops-too" }, false).kept).toBe("plain");
  });

  test("nor beside closed slots", () => {
    const slots = Object.assign(Object.create(ClosedSlotChoice.prototype), { sites: { holds: () => false }, files: [], program: { getTypeChecker: () => ({}) }, loss: null }) as ClosedSlotChoice;
    const module = { functions: [], records: [], unions: [] };
    const result = { module, diagnostics: [], runtimeFences: [{ code: "SC1090", message: "a stop", loc: HERE }] } as unknown as LowerResult;
    const whole = (recordFamilies: RecordFamilies, base: LowerResult): boolean =>
      slots.isWhole(result, { ambientUnions: new AmbientUnions(false), tupleArms: new TupleArms(true), closedSlots: new ClosedSlots("generic"), recordFamilies }, base);
    expect(whole(new RecordFamilies(noted()), { ...result, module: null, runtimeFences: [] })).toBe(false);
    expect(whole(new RecordFamilies(noted()), { ...result, module: null })).toBe(true);
  });

  test("the first loss of the closed slots beside them is told, whatever the second lowering comes to", () => {
    // (At another place than the pair, so families do not lift it.)
    const refused = { module: null, diagnostics: [{ code: "SC1090", message: "refused", loc: { ...HERE, start: 1 } }], runtimeFences: [] } as unknown as LowerResult;
    /** `says`: the loss of the level that each lowering makes, in order. */
    const lossOf = (...says: (string | null)[]): { loss: string | null; built: LowerResult | null; lowered: number } => {
      const off = new AmbientUnions(false);
      off.noteUse({ getSourceFile: () => ({ fileName: "main.ts" }), getStart: () => 0, end: 1 } as unknown as ts.Expression);
      let lowered = 0;
      const slots = (): ClosedSlotChoice[] => {
        const level = { level: "generic", loss: null as string | null, note: () => {}, mayBuild: () => true, isWhole: () => {
          level.loss = says[lowered - 1]!;
          return false;
        } };
        return [level as unknown as ClosedSlotChoice];
      };
      const choice = new FamilyChoice({}, [{ result: refused, tupleArms: new TupleArms(false), crossing: false }], noted(), off);
      const built = choice.first({ slotsOf: slots, lower: () => {
        lowered++;
        return refused;
      } });
      return { loss: choice.loss, built, lowered };
    };
    expect(lossOf("one", "two")).toEqual({ loss: "one", built: null, lowered: 2 });
    expect(lossOf("one", null)).toEqual({ loss: "one", built: null, lowered: 2 });
    expect(lossOf(null, "two")).toEqual({ loss: "two", built: null, lowered: 2 });
    expect(lossOf(null, null)).toEqual({ loss: null, built: null, lowered: 2 });
  });

  test("a read that no check covers is found", () => {
    const union = { kind: "union", unionId: "U" } as const;
    const read = { kind: "unionNarrow", unionId: "U", tag: 1, type: { kind: "string" }, loc: HERE, value: { kind: "recordGet", obj: { kind: "varRef", localId: "a", type: { kind: "record", shapeId: "F" }, loc: HERE }, shapeId: "F", field: "s", type: union, loc: HERE } };
    const tested = new WeakSet<object>();
    const L = {
      shapes: { families: { shapes: ["F"], tested, isLoose: (_: unknown, f: string) => f === "s" }, get: () => ({ id: "F", fields: [{ name: "s", type: union, optional: true }] }) },
      unions: { get: () => ({ arms: [{ kind: "undefinedT" }, { kind: "string" }] }) },
    } as unknown as Lowerer;
    const mod = { functions: [{ name: "f", body: [{ kind: "return", value: read, loc: HERE }] }] } as unknown as IrModule;
    expect(unsafeFamilies(L, mod)).toBe("a field read without a check");
    tested.add(read.value);
    expect(unsafeFamilies(L, mod)).toBeNull();
    // (a receiver is a copy, with a mark)
    Object.assign(mod.functions[0]!.body[0]!, { value: { ...read, undefRecv: "length" } });
    expect(unsafeFamilies(L, mod)).toBeNull();
  });

  test("none that the guard finds unsafe", () => {
    expect(choose({ crossed: "builds", plain: "builds" }, true, (s) => { s.recordFamilies.unsafe = "a reason"; }).kept).toBeNull();
  });

  test("a program that needs families is refused without them", async () => {
    expect((await without("needs", TWO)).bytes).toBeNull();
    const now = await build("needs", TWO);
    expect(now.bytes).not.toBeNull();
    expect(now.asked).toBeGreaterThan(0);
  }, 240_000);
});
