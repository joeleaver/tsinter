/* The literals a call passes to a generic interface member with a closed slot
 * (SEMANTICS.md S173 "What a call passes"; calls/closed-slot.ts): a list, or
 * a record of lists, whose elements have a narrower type in the interface than
 * in the member's one function. Written in the call it is built as the
 * function's parameter; any other list would be copied, so the program is
 * refused, or stops by name, and never shows a copy. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

/** `lib.on(name, decl)`: the function keeps `decl` in `kept` and prints it. */
const LIB = `interface Ev<N extends string = string> { readonly event: N }
type Hear = Ev | "q";
type Name = string | { readonly kind: string };
interface Decl<H extends Hear = Hear> { readonly phase?: "act" | "react"; readonly inc?: readonly string[]; readonly exc?: readonly string[]; readonly pair?: readonly [string, string]; readonly events?: readonly H[] }
interface Given { readonly phase?: string; readonly inc?: readonly Name[]; readonly exc?: readonly Name[]; readonly pair?: readonly Name[]; readonly events?: readonly Hear[] }
interface Lib { on<H extends Hear = never>(name: string, decl: Decl<H>): number; readonly v: number }
const kept: Given[] = [];
const idOf = (n: Name): number => (typeof n === "string" ? n.length : n.kind.length * 100);
const lib: Lib = {
  on(name: string, decl: Given | undefined) {
    const d: Given = decl || {};
    kept.push(d);
    const ids = (ns: readonly Name[] | undefined): number[] => (ns || []).map(idOf);
    let heard = "";
    for (const e of d.events || []) heard += (typeof e === "string" ? e : e.event) + ",";
    console.log(name, d.phase === undefined ? "act" : d.phase, ids(d.inc).join(), ids(d.exc).join(), ids(d.pair).join(), heard, d.events === undefined);
    return kept.length;
  },
  v: 1,
};
const ev: Ev<"enter"> = { event: "enter" };
const ev2: Ev<"buy"> = { event: "buy" };
`;
/** A write to a list of the wide type: with it no copy goes unseen (S125). */
const WRITE = `const other: Name[] = ["z"]; other.push({ kind: "k" }); console.log(other.length);\n`;
const on = (id: string, use: string): Row => ({ id, src: `${LIB}${WRITE}${use}\nexport {};` });
/** The same without that write. */
const quiet = (id: string, use: string): Row => ({ id, src: `${LIB}${use}\nexport {};` });

/** `lib.put`, another library: its signature, and the function's. */
const put = (id: string, asked: string, own: string, body: string, use: string, before = ""): Row => ({
  id,
  src: `type Name = string | { readonly kind: string };
${WRITE}${before}
interface Lib { put<T extends string>${asked}: number; readonly v: number }
const lib: Lib = { put${own} { ${body} return 1; }, v: 1 };
${use}
export {};`,
});

const MATCH: Row[] = [
  on("lists", `lib.on("a", { inc: ["ab"], exc: ["c"], pair: ["d", "e"], events: ["q", ev] });`),
  on("nested-call", `lib.on("a", { inc: [String(lib.on("in", { inc: ["zz"], events: [ev2] }))], exc: ["after"], events: [ev] });`),
  on("object-literal-element", `lib.on("a", { inc: ["ab"], events: [{ event: "made" }] });`),
  quiet("text", `console.log(lib.on("a", { inc: ["ab", "cde"] }));`),
  quiet("empty-lists", `lib.on("a", { inc: [], events: [] });`),
  quiet("empty-decl", `lib.on("a", {});`),
  quiet("tuple", `lib.on("a", { phase: "react", pair: ["a", "bcd"] });`),
  quiet("parentheses", `lib.on("a", ({ inc: (["ab"]) }));`),
  // One call lowered for two types: the choice is made for each.
  on("two-types", `const reg = <H extends Hear>(n: string, h: H): number => lib.on(n, { inc: ["ab"], events: [h] });\nreg("a", ev); reg("b", "q");`),
  // For one type the literal is copied, for the other built for the function.
  quiet("two-types-one-copied", `const reg = <H extends Hear>(n: string, h: H): number => lib.on(n, { pair: ["a", "b"], inc: [], events: [h] });
const big = { event: "big", extra: 1 };
if (kept.length > 5) reg("b", big);
reg("a", ev);`),
  // Every key, element and argument is evaluated where it is written, and the
  // keys keep their order.
  quiet("key-order", `lib.on("a", { exc: ["z"], inc: ["y"] }); console.log(Object.keys(kept[0]!).join(), JSON.stringify(kept[0]));`),
  on("evaluation-order", `const f = (s: string): string => { console.log("made", s); return s; };
const api = (): Lib => { console.log("api"); return lib; };
api().on(f("n"), { exc: [f("1"), f("2")], events: [{ event: f("3") }], inc: [f("4")], pair: [f("5"), f("6")] });
try { lib.on(f("m"), { exc: [f("7"), ((): string => { throw new Error("no"); })()], inc: [f("8")] }); } catch (e) { console.log((e as Error).message, kept.length); }`),
  // The objects in a literal are the caller's own.
  on("same-element", `lib.on("a", { inc: ["ab"], events: [ev, ev2, ev] });
const es = kept[0]!.events!;
console.log((es[0] as unknown) === (ev as unknown), (es[1] as unknown) === (ev2 as unknown), es[0] === es[2]);`),
  { id: "shared-object", src: `type Name = string | { readonly kind: string };
${WRITE}interface Obj { n: number }
interface Got { l: readonly Name[]; os: Obj[]; o: Obj }
const bump = (x: Obj): void => { x.n += 10; };
const grow = (l: Obj[], x: Obj): void => { l.push(x); };
interface Lib { put<T extends string>(t: T, d: { l: readonly string[]; os: Obj[]; o: Obj }): number; readonly v: number }
const all: Got[] = [];
const lib: Lib = { put(t: string, d: Got) { all.push(d); bump(d.o); grow(d.os, d.o); return t.length; }, v: 1 };
const o: Obj = { n: 1 };
const os = [o];
lib.put("t", { l: ["a"], os: [o, { n: 5 }], o });
lib.put("t", { l: ["b"], os, o: os[0]! });
console.log(o.n, all[0]!.os[0] === o, all[0]!.o === o, all[1]!.os === os, all[1]!.o === o);
o.n++;
os.push({ n: 7 });
console.log(JSON.stringify(all));
all[0]!.os[0]!.n = 99;
all[1]!.os.push(o);
console.log(o.n, os.length, os[2] === o);
export {};` },
  // The function writes what the interface's type has no room for.
  put("function-writes", "(l: T[])", "(l: Name[])", `l.push({ kind: "m" }); all.push(l);`, `for (let i = 0; i < 3; i++) lib.put(["a", String(i)]);
all[0]!.push("x");
console.log(all[0] === all[1], JSON.stringify(all));`, "const all: Name[][] = [];"),
  put("receivers", "(l: readonly T[])", "(l: readonly Name[])", "console.log(l.length);", `class K { constructor(readonly lib: Lib) {} go(): number { return this.lib.put(["a"]); } }
const maybe = (n: number): Lib | undefined => (n > 0 ? lib : undefined);
console.log(new K(lib).go(), maybe(1)?.put(["b", "c"]), maybe(0)?.put(["b"]));`),
  // A call inside an argument leaves the arguments after it as they were.
  put("two-arguments", "(l: readonly T[], d: { m: readonly T[]; o?: number })", "(l: readonly Name[], d: { m: readonly Name[]; o?: number })", "console.log(JSON.stringify([l, d]));", `lib.put([String(lib.put(["a"], { m: [] }))], { o: 1, m: ["b"] }); lib.put([], { m: [String(lib.put([], { m: ["c"] }))] });`),
  put("union-elements", "(l: readonly (T | number | null)[])", "(l: readonly (Name | number | null | boolean)[])", `console.log(l.map((x) => typeof x).join(), JSON.stringify(l));`, `const s = [1, 2].length > 1 ? "q" : 5;
lib.put(["a", 1, null, s]); lib.put([null]); lib.put([2]);`),
  put("literal-in-a-literal", "(d: { readonly part: { readonly l: readonly T[] } })", "(d: { readonly part: { readonly l: readonly Name[] } })", "console.log(JSON.stringify(d));", `lib.put({ part: { l: ["a", "b"] } }); lib.put({ part: { l: [] } });`),
  // A list that already has the function's type may come from anywhere.
  put("wide-variable", "(d: { l: readonly T[]; m: Name[] })", "(d: { l: readonly Name[]; m: Name[] })", "all.push(d.m);", `const m: Name[] = ["w"];
lib.put({ l: ["a"], m });
m.push({ kind: "v" });
console.log(all[0] === m, all[0]!.length);`, "const all: Name[][] = [];"),
];

const aliased = (id: string, use: string): Row => ({ ...on(id, use), refuses: /SC2009|SC2002|SC1090/ });
/** Everything here would hand the function a copy that the program can tell. */
const REFUSES: Row[] = [
  aliased("variable", `const l = ["ab"]; lib.on("a", { inc: l, events: [ev] }); l.push("c"); console.log(kept[0]!.inc!.length);`),
  aliased("variable-compared", `const l = ["ab"]; lib.on("a", { inc: l, events: [ev] }); console.log((kept[0]!.inc as unknown) === (l as unknown));`),
  aliased("list-spread", `const l = ["ab"]; lib.on("a", { inc: [...l, "c"], events: [ev] }); l.push("d"); console.log(kept[0]!.inc!.length);`),
  aliased("decl-spread", `const base = { inc: ["ab"] }; lib.on("a", { ...base, events: [ev] }); base.inc.push("c"); console.log(kept[0]!.inc!.length);`),
  aliased("assignment", `let l: string[] = []; lib.on("a", { inc: (l = ["ab"]), events: [ev] }); l.push("c"); console.log(kept[0]!.inc!.length);`),
  aliased("list-of-events", `const evs: Ev<"enter">[] = [ev]; lib.on("a", { events: evs }); evs.push(ev); console.log(kept[0]!.events!.length);`),
  aliased("one-of-two", `const l = ["ab"]; lib.on("a", { inc: l, exc: ["c"], events: [ev] }); l.push("d"); console.log(kept[0]!.inc!.length);`),
  aliased("decl-variable", `const decl: Decl<Ev<"enter">> = { inc: ["ab"], events: [ev] }; lib.on("a", decl); console.log((kept[0] as unknown) === (decl as unknown));`),
  aliased("cast-variable", `const l = ["ab"]; lib.on("a", { inc: l as readonly string[], events: [ev] }); l.push("c"); console.log(kept[0]!.inc!.length);`),
  aliased("conditional", `lib.on("a", { inc: kept.length === 0 ? ["ab"] : ["c", "d"], events: [ev] });`),
  // A record with no optional field cannot keep the literal's key order.
  { ...put("key-order-lost", "(d: { l: readonly T[]; b: T; c: readonly T[] })", "(d: { c: readonly Name[]; b: Name; l: readonly Name[] })", "console.log(JSON.stringify(d));", `lib.put({ b: "1", c: ["2"], l: ["a"] });`), refuses: /SC2009|SC2002|SC1090/ },
  { ...put("key-order-lost-inside", "(d: { p?: { l: readonly T[]; b: T; c: readonly T[] } })", "(d: { p?: { c: readonly Name[]; b: Name; l: readonly Name[] } })", "console.log(JSON.stringify(d));", `lib.put({ p: { b: "1", c: ["2"], l: ["a"] } });`), refuses: /SC2009|SC2002|SC1090/ },
];

/** Programs that build whether or not a literal is built for the function. */
const KEPT: Row[] = [
  quiet("list-used-once", `const evs = [ev]; lib.on("a", { events: evs });`),
  quiet("decl-used-once", `const decl = { inc: ["ab"] }; lib.on("a", decl);`),
  put("spread", "(l: readonly T[])", "(l: readonly Name[])", "console.log(l.length);", `const l = ["a"]; lib.put([...l, "b"]); lib.put(l);`),
  put("lists-in-a-list", "(l: readonly (readonly T[])[])", "(l: readonly (readonly Name[])[])", "console.log(JSON.stringify(l));", `lib.put([["a"], ["b", "c"], []]);`),
  put("casts-and-conditionals", "(l: readonly T[])", "(l: readonly Name[])", "console.log(l.length);", `for (const n of [1, 2]) { lib.put(n > 1 ? ["a"] : []); lib.put([n > 1 ? "a" : "b"]); lib.put(["a"] as string[]); lib.put(["a", "b"] as const); lib.put(["c"] satisfies string[]); }`),
  put("rest-tuple", "(l: readonly [T, ...T[]])", "(l: readonly Name[])", "console.log(l.length, JSON.stringify(l));", `lib.put(["a", "b"]); lib.put(["a"]);`),
  put("default-parameter", "(l: readonly T[], m?: { l: readonly T[] })", "(l: readonly Name[], m: { l: readonly Name[] } = { l: [] })", "console.log(l.length, m.l.length);", `lib.put(["a"]); lib.put(["a"], { l: ["b", "c"] }); lib.put([], undefined);`),
  put("undefined-key", "(d: { l: readonly T[]; b?: number | undefined })", "(d: { l: readonly Name[]; b?: number | undefined })", `console.log(Object.keys(d).join(), "b" in d);`, `let b: number | undefined;\nlib.put({ b, l: ["a"] }); lib.put({ l: ["a"], b: undefined }); lib.put({ l: ["a"] });`),
];
const STOPS: Row[] = [
  { ...quiet("stops-variable", `const l = ["ab"]; lib.on("a", { inc: l }); l.push("c"); console.log(kept[0]!.inc!.length);`), fence: { text: /./, stdout: "" } },
  { ...quiet("stops-one-of-two", `const l = ["ab"]; lib.on("a", { inc: l, exc: ["c"] });`), fence: { text: /./, stdout: "" } },
];

describe.each(["wasm", "wasm-native"] as const)("the literals a generic member's call passes (%s)", (backend) => {
  test.concurrent.each(MATCH)("$id", async (row) => check(row, backend));
  test.concurrent.each(KEPT)("as before: $id", async (row) => check(row, backend));
  test.concurrent.each(REFUSES)("refused: $id", async (row) => check(row, backend));
  test.concurrent.each(STOPS)("stops: $id", async (row) => check(row, backend));
});
