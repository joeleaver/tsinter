/* process.env is one object (#30): a write through any name reaches the
 * environment, a direct write shows in every name, and a record or payload
 * the compiler converts for a parameter or a listener shows the same.
 *
 * Most rows change a variable and change it back: a
 * record that stayed behind, or was read too early, answers "x" where Node
 * answers "1". */
import { defineRows, type Row } from "./u3u4-rows.js";

const ENV = `type E = Record<string, string | undefined>;
process.env.A = "1";
const e: E = process.env;
const back = (): number => { process.env.A = "1"; return 0; };
const zs = (o: object): string => Object.keys(o).filter((k) => /^(Z.*|\\d+)$/.test(k)).join();
const attempt = (f: () => void): void => { try { f(); console.log("done"); } catch (x) { console.log(String(x)); } };\n`;
/** `e` was taken, then A changed: a program that changes it back reads "1". */
const CHANGED = `${ENV}process.env.A = "x";\n`;
const at = (id: string, src: string): Row => ({ id, entry: "main.ts", src: `${src}\nexport {};` });
const env = (id: string, src: string, more: Partial<Row> = {}): Row => ({ ...at(id, ENV + src), ...more });
const changed = (id: string, src: string, imports = ""): Row => at(id, imports + CHANGED + src);

const ONE: Row[] = [
  env("L01 a direct write shows in the variable", `process.env.A = "2"; process.env.N = "n"; console.log(e.A, e.N); delete process.env.A; console.log(e.A, "A" + Object.keys(e).includes("A"));`),
  env("L02 a write through the variable reaches the environment", `e.A = "2"; e["N"] = "n"; console.log(process.env.A, process.env.N); delete e.A; console.log(process.env.A);`),
  env("L03 changed, and changed back through the other name", `e.A = "x"; process.env.A = "1"; console.log(e.A, process.env.A); process.env.A = "x"; e.A = "1"; console.log(e.A, process.env.A);`),
  env("L04 identity", `console.log(process.env === process.env, e === process.env, e !== process.env);
const a: E[] = [process.env]; console.log(a.indexOf(process.env), a.includes(e));
const s = new Set<E>([process.env]); s.add(process.env); console.log(s.size, s.has(e));
const m = new Map<E, number>(); m.set(process.env, 1); m.set(e, 2); console.log(m.size, m.get(process.env));`),
  env("L05 a copy is another object", `const c: E = { ...process.env }; c.A = "2"; console.log(c === process.env, process.env.A, c.A); process.env.A = "3"; console.log(c.A);`),
  env("L06 values that become strings, and missing keys", `const u: string | undefined = undefined; e.A = u; console.log(process.env.A, typeof e.A); console.log(e.NONE, typeof e.NONE, process.env.NONE); e.Q ??= "q"; e.Q ??= "r"; console.log(process.env.Q);`),
  env("L07 key order", `e.Z1 = "1"; process.env.Z2 = "2"; e.Z3 = "3"; delete e.Z1; process.env.Z1 = "1"; e.Z2 = "n"; console.log(zs(e), zs(process.env), zs({ ...e }));`),
  env("L08 for-in while writing", `e.Z1 = "1"; e.Z2 = "2"; e.Z3 = "3"; let s = ""; for (const k in e) { if (k[0] !== "Z") continue; s += k; if (k === "Z1") { delete process.env.Z2; process.env.Z4 = "4"; } } console.log(s, zs(e));`),
  env("L09 Object.assign onto it, and from it", `Object.assign(e, { A: "q" }, { N: "n" }); console.log(process.env.A, process.env.N); Object.assign(process.env, { A: "r" }); console.log(e.A); const t: E = {}; Object.assign(t, e); e.A = "s"; console.log(t.A);`),
  env("L10 a write's operands and value", `let n = 0; const o = (): E => { n++; return e; }; o()[(n++, "A")] = String(n++); console.log(n, process.env.A); const r = (e.A = "9"); delete e.A; console.log(r, process.env.A);`),
  env("L11 a class, a closure, a generator", `class C { constructor(readonly env: E = process.env) {} set(v: string): this { this.env.A = v; return this; } }
const c = new C(); process.env.A = "2"; console.log(c.env.A); c.set("3"); console.log(process.env.A, new C({ A: "own" }).set("p").env.A, process.env.A);
function* g(o: E): Generator<string | undefined> { yield o.A; o.A = "4"; yield process.env.A; } console.log([...g(e)].join());`),
  env("L12 Promise.all and await", `const main = async (): Promise<void> => {
  const [a, b] = await Promise.all([Promise.resolve(e), Promise.resolve(e)]); a!.A = "2"; console.log(b!.A, process.env.A, a === b);
  const p = Promise.resolve(e); process.env.A = "3"; const q = await p; console.log(q.A); q.A = "4"; await null; console.log(process.env.A, e.A);
};
void main();`),
  env("L13 any and unknown", `const a: any = e; a.A = "2"; console.log(process.env.A); process.env.A = "3"; console.log(a.A); const f = (u: unknown): string | undefined => (u as E).A; console.log(f(e));`),
  env("L14 another record of the same type stays apart", `const put = (o: E, v: string): void => { o.A = v; }; const own: E = { A: "own" }; put(own, "2"); console.log(own.A, process.env.A); put(process.env, "3"); console.log(own.A, e.A);`),
  env("L15 the time zone, set through a variable and Object.assign", `const local = (): number => Date.parse("1970-01-01T00:00"); e.TZ = "UTC"; console.log(local());
e.TZ = "Asia/Tokyo"; console.log(local()); Object.assign(process.env, { TZ: "America/New_York" }); console.log(local(), e.TZ); e.TZ = "UTC"; console.log(local(), process.env.TZ);`),
  env("L16 a default parameter, and entries read while they change", `function f(o: E = process.env): void { o.A = "2"; } f(); console.log(e.A); f({ A: "k" }); console.log(process.env.A);
for (const [k, v] of Object.entries(e)) if (k === "A") { process.env.A = "3"; console.log(v, e.A); }`),
  env("L17 a write whose value writes the same name", `e.A = (process.env.A = "2") + "3"; console.log(e.A, process.env.A);`),
  env("L18 identity by Object.is, any, unknown, a weak map and a weak set", `console.log(Object.is(e, process.env)); const u: unknown = process.env; const w: unknown = e; console.log(u === w);
const m = new WeakMap<E, number>(); m.set(process.env, 1); const s = new WeakSet<E>(); s.add(process.env); console.log(m.get(e), s.has(e)); const a = new Map<any, number>(); a.set(process.env, 1); console.log(a.get(e), a.size);`),
  { ...env("L19 the in operator over any key is refused", `console.log("A" in e);`), refused: /'in' over index-signature keys/ },
];

/** The start of a program in which no function value changes the
 * environment: a callee that calls a callback may run any of them, so with
 * `back` beside it the conversion is refused (P63). */
const PLAIN = `type E = Record<string, string | undefined>;\nprocess.env.A = "1"; const e: E = process.env; process.env.A = "x";\n`;
const KEYS = `Object.keys(r).filter((k) => k === "7" || k.startsWith("Z"))`;

/** The parameter types a process.env record is converted for (it is only
 * read there), and the one it is passed to as it is. Where the callee
 * itself can change the environment, the conversion is refused (S125). */
const TYPES: [string, string][] = [
  ["Record<string, string>", "string"], ["{ [k: string]: string | number | undefined }", "wide"],
  ["{ A?: string; [k: string]: string | undefined }", "a name"], ["{ Z?: string; A?: string; [k: string]: string | undefined }", "two names"],
  ["Readonly<Record<string, string>>", "Readonly"], ["E", "itself"],
];
const COPIED = /the slot would hold a COPY where JavaScript shares the object/;
const PARAMS: Row[] = TYPES.flatMap(([t, name], i) => [
  changed(`P${i}1 a parameter (${name}): a later argument changes the environment`, `function f(r: ${t}, n: number): void { console.log(r.A, n); }
f(e as ${t}, back()); process.env.A = "x"; f(process.env as ${t}, back()); f(e as ${t}, (delete process.env.A, 0)); f(e as ${t}, back());`),
  at(`P${i}2 a parameter (${name}): its keys, after writes and deletes`, `${PLAIN}process.env.ZB = "b"; process.env.ZC = "c";
function f(r: ${t}, n: number): void { console.log(${KEYS}.join(), r["ZB"], r["ZC"], n); }
f(e as ${t}, (delete process.env.ZB, process.env["7"] = "s", process.env.ZB = "again", 0)); f(e as ${t}, (delete process.env["7"], 1));`),
]);
PARAMS.push(
  at("P60 a later argument that is itself the write", `${PLAIN}function f(r: Record<string, string>, n: number): void { console.log(r.A, n); } f(e as Record<string, string>, (process.env.A = "1", 0));`),
  changed("P61 a callee that changes the environment", `const f = (r: E, g: () => number): void => { g(); console.log(r.A); }; f(e, back); process.env.A = "x"; f(process.env, back);`),
  { ...changed("P62 the same, for another type", `const f = (r: Record<string, string>, g: () => number): void => { g(); console.log(r.A); }; f(e as Record<string, string>, back);`), refused: COPIED },
  { ...changed("P63 a callee whose callback could be one that changes the environment", `function f(r: Record<string, string>, n: number): void { console.log(${KEYS}.join(), n); } f(e as Record<string, string>, back());`), refused: COPIED },
);

/** Comparisons with process.env in programs that do nothing else with it. */
const O = `interface O { env?: Record<string, string | undefined> }\ntype E = Record<string, string | undefined>;\n`;
const same = (id: string, src: string): Row => at(id, O + src);
const SAME: Row[] = [
  same("S01 nothing but a comparison", `console.log(process.env === process.env);`),
  same("S02 an optional field", `const kind = (o: O): string => (o.env === process.env ? "inherits" : "own");
console.log(kind({ env: process.env }), kind({ env: { ...process.env } }), kind({ env: { A: "1" } }), kind({}), kind({ env: undefined }));`),
  same("S03 !==, and process.env on the left", `const f = (e?: E): boolean[] => [e !== process.env, process.env === e]; console.log(f(process.env), f(), f({ A: "1" }));`),
  same("S04 a union with null", `const f = (e: E | null): boolean => e === process.env; console.log(f(process.env), f(null), f({}));`),
  same("S05 a union with string", `const f = (e: E | string): boolean => e === process.env; console.log(f(process.env), f("x"), f({}));`),
  same("S06 two unions", `const f = (a: E | null, b: E | null): boolean => a === b; const o: E = {}; console.log(f(process.env, process.env), f(o, o), f(o, process.env), f(null, null));`),
  same("S07 Object.is", `const f = (e?: E): boolean => Object.is(e, process.env); console.log(f(process.env), f({ A: "1" }), f());`),
  same("S08 an array's searches", `const l: (E | null)[] = [null, process.env]; console.log(l.indexOf(process.env), l.includes(process.env), l.findIndex((x) => x === process.env));
const own: (E | null)[] = [{ A: "1" }, null]; console.log(own.indexOf(process.env), own.includes(process.env));`),
  same("S09 a Set", `const s = new Set<E | undefined>([undefined, process.env, process.env]); console.log(s.has(process.env), s.size, new Set<E | undefined>([{}]).has(process.env));`),
  same("S10 a Map's keys", `const m = new Map<E | null, string>([[process.env, "env"], [null, "none"]]); console.log(m.get(process.env), m.get(null), m.size, m.get({}));`),
  same("S11 a Set of the plain type", `const s = new Set<E>([process.env, process.env]); console.log(s.has(process.env), s.size);`),
];

const EM = `import { EventEmitter } from "node:events";\n`;
const emits = (id: string, src: string): Row => changed(id, `const em = new EventEmitter();\n${src}`, EM);
const PAYLOADS: Row[] = [
  emits("E01 a payload, with a later argument", `em.on("a", (o: E, n: number) => { console.log(o.A, n, o === e); }); em.emit("a", e, back()); process.env.A = "x"; em.emit("a", process.env, back());`),
  emits("E02 a listener that writes, deletes and changes it back", `em.on("a", (o: E) => { back(); console.log(o.A); o.A = "9"; console.log(process.env.A, e.A); delete o.A; console.log(process.env.A, e.A); }); em.emit("a", e);`),
  emits("E03 nested payloads", `em.on("a", (o: { env: E }) => { back(); console.log(o.env.A, o.env === e); o.env.A = "9"; console.log(process.env.A, e.A); }); em.emit("a", { env: e });
em.on("b", (o: { x: { env: E }[] }) => { back(); console.log(o.x[0]!.env.A, o.x[0]!.env === e); }); em.emit("b", { x: [{ env: e }] });`),
  emits("E04 a computed event name", `const n = ["a", "b"][0]!; em.on(n, (o: E) => { back(); console.log(o.A, o === e); o.A = "9"; console.log(process.env.A, e.A); }); em.emit(n, e);`),
  emits("E05 a nested payload with a computed event name", `const n = ["a", "b"][0]!; em.on(n, (o: { env: E }) => { back(); console.log(o.env.A, o.env === e); o.env.A = "9"; console.log(process.env.A, e.A); }); em.emit(n, { env: e });`),
  emits("E06 once", `em.once("a", (o: E) => { back(); console.log(o.A, o === e); }); em.emit("a", e); console.log(em.emit("a", e));`),
  emits("E07 several listeners, one prepended", `em.on("a", (o: E) => { back(); o.W = "w"; }); em.prependListener("a", (o: E) => { console.log(o.A); }); em.once("a", (o: E) => { console.log(o.A, o.W, o === e); }); em.emit("a", e); em.emit("a", process.env);`),
  emits("E08 a listener that emits it again, and one that keeps it", `const kept: E[] = []; em.on("a", (o: E) => { em.emit("b", o); }); em.on("b", (o: E) => { kept.push(o); }); em.emit("a", e); back(); console.log(kept[0]!.A, kept[0] === e); kept[0]!.Q = "q"; console.log(process.env.Q);`),
];

const LATE: Row[] = [
  changed("T01 util.format and console.log", `for (const k of Object.keys(e)) if (k !== "A") delete e[k];
console.log(e, back()); process.env.A = "x"; console.log(format("%j %s", e, back()));`, `import { format } from "node:util";\n`),
  changed("T02 Object.assign", `const t: E = {}; Object.assign(t, e, (back(), { B: "b" })); console.log(t.A, t.B);`),
  changed("T03 element reads and own keys", `console.log(e[(back(), "A")]); delete process.env.A; console.log(Object.hasOwn(e, (back(), "A"))); delete process.env.A; console.log(e.hasOwnProperty((back(), "A")));`),
  changed("T04 literals", `const a = [e, (back(), e)]; console.log(a[0]!.A); process.env.A = "x"; const o = { e, n: back() }; console.log(o.e.A); `),
  // (Its options run after the value is copied: SEMANTICS.md S168.)
  changed("T05 structuredClone", `back(); const o = structuredClone(e); console.log(o.A); o.A = "2"; console.log(process.env.A);
process.env.A = "y"; const c = structuredClone({ e }, undefined); console.log(c.e.A, o.A);`),
];

const AFTER = `e.A = "2"; e.NEW = "n"; process.env.NEW2 = "m";
console.log(e.A, process.env.A, e.NEW, e.NEW2, Object.isFrozen(e), Object.isSealed(e), Object.isExtensible(e)); delete e.NEW; console.log(process.env.NEW);`;
const FULL = `{ value: "v", writable: true, enumerable: true, configurable: true }`;
const INTEGRITY: Row[] = [
  ...["freeze", "seal", "preventExtensions"].map((m, i) => env(`I0${i + 1} Object.${m} throws and changes nothing`, `attempt(() => { Object.${m}(e); }); attempt(() => { Object.${m}(process.env); });\n${AFTER}
const c: E = { ...e }; Object.${m}(c); console.log(Object.isExtensible(c), Object.isExtensible(e));`)),
  env("I04 a program that swallows the error goes on", `try { Object.freeze(process.env); } catch {}\n${AFTER}`),
  at("I05 a listener that freezes its payload", `${EM}${ENV}const em = new EventEmitter(); em.on("a", (o: E) => { attempt(() => { Object.freeze(o); }); o.A = "2"; console.log(o.A, process.env.A); }); em.emit("a", e);`),
  env("I06 Object.defineProperty with every attribute", `Object.defineProperty(e, "A", ${FULL}); console.log(process.env.A, e.A); Object.defineProperty(process.env, "N", ${FULL}); console.log(e.N);\n${AFTER}`),
  // (The error as text has its code in brackets here: SEMANTICS.md S168.)
  env("I07 Object.defineProperty without one of them", `const told = (f: () => void): void => { try { f(); console.log("done"); } catch (x) { const r = x as NodeJS.ErrnoException; console.log(r.name, r.code, r.message); } };
told(() => { Object.defineProperty(e, "A", { value: "v" }); }); told(() => { Object.defineProperty(process.env, "A", { value: "v", writable: false, enumerable: true, configurable: true }); });\n${AFTER}`),
  env("I08 Object.defineProperty on a copy", `const c: E = { ...e }; Object.defineProperty(c, "A", { value: "d", writable: false }); attempt(() => { c.A = "3"; }); console.log(c.A, e.A);`),
];

const CHILD = `import { execSync, spawn } from "node:child_process";\n`;
const echo = (o: string): string => `console.log(execSync("echo $A", ${o}).toString().trim());`;
const child = (id: string, src: string): Row => ({ ...at(id, CHILD + ENV + src), spawns: true });
const spawned = (o: string): string => `spawn("sh", ["-c", "echo A=$A"], { ${o}, stdio: "inherit" });`;
const CHILDREN: Row[] = [
  child("H01 the variable, changed through both names", echo(`{ timeout: (e.A = "x", process.env.A = "1", 5000), env: e }`)),
  child("H02 process.env, changed through both names", echo(`{ timeout: (process.env.A = "x", e.A = "1", 5000), env: process.env }`)),
  child("H03 env first, then changed", `${echo(`{ env: e, timeout: (e.A = "x", process.env.A = "1", 5000) }`)}\n${echo(`{ env: process.env, timeout: (process.env.A = "x", e.A = "2", 5000) }`)}`),
  child("H04 no env option", `e.A = "inherited"; ${echo("{}")}`),
  child("H05 spawn reads env in the call", spawned(`env: e, cwd: (process.env.A = "x", e.A = "2", "/")`)),
  child("H06 spawn with a copy", spawned(`env: { ...process.env }, cwd: (process.env.A = "x", "/")`)),
  { ...at("H07 a payload given to a child", `${EM}${CHILD}${ENV}const em = new EventEmitter(); em.on("a", (o: E) => { o.A = "ch"; ${echo("{ env: o }")} }); em.emit("a", e);`), spawns: true },
];

/** Node ends a variable's name and value at the first NUL, in a write and in
 * a lookup (GH #1002). `j` shows what is there. The rows with `differs` pin
 * the accepted exception (SEMANTICS.md S168, GH #1013): the live record
 * holds the variable under the name so cut, and a lookup in it by the name
 * with the NUL finds nothing. */
const NUL = String.raw`const j = (v: unknown): string => JSON.stringify(v) ?? "undefined"; const k = "O\0D", v = "a\0b";
const os = (o: object): string => j(Object.entries(o).filter(([n]) => n === "O" || n.startsWith("O\0")));` + "\n";
const hi = (o: string): string => `console.log(execSync("echo hi $O", ${o}).toString().trim());`;
const NULS: Row[] = [
  at("N01 no value of process.env", String.raw`${NUL}process.env.O = v; console.log(j(process.env.O), process.env.O?.length); process.env.O = "\0"; console.log(j(process.env.O));
process.env[k] = "c"; console.log(process.env.O, process.env[k], process.env["O\0other"], k in process.env, "O" in process.env, process.env["\0O"], "\0" in process.env);
process.env["O\0=x"] = "eq"; process.env["\0x"] = "none"; console.log(process.env.O); delete process.env["O\0z"]; console.log(process.env.O, k in process.env);
console.log(j((process.env.O = v)), j((process.env.O += "\0c")), j(process.env.O));`),
  env("N02 written directly, read through the variable", `${NUL}process.env.O = v; console.log(os(e), j(e.O)); process.env[k] = "c"; console.log(os(e), e.O, e[k], os({ ...e }), os(process.env)); delete process.env[k]; console.log(os(e), e[k]);`, { differs: {
    node: "[[\"O\",\"a\"]] \"a\"\n[[\"O\",\"c\"]] c c [[\"O\",\"c\"]] [[\"O\",\"c\"]]\n[] undefined\n",
    here: "[[\"O\",\"a\"]] \"a\"\n[[\"O\",\"c\"]] c undefined [[\"O\",\"c\"]] [[\"O\",\"c\"]]\n[] undefined\n",
  } }),
  env("N03 written through the variable", `${NUL}e.O = v; console.log(os(e), j(process.env.O)); e[k] = v; console.log(os(e), j(e[k]), j(e.O), j(process.env[k])); delete e[k]; console.log(os(e), process.env.O);`, { differs: {
    node: "[[\"O\",\"a\"]] \"a\"\n[[\"O\",\"a\"]] \"a\" \"a\" \"a\"\n[] undefined\n",
    here: "[[\"O\",\"a\"]] \"a\"\n[[\"O\",\"a\"]] undefined \"a\" \"a\"\n[] undefined\n",
  } }),
  env("N04 hasOwn", `${NUL}e[k] = "c"; console.log(Object.hasOwn(e, k), Object.hasOwn(e, "O"), e.hasOwnProperty(k)); delete e.O; console.log(Object.hasOwn(e, k));`, { differs: {
    node: "true true true\nfalse\n",
    here: "false true false\nfalse\n",
  } }),
  env("N05 an object of the program's own keeps both", `${NUL}const o: E = { ...e }; o[k] = v; o.O = v; console.log(os(o), j(o[k]), Object.hasOwn(o, k), j(o.O), j(e.O)); delete o[k]; console.log(os(o));`),
  env("N06 Object.assign", `${NUL}Object.assign(e, { [k]: v }); console.log(os(e), j(process.env.O));`),
  env("N07 Object.defineProperty", `${NUL}Object.defineProperty(e, k, { value: "d\\0e", writable: true, enumerable: true, configurable: true }); console.log(j(e.O), j(e[k]), j(process.env.O), Object.keys(e).includes("O"), Object.keys(e).includes(k));`, { differs: {
    node: "\"d\" \"d\" \"d\" true false\n",
    here: "\"d\" undefined \"d\" true false\n",
  } }),
  env("N08 a parameter of another type", `${NUL}const f = (r: { readonly [n: string]: string | undefined }, n: string): string => os(r) + j(r[n]); e[k] = v; console.log(f(e, k), f(process.env, "O"), f({ [k]: v }, k));`, { differs: {
    node: "[[\"O\",\"a\"]]\"a\" [[\"O\",\"a\"]]\"a\" [[\"O\\u0000D\",\"a\\u0000b\"]]\"a\\u0000b\"\n",
    here: "[[\"O\",\"a\"]]undefined [[\"O\",\"a\"]]\"a\" [[\"O\\u0000D\",\"a\\u0000b\"]]\"a\\u0000b\"\n",
  } }),
  child("N09 a child, written before", `${NUL}e.O = v; ${hi("{ env: process.env }")} ${hi("{ env: e }")} ${hi("{ env: { ...process.env } }")} ${hi("{}")}
e[k] = "c"; ${hi("{ env: process.env }")} ${hi("{ env: { ...e } }")}`),
  child("N10 a child, written by a later option", `${NUL}const w = (): number => { e[k] = "c"; return 5000; };
${hi("{ env: process.env, timeout: (process.env.O = v, 5000) }")} ${hi(`{ env: e, timeout: w() }`)} ${hi(`{ env: process.env, cwd: (process.env.O = "d\\0", "/") }`)}`),
  env("N11 names read in other ways", `${NUL}e[k] = v; let n = k + "", lit: "O\\0D" | "O" = "O\\0D"; const { ["O\\0D"]: a1 } = e; const { [k]: a2 } = e; console.log(a1, a2, e[n], e["O\\0D"], e[lit], e?.[k]);
const u: any = e; console.log(u[n], u["O\\0D"], n in u, Object.hasOwn(u, n), u.hasOwnProperty(n), u.propertyIsEnumerable(n), Object.getOwnPropertyDescriptor(u, n)?.value); u[n] = "q\\0r"; console.log(j(u.O), j(u[n]), j(e.O), j(process.env.O)); delete e[n]; console.log(j(u[n]), n in u);
const own: any = { [k]: v }; own.O = "o"; console.log(j(own[n]), n in own, j(own.O));
const fn = (r: E, s: string): string => s + j(r[s]); console.log(j(fn(e, k)), j(fn({ [k]: v }, k)));`, { differs: {
    node: "a a a a a a\na a true true true true a\n\"q\" \"q\" \"q\" \"q\"\nundefined false\n\"a\\u0000b\" true \"o\"\n\"O\\u0000Dundefined\" \"O\\u0000D\\\"a\\\\u0000b\\\"\"\n",
    here: "undefined undefined undefined undefined undefined undefined\na a true true true true a\n\"q\" \"q\" \"q\" \"q\"\nundefined false\n\"a\\u0000b\" true \"o\"\n\"O\\u0000Dundefined\" \"O\\u0000D\\\"a\\\\u0000b\\\"\"\n",
  } }),
  child("N12 a child's own env still refuses one", `${NUL}const own: E = { ...process.env, O: v }; try { ${hi("{ env: own }")} } catch (x) { console.log((x as NodeJS.ErrnoException).code); }`),
];

defineRows("process.env is one object", ONE);
defineRows("process.env compared", SAME);
defineRows("process.env for a parameter of another type", PARAMS);
defineRows("process.env as an event's payload", PAYLOADS);
defineRows("a later argument changes the environment", LATE);
defineRows("what process.env refuses", INTEGRITY);
defineRows("a child process and the one process.env", CHILDREN);
defineRows("a NUL ends a name and a value", NULS);
