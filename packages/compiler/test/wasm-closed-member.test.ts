/* Overloaded and given interface members with a closed slot (SEMANTICS.md
 * S173; types/sole-member.ts, calls/closed-member.ts). Every program here
 * but the last calls an overloaded member, which nothing but this level
 * compiles. In a REFUSES row the id names what refuses the program: where it
 * is a rule of its own (the copies, `read-as-another`, `result-lost`), the
 * program would build without it, and hand the function another object or
 * lose a value. `copy-spread`, `spread-argument` and `this` are refused by
 * another check too: they hold the answer, not one rule. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const TYPES = `interface One { readonly blueprint: string }
interface Row { readonly comp: string; readonly row: string }
`;
/** `f`, overloaded: `body` is its implementation's. */
const f = (body = "return row !== undefined ? { comp: name, row } : { blueprint: name };", result = "One | Row"): string => `function f(name: string): One;
function f(comp: string, row: string): Row;
function f(name: string, row?: string): ${result} { ${body} }
`;
/** Only this level compiles `over`, so the rest of a program is judged too. */
const OVER = `${TYPES}interface Over { get(name: string): One; get(comp: string, row: string): Row }
${f()}const over: Over = { get get() { return f; } };
console.log(over.get("a").blueprint);
`;
/** `api.put`'s function has its own parameter types. */
const GIVEN = `${OVER}interface Decl { readonly pair?: readonly [string, string]; readonly tags?: readonly string[] }
interface Given { readonly pair?: readonly string[]; readonly tags?: readonly string[] }
interface Opts { readonly tags: string[] }
interface Api { put(decl: Decl, opts?: Opts): boolean }
const kept: Given[] = [];
const all: Opts[] = [];
const api: Api = { put(decl: Given, opts?: Opts) { kept.push(decl); if (opts !== undefined) all.push(opts); return decl.pair !== undefined; } };
`;

const MATCH: Row[] = [
  { id: "getter", src: `${TYPES}interface Api { blueprint(name: string): One; blueprint(comp: string, row: string): Row; readonly v: number }
${f()}const api: Api = { get blueprint() { return f; }, v: 1 };
console.log(api.blueprint("Rock").blueprint, api.blueprint("chute", "spawns").row, Object.keys(api).join(), api.blueprint === f);
for (const n of ["", "x"]) console.log(api.blueprint(n).blueprint.length, api.blueprint(n, n).comp === n);
export {};` },
  { id: "property", src: `${TYPES}interface Api { get(name: string): One; get(comp: string, row: string): Row; readonly v: number }
${f()}const api: Api = { get: f, v: 1 };
console.log(api.get("Rock").blueprint, api.get("chute", "spawns").row, Object.keys(api).join(), api.get === f, f("own").blueprint);
export {};` },
  { id: "chain", src: `${OVER}const some = (n: number): Over | undefined => (n > 0 ? over : undefined);
console.log(some(1)?.get("b").blueprint, some(0)?.get("b").blueprint, some(1)?.get("b", "c")?.row);
export {};` },
  // Held by other values: a field, an array, a parameter, a class.
  { id: "held", src: `${OVER}interface Holder { readonly o: Over; readonly n: number }
class Keeper { constructor(readonly over: Over) {} name(): string { return this.over.get("k").blueprint; } }
const h: Holder = { o: over, n: 1 };
const list: Over[] = [over, h.o];
const name = (o: Over, n: string): string => o.get(n).blueprint;
console.log(h.o.get("b").blueprint, list.map((o) => o.get("c", "d").row).join(), name(h.o, "e"), new Keeper(over).name(), list[0] === list[1]);
export {};` },
  { id: "as-a-value", src: `${OVER}const get = over.get;\nconst { get: other } = over;\nconsole.log(get("b").blueprint, get("b", "c").row, other("d").blueprint, get === f);\nexport {};` },
  { id: "asked-for", src: `${OVER}console.log(Object.keys(over).length, "get" in over, typeof over.get);\nexport {};` },
  // Two overloaded members and a given one of one literal, and one function
  // that is called again from inside a call.
  { id: "several", src: `${TYPES}interface Api { get(name: string): One; get(comp: string, row: string): Row; pick(n: number): string; pick(s: string): number; put(pair: readonly [string, string]): number }
${f()}function pick(n: number): string;
function pick(s: string): number;
function pick(v: number | string): string | number { return typeof v === "number" ? "n" + v : v === "" ? 0 : api.pick(v.slice(1)) + 1; }
const api: Api = { get get() { return f; }, pick, put(pair: readonly string[]) { return pair.length; } };
console.log(api.get(api.pick(3)).blueprint, api.pick("abc") + 1, api.put([api.pick(1), api.get("b", "c").row]));
export {};` },
  // An overload's lie that JavaScript passes on as undefined is passed on.
  { id: "gives-undefined", src: `${TYPES}interface Over { get(name: string): One; get(comp: string, row: string): Row }
${f("if (name === \"\") return undefined; return row !== undefined ? { comp: name, row } : { blueprint: name };", "One | Row | undefined")}const over: Over = { get get() { return f; } };
console.log(over.get("a").blueprint, over.get("") === undefined);
export {};` },
  { id: "throws", src: `${TYPES}interface Over { get(name: string): One; get(comp: string, row: string): Row }
${f("if (name === \"\") throw new Error(\"no name\"); return row !== undefined ? { comp: name, row } : { blueprint: name };")}const over: Over = { get get() { return f; } };
for (const n of ["a", "", "b"]) { try { console.log(over.get(n).blueprint); } catch (e) { console.log((e as Error).message); } }
export {};` },
  { id: "bodies", src: `interface Decl { readonly phase?: "act" | "react"; readonly pair?: readonly [string, string]; readonly include?: readonly string[] }
interface Given { readonly phase?: string; readonly pair?: readonly string[]; readonly include?: readonly string[] }
interface Tick { readonly dt: number }
interface Api { register(name: string, decl: Decl, body?: (tick: Tick) => void): number }
const bodies: ((tick: Tick) => unknown)[] = [];
const api: Api = { register(name: string, decl: Given | undefined, body?: (tick: Tick) => unknown) {
  const d: Given = decl || {};
  console.log(name, d.phase === undefined ? "act" : d.phase, (d.pair ?? []).length, (d.include ?? []).map((s) => s + "!").join());
  if (body !== undefined) bodies.push(body);
  return bodies.length;
} };
let n = 0;
async function named(t: Tick): Promise<void> { n += t.dt; }
api.register("none", { include: ["a"] });
api.register("block", { pair: ["a", "b"], phase: "react" }, ({ dt }) => { n += dt; });
api.register("line", {}, (t) => t.dt);
api.register("async", {}, async (t) => { n += t.dt; });
api.register("named", {}, named);
for (const b of bodies) { const a = b({ dt: 1 }); console.log(a === undefined ? "nothing" : typeof a, typeof (a as { then?: unknown } | undefined)?.then); }
export {};` },
  // The function gets the objects the call names.
  { id: "same-object", src: `${GIVEN}const opts: Opts = { tags: ["x"] };
const tags: string[] = ["t"];
console.log(api.put({ pair: ["a", "b"], tags }, opts), api.put({}), api.put({ tags: [] }, { tags }));
console.log(kept[0]!.tags === tags, kept[0]!.pair!.join(), all[0] === opts, all[1]!.tags === tags, kept.length, all.length);
tags.push("u");
console.log(kept[0]!.tags!.length, Object.keys(kept[0]!).join(), Object.keys(kept[1]!).length);
export {};` },
  // The interface is a parameter of its own member.
  { id: "recursive", src: `${OVER}interface Self { add(pair: readonly [string, string], to?: Self): number }
let sum = 0;
const self: Self = { add(pair: readonly string[], to?: Self) { sum += pair.length; return to === undefined ? sum : to.add(["x", "y"]); } };
console.log(self.add(["a", "b"]), self.add(["a", "b"], self));
export {};` },
];

const wrong = (use: string): string => `${TYPES}interface Over { get(name: string): One; get(comp: string, row: string): Row }
${f("return { blueprint: name + (row ?? \"\") };")}const over: Over = { get get() { return f; } };
console.log(over.get("a").blueprint);
${use}
export {};`;
const STOPS: Row[] = [
  { id: "wrong-arm", src: wrong("const r = over.get(\"a\", \"b\");\nconsole.log(\"still here\", r.row);"), fence: { text: /an overloaded function gave a .* where the overload called says/, stdout: "a\n" } },
  { id: "wrong-arm-try", src: wrong("try { const r = over.get(\"a\", \"b\"); console.log(\"still here\", r.row); } catch { console.log(\"caught\"); } finally { console.log(\"finally\"); }"), fence: { text: /an overloaded function gave a .* where the overload called says/, stdout: "a\n" } },
];

/** What the plain lowering says of `over`. */
const REFUSED = /its member 'get' has type/;
const refused = (id: string, src: string): Row => ({ id, src: `${src}\nexport {};`, refuses: /SC2009/, refusesText: REFUSED });
const REFUSES: Row[] = [
  refused("copy-variable", `${GIVEN}const d: Decl = { pair: ["a", "b"] };\nconsole.log(api.put(d));`),
  refused("copy-nested", `${GIVEN}const pair: readonly [string, string] = ["a", "b"];\nconsole.log(api.put({ pair }), api.put({ pair: pair }));`),
  refused("copy-spread", `${GIVEN}const d: Decl = { pair: ["a", "b"] };\nconsole.log(api.put({ ...d }));`),
  refused("copy-any", `${GIVEN}const d: any = { pair: ["a", "b"] };\nconsole.log(api.put(d));`),
  refused("spread-argument", `${GIVEN}const a: [Opts] = [{ tags: [] }];\nconsole.log(api.put({ pair: ["a", "b"] }, ...a));`),
  { id: "surplus-argument", src: `${TYPES}interface Over { get(name: string): One; get(name: string, row: string): One }
function f(name: string): One;
function f(name: string, row: string): One;
function f(name: string): One { return { blueprint: name }; }
const over: Over = { get get() { return f; } };
console.log(over.get("a").blueprint, over.get("a", "b").blueprint);
export {};`, refuses: /SC2009/, refusesText: REFUSED },
  refused("read-as-another", `${GIVEN}const put: (d: Decl) => boolean = api.put;\nconsole.log(put({ pair: ["a", "b"] }));`),
  refused("two-literals", `${OVER}const more: Over = { get get() { return f; } };\nconsole.log(more.get("b").blueprint);`),
  { ...refused("a-class", `${OVER}class C implements Over { get(name: string): One; get(comp: string, row: string): Row; get(name: string, row?: string): One | Row { return row !== undefined ? { comp: name, row } : { blueprint: name }; } }\nconst c: Over = new C();\nconsole.log(c.get("b").blueprint);`), refuses: /SC2011/, refusesText: /values of type 'Over'/ },
  refused("this", `${TYPES}interface Over { get(name: string): One; get(comp: string, row: string): Row }
function f(name: string): One;
function f(comp: string, row: string): Row;
function f(this: unknown, name: string, row?: string): One | Row { console.log(typeof this); return row !== undefined ? { comp: name, row } : { blueprint: name }; }
const over: Over = { get get() { return f; } };
console.log(over.get("a").blueprint);`),
  refused("another-result", `${TYPES}interface Wide { readonly blueprint: string; readonly more?: number }
interface Over { get(name: string): Wide; get(comp: string, row: string): Row }
${f()}const over: Over = { get get() { return f; } };
console.log(over.get("a").blueprint);`),
  // The function's own type calls the result void, the interface does not.
  refused("result-lost", `${OVER}interface Api { run(pair: readonly [string, string], go: () => unknown): void }
const api: Api = { run(pair: readonly string[], go: () => void) { const r: unknown = go(); console.log(pair.length, r); } };
api.run(["a", "b"], () => 5);`),
];

describe.each(["wasm", "wasm-native"] as const)("a closed slot for an overloaded or a given member (%s)", (backend) => {
  test.concurrent.each(MATCH)("$id", async (row) => check(row, backend));
  test.concurrent.each(STOPS)("stops: $id", async (row) => check(row, backend));
  test.concurrent.each(REFUSES)("refused: $id", async (row) => check(row, backend));
  // A program that builds without the level keeps its code, and its stop.
  test("a program that builds", async () => check({
    id: "builds",
    src: `interface Decl { readonly pair?: readonly [string, string] }
interface Given { readonly pair?: readonly string[] }
interface Api { register(decl: Decl): boolean }
const api: Api = { register(decl: Given) { return decl.pair !== undefined; } };
console.log("before");
console.log(api.register({ pair: ["a", "b"] }));
export {};`,
    fence: { text: /./, stdout: "before\n" },
  }, backend));
});
