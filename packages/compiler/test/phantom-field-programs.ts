/* The programs of wasm-gh1166-phantom-fields.test.ts (GH #1166). */
export const T = `type Val = number | boolean | string;
interface Tag<V extends Val = Val> { readonly kind: string; readonly ghost?: V }`;
/** The same, and it can be written to. */
const TW = T.replaceAll("readonly ", "");
/** Two instantiations, compared: refused where they are two shapes. */
export const NB = `const N: Tag<number> = { kind: "n" }, B: Tag<boolean> = { kind: "b" };
const f = (g: Tag): boolean => g === N || g === B;`;
/** A key that only the run knows is written on a dynamic object. */
const KEYED = `const o: any = {}; o["a" + "b"] = 1; console.log(f(N), f(B), o);`;

/** Equal Node, each a module of one program: nothing dynamic. */
export const STATIC = {
  "01-issue": `${T}
export const make = <V extends Val>(kind: string): Tag<V> => Object.freeze({ kind: kind });
export const N = make<number>("n"), B = make<boolean>("b"), O = make<never>("o");
export const is = (g: Tag | null | undefined): g is Tag => g === N || g === B || g === O;
export const num = (): Tag<number> => N;
console.log(is(num()), is(B), is({ kind: "n" }), is(undefined));`,
  "02-func-field": `type Val = number | boolean | string;
interface Tag<V extends Val = Val> { readonly kind: string; readonly ghost?: (v: V) => void }
export const make = <V extends Val>(kind: string): Tag<V> => Object.freeze({ kind: kind });
export const N = make<number>("n"), B = make<boolean>("b");
export const all: Tag<any>[] = [N, B];
export const same = (a: Tag<any>, b: Tag<any>): boolean => a === b;
console.log(all.length, same(N, N), same(N, B), all[0] === N);`,
  "03-list": `${T}
export const N: Tag<number> = { kind: "n" }, B: Tag<boolean> = { kind: "b" };
export const all: Tag[] = [N, B];
console.log(all.indexOf(N), all.includes(B), all[1] === B, all.map((t) => t.kind).join());`,
  "04-map": `${T}
export const N: Tag<number> = { kind: "n" }, B: Tag<boolean> = { kind: "b" };
export const m = new Map<string, Tag>(); m.set("n", N); m.set("b", B);
export const s = new Set<Tag>([N, B]);
console.log(m.get("n") === N, m.get("b") === N, s.has(B), s.size);`,
  "05-nested": `${T}
interface Box<V extends Val = Val> { readonly tag: Tag<V>; readonly n: number }
export const b: Box<number> = { tag: { kind: "n" }, n: 1 };
export const seen: Box[] = [];
seen.push(b);
console.log(seen[0] === b, seen[0]!.tag === b.tag, JSON.stringify(seen), seen);`,
  "06-class": `${T}
class Reg<V extends Val> { tags: Tag<V>[] = []; add(k: string): Tag<V> { const t: Tag<V> = { kind: k }; this.tags.push(t); return t; } }
export const r = new Reg<number>(), q = new Reg<string>();
export const a = r.add("a"), b = q.add("b");
export const has = (t: Tag): boolean => t === a || t === b;
console.log(has(a), has(b), has({ kind: "a" }), r.tags.length);`,
  "07-const-param": `interface Choice<C extends string = string> { readonly name: string; readonly ghost?: C }
export const choice = <const C extends string>(name: string, list: readonly C[]): Choice<C> => Object.freeze({ name: name + list.length });
export const a = choice("a", ["x", "y"]), b = choice("b", ["z"]), c = choice("c", []);
export const all: Choice[] = [a, b, c];
console.log(all[0] === a, all[1] === b, all[2] === c, all);`,
  "08-print": `${T}
export const make = <V extends Val>(kind: string): Tag<V> => Object.freeze({ kind: kind });
export const N = make<number>("n"), B = make<boolean>("b");
export const show = (g: Tag): void => { console.log(g, JSON.stringify(g), Object.keys(g), { ...g, z: 1 }, "ghost" in g, Object.isFrozen(g), g === N); };
show(N); show(B);`,
  "09-read": `${T}
export const N: Tag<number> = { kind: "n" }, B: Tag<boolean> = { kind: "b" };
export const f = (g: Tag): void => { console.log(g.ghost, g.ghost === undefined, g.ghost ?? "none", typeof g.ghost, g === N); if (g.ghost !== undefined) console.log("has", g.ghost); const { ghost, kind } = g; console.log(ghost, kind); };
f(N); f(B);`,
  "25-overload": `${T}
export const N: Tag<number> = { kind: "n" }, B: Tag<boolean> = { kind: "b" };
export const on: { t: Tag; f: (v: Val) => void }[] = [];
function listen<V extends Val>(t: Tag<V>, f: (v: V) => void): void { on.push({ t, f: f as (v: Val) => void }); }
function fire<V extends Val>(t: Tag<V>, v: V): void { for (const o of on) if (o.t === t) o.f(v); }
listen(N, (v) => console.log("num", v)); listen(B, (v) => console.log("bool", v));
fire(N, 3); fire(B, true);`,
  "29-generic-by-phantom": `${T}
export const N: Tag<number> = { kind: "n" }, B: Tag<string> = { kind: "b" };
export const slot = <V extends Val>(t: Tag<V>): { get(): V | undefined; set(v: V): void; of(g: Tag): boolean } => { let held: V | undefined; return { get: () => held, set: (v) => { held = v; }, of: (g) => g === t }; };
class Cell<V extends Val> { list: V[] = []; constructor(readonly tag: Tag<V>) {} }
export const a = slot(N), b = slot(B); a.set(4); b.set("x");
export const c = new Cell(N), d = new Cell(B); c.list.push(1); d.list.push("s");
console.log((a.get() ?? 0) + 1, (b.get() ?? "") + 1, a.of(N), a.of(B), b.of(B), c.list, d.list, c.tag === N, c, d);`,
  "30-other-field-written": `${T}
interface Pt<V extends Val = Val> { kind: string; brand?: V }
export const p: Pt<number> = { kind: "p" }; p.brand = 5;
${NB}
console.log(f(N), f(B), p.brand, p);`,
  "32-two-interfaces": `type Val = number | boolean | string;
interface A<V extends Val = Val> { readonly id: number; readonly kind: string; readonly ghost?: V }
interface B<V extends Val = Val> { readonly kind: string; readonly ghost?: V; readonly id: number }
export const x: A<number> = { id: 1, kind: "x" }, y: B<boolean> = { kind: "y", id: 2 }, z: A<string> = { kind: "z", id: 3 };
export const f = (g: A): boolean => g === x || g === z;
export const h = (g: B): boolean => g === y;
console.log(f(x), f(z), h(y), x, y, z, JSON.stringify([x, y, z]), Object.keys(y));`,
  "49-required": `${T}
export const N: Readonly<Tag<number>> = { kind: "n" }, B: Tag<boolean> = { kind: "b" }, R = { kind: "r" } as Required<Tag<number>>;
export const f = (g: Tag): boolean => g === N || g === B || g === R;
console.log(f(N), f(R), f({ kind: "r" }), R.ghost, R);`,
};

/** Records go into dynamic values and come back; no unseen key. */
export const DYNAMIC = {
  "22-unknown-back": `${T}
${NB}
export const u: unknown = N; const back = u as Tag<number>;
console.log(f(N), f(B), back === N, back);`,
  "58-only-in": `${T}
${NB}
export const u: any = N, v: unknown = B; const m = new Map<unknown, string>([[N, "n"], [B, "b"]]);
console.log(f(N), f(B), u === N, v === B, u === v, typeof u, m.get(u), m.get(v), m.size, u, v, JSON.stringify(u), String(v));`,
  "59-any-write-spelled": `${TW}
${NB}
export const u: any = N; u.kind = "z"; u["kind"] += "y";
console.log(f(N), f(B), N.kind, N);`,
  "60-number-key": `${T}
${NB}
export const l: any = []; l[0] = N; l[1] = B; for (let i = 0; i < 2; i++) l[i + 2] = l[i];
export const back = l[2] as Tag<number>;
console.log(l.length, back === N, f(back), l);`,
};

/** An unseen key is written, and the records are only in Sets and Maps that
 * hand out nothing. */
export const QUIET = {
  "q01-set-basic": `${T}
${NB}
${KEYED}
export const s = new Set<unknown>();
s.add(N);
console.log(s.has(N), s.has(B), s.delete(N), s.has(N), s.delete(B));`,
  "q02-set-dup-order": `${T}
${NB}
${KEYED}
export const s = new Set<unknown>();
s.add(N); s.add(N); s.add(B);
console.log(s.delete(N), s.delete(N), s.has(B), s.has({ kind: "b" }));`,
  "q03-map-keys": `${T}
${NB}
${KEYED}
export const m = new Map<unknown, number>();
m.set(N, 1); m.set(B, 2); m.set(N, 3);
console.log(m.get(N), m.get(B), m.has(N), m.delete(N), m.get(N), m.has(B));`,
  "q04-in-function": `${T}
${NB}
${KEYED}
export const run = (t: Tag): boolean => { const s = new Set<unknown>(); const was = s.has(t); s.add(t); return !was && s.has(t); };
console.log(run(N), run(B));`,
  "q05-captured-only-has": `${T}
${NB}
${KEYED}
export const s = new Set<unknown>();
export const reg = (t: Tag): void => { s.add(t); };
export const known = (t: Tag | string): boolean => typeof t !== "string" && s.has(t);
reg(N);
console.log(known(N), known(B), known("n"));`,
  "q06-library-shape": `${T}
${NB}
${KEYED}
export const defined = new Set<unknown>();
export const make = <V extends Val>(kind: string): Tag<V> => { const e: Tag<V> = Object.freeze({ kind: kind }); defined.add(e); return e; };
export const X = make<number>("x"), Y = make<boolean>("y");
export const names = (l: readonly (Tag | string)[]): string[] => { const r: string[] = []; for (const t of l) { if (typeof t === "string") r.push(t); else if (defined.has(t)) r.push(t.kind); else r.push("?"); } return r; };
console.log(names([X, "lit", Y, N]).join());`,
  "q07-same-name-elsewhere": `${T}
${NB}
${KEYED}
export const s = new Set<unknown>();
s.add(N);
export const other = (): string => { const s = "text"; return s; };
console.log(other(), s.has(N), s.has(B));`,
};

/** Refused by the rule for dynamic values. */
export const BY_RULE: [id: string, src: string][] = [
  ["15-nm-json", `${T}
export const N = JSON.parse('{"kind":"n","gho' + 'st":7}') as Tag<number>, B: Tag<boolean> = { kind: "b" };
export const f = (g: Tag): boolean => g === N || g === B;
console.log(f(N), f(B), N.ghost, N);`],
  ["38-nm-any-method", `${T}
${NB}
export const u: any = N; u["gho" + "st"] = 7;
console.log(f(N), f(B), N.ghost, N);`],
  ["43-any-write-print", `${T}
${NB}
console.log(f(N), f(B));
export const u: any = N; u["gho" + "st"] = 7;
console.log(N);`],
  ["45-any-spread", `${T}
${NB}
export const o: any = { kind: "o" }; o["gho" + "st"] = 7;
export const S: Tag<number> = { ...o }; const L: Tag[] = [S, N];
console.log(f(N), f(B), f(S)); console.log(L);`],
  ["57-in-beside-key-write", `${T}
${NB}
export const s = new Set<unknown>([N]); const o: any = {}; o["a" + "b"] = 1;
console.log(f(N), s.has(N), s.has(B), o);`],
  ["62-nm-box", `${T}
interface Box { tag: Tag }
${NB}
export const o: any = { kind: "o" }; o["gho" + "st"] = 7;
export const b: Box = { tag: N }; const u: any = b; u.tag = o;
console.log(f(N), f(B), f(b.tag), b.tag.ghost, b);`],
  ["63-nm-class-method", `${T}
class Reg { tags: Tag[] = []; add(t: Tag): number { return this.tags.push(t); } }
${NB}
export const o: any = { kind: "o" }; o["gho" + "st"] = 7;
export const r = new Reg(); r.add(N); const u: any = r; u.add(o);
console.log(f(N), f(B), r.tags.length, r.tags[1]!.ghost);`],
  ["67-nm-assign-any", `${T}
${NB}
export const u: any = N; Object.assign(u, JSON.parse('{"gho' + 'st":7}'));
console.log(f(N), f(B), N.ghost, N);`],
  ["68-nm-function-in-any", `${T}
${NB}
export const o: any = { kind: "o" }; o["gho" + "st"] = 7;
export const g: any = (t: Tag): string => t.kind + String(t.ghost);
console.log(f(N), f(B), g(N), g(o));`],
  ["69-nm-define-any", `${T}
${NB}
export const u: any = N; Object.defineProperty(u, "gho" + "st", { value: 7, enumerable: true });
console.log(f(N), f(B), N.ghost, N);`],
];

/** Refused: something writes the field, or may. */
export const NEAR: [id: string, src: string][] = [
  ["11-nm-written-literal", `${T}
export const N: Tag<number> = { kind: "n", ghost: 5 }, B: Tag<boolean> = { kind: "b" };
export const f = (g: Tag): boolean => g === N || g === B;
console.log(f(N), f(B), N.ghost, N);`],
  ["12-nm-assign", `${TW}
${NB}
N.ghost = 7;
console.log(f(N), f(B), N.ghost, N);`],
  ["14-nm-by-key", `${TW}
${NB}
export const key = ["gho", "st"].join("") as "ghost";
N[key] = 7;
console.log(f(N), f(B), N.ghost, N);`],
  ["19-nm-undefined-written", `${T}
export const N: Tag<number> = { kind: "n", ghost: undefined }, B: Tag<boolean> = { kind: "b" };
export const f = (g: Tag): boolean => g === N || g === B;
console.log(f(N), f(B), N, B, Object.keys(N), "ghost" in N, JSON.stringify(N));`],
  ["20-nm-define", `${TW}
${NB}
Object.defineProperty(N, "gho" + "st", { value: 7, enumerable: true });
console.log(f(N), f(B), N.ghost, N);`],
  ["24-nm-class-value", `interface Tag<V = unknown> { readonly kind: string; readonly ghost?: V }
class K { kind = "k"; constructor(readonly ghost: number) {} }
export const N: Tag<number> = new K(4), B: Tag<string> = { kind: "b" };
export const f = (g: Tag<number | string>): boolean => g === N || g === B;
console.log(f(N), f(B), N.ghost, B.ghost);`],
  ["61-nm-as-record", `${T}
${NB}
export const r = N as unknown as Record<string, unknown>; r["gho" + "st"] = 7;
console.log(f(N), f(B), N.ghost, N);`],
];

/** Refused by that rule: each a way for a record out of the Set or Map. */
export const WAYS: [id: string, src: string][] = [
  ["w01-for-of", `${T}
${NB}
${KEYED}
export const s = new Set<unknown>();
s.add(N);
for (const x of s) console.log(x === N);`],
  ["w02-spread", `${T}
${NB}
${KEYED}
export const s = new Set<unknown>();
s.add(N);
console.log([...s].length);`],
  ["w03-print", `${T}
${NB}
${KEYED}
export const s = new Set<unknown>();
s.add(N);
console.log(s);`],
  ["w04-passed-on", `${T}
${NB}
${KEYED}
export const s = new Set<unknown>();
s.add(N);
export const g = (t: Set<unknown>): number => t.size;
console.log(g(s));`],
  ["w05-returned", `${T}
${NB}
${KEYED}
export const h = (): Set<unknown> => { const s = new Set<unknown>(); s.add(N); return s; };
console.log(h().size);`],
  ["w06-exported", `${T}
${NB}
${KEYED}
export const s = new Set<unknown>();
s.add(N);
console.log(s.has(N));`],
  ["w07-export-list", `${T}
${NB}
${KEYED}
export const s = new Set<unknown>();
s.add(N);
console.log(s.has(N));
export { s };`],
  ["w08-stored-in-field", `${T}
${NB}
${KEYED}
export const s = new Set<unknown>();
s.add(N);
export const box = { s: s };
console.log(box.s.has(N));`],
  ["w09-shorthand-field", `${T}
${NB}
${KEYED}
export const s = new Set<unknown>();
s.add(N);
export const box = { s };
console.log(box.s.has(N));`],
  ["w10-alias", `${T}
${NB}
${KEYED}
export const s = new Set<unknown>();
s.add(N);
export const t = s;
console.log(t.has(N));`],
  ["w11-made-from-alias", `${T}
${NB}
${KEYED}
let t = new Set<unknown>();
export const s = t;
s.add(N);
console.log(s.has(N), t.size);`],
  ["w12-foreach", `${T}
${NB}
${KEYED}
export const s = new Set<unknown>();
s.add(N);
s.forEach((x) => { console.log(x === N); });`],
  ["w13-values", `${T}
${NB}
${KEYED}
export const s = new Set<unknown>();
s.add(N);
for (const x of s.values()) console.log(x === N);`],
  ["w14-closure-hands-out", `${T}
${NB}
${KEYED}
export const s = new Set<unknown>();
s.add(N);
export const give = (): Set<unknown> => s;
console.log(give().size);`],
  ["w15-let", `${T}
${NB}
${KEYED}
let s = new Set<unknown>();
s.add(N);
console.log(s.has(N));`],
  ["w16-add-result", `${T}
${NB}
${KEYED}
export const s = new Set<unknown>();
export const t = s.add(N);
console.log(t.size);`],
  ["w17-add-chained", `${T}
${NB}
${KEYED}
export const s = new Set<unknown>();
s.add(N).add(B);
console.log(s.has(N));`],
  ["w18-seeded", `${T}
${NB}
${KEYED}
export const s = new Set<unknown>([N]);
console.log(s.has(N));`],
  ["w19-map-value", `${T}
${NB}
${KEYED}
export const m = new Map<string, unknown>();
m.set("n", N);
console.log(m.get("n") === N);`],
  ["w20-map-key-iterated", `${T}
${NB}
${KEYED}
export const m = new Map<unknown, number>();
m.set(N, 1);
for (const [k, v] of m) console.log(k === N, v);`],
  ["w21-through-unknown", `${T}
${NB}
${KEYED}
export const s = new Set<unknown>();
export const u: unknown = N;
s.add(u);
console.log(s.has(u));`],
  ["w22-size", `${T}
${NB}
${KEYED}
export const s = new Set<unknown>();
s.add(N);
console.log(s.size);`],
  ["w23-in-an-any-array", `${T}
${NB}
${KEYED}
export const s = new Set<unknown>();
s.add(N);
export const l: any[] = [s];
console.log(l.length);`],
  ["w24-real-leak", `${T}
${NB}
${KEYED}
export const s = new Set<unknown>();
s.add(N);
for (const x of s) { const a = x as any; a["gho" + "st"] = 7; }
console.log(N);`],
  ["w25-map-values-own-key", `${T}
${NB}
${KEYED}
export const m = new Map<unknown, unknown>();
m.set(N, N);
export const g = m.get(N) as any; g["gho" + "st"] = 7;
console.log(N);`],
];

/** Refused for another reason, also with the lift. */
export const OTHERS: [id: string, src: string][] = [
  ["10-read-number", `${T}
${NB}
export const v = N.ghost; let w: number = 3; if (v !== undefined) w = v + 1; w += N.ghost ?? 4;
console.log(f(N), f(B), w, (N.ghost ?? 1) + 1);`],
  ["27-plain-other", `${T}
interface Plain { readonly kind: string }
${NB}
export const p: Plain = N;
console.log(f(N), f(B), p === N, p);`],
  ["40-readonly-partial", `${T}
export const N: Readonly<Tag<number>> = { kind: "n" }, B: Partial<Tag<boolean>> = { kind: "b" }, R = { kind: "r" } as Required<Tag<number>>;
export const f = (g: Tag): boolean => g === N || g === B || g === R;
console.log(f(N), f(R), f({ kind: "r" }), R.ghost, R, B);`],
  ["50-spread-no-entries", `${T}
export const N: Tag<number> = Object.freeze({ kind: "n" }), B: Tag<boolean> = Object.freeze({ kind: "b" });
export const f = (g: Tag): boolean => g === N || g === B;
export const c: Tag<number> = { ...N }, { kind, ...rest } = B;
console.log(f(N), f(B), f(c), c, kind, rest, Object.values(N).length, structuredClone(N)); for (const k in N) console.log(k);`],
];

/** They build without the lift, and keep that build. */
export const AS_BEFORE: [id: string, src: string][] = [
  ["14b-by-key-alone", `${TW}
export const N: Tag<number> = { kind: "n" };
export const key = ["gho", "st"].join("") as "ghost";
N[key] = 7;
console.log(N.ghost, N);`],
  ["28-unused-builds", `${T}
export const N: Tag<number> = { kind: "n" }, B: Tag<boolean> = { kind: "b" };
console.log(N, B, N.ghost, "ghost" in B, JSON.stringify([N, B]));`],
  ["34-dev-stop-json", `interface U { readonly kind: string; readonly ghost?: undefined }
export const N = JSON.parse('{"kind":"n","gho' + 'st":7}') as U;
console.log(N.kind, N.ghost);`],
  ["35-dev-stop-json-union", `interface W { readonly kind: string; readonly ghost?: number }
export const N = JSON.parse('{"kind":"n","gho' + 'st":"s"}') as W;
console.log(N.kind, N.ghost);`],
  ["41-union-of-tags", `${T}
interface Other { readonly name: string }
export const N: Tag<number> = { kind: "n" }, B: Tag<boolean> = { kind: "b" }, O: Other = { name: "o" };
export const all: (Tag<number> | Tag<boolean> | Other)[] = [N, B, O];
for (const x of all) console.log("kind" in x ? x.kind : x.name, x === N, x === B);`],
  ["42-type-literal-infer", `type Ev<P> = { readonly name: string; readonly __p?: P };
type PayloadOf<E> = E extends Ev<infer P> ? P : never;
export const ev = <P,>(name: string): Ev<P> => ({ name });
export const hit = ev<{ dmg: number }>("hit"), die = ev<{ who: string }>("die");
export const log: { ev: Ev<any>; text: string }[] = [];
export const send = <E extends Ev<any>>(e: E, p: PayloadOf<E>): void => { log.push({ ev: e, text: JSON.stringify(p) }); };
send(hit, { dmg: 3 }); send(die, { who: "me" });
console.log(log.map((l) => [l.ev === hit, l.ev === die, l.text]), log);`],
  ["47-dev-json-lie", `interface W { readonly kind: string; readonly ghost?: number }
export const M: W = { kind: "m" };
export const f = (g: W): boolean => g === M;
export const N = JSON.parse('{"kind":"n","gho' + 'st":"s"}') as W;
console.log(f(M), f(N), N);`],
  ["48-dev-any-write-lie", `interface W { readonly kind: string; readonly ghost?: number }
export const N: W = { kind: "n" };
export const f = (g: W): boolean => g === N;
export const u: any = N; u["gho" + "st"] = "s";
console.log(f(N), N.ghost);`],
  ["54-guard-from-unknown", `${T}
export const N: Tag<number> = { kind: "n" }, B: Tag<boolean> = { kind: "b" };
export const all = new Set<unknown>([N, B]);
export const is = (x: unknown): x is Tag => all.has(x);
export const say = (x: unknown): string => (is(x) ? x.kind + String(x === N) + String(x === B) : typeof x);
console.log(say(N), say(B), say("n"), say(3), say({ kind: "n" }));`],
  ["55-nm-guard-and-json", `${T}
export const N: Tag<number> = { kind: "n" }, B: Tag<boolean> = { kind: "b" };
export const all = new Set<unknown>([N, B]);
export const is = (x: unknown): x is Tag => all.has(x);
export const say = (x: unknown): string => (is(x) ? x.kind + String(x === N) + String(x === B) : typeof x);
console.log(say(N), say(B), say("n"), say(3), say({ kind: "n" }));
all.add(JSON.parse('{"kind":"n","gho' + 'st":7}'));
for (const x of all) console.log(say(x));`],
  ["n5-events-after-isarray", `${T}
export const make = <V extends Val>(kind: string): Tag<V> => Object.freeze({ kind: kind });
export const X = make<number>("x"), Y = make<boolean>("y");
export const names = (l: readonly (Tag | string)[] | Tag): string => { if (!Array.isArray(l)) return "one"; let r = ""; for (let i = 0; i < l.length; i++) { const t: Tag | string | undefined = l[i]; if (typeof t === "string") r += t; else if (t !== undefined) r += t.kind; } return r; };
console.log(names([X, "lit", Y]), names(X));`],
];

/** A library of events: its types, as a script's declarations. */
export const EV_TYPES = `type EvValue = number | boolean | string;
interface EvField<Value extends EvValue = EvValue> { readonly declares: string; readonly __value?: Value }
type EvFields = Readonly<Record<string, EvField>>;
interface Ev<Name extends string = string, Fields extends EvFields = EvFields> { readonly event: Name; readonly __fields?: Fields }`;
export const EV_TYPES_EXPORTED = EV_TYPES.replace(/^(type|interface)/gm, "export $1");
export const EV_IMPORT = (from: string): string => `import type { Ev, EvField, EvFields } from "${from}";\n`;
export const EV_LIB = `const defined = new Set<unknown>();
export const num: EvField<number> = Object.freeze({ declares: "number" });
export const flag: EvField<boolean> = Object.freeze({ declares: "boolean" });
export const text: EvField<string> = Object.freeze({ declares: "string" });
const kinds: readonly EvField[] = [num, flag, text];
export function fieldName(f: EvField): string { return f === num ? "num" : f === flag ? "flag" : f === text ? "text" : "other"; }
export function defineEvent<const N extends string, F extends EvFields>(name: N, fields: F): Ev<N, F> {
  const e: Ev<N, F> = Object.freeze({ event: name });
  defined.add(e);
  return e;
}
export const isEvent = (x: Ev | string): x is Ev => typeof x !== "string";
export function names(list: readonly Ev[]): string[] {
  return list.map((e) => { if (!defined.has(e)) throw new Error("not defined here: " + e.event); return e.event; });
}
export const count = (): number => defined.size + kinds.length;`;
export const EV_GUARD = `
export const isDefined = (x: unknown): x is Ev => defined.has(x);`;
export const EV_MAIN = `import { count, defineEvent, fieldName, flag, isEvent, names, num, text } from "./events.ts";
const hit = defineEvent("hit", { dmg: num, crit: flag }), die = defineEvent("die", { who: text }), tick = defineEvent("tick", {});
console.log(names([hit, die, tick]), count(), fieldName(num), fieldName(flag), fieldName(text), fieldName({ declares: "number" }));
const pick = (x: Ev | string): string => (isEvent(x) ? "event " + x.event + String(x === hit) + String(x === die) : "text " + x);
console.log(pick(hit), pick(die), pick("hit"), hit, Object.isFrozen(die), JSON.stringify([tick]), Object.keys(hit));
try { names([hit, { event: "loose" }]); } catch (e) { console.log((e as Error).message); }`;
/** Text parsed and read at once as a type with nothing dynamic in it. */
export const EV_SAVE = `
interface Save { level: number; names: string[] }
const save = JSON.parse('{"level":3,"names":["a"]}') as Save;
console.log(save.level, save.names, save);`;
export const EV_FROM_UNKNOWN = `
import { isDefined } from "./events.ts";
const any: unknown[] = [hit, "hit", 4, { event: "hit" }, die];
for (const x of any) console.log(isDefined(x) ? x.event + String(x === hit) : "no");`;
