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

const LEFT_OUT = `console.log(Object.keys(d).join(), "o" in d, d);`;
const aliased = (id: string, use: string): Row => ({ ...on(id, use), refuses: /SC2009|SC2002|SC1090/ });
/** `lib.put({ l, q, p })`: `q` comes from a call, so the program builds only
 * where the literal is built for the function; `p` is written as `value`. */
const beside = (id: string, value: string, type = "P"): Row => put(id, `(d: { l: T[]; q: P; p: ${type} })`, `(d: { l: Name[]; q: P; p: ${type} })`, `d.l.push({ kind: "w" }); console.log(JSON.stringify(d), d);`,
  `lib.put({ l: ["a"], q: mk({ a: 1, b: 2 }), p: ${value} });`, `type P = { a: number; b: number };\ntype Q = { a: number; b?: number };\nconst more = { b: 1 };\nconst one = { a: 1 };\nconst mq = (q: Q): Q => q;\nconst mk = (p: P): P => p;`);
/** `P`'s keys in the type's order, and the other way round. */
const [P, SWAPPED] = ["{ a: 3, b: 4 }", "{ b: 4, a: 3 }"];
const wrapped = (kind: string, p: string): Row[] => [
  beside(`${kind}-plain`, p),
  beside(`${kind}-as`, `${p} as P`),
  beside(`${kind}-satisfies`, `${p} satisfies P`),
  beside(`${kind}-in-a-list`, `[${p}, ${p} as P]`, "P[]"),
  beside(`${kind}-in-a-call`, `mk(${p})`),
  beside(`${kind}-conditional`, `other.length > 1 ? mk(${p}) : ${p}`),
  beside(`${kind}-from-a-callback`, `[1].map(() => (${p}))`, "P[]"),
  beside(`${kind}-returned`, `[1].map((n) => { if (n > 1) return ${P}; return ${p}; })`, "P[]"),
];
/** The same with `p` as another argument. */
const besideArg = (id: string, value: string): Row => put(id, "(p: P, d: { l: T[]; q: P })", "(p: P, d: { l: Name[]; q: P })", `d.l.push({ kind: "w" }); console.log(p, d);`,
  `lib.put(${value}, { l: ["a"], q: mk({ a: 1, b: 2 }) });`, `type P = { a: number; b: number };\ntype Q = { a: number; b?: number };\nconst mk = (p: P): P => p;`);
/** `lib.put(value, { l, q })`: the function's first parameter asks for a key
 * `s` that the interface's lacks, so a conversion would add it. */
const missing = (id: string, value: string, asked = "O", own = "W", body = "console.log(Object.keys(o).join(), o);"): Row =>
  put(`missing-key-${id}`, `(o: ${asked}, d: { l: T[]; q: P })`, `(o: ${own}, d: { l: Name[]; q: P })`, `d.l.push({ kind: "w" }); ${body}`, `lib.put(${value}, { l: ["a"], q: mk({ a: 1 }) });`,
    `type O = { n: number };\ntype W = { n: number; s: string | undefined };\ntype P = { a: number };\nclass K { n = 1; }\nconst held: O = { n: 1 };\nconst maybe: O | undefined = held.n > 5 ? { n: 3 } : undefined;\nconst same = (o: O): O => o;\nconst mk = (p: P): P => p;`);
MATCH.push(
  // Nothing in these calls is converted: an object of the type, a function.
  put("literal-cast-to-optional", "(d: { l: T[]; q: Q; o: O })", "(d: { l: Name[]; q: Q; o: O })", `d.l.push({ kind: "w" }); console.log(d, Object.keys(d.q).join());`, `lib.put({ l: ["a"], q: { a: 1 } as Q, o: mk({ n: 1 }) });`, `type Q = { a: number; b?: number };\ntype O = { n: number };\nconst mk = (o: O): O => o;`),
  put("cast-to-a-number", "(d: { l: T[]; n: number; o: O })", "(d: { l: Name[]; n: number; o: O })", `d.l.push({ kind: "w" }); console.log(d, d.n + 1);`, `lib.put({ l: ["a"], n: some as number, o: mk({ n: 1 }) });`, `const some: unknown = 4;\ntype O = { n: number };\nconst mk = (o: O): O => o;`),
  put("held-beside", "(o: O, d: { l: T[]; q: O })", "(o: O, d: { l: Name[]; q: O })", `d.l.push({ kind: "w" }); all.push(o); console.log(d, all[0] === held);`, `lib.put(held, { l: ["a"], q: mk({ n: 1 }) }); lib.put(held.n > 1 ? { n: 2 } : held, { l: [], q: held });`,
    `type O = { n: number };\nconst all: O[] = [];\nconst held: O = { n: 1 };\nconst mk = (o: O): O => o;`),
  put("callback-of-fewer-parameters", "(d: { l: T[]; q: O }, f: (o: O | null, n: number) => unknown)", "(d: { l: Name[]; q: O }, f: (o: O | null, n: number) => unknown)", `d.l.push({ kind: "w" }); console.log(d, f(d.q, 1));`, `lib.put({ l: ["a"], q: mk({ n: 1 }) }, (o) => o === null ? 0 : o.n);`,
    `type O = { n: number };\nconst mk = (o: O): O => o;`),
  besideArg("ordered-other-argument", P),
  put("function-beside", "(d: { l: T[]; q: P }, f: (n: number) => P)", "(d: { l: Name[]; q: P }, f: (n: number) => P)", `d.l.push({ kind: "w" }); console.log(d, f(1).a);`,
    `lib.put({ l: ["a"], q: mk({ a: 1, b: 2 }) }, (n) => ({ b: n, a: n + 1 }));`, `type P = { a: number; b: number };\nconst mk = (p: P): P => p;`),
  ...wrapped("ordered", P),
  // A callback's own literals are like any elsewhere.
  beside("callback-local", `[1].map((n) => { const x: P = { b: n, a: n + 1 }; return { a: x.a, b: x.b }; })`, "P[]"),
  // (Node lists the key "1" first, as the record does.)
  put("integer-key", `(d: { b: T; q: { n: number }; "1": T[] })`, `(d: { b: Name; q: { n: number }; "1": Name[] })`, `d["1"].push({ kind: "w" }); console.log(Object.keys(d).join(), d);`, `const mk = (q: { n: number }): { n: number } => q;\nlib.put({ b: "b", q: mk({ n: 1 }), "1": ["1"] });`),
  // `stringify`'s parameter says nothing of the keys: the literal's own type.
  beside("in-stringify", "JSON.stringify({ z: 1, a: 2 })", "string"),
  put("whole-tuple", "(t: T, d: { p: string[] })", "(t: string, d: { p: [string, string] })", "console.log(d.p.length, d);", `lib.put("t", { p: ["a", "b"] });`),
);

// The interface has the key with a `?`, the function requires it, and the
// literal writes it: built for the function, and no key is added.
MATCH.push(put("key-written", "(o: { n: number; s?: string }, d: { l: T[]; q: P })", "(o: { n: number; s: string | undefined; z?: number }, d: { l: Name[]; q: P })", `d.l.push({ kind: "w" }); console.log(Object.keys(o).join(), o, d);`,
  `lib.put({ n: 1, s: "x" }, { l: ["a"], q: mk({ a: 1 }) }); lib.put({ s: "y", n: 2 }, { l: [], q: mk({ a: 2 }) });`, `type P = { a: number };\nconst mk = (p: P): P => p;`));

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
  ...[
    ...wrapped("swapped", SWAPPED),
    besideArg("swapped-other-argument", SWAPPED),
    besideArg("swapped-other-argument-as", `${SWAPPED} as P`),
    // Not spelled out, behind a cast that TypeScript lets through.
    beside("cast-of-more-keys", "{ a: 1, z: 3 } as Q", "Q"),
    beside("cast-spread", "{ ...more, a: 2 } as Q", "Q"),
    beside("cast-spread-in-a-tuple", `[...["x", "y"]] as [string]`, "[string]"),
    // The function's type requires a key that the literal leaves out: Node has
    // no such key, and the record would.
    put("left-out", "(t: T, d: { l: string[] })", "(t: string, d: { l: string[]; o: string | undefined })", LEFT_OUT, `lib.put("a", { l: ["a"] });`),
    put("left-out-unknown", "(t: T, d: { l: string[] })", "(t: string, d: { l: string[]; o: unknown })", LEFT_OUT, `lib.put("a", { l: ["a"] });`),
    put("left-out-inside", "(t: T, d: { p: { l: string[] } })", "(t: string, d: { p: { l: string[]; o: string | undefined } })", "console.log(Object.keys(d.p).join(), d);", `lib.put("a", { p: { l: ["a"] } });`),
    put("left-out-inside-unknown", "(t: T, d: { p: { l: string[] } })", "(t: string, d: { p: { l: string[]; o: unknown } })", "console.log(Object.keys(d.p).join(), d);", `lib.put("a", { p: { l: ["a"] } });`),
    put("left-out-in-a-list", "(t: T, d: { l: string[] }[])", "(t: string, d: { l: string[]; o: string | undefined }[])", "console.log(d);", `lib.put("a", [{ l: ["a"] }]);`),
    beside("left-out-as", "{ a: 1 } as { a: number; o: string | undefined }", "{ a: number; o: string | undefined }"),
    // The same key, added where another argument is converted.
    missing("conditional", "mk({ a: 1 }).a > 0 ? { n: 1 } : { n: 2 }"),
    missing("coalesced", "maybe ?? { n: 1 }"),
    missing("variable", "held"),
    missing("call", "same({ n: 1 })"),
    missing("cast", "{ n: 1 } as O"),
    missing("instance", "new K()"),
    missing("nested-conditional", "{ i: held.n > 0 ? { n: 1 } : { n: 2 } }", "{ i: O }", "{ i: W }"),
    missing("callback-result", "() => (held.n > 0 ? { n: 1 } : null)", "() => O | null", "() => W | null", "console.log(o());"),
    missing("callback-result-inside", "{ f: () => (held.n > 0 ? { n: 1 } : null) }", "{ f: () => O | null }", "{ f: () => W | null }", "console.log(o.f());"),
    // (The function's callback is given a W: Node shows its `s` too.)
    missing("callback-parameter", "(x) => console.log(x)", "(x: O | null) => void", "(x: W | null) => void", `o({ n: 1, s: "x" });`),
    missing("callback-rest", "(...x) => console.log(x)", "(...x: (O | null)[]) => void", "(...x: (W | null)[]) => void", `o({ n: 1, s: "x" }, null);`),
    // A cast is a copy too.
    beside("held-cast-to-more-keys", "one as { a: number; o: string | undefined }", "{ a: number; o: string | undefined }"),
    beside("cast-from-optional", "mq({ b: 4, a: 3 }) as P"),
    beside("untrue-tuple-cast", `["a"] as unknown as [string, string]`, "[string, string]"),
    // Behind `satisfies` a literal is built as its own type, which lists its
    // keys in the type's order; `Q` would keep the literal's.
    ...["", "[", "mk("].map((open, i) => beside(`swapped-satisfies-optional-${i}`, `${open}${SWAPPED} satisfies Q${["", "]", ")"][i]}`, i === 1 ? "P[]" : "P")),
    beside("swapped-const-satisfies-optional", `${SWAPPED} as const satisfies Q`),
    besideArg("swapped-other-argument-satisfies-optional", `${SWAPPED} satisfies Q`),
    // Built for the function, a list too short for its tuple would stop the
    // program where it runs.
    put("tuple-short", "(t: T, l: string[])", "(t: string, l: [string, string])", "console.log(l.length, l);", `lib.put("a", ["a"]);`),
    put("tuple-short-inside", "(t: T, d: { p: string[] })", "(t: string, d: { p: [string, string] })", "console.log(d);", `lib.put("a", { p: ["a"] });`),
    ...["{ n: 2 } : held", "held : { n: 2 }"].map((arms, i) => put(`conditional-held-${i}`, "(d: { l: T[]; q: O; o: O })", "(d: { l: Name[]; q: O; o: { n: number; s?: string } })", `d.l.push({ kind: "w" }); console.log(d.o.n);`,
      `const held: O = { n: 1 };\nlib.put({ l: ["a"], q: mk({ n: 1 }), o: other.length > ${2 - i} ? ${arms} });`, "type O = { n: number };\nconst mk = (o: O): O => o;")),
    // One call for a type that fits and one that does not: decided for each.
    // The second is copied, so the program is refused as without the first.
{ id: "two-types-one-wide", src: `interface P { n: number }
interface Lib { on<X extends { n: number }, H extends string = never>(d: { readonly e: X; readonly l?: readonly H[] }): number; readonly v: number }
const lib: Lib = { on(d: { readonly e: P; readonly l?: readonly (string | { readonly event: string })[] }) { console.log(d.e.n, d.l === undefined); return 1; }, v: 1 };
const reg = <X extends { n: number }>(x: X): number => lib.on({ e: x });
const p: P = { n: 1 }; reg(p);
const big = { n: 7, z: 1 }; reg(big);
export {};` },
  ].map((row) => ({ ...row, refuses: /SC2009|SC2002|SC1090/ })),
];

/** The function requires a key `o` that the argument beside the list lacks.
 * The call is lowered as before, its list copied unseen, and closed-slot-keys.ts
 * refuses the program: without that these build and print the key. */
const added = (id: string, calls: string, before = ""): Row => ({
  ...put(`added-key-${id}`, "(d: { l: T[] }, p: { a: number })", "(d: { l: Name[] }, p: { a: number; o: string | undefined })", `d.l.push({ kind: "w" }); console.log(Object.keys(p).join(), "o" in p, p);`, calls, `const held = { a: 1 };\n${before}`),
  refuses: /^SC(2002|1090|2009|1043)( SC(2002|1090|2009|1043))*$/,
  refusesHint: /an object that may lack the key 'o' would get it/,
});
REFUSES.push(
  added("conditional", `lib.put({ l: ["a"] }, other.length > 1 ? { a: 1 } : { a: 2 });`),
  added("held", `lib.put({ l: ["a"] }, held);`),
  // One call builds only with its literal made for the function, another adds the key.
  { ...added("other-call", ""), src: `type Name = string | { readonly kind: string };
${WRITE}type P = { a: number; b: number };
const mk = (p: P): P => p;
interface Lib { put<T extends string>(d: { l: T[]; q: P }): number; see<T extends string>(t: T, p: { a: number }): number; readonly v: number }
const lib: Lib = { put(d: { l: Name[]; q: P }) { d.l.push({ kind: "w" }); return d.l.length; }, see(t: string, p: { a: number; o: string | undefined }) { console.log(t, p); return 1; }, v: 1 };
const held = { a: 1 };
console.log(lib.put({ l: ["a"], q: mk({ a: 1, b: 2 }) }));
lib.see("t", held);
export {};` },
);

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
  { ...put("stops-hole", "(d: { l: (T | undefined)[]; q: { n: number } })", "(d: { l: (Name | undefined)[]; q: { n: number } })", "console.log(1 in d.l, d);", `const mk = (q: { n: number }): { n: number } => q;\nlib.put({ l: ["a", , "b"], q: mk({ n: 1 }) });`), fence: { text: /./, stdout: "2\n" } },
  { ...put("stops-number-for-a-text", "(t: T, d: { l: string[]; n: number | string })", "(t: string, d: { l: string[]; n: string })", "console.log(typeof d.n, d);", `lib.put("a", { l: ["a"], n: 5 });`), fence: { text: /./, stdout: "2\n" } },
  { ...quiet("stops-one-of-two", `const l = ["ab"]; lib.on("a", { inc: l, exc: ["c"] });`), fence: { text: /./, stdout: "" } },
];

describe.each(["wasm", "wasm-native"] as const)("the literals a generic member's call passes (%s)", (backend) => {
  test.concurrent.each(MATCH)("$id", async (row) => check(row, backend));
  test.concurrent.each(KEPT)("as before: $id", async (row) => check(row, backend));
  test.concurrent.each(REFUSES)("refused: $id", async (row) => check(row, backend));
  test.concurrent.each(STOPS)("stops: $id", async (row) => check(row, backend));
});
