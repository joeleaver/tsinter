/* A key that the function of a closed slot requires and the object given to
 * it does not have (SEMANTICS.md S173; lowering/closed-slot-keys.ts): Node's
 * object has no such key, so the program is refused where it could tell, with
 * the key and the line in the hint. Every program of REFUSED printed the key
 * before that rule. The programs of MATCH are their nearest neighbours: they
 * build and print what Node prints. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const HEAD = `type A = { a: number };
type U = { a: number; o: string | undefined };
type O = { a: number; o?: string };
const held: A = { a: 1 };
`;
/** The function's types for a value that may have the key: `o?` there, required here. */
const MAY = `const h: O = { a: 1 };\n`;
const MORE = "{ a: number; o: string | undefined; q?: number }";
const ONLY = "{ a: number; o: string }";
/** A program that builds only with record families (S179). */
const FAMILY = `interface S { w: number }
interface W { w: number; s?: string }
const small: S = { w: 1 };
const list: W[] = [];
list.push(small);
small.w = 5;
console.log(list[0] === small, list[0]);
`;
const show = (x: string): string => `console.log(Object.keys(${x}).join(), "o" in ${x}, ${x}, JSON.stringify(${x}));`;
const CALLED = `const x = p(); if (x) { ${show("x")} }`;

/** The interface, the one literal, and the calls: the interface's parameter
 * is `asks`, the function's `takes`. */
type Slot = (asks: string, takes: string, body: string, calls: string) => string;
const generic: Slot = (asks, takes, body, calls) => `${HEAD}interface Lib { put<T extends string>(t: T, p: ${asks}): number; readonly v: number }
const lib: Lib = { put(t: string, p: ${takes}) { ${body} return 1; }, v: 1 };
const t = "t";
${calls}
export {};`;
const overloaded: Slot = (asks, takes, body, calls) => `${HEAD}interface Lib { put(n: string, p: ${asks}): number; put(n: number): number; readonly v: number }
function put(n: string, p: ${takes}): number;
function put(n: number): number;
function put(n: string | number, p?: ${takes}): number { if (p) { ${body} } return 1; }
const lib: Lib = { get put() { return put; }, v: 1 };
const t = "t";
${calls}
export {};`;
/** A member whose function has its own parameter types. (`pick` needs a
 * closed slot, so that the program is compiled with them.) */
const given: Slot = (asks, takes, body, calls) => `${HEAD}interface K { pick<T>(x: T): T; v: number }
const k: K = { pick(x) { return x; }, v: 1 };
console.log(k.pick(3));
interface Lib { put(c: readonly [string, string], p: ${asks}): number; readonly v: number }
const lib: Lib = { put(c: readonly string[], p: ${takes}) { ${body} return c.length; }, v: 1 };
${calls.replaceAll("put(t,", "put([\"a\", \"b\"],")}
export {};`;
/** A member whose result is what the function's literals show. */
const gives = (result: string, returns: string, reads: string): string => `${HEAD}interface Lib { get<T extends string>(t: T): ${result}; readonly v: number }
const lib = { get(t: string) { ${returns} }, v: 1 } as Lib;
${reads}
export {};`;

/** The hint names the key and the line that has `at` (the last such). */
const refused = (id: string, src: string, at: string): Row => {
  const line = src.slice(0, src.lastIndexOf(at)).split("\n").length;
  return { id, src, refuses: /^SC(2002|1090|2009|1043)( SC(2002|1090|2009|1043))*$/, refusesHint: new RegExp(`main\\.ts:${line} an object that may lack the key 'o' would get it`) };
};

const REFUSED: Row[] = [
  // What the converted argument is, and what is in it.
  ...([
    ["held", "A", "U", show("p"), "lib.put(t, held);"],
    ["cond", "A", "U", show("p"), "lib.put(t, held.a > 5 ? held : { a: 3 });"],
    ["coalesce", "A", "U", show("p"), "const h: A | undefined = held.a > 5 ? held : undefined;\nlib.put(t, h ?? { a: 3 });"],
    ["call", "A", "U", show("p"), "const make = (): A => ({ a: 2 });\nlib.put(t, make());"],
    ["chain", "A", "U", show("p"), "const l: Lib | undefined = held.a > 0 ? lib : undefined;\nl?.put(t, held);"],
    ["omittable", "A | undefined", "U | undefined", `if (p) { ${show("p")} }`, "lib.put(t, held);"],
    ["union", "A | string", "U | string", `if (typeof p !== "string") { ${show("p")} }`, "lib.put(t, held);"],
    ["list", "A[]", "U[]", `for (const x of p) { ${show("x")} }`, "const l: A[] = [held];\nlib.put(t, l);"],
    ["list-literal", "A[]", "U[]", `for (const x of p) { ${show("x")} }`, "lib.put(t, [held]);"],
    ["list-spread", "A[]", "U[]", `for (const x of p) { ${show("x")} }`, "const l = [held];\nlib.put(t, [...l, held]);"],
    ["tuple", "[A, number]", "[U, number]", show("p[0]"), "lib.put(t, [held, 2]);"],
    ["tuple-as-list", "readonly A[]", "readonly U[]", `for (const x of p) { ${show("x")} }`, "const one = [held] as const;\nlib.put(t, one);"],
    ["nested", "{ q: A }", "{ q: U }", show("p.q"), "lib.put(t, { q: held });"],
    ["nested-whole", "{ q: A }", "{ q: U }", "console.log(p);", "const h = { q: held };\nlib.put(t, h);"],
    ["index", "{ [k: string]: A }", "{ [k: string]: U }", "console.log(p);", "lib.put(t, { x: held });"],
    // What a callback gives, and what it is given.
    ["callback", "() => A | undefined", "() => U | undefined", CALLED, "lib.put(t, () => held);"],
    ["callback-held", "() => A | undefined", "() => U | undefined", CALLED, "const f = (): A | undefined => held;\nlib.put(t, f);"],
    ["callback-in-field", "{ f: () => A | undefined }", "{ f: () => U | undefined }", "console.log(p.f());", "const f = (): A | undefined => held;\nlib.put(t, { f });"],
    ["callback-given", "{ on(u: U | undefined): void }", "{ on(u: A | undefined): void }", "p.on({ a: 4 });", "lib.put(t, { on(u) { console.log(u); } });"],
    ["callback-given-rest", "{ on(u: U | null): void }", "{ on(u: A | null): void }", "p.on({ a: 4 });", "lib.put(t, { on: (...us: (U | null)[]) => { console.log(us); } });"],
    ["callback-given-rest-after", "{ on(n: number, u: U | null): void }", "{ on(n: number, u: A | null): void }", "p.on(1, { a: 4 });", "lib.put(t, { on(n: number, ...us: (U | null)[]) { console.log(n, us); } });"],
    ["callback-given-rest-two", "{ on(u: U | null, w: U | null): void }", "{ on(u: A | null, w: A | null): void }", "p.on({ a: 4 }, { a: 5 });", "lib.put(t, { on(...us: (U | null)[]) { console.log(us); } });"],
    ["callback-given-rest-held", "{ on(n: number, u: U | null): void }", "{ on(n: number, u: A | null): void }", "p.on(1, { a: 4 });", "const on = (n: number, ...us: (U | null)[]): void => { console.log(n, us); };\nlib.put(t, { on });"],
    // Only the callback's own type asks for the key: the interface and the function both say A.
    ["callback-given-rest-own", "{ on(u: A | null): void }", "{ on(u: A | null): void }", "p.on({ a: 4 });", "lib.put(t, { on(...us: (U | null)[]) { console.log(us[0]); } });"],
    ["callback-given-rest-cast", "(u: A | null) => void", "(u: A | null) => void", "p({ a: 4 });", "lib.put(t, ((...us: (U | null)[]) => { console.log(us[0]); }) as (u: A | null) => void);"],
    ["callback-list", "() => A[]", "() => U[]", "console.log(p());", "lib.put(t, () => [held]);"],
    // The member itself, read as another function.
    ["as-a-value", "A | undefined", "U | undefined", `if (p) { ${show("p")} }`, "const f: (t: string, p: A | undefined) => number = lib.put;\nf(t, held);", "= lib.put"],
    // How the program sees the key.
    ["seen-in", "A", "U", `console.log("o" in p);`, "lib.put(t, held);"],
    ["seen-has-own", "A", "U", `console.log(Object.hasOwn(p, "o"));`, "lib.put(t, held);"],
    ["seen-entries", "A", "U", "console.log(Object.entries(p).length);", "lib.put(t, held);"],
    ["seen-for-in", "A", "U", "for (const k in p) console.log(k);", "lib.put(t, held);"],
    ["seen-rest", "A", "U", "const { a, ...rest } = p; console.log(a, rest);", "lib.put(t, held);"],
    ["seen-spread", "A", "U", "const w = { ...p, z: 1 }; console.log(w);", "lib.put(t, held);"],
    ["seen-any", "A", "U", "const d: any = p; console.log(d);", "lib.put(t, held);"],
    ["seen-copy", "A", "U", "const w: { a: number; o: string | undefined; z?: number } = p; console.log(w);", "lib.put(t, held);"],
    ["seen-stored", "A", "U", "all.push(p);", "lib.put(t, held);\nconsole.log(all);"],
    // By type: Node prints the same here, and the program is refused.
    ["other-object", "A", "U", "console.log(p.a, p.o);", "lib.put(t, held);\nconst u: U = { a: 4, o: \"x\" };\nconsole.log(u);"],
    ["never-printed", "A", "U", "if (p.a > 5) console.log(p);", "lib.put(t, held);"],
  ] as const).map(([id, asks, takes, body, calls, at]) => refused(id, generic(asks, takes, body, calls).replace("const lib:", "const all: U[] = [];\nconst lib:"), at ?? "put(t")),
  // A member whose literals are built as the function's parameter.
  ...([["overloaded", overloaded], ["given", given]] as const).flatMap(([name, slot]) => ([
    ["literal", "A", "U", show("p"), "lib.put(t, { a: 1 });"],
    ["omittable", "A | undefined", "U | undefined", `if (p) { ${show("p")} }`, "lib.put(t, ({ a: 1 }));"],
    ["nested", "{ q: A }", "{ q: U }", show("p.q"), "lib.put(t, { q: { a: 1 } });"],
    ["callback", "() => A | undefined", "() => U | undefined", CALLED, "lib.put(t, () => held);"],
    ["callback-block", "() => A | undefined", "() => U | undefined", CALLED, "lib.put(t, function () { return held; });"],
    ["callback-typed", "() => A | undefined", "() => U | undefined", CALLED, "lib.put(t, (): A | undefined => held);"],
    ["callback-cond", "() => A | undefined", "() => U | undefined", CALLED, "lib.put(t, held.a > 0 ? () => held : () => undefined);"],
    ["callback-gives-cond", "() => A | undefined", "() => U | undefined", CALLED, "lib.put(t, () => (held.a > 0 ? held : undefined));"],
    ["callback-literal-cond", "() => A | undefined", "() => U | undefined", CALLED, "lib.put(t, () => (held.a > 0 ? { a: 1 } : undefined));"],
    ["callback-literal-coalesce", "() => A | undefined", "() => U | undefined", CALLED, "const none = (): A | undefined => (held.a > 5 ? held : undefined);\nlib.put(t, () => none() ?? { a: 2 });"],
    ["callback-literal-or", "() => A | undefined", "() => U | undefined", CALLED, "const none = (): A | undefined => (held.a > 5 ? held : undefined);\nlib.put(t, () => none() || { a: 2 });"],
    ["callback-literal-comma", "() => A | undefined", "() => U | undefined", CALLED, "lib.put(t, () => (held.a, { a: 2 }));"],
    ["callback-held", "() => A | undefined", "() => U | undefined", CALLED, "const f = (): A | undefined => held;\nlib.put(t, f);"],
    ["callback-in-field", "{ f: () => A | undefined }", "{ f: () => U | undefined }", "console.log(p.f());", "const f = (): A | undefined => held;\nlib.put(t, { f });"],
    ["callback-given", "{ on(u: U | undefined): void }", "{ on(u: A | undefined): void }", "p.on({ a: 4 });", "lib.put(t, { on(u) { console.log(u); } });"],
  ] as const).map(([id, ...rest]) => refused(`${name}-${id}`, slot(...rest), "lib.put("))),
  // The value's type has the key with a `?`: it may lack it.
  refused("may-lack", generic("O", MORE, show("p"), `${MAY}lib.put(t, h);`), "put(t"),
  refused("may-lack-required", generic("O", ONLY, show("p"), `${MAY}lib.put(t, h);`), "put(t"),
  refused("may-lack-list", generic("O[]", `(${MORE})[]`, `for (const x of p) { ${show("x")} }`, `${MAY}lib.put(t, [h]);`), "put(t"),
  refused("may-lack-callback", generic("() => O | undefined", `() => ${MORE} | undefined`, CALLED, `${MAY}lib.put(t, () => h);`), "put(t"),
  refused("may-lack-cond", generic("O", MORE, show("p"), `${MAY}lib.put(t, h.a > 5 ? h : { a: 2 });`), "put(t"),
  refused("may-lack-one-branch", generic("O", MORE, show("p"), "lib.put(t, held.a > 5 ? { a: 1, o: \"x\" } : { a: 2 });"), "put(t"),
  refused("may-lack-other-branch", generic("O", MORE, show("p"), "lib.put(t, held.a > 0 ? { a: 2 } : { a: 1, o: \"x\" });"), "put(t"),
  refused("may-lack-spread", generic("O", MORE, show("p"), `${MAY}lib.put(t, { ...h });`), "put(t"),
  refused("may-lack-literal", given("O", MORE, show("p"), "lib.put(t, { a: 1 });"), "lib.put("),
  refused("may-lack-result", gives(MORE, "return { a: 1 };", `const p = lib.get("t"); ${show("p")}`), "return { a"),
  // (Node prints the same here: this object has the key, but its type does not say so.)
  refused("may-lack-has-it", generic("O", MORE, show("p"), "const h: O = { a: 1, o: \"x\" };\nlib.put(t, h);"), "put(t"),
  // (Likewise: the type requires the key, but another type of the program with the same fields has it with a `?`.)
  refused("may-lack-shared-type", generic("U", MORE, show("p"), "const u: U = { a: 3, o: \"x\" }; lib.put(t, u);\nconst other: O = { a: 1 }; console.log(other);"), "put(t"),
  // A literal counts only where its text writes the key: each of these has one that does not, or that may not.
  ...([
    ["list", "O[]", `(${MORE})[]`, "console.log(p);", "lib.put(t, [{ a: 1, o: \"x\" }, h]);"],
    ["list-spread", "O[]", `(${MORE})[]`, "console.log(p);", "lib.put(t, [{ a: 1, o: \"x\" }, ...[h]]);"],
    ["tuple", "[O, O]", `[${MORE}, ${MORE}]`, "console.log(p);", "lib.put(t, [{ a: 1, o: \"x\" }, h]);"],
    ["nested", "{ q?: O }", `{ q: ${MORE} | undefined; z?: number }`, "console.log(p);", "lib.put(t, { q: { a: 1 } });"],
    ["nested-cond", "{ q: O }", `{ q: ${MORE} }`, "console.log(p);", "lib.put(t, { q: h.a > 5 ? { a: 1, o: \"x\" } : { a: 2 } });"],
    ["nested-held", "{ q: O }", `{ q: ${MORE} }`, "console.log(p);", "lib.put(t, { q: h });"],
    ["nested-shorthand", "{ h: O }", `{ h: ${MORE} }`, "console.log(p);", "lib.put(t, { h });"],
    ["nested-named-alike", "{ o: O }", `{ o: ${MORE} }`, "console.log(p);", "lib.put(t, { o: h });"],
    ["callback", "() => O | undefined", `() => ${MORE} | undefined`, CALLED, "lib.put(t, () => { if (held.a > 5) return { a: 2, o: \"y\" }; return { a: 1 }; });"],
    ["two-places", "{ q: O; r: O }", `{ q: ${MORE}; r: ${MORE} }`, "console.log(p);", "lib.put(t, { q: { a: 1, o: \"x\" }, r: h });"],
    ["callback-list", "() => O[]", `() => (${MORE})[]`, "console.log(p());", "lib.put(t, () => [{ a: 1, o: \"x\" }, { a: 2 }]);"],
    ["two-arms", "O | { b: number; o?: string }", `${MORE} | { b: number; o: string | undefined; q?: number }`, "console.log(p);", "lib.put(t, h.a > 5 ? { a: 1, o: \"x\" } : { b: 1 });"],
    // (Node prints the same for these two: the key is there, but only a spread brings it, or could replace what holds it.)
    ["beside-a-spread", "{ q: O }", `{ q: ${MORE}; z?: number }`, "console.log(p);", "const r: { q?: O } = { q: h };\nlib.put(t, { ...r, q: { a: 1, o: \"x\" } });"],
    ["spread-has-it", "O", MORE, show("p"), "const k = { a: 1, o: \"k\" };\nlib.put(t, { ...k });"],
  ] as const).map(([id, asks, takes, body, calls]) => refused(`may-lack-in-${id}`, generic(asks, takes, body, MAY + calls), "put(t")),
  // In a program with record families.
  refused("family-converted", FAMILY + generic("A", "U", show("p"), "lib.put(t, held);"), "put(t"),
  refused("family-literal", FAMILY + overloaded("A", "U", show("p"), "lib.put(t, { a: 1 });"), "lib.put("),
  refused("family-result", FAMILY + gives("U", "return { a: 1 };", `const p = lib.get("t"); ${show("p")}`), "return { a"),
  refused("family-may-lack", FAMILY + generic("S", "{ w: number; o: string | undefined; s?: string }", show("p"), "lib.put(t, small);"), "put(t"),
  { ...refused("family-may-lack-required", FAMILY + generic("S", "{ w: number; s: string }", "console.log(Object.keys(p).join(), p);", "lib.put(t, small);"), "put(t"), refusesHint: /an object that may lack the key 's' would get it/ },
  // A tuple beside a list: each side of the `?:` or the `??` is converted by itself (S164).
  ...([
    ["cond", "lib.put(t, l.length > 5 ? pair : l);"],
    ["coalesce", "const p: [F, F] | undefined = [pair, undefined][l.length];\nlib.put(t, p ?? l);"],
  ] as const).map(([id, call]) => refused(`tuple-or-list-${id}`, generic("{ a: number | string }[]", "{ a: number | string; o: string | undefined }[]", "console.log(p);", `type F = { a: number | string; o: string | undefined };
const pair: [F, F] = [{ a: 1, o: "x" }, { a: 2, o: "y" }];
const l: A[] = [held];
${call}`), "put(t")),
  // So is each side where methods let the whole have the interface's type.
  ...([
    ["or", "lib.put(t, none() || cu);"],
    ["coalesce", "lib.put(t, none() ?? cu);"],
    ["comma", "lib.put(t, (n++, n > 5 ? cb : cu));"],
  ] as const).map(([id, call]) => refused(`method-callback-${id}`, generic("Cb", "Cb", "p.on({ a: 4 });", `let n = 0;
interface Cb { on(u: A | null): void }
interface Cu { on(u: U | null): void }
const cu: Cu = { on(u) { console.log(u); } };
const cb: Cb = { on(u) { console.log("cb", u); } };
const cbs: Cb[] = [];
const none = (): Cb | undefined => cbs[n];
${call}`), "put(t")),
  // What the function gives.
  refused("result", gives("U", "return { a: 1 };", `const p = lib.get("t"); ${show("p")}`), "return { a"),
  refused("result-nested", gives("{ q: U }", "return { q: { a: 1 } };", `const p = lib.get("t").q; ${show("p")}`), "return { q"),
  refused("result-list", gives("{ q: U[] }", "return { q: [{ a: 1 }] };", `const p = lib.get("t").q[0]!; ${show("p")}`), "return { q"),
  refused("result-as-a-value", gives("U", "return { a: 1 };", `const f: (t: string) => U = lib.get;\nconst p = f("t"); ${show("p")}`), "return { a"),
  // A result that only the call's own types make one with the key.
  ...([
    ["parameter", "<T extends A>(t: string): T", "{ a: 1 }", "lib.get<U>(\"t\")"],
    ["in-field", "<T extends A>(t: string): { x: T }", "{ x: { a: 1 } }", "lib.get<U>(\"t\").x"],
    ["conditional", "<T extends string>(t: T): T extends \"u\" ? U : A", "{ a: 1 }", "lib.get(\"u\")"],
    ["index", "<T extends \"u\" | \"a\">(t: T): { u: U; a: A }[T]", "{ a: 1 }", "lib.get(\"u\")"],
  ] as const).map(([id, sig, literal, call]): Row => ({ id: `result-by-${id}`, refuses: /^SC(2002|1090|2009|1043)( SC(2002|1090|2009|1043))*$/, refusesHint: /an object that may lack the key 'o' would get it/, src: `type A = { a: number };
type U = { a: number; o: string | undefined };
interface Lib { get${sig}; readonly v: number }
const lib = { get(t: string) { return ${literal}; }, v: 1 } as Lib;
const p = ${call};
console.log(p);
export {};` })),
  // A member that keeps its type parameter.
  refused("kept-result", `interface Save { put<T>(x: T): { x: T; o: string | undefined }; readonly v: number }
const save = { put(x) { return { x }; }, v: 1 } as Save;
const p = save.put(3); ${show("p")}
export {};`, "return { x }"),
];

const MATCH: Row[] = [
  // The key is optional in the function's type.
  { id: "optional", src: generic("A", "O", show("p"), "lib.put(t, held); lib.put(t, { a: 2 });") },
  { id: "optional-both", src: generic("O", "O", show("p"), "lib.put(t, { a: 1 }); lib.put(t, { a: 1, o: undefined }); lib.put(t, { a: 1, o: \"x\" });") },
  { id: "optional-list", src: generic("A[]", "O[]", "console.log(p);", "lib.put(t, [held]);") },
  { id: "optional-given", src: given("A", "O", show("p"), "lib.put(t, { a: 1 });") },
  { id: "optional-callback", src: generic("() => O | undefined", "() => O | undefined", CALLED, "lib.put(t, () => ({ a: 1 }));") },
  { id: "optional-result", src: gives("O", "return { a: 1 };", `const p = lib.get("t"); ${show("p")}`) },
  { id: "optional-result-as-a-value", src: gives("O", "return { a: 1 };", `const f: (t: string) => O = lib.get;\nconst p = f("t"); ${show("p")}`) },
  // Another type of the program gives the shape its `?`.
  { id: "optional-elsewhere", src: generic("A", "U", show("p"), "lib.put(t, held); const w: O[] = [{ a: 1 }]; console.log(w);") },
  // The key is there and holds undefined, or a value.
  { id: "undefined", src: generic("U", "U", show("p"), "const u: U = { a: 1, o: undefined }; lib.put(t, u); lib.put(t, { a: 1, o: undefined });") },
  { id: "undefined-result", src: gives("U", "return { a: 1, o: undefined };", `const p = lib.get("t"); ${show("p")}`) },
  { id: "has-it", src: generic("U", "U", show("p"), "lib.put(t, { a: 1, o: \"x\" }); const u: U = { a: 2, o: \"y\" }; lib.put(t, u);") },
  { id: "has-it-overloaded", src: overloaded("U", "U", show("p"), "lib.put(\"t\", { a: 1, o: \"x\" });") },
  { id: "has-it-given", src: given("U", "U", show("p"), "lib.put(t, { a: 1, o: \"x\" });") },
  // The function's type has the argument's own type beside the one with the key.
  { id: "own-arm", src: generic("(A | string)[]", "(A | U | string)[]", "console.log(p);", "lib.put(t, [held]);") },
  // The value's type has the key with a `?`.
  { id: "may-lack-same", src: generic("O", "U", show("p"), `${MAY}lib.put(t, h);`) },
  { id: "may-lack-unread", src: generic("O", MORE, "console.log(p.a, p.o);", `${MAY}lib.put(t, h);`) },
  { id: "may-lack-written", src: generic("O", MORE, show("p"), "lib.put(t, { a: 1, o: \"x\" }); const k = { a: 1, o: \"k\" }; lib.put(t, k); lib.put(t, held.a > 5 ? { a: 1, o: \"y\" } : ({ a: 3, o: \"z\" }));") },
  { id: "may-lack-written-inside", src: generic("{ q: O }[]", `{ q: ${MORE} }[]`, "console.log(p);", "lib.put(t, [{ q: { a: 1, o: \"x\" } }]);") },
  { id: "may-lack-written-in-callback", src: generic("() => O | undefined", `() => ${MORE} | undefined`, CALLED, "lib.put(t, () => ({ a: 1, o: \"x\" }));") },
  { id: "may-lack-written-by-a-spread", src: generic("O", MORE, show("p"), `${MAY}lib.put(t, { ...h, o: "z" }); lib.put(t, { ...h, "o": undefined });`) },
  { id: "may-lack-written-in-a-block", src: generic("() => O | undefined", `() => ${MORE} | undefined`, CALLED, "lib.put(t, function () { if (held.a > 5) return { a: 2, o: \"y\" }; return { a: 1, o: \"x\" }; });") },
  { id: "may-lack-written-satisfies", src: generic("O", MORE, show("p"), "lib.put(t, { a: 1, o: \"x\" } satisfies O);") },
  { id: "may-lack-written-shorthand", src: generic("{ a: number; o?: () => number }", "{ a: number; o: (() => number) | undefined; q?: number }", "console.log(Object.keys(p).join(), p.o?.());", "const o = () => 1;\nlib.put(t, { a: 1, o }); lib.put(t, { a: 1, o() { return 2; } });") },
  { id: "family-alone", src: `${FAMILY}export {};` },
  { id: "family-unread", src: FAMILY + generic("A", "U", "console.log(p.a, p.o);", "lib.put(t, held);") },
  { id: "family-has-it", src: FAMILY + generic("U", "U", show("p"), "lib.put(t, { a: 1, o: \"x\" });") },
  // Nothing lists the keys.
  { id: "unread", src: generic("A", "U", "console.log(p.a, p.o);", "lib.put(t, held);") },
  { id: "unread-given", src: given("A", "U", "console.log(p.a, p.o);", "lib.put(t, { a: 1 });") },
  { id: "unread-result", src: gives("U", "return { a: 1 };", "const p = lib.get(\"t\"); console.log(p.a, p.o);") },
  { id: "callback-not-called", src: generic("() => A", "() => U", `console.log(typeof p); if (t === "zz") { const x = p(); ${show("x")} }`, "lib.put(t, () => held);") },
];

describe.each(["wasm", "wasm-native"] as const)("a key the function of a closed slot requires (%s)", (backend) => {
  test.each(REFUSED)("$id is refused", (row) => check(row, backend), 60_000);
  test.each(MATCH)("$id prints what Node prints", (row) => check(row, backend), 60_000);
});
