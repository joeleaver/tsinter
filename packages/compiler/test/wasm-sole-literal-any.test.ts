/* What a call through a closed slot reads (SEMANTICS.md S173, GH #992): the
 * slot's result is one type for every call, and a call may read more than the
 * type parameter's constraint says. MATCH rows give an `any` (or no object at
 * all) there and equal Node. STOPS rows end by name, REFUSED rows are
 * refused: in each of them a value would lose a field, or be a copy where
 * Node shares it. More of the rule is in wasm-sole-literal.test.ts. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { analyze, compile } from "../src/index.js";
import { check, type Row } from "./two-lane-rows.js";

const ITEM = "interface Base { id: string }\ninterface Item extends Base { label?: string }\n";
const ONE = `${ITEM}interface Store { one<T extends Base>(t: string): T; n: number }\n`;
const row = (id: string, src: string, more: Partial<Row> = {}): Row => ({ id, src: `${src}\nexport {};`, ...more });

const MATCH: Row[] = [
  // An `any` keeps what the call reads of it.
  row("json", `interface Base { id: string }
interface Store { parse<T extends Base>(t: string): T }
interface Item extends Base { label?: string }
const s: Store = { parse(t: string) { return JSON.parse(t); } };
const r = s.parse<Item>('{"id":"x","label":"L"}');
console.log(r.label ?? "none");`),
  row("lossextra", `interface Base { id: string }
interface Store { load<T extends Base>(id: string): T }
const db: Record<string, any> = { x: { id: "x", extra: 7 } };
const s: Store = { load(id: string) { return db[id]; } };
const r = s.load<{ id: string; extra?: number }>("x");
console.log(r.id, r.extra);`),
  row("lossextrareq", `interface Base { id: string }
interface Store { load<T extends Base>(id: string): T }
const db: Record<string, any> = { x: { id: "x", extra: 7 } };
const s: Store = { load(id: string) { return db[id]; } };
const r = s.load<{ id: string; extra: number }>("x");
console.log(r.id, r.extra);`),
  row("typed", `interface Base { id: string }
interface Store { load<T extends Base>(id: string): T }
interface Item { id: string; extra: number }
const items: Item[] = [{ id: "x", extra: 7 }];
const s: Store = { load(id: string) { return items.find((i) => i.id === id) as any; } };
const r = s.load<{ id: string; extra?: number }>("x");
console.log(r.id, r.extra);`),
  row("objlit", `interface Base { id: string }
interface Store { mk<T extends Base>(t: string): T }
const s: Store = { mk(t: string) { return { id: t, extra: 7 } as any; } };
const r = s.mk<{ id: string; extra?: number }>("q");
console.log(r.id, r.extra);`),
  row("arr", `interface Base { id: string }
interface Store { all<T extends Base>(t: string): T[] }
interface Item extends Base { label?: string }
const s: Store = { all(t: string) { return JSON.parse(t); } };
const r = s.all<Item>('[{"id":"x","label":"L"}]');
console.log(r[0]!.label ?? "none");`),
  row("default", `interface Base { id: string }
interface Store { parse<T extends Base = Base & { label?: string }>(t: string): T }
const s: Store = { parse(t: string) { return JSON.parse(t); } };
const r = s.parse('{"id":"x","label":"L"}');
console.log(r.label ?? "none");`),
  row("optval", `interface Opts { a?: number }
interface Store { cfg<T extends Opts>(t: string): T }
const s: Store = { cfg(t: string) { return JSON.parse(t); } };
const r = s.cfg<{ a?: number; b?: string }>('{"a":1,"b":"B"}');
console.log(r.a, r.b);`),
  row("keys", `interface Base { id: string }
interface Store { parse<T extends Base>(t: string): T }
const s: Store = { parse(t: string) { return JSON.parse(t); } };
const r = s.parse<{ id: string; label?: string }>('{"id":"x","label":"L"}');
const { id, ...rest } = r;
console.log(id, rest.label, "label" in r);`),
  row("union", `interface Store { cfg<T extends { k: string } | null>(t: string): T }
const s: Store = { cfg(t: string) { return JSON.parse(t); } };
const r = s.cfg<{ k: string; b?: string }>('{"k":"a","b":"B"}');
console.log(r.k, r.b);`),
  row("unk", `${ONE}const s = { one(t: string) { return JSON.parse(t) as unknown; }, n: 1 } as Store;
console.log(s.one<Item>('{"id":"x","label":"L"}').label ?? "none");`),
  row("tupleany", `${ITEM}interface Store { one<T extends Base>(t: string): [T, number]; n: number }
const s: Store = { one(t: string) { return JSON.parse(t); }, n: 1 };
const [a, b] = s.one<Item>('[{"id":"x","label":"L"},3]');
console.log(a.label ?? "none", b);`),
  row("record", `${ITEM}interface Store { one<T extends Base>(t: string): Record<string, T>; n: number }
const s: Store = { one(t: string) { return JSON.parse(t); }, n: 1 };
console.log(s.one<Item>('{"k":{"id":"x","label":"L"}}')["k"]!.label ?? "none");`),
  row("partial", `interface Base { id: string }
interface Store { one<T extends Base>(t: string): Partial<T>; n: number }
const s: Store = { one(t: string) { return JSON.parse(t); }, n: 1 };
const r = s.one<{ id: string; label: string }>('{"id":"x","label":"L"}');
console.log(r.label ?? "none", r.id);`),
  row("intersect", `interface Base { id: string }
interface Store { one<T extends Base>(t: string): T & { at?: number }; n: number }
const s: Store = { one(t: string) { return JSON.parse(t); }, n: 1 };
const r = s.one<{ id: string; label?: string }>('{"id":"x","label":"L","at":4}');
console.log(r.label ?? "none", r.at);`),
  row("keyof", `interface Base { id: string }
interface Store { one<T extends Base, K extends keyof T>(x: T, k: K): T[K]; n: number }
const s: Store = { one(x: any, k: any) { return x[k]; }, n: 1 };
const r = s.one({ id: "x", sub: { a: 1, b: "B" } as { a: number; b?: string } }, "sub");
console.log(r.a, r.b ?? "none");`),
  row("nestedopt", `interface Base { sub: { a: number } }
interface Store { one<T extends Base>(t: string): T; n: number }
const s: Store = { one(t: string) { return JSON.parse(t); }, n: 1 };
const r = s.one<{ sub: { a: number; b?: string } }>('{"sub":{"a":1,"b":"B"}}');
console.log(r.sub.a, r.sub.b ?? "none");`),
  row("ingeneric", `${ONE}const s: Store = { one(t: string) { return JSON.parse(t); }, n: 1 };
function load<U extends Base>(t: string): U { return s.one<U>(t); }
console.log(load<Item>('{"id":"x","label":"L"}').label ?? "none");`),
  row("chain", `${ONE}const s: Store | undefined = { one(t: string) { return JSON.parse(t); }, n: 1 };
const m = new Map<string, Store>([["s", s]]);
console.log(m.get("s")?.one<Item>('{"id":"x","label":"L"}').label ?? "none", m.get("t")?.one<Item>("").label ?? "none");`),
  row("class", `class P { constructor(public id: string, public label?: string) {} hi(): string { return this.label ?? "none"; } }
interface Base { id: string }
interface Store { one<T extends Base>(t: string): T; n: number }
const p = new P("x", "L");
const s: Store = { one(t: string) { return p as any; }, n: 1 };
console.log(s.one<P>("x").hi(), s.one<P>("x") === p);`),
  row("chainconstraint", `${ITEM}interface Store { one<U extends Base, T extends U>(t: string): T; n: number }
const s: Store = { one(t: string) { return JSON.parse(t); }, n: 1 };
console.log(s.one<Item, Item>('{"id":"x","label":"L"}').label ?? "none");`),
  row("boxiface", `${ITEM}interface Box<T> { v: T; w?: number }
interface Store { one<T extends Base>(t: string): Box<T>; n: number }
const s: Store = { one(t: string) { return JSON.parse(t); }, n: 1 };
console.log(s.one<Item>('{"v":{"id":"x","label":"L"}}').v.label ?? "none");`),
  row("nested2", `${ITEM}interface Store { one<T extends Base>(): T; n: number }
const s: Store = { one() { return JSON.parse('{"id":"x","label":"L"}'); }, n: 1 };
function use(i: Item): string { return i.label ?? "none"; }
const o: { it: Item; l: Item[] } = { it: s.one<Item>(), l: [s.one<Item>()] };
console.log(use(o.it), use(o.l[0]!), [s.one<Item>()].map((x) => x.label).join());`),
  row("optmissing", `interface Base { id?: string }
interface Store { one<T extends Base>(): T; n: number }
const s: Store = { one() { return JSON.parse("{}"); }, n: 1 };
const r = s.one<{ id?: string; b?: number }>();
console.log("b" in r, Object.keys(r).length, r.id ?? "u", { ...r, z: 1 });`),
  // The function says `any` itself, or the constraint has no fields.
  row("jsonann", `interface Base { id: string }
interface Store { parse<T extends Base>(t: string): T }
interface Item extends Base { label?: string }
const s: Store = { parse(t: string): any { return JSON.parse(t); } };
const r = s.parse<Item>('{"id":"x","label":"L"}');
console.log(r.label ?? "none");`),
  row("lossann", `interface Base { id: string }
interface Store { load<T extends Base>(id: string): T }
const db: Record<string, any> = { x: { id: "x", extra: 7 } };
const s: Store = { load(id: string): any { return db[id]; } };
const r = s.load<{ id: string; extra?: number }>("x");
console.log(r.id, r.extra);`),
  row("nocons", `interface Store { parse<T>(t: string): T }
interface Item { id: string; label?: string }
const s: Store = { parse(t: string) { return JSON.parse(t); } };
const r = s.parse<Item>('{"id":"x","label":"L"}');
console.log(r.label ?? "none");`),
  row("obj", `interface Store { parse<T extends object>(t: string): T }
interface Item { id: string; label?: string }
const s: Store = { parse(t: string) { return JSON.parse(t); } };
const r = s.parse<Item>('{"id":"x","label":"L"}');
console.log(r.label ?? "none");`),
  row("empty", `interface Store { parse<T extends {}>(t: string): T }
interface Item { id?: string; label?: string }
const s: Store = { parse(t: string) { return JSON.parse(t); } };
const r = s.parse<Item>('{"id":"x","label":"L"}');
console.log(r.label ?? "none", r.id);`),
  row("cond", `interface Item { id: string; label?: string }
interface Store { one<T>(t: string): T extends string ? string : { v: T }; n: number }
const s: Store = { one(t: string) { return JSON.parse(t); }, n: 1 };
console.log(s.one<Item>('{"v":{"id":"x","label":"L"}}').v.label ?? "none");`),
  row("meta", `interface Meta { m: string }
interface Store { one<T>(t: string): { item: T; meta: Meta }; n: number }
const s: Store = { one(t: string) { return { item: JSON.parse(t), meta: JSON.parse('{"m":"M","x":1}') }; }, n: 1 };
const r = s.one<number>("4");
console.log(r.item + 1, r.meta.m);`),
  row("anybaseid", `interface Base { id: string }
interface Store { load<T extends Base>(id: string): T; n: number }
const db: any = { x: { id: "x", label: "L" } };
const s: Store = { load(id: string) { return db[id]; }, n: 1 };
console.log(s.load<Base>("x").id);`),
  // No object where the type parameter is: nothing to lose.
  row("null", `${ITEM}interface Store { one<T extends Base>(t: string): T | null; n: number }
const s: Store = { one(t: string) { return null; }, n: 1 };
console.log(s.one<Item>("x")?.label ?? "none", s.one<Item>("y"));`),
  row("throws", `${ONE}const s: Store = { one(t: string) { throw new Error("no " + t); }, n: 1 };
try { console.log(s.one<Item>("x").label); } catch (e) { console.log((e as Error).message); }`),
  row("optfield", `${ITEM}interface Store { page<T extends Base>(k: number): { k: number; first?: T }; n: number }
const s: Store = { page(k: number) { return { k }; }, n: 1 };
const r = s.page<Item>(4);
console.log(r.k, r.first?.label ?? "none", r);`),
  row("numtag", `interface Store { one<T>(x: number): { v: number; tag?: T }; n: number }
const s: Store = { one(x: number) { return { v: x }; }, n: 1 };
console.log(s.one<string>(3).v, s.one<string>(3).tag ?? "none", s.one<{ a: number }>(4).tag?.a ?? "none");`),
  // An argument whose other fields nothing asks for.
  row("parambase", `interface Base { id: string }
interface Store { name<T extends Base>(x: T): string; n: number }
const s: Store = { name(x: Base) { return x.id + "!"; }, n: 1 };
console.log(s.name({ id: "a" }), s.name({ id: "b", more: 3 }));`),
  // `T` is no void in any call, though the callback and the method are.
  row("onnum", `interface F { on<T>(cb: (x: T) => void): void }
const f: F = { on(cb: (x: any) => void) { cb(5); } };
const l: number[] = [];
f.on<number>((x) => { l.push(x); });
console.log(l);`),
  row("ontwo", `interface F { on<T>(cb: (x: T, y: number) => void): void }
const f: F = { on(cb: (x: any, y: number) => void) { cb(5, 6); } };
f.on<number>((x) => { console.log(x); });
f.on<number>((x, y) => { console.log(x, y); });
f.on(() => { console.log("none"); });`),
];

const STOPS: Row[] = [
  // A field the type leaves out, where the program lists the fields.
  row("stale", `${ONE}const s: Store = { one(t: string) { return JSON.parse(t); }, n: 1 };
const r = s.one<Item>('{"id":"x","label":"L"}');
const { id, ...rest } = r;
console.log(rest, "label" in r, Object.keys(r).join(), r, { ...r }, JSON.stringify(r));`, { fence: { text: /does not have exactly its typed slot's shape/, stdout: "" } }),
  row("orstring", `${ITEM}interface Store { one<T extends Base>(k: string): T | string; n: number }
const s: Store = { one(k: string) { return k === "s" ? "str" : JSON.parse('{"id":"x","label":"L"}'); }, n: 1 };
const r = s.one<Item>("o"), q = s.one<Item>("s");
console.log(typeof r === "string" ? r : r.label ?? "none", typeof q === "string" ? q : "obj");`, { fence: { text: /does not have exactly its typed slot's shape/, stdout: "" } }),
  // A callback typed at the constraint, given or giving more.
  row("cbbase", `${ITEM}interface Store { each<T extends Base>(f: (x: T) => string): string; n: number }
const items: Item[] = [{ id: "a", label: "L" }];
const s = { each(f: (x: Base) => string) { return f(items[0]!); }, n: 1 } as Store;
console.log(s.each<Item>((x) => x.label ?? "none"));`, { fence: { text: /function invoked through a '.*' slot/, stdout: "" } }),
  row("cbgives", `${ITEM}interface Store { make<T extends Base>(f: () => T): T; n: number }
const s: Store = { make(f: () => Base) { return f() as any; }, n: 1 };
console.log(s.make<Item>(() => ({ id: "a", label: "L" })).label ?? "none");`, { fence: { text: /function invoked through a '.*' slot/, stdout: "" } }),
];

const refused = (id: string, src: string): Row => row(id, src, { refuses: /SC1090|SC2002/ });
const REFUSED: Row[] = [
  // A typed value in the slot's narrower record.
  refused("castitem", `${ITEM}interface Store { load<T extends Base>(id: string): T; n: number }
const item: Item = { id: "x", label: "L" };
const s = { load(id: string) { return item; }, n: 1 } as Store;
console.log(s.load<Item>("x").label ?? "none");`),
  refused("castbase", `${ITEM}interface Store { load<T extends Base>(id: string): T; n: number }
const item: Item = { id: "x", label: "L" };
const s = { load(id: string): Base { return item; }, n: 1 } as Store;
console.log(s.load<Item>("x").label ?? "none");`),
  refused("annbase", `${ITEM}interface Store { load<T extends Base>(id: string): T; n: number }
const db: any = { x: { id: "x", label: "L" } };
const s = { load(id: string): Base { return db[id]; }, n: 1 } as Store;
console.log(s.load<Item>("x").label ?? "none");`),
  refused("partcast", `${ITEM}interface Store { one<T extends Base>(): Partial<T>; n: number }
const it: Item = { id: "x", label: "L" };
const s = { one() { return it; }, n: 1 } as Store;
console.log(s.one<Item>().label ?? "none");`),
  refused("asany", `${ITEM}interface Store { one<T extends Base>(): T; n: number }
const it: Item = { id: "x", label: "L" };
const s = { one() { return it; }, n: 1 } as Store;
const a: any = s.one<any>();
console.log(a.label ?? "none");`),
  // An `any` inside another object.
  refused("wrap", `${ITEM}interface Store { one<T extends Base>(t: string): { item: T; k: number }; n: number }
const s: Store = { one(t: string) { return { item: JSON.parse(t), k: 1 }; }, n: 1 };
const r = s.one<Item>('{"id":"x","label":"L"}');
console.log(r.item.label ?? "none", r.k);`),
  refused("tuple", `${ITEM}interface Store { one<T extends Base>(t: string): [T, number]; n: number }
const s: Store = { one(t: string) { return [JSON.parse(t), 3]; }, n: 1 };
const [a, b] = s.one<Item>('{"id":"x","label":"L"}');
console.log(a.label ?? "none", b);`),
  refused("promise", `${ITEM}interface Store { one<T extends Base>(t: string): Promise<T>; n: number }
const s: Store = { one(t: string) { return Promise.resolve(JSON.parse(t)); }, n: 1 };
console.log((await s.one<Item>('{"id":"x","label":"L"}')).label ?? "none");`),
  refused("map", `${ITEM}interface Store { one<T extends Base>(t: string): Map<string, T>; n: number }
const s: Store = { one(t: string) { return new Map<string, any>([["k", JSON.parse(t)]]); }, n: 1 };
console.log(s.one<Item>('{"id":"x","label":"L"}').get("k")!.label ?? "none");`),
  refused("closure", `${ITEM}interface Store { one<T extends Base>(t: string): () => T; n: number }
const s: Store = { one(t: string) { return () => JSON.parse(t); }, n: 1 };
console.log(s.one<Item>('{"id":"x","label":"L"}')().label ?? "none");`),
  // A copy, where the program writes to the value or compares it.
  refused("write", `${ITEM}interface Store { load<T extends Base>(id: string): T; n: number }
const items: Item[] = [{ id: "x", label: "L" }];
const s: Store = { load(id: string) { return items.find((i) => i.id === id) as any; }, n: 1 };
const r = s.load<Item>("x");
r.label = "changed";
console.log(items[0]!.label, r === items[0]);`),
  refused("writeany", `${ITEM}interface Store { load<T extends Base>(id: string): T; n: number }
const db: any = { x: { id: "x", label: "L" } };
const s: Store = { load(id: string) { return db[id]; }, n: 1 };
const r = s.load<Item>("x");
r.label = "changed";
console.log(db.x.label);`),
  refused("writeorig", `${ITEM}interface Store { load<T extends Base>(id: string): T; n: number }
const db: any = { x: { id: "x", label: "L" } };
const s: Store = { load(id: string) { return db[id]; }, n: 1 };
const r = s.load<Item>("x");
db.x.label = "changed";
console.log(r.label);`),
  refused("arrpush", `${ITEM}interface Store { all<T extends Base>(): T[]; n: number }
const db: any[] = [{ id: "x", label: "L" }];
const s: Store = { all() { return db; }, n: 1 };
s.all<Item>().push({ id: "y" });
console.log(db.length);`),
  refused("wrapwrite", `${ITEM}interface Store { one<T extends Base>(): { item: T }; n: number }
const c = { item: { id: "x", label: "L" } as any };
const s: Store = { one() { return c; }, n: 1 };
const r = s.one<Item>();
r.item = { id: "new" };
console.log(c.item.id);`),
  refused("optfieldkeep", `${ITEM}interface Store { page<T extends Base>(k: number): { k: number; first?: T }; n: number }
const kept: { k: number }[] = [{ k: 1 }];
const s: Store = { page(k: number) { return kept[0]!; }, n: 1 };
const r = s.page<Item>(4);
r.first = { id: "z", label: "Z" };
console.log(Object.keys(kept[0]!).join(), r.k);`),
  // The way in: the parameter is the constraint, the argument holds more.
  refused("echo", `${ITEM}interface Store { echo<T extends Base>(x: T): T; n: number }
const s: Store = { echo(x: Base) { return x as any; }, n: 1 };
const it: Item = { id: "a", label: "L" };
console.log(s.echo(it).label ?? "none");`),
  refused("paramprint", `interface Base { id: string }
interface Store { show<T extends Base>(x: T): void; n: number }
const s: Store = { show(x: Base) { console.log(x, Object.keys(x).join(), "label" in x, JSON.stringify(x)); }, n: 1 };
const it = { id: "a", label: "L" };
s.show(it);`),
  refused("paramcast", `${ITEM}interface Store { show<T extends Base>(x: T): string; n: number }
const s: Store = { show(x: Base) { return (x as Item).label ?? "none"; }, n: 1 };
const it: Item = { id: "a", label: "L" };
console.log(s.show(it));`),
  refused("paramany", `${ITEM}interface Store { show<T extends Base>(x: T): string; n: number }
const s: Store = { show(x: Base) { const y: any = x; return y.label ?? "none"; }, n: 1 };
const it: Item = { id: "a", label: "L" };
console.log(s.show(it));`),
  refused("paramwrite", `${ITEM}interface Store { set<T extends Base>(x: T): void; n: number }
const s: Store = { set(x: Base) { x.id = "new"; }, n: 1 };
const it: Item = { id: "a", label: "L" };
s.set(it);
console.log(it.id);`),
  refused("paramkeep", `${ITEM}interface Store { put<T extends Base>(x: T): void; get<T extends Base>(): T; n: number }
let held: Base | undefined;
const s: Store = { put(x: Base) { held = x; }, get() { return held as any; }, n: 1 };
const it: Item = { id: "a", label: "L" };
s.put(it);
console.log(s.get<Item>().label ?? "none");`),
  refused("paramkeepsame", `interface Base { id: string }
interface Store { put<T extends Base>(x: T): void; get<T extends Base>(x: T): boolean; n: number }
let held: Base | undefined;
const s: Store = { put(x: Base) { held = x; }, get(x: Base) { return held === x; }, n: 1 };
const it = { id: "a", label: "L" };
s.put(it);
console.log(s.get(it));`),
  refused("paramarr", `${ITEM}interface Store { all<T extends Base>(x: T[]): T; n: number }
const s: Store = { all(x: Base[]) { return x[0] as any; }, n: 1 };
const it: Item[] = [{ id: "a", label: "L" }];
console.log(s.all(it).label ?? "none");`),
  refused("paramarrpush", `${ITEM}interface Store { add<T extends Base>(x: T[]): number; n: number }
const s: Store = { add(x: Base[]) { x.push({ id: "z" }); return x.length; }, n: 1 };
const it: Item[] = [{ id: "a", label: "L" }];
console.log(s.add(it), it.length);`),
  refused("paramwrap", `${ITEM}interface Store { un<T extends Base>(x: { v: T }): T; n: number }
const s: Store = { un(x: { v: Base }) { return x.v as any; }, n: 1 };
const it: Item = { id: "a", label: "L" };
console.log(s.un({ v: it }).label ?? "none");`),
  refused("paramunion", `${ITEM}interface Store { un<T extends Base>(x: T | undefined): T; n: number }
const s: Store = { un(x: Base | undefined) { return x as any; }, n: 1 };
const it: Item = { id: "a", label: "L" };
console.log(s.un(it).label ?? "none");`),
  refused("paramclosure", `${ITEM}interface Store { un<T extends Base>(x: T): () => T; n: number }
const s: Store = { un(x: Base) { return () => x as any; }, n: 1 };
const it: Item = { id: "a", label: "L" };
console.log(s.un(it)().label ?? "none");`),
];

const SUITES: [string, Row[]][] = [["match", MATCH], ["stop", STOPS], ["refused", REFUSED]];
describe.each(["wasm", "wasm-native"] as const)("%s", (backend) => {
  for (const [kind, rows] of SUITES) test.each(rows.map((r) => ({ ...r, id: `any-${kind}-${r.id}` })))("$id", (r) => check(r, backend));
});

describe("the refusal and the report", () => {
  const API = `interface Api { get<T extends string>(k: T): string; n: number }
const a: Api = { get(k: string) { return k + "!"; }, n: 1 };
console.log(a.get("x"));
`;
  async function withMain<T>(src: string, use: (entry: string, dir: string) => Promise<T>): Promise<T> {
    const dir = mkdtempSync(join(tmpdir(), "tsinter-sole-any-"));
    try {
      writeFileSync(join(dir, "main.ts"), `${src}export {};\n`);
      return await use(join(dir, "main.ts"), dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  const build = (entry: string, dir: string): ReturnType<typeof compile> => compile(entry, { outPath: join(dir, "o.wasm"), outDir: dir, backend: "wasm" });

  test("coverage reports no blocker for a program that builds", async () => {
    // A generic literal in code nothing reaches: only coverage lowers it.
    await withMain(`${API}interface O { id<T>(x: T): T; v: number }
function unreached() { const o: O = { id: <T>(x: T) => x, v: 1 }; console.log("id" in o, Object.keys(o)); }
`, async (entry, dir) => {
      expect((await build(entry, dir)).ok).toBe(true);
      const { coverage } = analyze(entry, {});
      expect(coverage.diagnostics).toEqual([]);
      expect(coverage.stats.statementsFailed).toBe(0);
    });
  });

  test("the void hint comes after the diagnostic's own", async () => {
    await withMain(`${API}const f: () => void = () => 5;\nconst r: any = f();\nconsole.log(r);\n`, async (entry, dir) => {
      const r = await build(entry, dir);
      if (r.ok) throw new Error("built");
      expect(r.diagnostics[0]!.hint).toMatch(/^(?!the generic member).+; the generic member could compile, but at main\.ts:4 /s);
    });
  });
});
