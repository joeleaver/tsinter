/* Record families whose pair comes from the RESULT of a generic interface
 * member (SEMANTICS.md S173, S179, GH #994 "The other direction"): the one
 * function returns a cached record, and the interface's type of it has one more
 * optional field. The record is given as it is, not as a copy. Pairs from
 * refused copies: wasm-record-families.test.ts. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const row = (id: string, src: string, more: Partial<Row> = {}): Row => ({ id, src: `${src}\nexport {};\n`, ...more });

const HANDLE = `interface Handle { readonly name: string; readonly width: number }
interface Choice<C extends string> { readonly name: string; readonly width: number; readonly __names?: C }
interface Api { choice<const C extends string>(name: string, choices: readonly C[]): Choice<C>; readonly version: number }
const cache = new Map<string, Handle>();
const handle = (name: string, width: number): Handle => {
  const had = cache.get(name);
  if (had !== undefined) return had;
  const h: Handle = Object.freeze({ name, width });
  cache.set(name, h);
  return h;
};
`;
const API = `${HANDLE}const api: Api = { choice(name: string, choices: readonly string[]) { return handle(name, choices.length); }, version: 1 };
const c = api.choice("team", ["red", "blue"]);
`;

const MATCH: Row[] = [
  row("cached", `${API}console.log(c.name, c.width, api.choice("team", ["red", "blue"]) === c, api.choice("x", ["blue", "red"]) === c);`),
  row("uses", `${API}console.log(c, [c], JSON.stringify(c), Object.keys(c), "__names" in c, c.__names, c.__names ?? "none", Object.isFrozen(c));
for (const k in c) console.log(k);
const s = { ...c };
console.log(s, Object.keys(s), { ...c, width: 9, more: true }, Object.entries(c).length);
const { name, ...rest } = c;
console.log(name, rest);
const byName = new Map<string, Choice<"red" | "blue">>([["a", c]]);
const ids = new Map<Handle, number>([[c, 7]]);
console.log(byName.get("a") === c, ids.get(cache.get("team")!), ids.get(c), new Set<object>([c, cache.get("team")!]).size, byName);
console.log(cache.get("team") === c, cache);`),
  row("any-handle", `${HANDLE}interface Any extends Api { label(h: Handle): string; same(a: Handle, b: Handle): boolean }
const api: Any = {
  choice(name: string, choices: readonly string[]) { return handle(name, choices.length); },
  label(h: Handle) { return h.name + " " + Object.keys(h).join(); },
  same(a: Handle, b: Handle) { return a === b; },
  version: 1,
};
const c = api.choice("team", ["red", "blue"]);
console.log(api.label(c), api.same(c, handle("team", 0)), api.same(c, api.choice("o", ["z"])), api.label(handle("own", 1)));`),
  row("mutable", `interface Handle { name: string; width: number }
interface Choice<C extends string> { name: string; width: number; names?: C }
interface Api { choice<const C extends string>(name: string, choices: readonly C[]): Choice<C>; version: number }
const kept: Handle = { name: "k", width: 1 };
const api: Api = { choice(name: string, choices: readonly string[]) { return kept; }, version: 1 };
const c = api.choice("a", ["x", "y"]);
kept.width = 5;
console.log(c, c === kept, "names" in kept);
c.names = "x";
c.name = "new";
console.log(kept, Object.keys(kept), "names" in kept, api.choice("b", ["x", "y"]).names);
delete c.names;
console.log(kept, "names" in c);`),
  row("one-type-has-action", `interface Handle { readonly name: string; readonly width: number; readonly action?: number }
interface Choice<C extends string> { readonly name: string; readonly width: number; readonly __names?: C }
interface Api { choice<const C extends string>(name: string, choices: readonly C[]): Choice<C>; readonly version: number }
const cache: Record<string, Handle> = { plain: Object.freeze({ name: "plain", width: 1 }), acts: Object.freeze({ name: "acts", width: 2, action: 3 }) };
const api: Api = { choice(name: string, choices: readonly string[]) { return cache[name]!; }, version: 1 };
for (const n of ["plain", "acts"]) {
  const c = api.choice(n, ["x"]);
  console.log(c, Object.keys(c), "action" in c, "__names" in c, c === cache[n], (c as Handle).action, JSON.stringify({ ...c }));
}`),
  row("three-types", `${HANDLE}interface Button { readonly name: string; readonly width: number; readonly action?: number }
interface All extends Api { button<const B extends string>(name: string, as: B): Button; label(h: Handle): string }
const api: All = {
  choice(name: string, choices: readonly string[]) { return handle(name, choices.length); },
  button(name: string, as: string) { return handle(name, as.length); },
  label(h: Handle) { return Object.keys(h).join() + h.width; },
  version: 1,
};
const c = api.choice("team", ["red"]), b = api.button("team", "x"), o = api.button("own", "abc");
console.log((c as Handle) === b, b.action, c.__names, api.label(b), api.label(c), o, b, c);`),
  row("null", `${HANDLE}interface Maybe { find<const C extends string>(name: string, choices: readonly C[]): Choice<C> | null; readonly version: number }
const api: Maybe = { find(name: string, choices: readonly string[]): Handle | null { return name === "" ? null : handle(name, choices.length); }, version: 1 };
const c = api.find("team", ["red"]), none = api.find("", ["red"]);
console.log(c, none, c === api.find("team", ["red"]), none === null, c?.name, none?.name, c !== null && Object.keys(c).join());`),
  row("undefined", `${HANDLE}interface Maybe { find<const C extends string>(name: string, choices: readonly C[]): Choice<C> | undefined; readonly version: number }
const api: Maybe = { find(name: string, choices: readonly string[]) { return choices.length > 1 ? undefined : cache.get(name); }, version: 1 };
const h = handle("team", 1);
const c = api.find("team", ["red"]);
console.log(c, c === h, api.find("x", ["a"]), api.find("x", ["a"])?.width);`),
  row("optional-chain", `${API}const maybe = (n: number): Api | undefined => (n > 0 ? api : undefined);
console.log(maybe(1)?.choice("team", ["red", "blue"]) === c, maybe(0)?.choice("team", ["red", "blue"]));`),
  row("arrow", `${HANDLE}const api: Api = { choice: (name: string, choices: readonly string[]) => handle(name, choices.length), version: 1 };
console.log(api.choice("t", ["a"]) === api.choice("t", ["a"]), api.choice("t", ["a"]));`),
  row("made-by-a-function", `${HANDLE}const make = (version: number): Api => ({ choice(name: string, choices: readonly string[]): Handle { return handle(name, choices.length + version); }, version });
const api = make(1), other = make(2);
console.log(api.choice("t", ["a"]) === other.choice("t", ["a"]), api.choice("t", ["a"]), other.choice("u", ["a"]));`),
  row("class", `${HANDLE}class Impl implements Api {
  readonly version = 1;
  choice<const C extends string>(name: string, choices: readonly C[]) { return handle(name, choices.length); }
}
const api: Api = new Impl();
const c = api.choice("team", ["red"]);
console.log(c, c === api.choice("team", ["red"]), c.__names, Object.keys(c));`),
  // Every value the cache holds came in at its own type, or as a copy that has all of it.
  row("cached-with-more", `${API}const wide = { name: "w", width: 1, __names: "red" as const };
cache.set("wide", wide);
const w = api.choice("wide", ["red"]);
console.log(w, w.__names, Object.keys(w));`),
  row("written-from-any", `${API}const put = (o: any): void => { o.h.__names = "red"; };
const open: Handle = { name: "open", width: 1 };
cache.set("open", open);
put({ h: open });
const w = api.choice("open", ["red"]);
console.log(w, w.__names, w === open);`),
  row("from-json", `${API}cache.set("j", JSON.parse('{"name":"j","width":4,"__names":"blue"}'));
const j = api.choice("j", ["red", "blue"]);
console.log(j, j.__names, j === api.choice("j", ["blue"]));`),
  // Programs wasm-closed-result.test.ts and wasm-sole-literal-any.test.ts kept as refused, now one shape.
  ...([
    ["castbase", "return item;", `, s.load<Item>("x") === item, s.load<Item>("y")`],
    // (Printed or compared, a record made from an `any` is refused as a copy.)
    ["annbase", "return db[id];", ""],
  ] as const).map(([id, body, more]) => row(`were-refused-${id}`, `interface Base { id: string }
interface Item extends Base { label?: string }
interface Store { load<T extends Base>(id: string): T; n: number }
const item: Item = { id: "x", label: "L" };
const db: any = { x: { id: "x", label: "L" }, y: { id: "y" } };
const s = { load(id: string): Base { ${body} }, n: 1 } as Store;
console.log(s.load<Item>("x").label ?? "none", s.load<Item>("y").label ?? "none"${more});`)),
  row("were-refused-partial", `interface Base { id: string }
interface Item extends Base { label?: string }
const it: Item = { id: "x", label: "L" };
interface Store { m<T extends Base>(t: string): Partial<T>; n: number }
const s = { m(t: string) { return it; }, n: 1 } as Store;
console.log(s.m<Item>("").label ?? "none", s.m<Item>("") === it);`),
  ...([
    ["any", "return JSON.parse(name);", `console.log(api.choice<"red">('{"kind":"k","name":"n","names":"red"}').names ?? "none");`],
    ["kept", "return kept;", `console.log(api.choice<"red">("").names ?? "none");`],
    ["const", `const f = { kind: "choice", name }; return f;`, `const a = api.choice<"red" | "blue">("team"), b = api.choice("x");
console.log(a.name, a, JSON.stringify(b), Object.keys(a), "names" in a, a.names ?? "none", a === b);`],
    ["const-kept", `const f = { kind: "choice", name }; put({ f }); return f;`, `function put(o: any): void { o.f.names = "red"; }
console.log(api.choice<"red">("").names ?? "none");`],
  ] as const).map(([id, body, use]) => row(`were-refused-${id}`, `interface Field { readonly kind: string; readonly name: string }
const wide = { kind: "k", name: "n", names: "red" };
const kept: Field = wide;
interface Api { choice<N extends string>(name: string): Field & { readonly names?: N }; readonly version: number }
const api: Api = { choice(name: string): Field { ${body} }, version: 1 };
${use}
console.log(kept.kind);`)),
];

const refused: Partial<Row> = { refuses: /SC1090/, refusesText: /generic method 'choice'/ };
/** What `choice` gives as `gives`, where the interface says `says`. */
const pair = (id: string, gives: string, says: string, value: string): Row => row(id, `interface Handle ${gives}
interface Api { choice<const C extends string>(name: string, choices: readonly C[]): ${says}; readonly version: number }
const kept: Handle = ${value};
const api: Api = { choice(name: string, choices: readonly string[]) { return kept; }, version: 1 };
const c = api.choice("a", ["x"]);
console.log(c, c === api.choice("b", ["x"]));`, refused);

const REFUSED: Row[] = [
  // No pair (types/record-families.ts).
  pair("two-types-of-a-field", "{ name: string; n?: number }", "{ name: string; n?: number | string; names?: C }", '{ name: "k", n: 1 }'),
  pair("a-record-in-a-field", "{ name: string; at: { x: number } }", "{ name: string; at: { x: number }; names?: C }", '{ name: "k", at: { x: 1 } }'),
  pair("an-index-signature", "{ name: string; [k: string]: string }", "{ name: string; names?: C }", '{ name: "k", names: "x" }'),
  pair("a-null-made-optional", "{ name: string; n: number | null }", "{ name: string; n?: number | null; names?: C }", '{ name: "k", n: null }'),
  // `C` is `never`: the field can hold undefined alone.
  row("no-names", `${API}console.log(c.name, api.choice("x", []).name);`, refused),
  // Two record types on each side: which goes with which is not looked for.
  // (`other` is last, so that the pair of the first two would do.)
  row("two-records", `interface Handle { name: string; width: number }
interface Other { deep: boolean; name: string }
interface Api { choice<const C extends string>(name: string, choices: readonly C[]): { name: string; width: number; names?: C } | Other; version: number }
const kept: Handle = { name: "k", width: 1 }, named: { name: string; width: number; names?: "x" } = { name: "n", width: 2 }, other: Other = { deep: true, name: "o" };
console.log(kept, named, other);
const api: Api = { choice(name: string, choices: readonly string[]): Handle | Other { return name === "o" ? other : kept; }, version: 1 };
console.log(api.choice("a", ["x"]) === api.choice("b", ["x"]), api.choice("o", ["x"]));`, refused),
  // Its record is inside another value.
  row("an-array-of-them", `${HANDLE}interface All { choice<const C extends string>(name: string, choices: readonly C[]): Choice<C>[]; readonly version: number }
const api: All = { choice(name: string, choices: readonly string[]) { return [handle(name, choices.length)]; }, version: 1 };
console.log(api.choice("a", ["x"])[0] === api.choice("a", ["x"])[0]);`, refused),
];

describe.each(["wasm", "wasm-native"] as const)("record families from results on %s", (backend) => {
  test.each(MATCH)("$id matches Node", (r) => check(r, backend), 120_000);
  test.each(REFUSED)("$id is still refused", (r) => check(r, backend), 120_000);
});
