/* A function on the global object that answers parsed JSON, called through a
 * declaration with a record or list type (GH #1056, SEMANTICS.md S115's
 * ambient-global note): the call builds the typed value when the answer is
 * proven new and fits the type exactly, so every reader sees Node's answer.
 * Everything else ends at S115's named stop: a value something else may hold
 * (ANR-1x), one that something on the way has typed (ANR-5x, 6x), a call in
 * a generic function (ANR-7x), and one that does not fit, whose stop names
 * the path and the key (ANR-2x to 40). Each row runs on both lanes. */
import { describe, expect, test } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compile } from "../src/index.js";
import { deserializeModule } from "../src/ir/serialize.js";
import { checkRow, runCrash, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("ambient-new-results");
const LANES = ["wasm", "wasm-native"] as const;

const HEAD = "const G = globalThis as unknown as Record<string, unknown>;\nexport {};\n";
const row = (id: string, decls: string, body: string): Row => ({
  id,
  files: { "g.d.ts": decls, "main.ts": `/// <reference path="./g.d.ts" />\n${HEAD}${body}` },
});

const SAME: Row[] = [
  row(
    "ANR-01 a list of records with null members and a nested record, parsed by a helper that returns unknown",
    `interface Peg { id: string; label: string | null; size: number; at: { x: number; y: number; note: string | null } }
declare function pegs(kind: string): Peg[];
declare function pegOr(kind: string): Peg | null | undefined;
`,
    `const TEXT: Record<string, string> = {
  two: '[{"id":"a","label":null,"size":-0,"at":{"x":1,"y":2.5,"note":null}},{"id":"b","label":"B","size":3,"at":{"x":0,"y":-1,"note":"n"}}]',
  one: '{"id":"c","label":null,"size":1,"at":{"x":9,"y":8,"note":null}}',
  none: "null",
};
function read(name: string): unknown {
  const text = TEXT[name];
  return text === undefined ? [] : JSON.parse(text);
}
G.pegs = (kind: string): unknown => read(kind);
G.pegOr = (kind: string): unknown => (kind === "gone" ? undefined : read(kind));
const list = pegs("two");
console.log(list, JSON.stringify(list), Object.is(list[0]!.size, -0));
for (const p of list) console.log(p.id, p.label ?? "-", p.at.note ?? "-", p.at.x + p.at.y, Object.keys(p).join(), "label" in p);
list[1]!.at.x = 41;
list.push({ id: "z", label: null, size: 0, at: { x: 0, y: 0, note: null } });
const [first, second] = list;
console.log(list.length, second === list[1], second!.at.x, first!.label === null, list.map((p) => p.id).join(""), Array.isArray(list));
console.log(pegs("missing"), pegs("missing").length, pegs("two") === pegs("two"), pegs("two").length);
const one = pegOr("one");
console.log(one, one?.at.x, pegOr("none"), pegOr("gone"));
`,
  ),
  row(
    "ANR-02 optional keys that are present, dictionaries, tuples, unions and unknown members: keys and prints are Node's",
    `interface Opt { a: number; b?: string; c?: { d?: number } }
declare function opts(i: number): Opt[];
declare function dict(i: number): Record<string, number>;
declare function dicts(i: number): { by: Record<string, { n: number }> };
declare function pair(i: number): [number, string | null][];
declare function mixed(i: number): { v: number | string | boolean | null; w: { k: "a"; n: number } | { k: "b"; s: string } }[];
declare function open(i: number): { raw: unknown; more: unknown[] };
declare function numbered(i: number): { 1: string; 2: string; z: number };
`,
    `const parse = (t: string): unknown => JSON.parse(t);
G.opts = (): unknown => JSON.parse('[{"a":2,"b":"x","c":{"d":1}},{"a":4,"b":"y","c":{"d":5}}]');
G.dict = (i: number): unknown => (i === 0 ? JSON.parse('{"b":1,"2":2,"a":3,"1":4,"b":5}') : JSON.parse("{}"));
G.dicts = (): unknown => JSON.parse('{"by":{"q":{"n":1},"7":{"n":2}}}');
G.pair = (): unknown => JSON.parse('[[1,"a"],[2,null]]') ?? [];
G.mixed = (): unknown => parse('[{"v":1,"w":{"k":"a","n":1}},{"v":"s","w":{"k":"b","s":"t"}},{"v":true,"w":{"k":"a","n":2}},{"v":null,"w":{"k":"b","s":""}}]');
G.open = (): unknown => JSON.parse('{"raw":{"z":1,"a":[1,{"q":null}]},"more":[1,"x",null,{}]}');
G.numbered = (): unknown => JSON.parse('{"1":"zero","2":"two","1":"one","z":3}');
const o = opts(0);
console.log(o, JSON.stringify(o), o.map((x) => Object.keys(x).join("+")).join(" "), "b" in o[0]!, "b" in o[1]!, o[0]!.b);
for (const k in o[1]!) console.log(k);
o[0]!.b = "late";
const first = o[0]!;
console.log({ ...first }, first);
const d = dict(0);
console.log(d, Object.keys(d).join(), d["b"], d["nope"], dict(1), JSON.stringify(d));
d["zz"] = 1;
delete d["a"];
console.log(d, dicts(0), Object.entries(dicts(0).by).length);
const p = pair(0);
console.log(p, p[1]![1] === null, p.length);
for (const m of mixed(0)) console.log(m.v, m.w.k === "a" ? m.w.n : m.w.s, m);
const u = open(0);
console.log(u, u.more.length, typeof u.raw);
console.log(numbered(0), Object.keys(numbered(0)).join());
`,
  ),
  row(
    "ANR-03 a throw that is caught, a call of itself, a call inside another's answer, a replaced function, parameters",
    `interface Box { n: number }
declare function make(i: number): Box;
declare function tree(i: number): Box[];
declare const api: { find(i: number, s: string): Box | null; deep: { all(): Box[] } };
`,
    `const box = (i: number): unknown => JSON.parse('{"n":' + i + "}");
G.make = (i: number): unknown => {
  if (i < 0) throw new Error("no " + i);
  return JSON.parse('{"n":' + i + "}");
};
const got: Box[] = [];
for (const i of [1, -1, 2, -2]) {
  try {
    got.push(make(i));
  } catch (e) {
    console.log((e as Error).message);
  }
}
console.log(got, got[0] === got[1]);
G.tree = (i: number): unknown => {
  const under = i > 0 ? tree(i - 1).length : 0;
  return JSON.parse("[" + Array.from({ length: under + 1 }, (_, k) => '{"n":' + k + "}").join() + "]");
};
console.log(tree(3), tree(0));
G.make = (i: number): unknown => JSON.parse('{"n":' + (tree(i).length + make2(i).n) + "}");
function make2(i: number): Box {
  return { n: i * 100 };
}
console.log(make(2));
G.make = box;
console.log(make(7), make(7) === make(7));
G.api = {
  find: (i: number, s: string): unknown => {
    try {
      return i > s.length ? null : JSON.parse('{"n":' + i + "}");
    } finally {
      make(1);
    }
  },
  deep: { all: (): unknown => JSON.parse('[{"n":1}]') },
};
console.log(api.find(1, "ab"), api.find(5, "ab"), api.deep.all(), api.deep.all()[0]!.n, api.deep.all().map((b) => b.n + 1));
function count(i: number): unknown {
  return i > 2 ? JSON.parse('{"n":' + i + "}") : count(i + 1);
}
G.make = count;
console.log(make(0));
`,
  ),
  row(
    "ANR-04 a program with such a function whose other answers cross as before: its own typed values by reference",
    `interface Box { n: number }
declare function make(i: number): Box;
declare function same(i: number): Box;
declare const held: Box;
`,
    `const mine: Box = { n: 1 };
G.make = (i: number): unknown => JSON.parse('{"n":' + i + "}");
G.same = (_i: number): Box => mine;
G.held = mine;
const a = make(3);
same(0).n = 5;
console.log(a, same(0) === mine, held === mine, held.n, make(4).n);
G.make = (_i: number): unknown => mine;
make(0).n = 6;
console.log(mine, make(0) === mine);
`,
  ),
  row(
    "ANR-05 a helper from another module, inferred `any` results, parentheses, `!` and casts to unknown",
    `interface Peg { id: string }
declare function a(): Peg[];
declare function b(): Peg[];
declare function c(): Peg | null;
declare function d(): Peg[];
`,
    `import { read, readAny } from "./read.ts";
G.a = (): unknown => read((): string => '[{"id":"a"}]');
G.b = () => (readAny('[{"id":"b"}]')! as unknown);
G.c = (): any => ((read((): string | undefined => undefined) as any) ?? JSON.parse('{"id":"c"}')) as unknown;
let empty = true;
G.d = (): unknown => (empty ? [] : null) as unknown;
console.log(a(), b(), d());
const l = d();
l.push({ id: "z" });
console.log(l, d(), c());
empty = false;
`,
  ),
  row(
    "ANR-06 a present optional key beside types of the same shape without the `?`: before and after a cast, in a list, in a generic function, and what the program does with it later",
    `type O = { a: number; b?: string };
declare function f(): O;
declare function l(): O[];
`,
    `type N = { a: number; b: string | undefined };
const n = JSON.parse('{"a":3,"b":"x"}') as N;
console.log(n);
G.f = (): unknown => JSON.parse('{"a":1,"b":"y"}');
G.l = (): unknown => JSON.parse('[{"a":1,"b":"y"},{"a":2,"b":""}]');
function parse<T>(t: string): T {
  return JSON.parse(t) as T;
}
const r = f();
console.log(r, l(), parse<N>('{"a":4,"b":"z"}'), JSON.parse('{"a":5,"b":"w"}') as N);
console.log(r.b, r.b?.length, "b" in r, Object.keys(r).join(), JSON.stringify(r), { ...r }, { ...r, b: "s" });
r.b = "new";
const { a, ...rest } = r;
console.log(r, a, rest, Object.values(r).length);
for (const x of l()) console.log(x.b ?? "none", x);
`,
  ),
];

const LIST = "declare function f(): { a: number }[];\ndeclare function g(): unknown;\n";
const BOX = "declare function f(): { a: number };\ndeclare function g(): unknown;\ndeclare const held: { a: number };\n";
const USE = `console.log("before");\nconst r = f();\nconsole.log(r);\n`;
const INTO_LIST = `Cannot store object into a '{ a: number }[]' slot (it takes only a value shared from a typed`;
const INTO_BOX = `Cannot store object into a '{ a: number }' slot (it takes only a value shared from a typed`;

/** Answers something else holds, or may hold: today's stop. */
const HELD: [Row, string][] = [
  [row("ANR-11 the function keeps what it parsed", LIST, `let l: unknown = null;\nG.f = (): unknown => {\n  const o: unknown = JSON.parse('[{"a":1}]');\n  l = o;\n  return o;\n};\n${USE}console.log(l === null);\n`), INTO_LIST],
  [row("ANR-12 the function keeps what another function on the global object parsed", LIST, `let l: unknown = null;\nG.g = (): unknown => JSON.parse('[{"a":1}]');\nG.f = (): unknown => {\n  l = g();\n  return l;\n};\n${USE}console.log(l === null);\n`), INTO_LIST],
  [row("ANR-13 the function keeps what an inner function it made parsed", LIST, `let l: unknown = null;\nG.f = (): unknown => {\n  const made: (() => unknown)[] = [];\n  for (let i = 0; i < 2; i++) made.push((): unknown => JSON.parse('[{"a":' + i + "}]"));\n  l = made[1]!();\n  return l;\n};\n${USE}console.log(l === null);\n`), INTO_LIST],
  [row("ANR-14 one answer for every call", BOX, `const kept: unknown = JSON.parse('{"a":1}');\nG.f = (): unknown => kept;\n${USE}`), INTO_BOX],
  [row("ANR-15 a parsed value stored on the global object and read as a value", BOX, `G.f = (): unknown => JSON.parse('{"a":1}');\nconst make = G.f as () => unknown;\nif (f().a === 1) console.log("before");\nG.held = make();\nconst r = held;\nconsole.log(r);\n`), INTO_BOX],
  [row("ANR-16 after a call that threw, a function that keeps its value", BOX, `let l: unknown = null;\nconst parse = (t: string): unknown => JSON.parse(t);\nG.f = (): unknown => {\n  l = parse('{"a":1}');\n  throw new Error("x");\n};\ntry {\n  console.log(f());\n} catch {\n  console.log("before");\n}\nG.f = (): unknown => l;\nconst r = f();\nconsole.log(r);\n`), INTO_BOX],
  [row("ANR-17 a function replaced by one that answers what the first one parsed", BOX, `let l: unknown = null;\nconst make = (): unknown => JSON.parse('{"a":1}');\nG.f = make;\nconsole.log("before");\nconst first = f();\nG.f = (): unknown => {\n  l ??= make();\n  return l;\n};\nconst r = f();\nconsole.log(r, first === r);\n`), INTO_BOX],
  [row("ANR-18 a function that calls itself and answers the inner answer it kept", BOX, `let l: unknown = null;\nG.f = (): unknown => {\n  if (l === null) {\n    l = 0;\n    l = g();\n    return l;\n  }\n  return JSON.parse('{"a":1}');\n};\nG.g = G.f;\n${USE}`), INTO_BOX],
  [row("ANR-19 a frozen answer", BOX, `G.f = (): unknown => Object.freeze(JSON.parse('{"a":1}'));\n${USE}`), INTO_BOX],
];

/** Answers that something gave a type, or may have, before they reach the
 * call: today's stop. `U` is what the call declares, `T` what is parsed. */
const PEG = `interface T { id: string }
interface U { id: string; note: string }
declare function f(): U;
declare function l(): U[];
`;
const INTO_U = "Cannot store object into a '{ id: string; note: string }' slot (it takes only a value shared from a typed";
const INTO_US = "Cannot store object into a '{ id: string; note: string }[]' slot (it takes only a value shared from a typed";
const JSON_U = `'{"id":"a","note":"hi"}'`;
const JSON_US = `'[{"id":"a","note":"hi"}]'`;
const typed = (id: string, before: string, body: string, list = false): [Row, string] => [
  row(id, PEG, `${before}\nconsole.log("before");\nG.${list ? "l" : "f"} = ${body};\nconsole.log(${list ? "l" : "f"}());\n`),
  list ? INTO_US : INTO_U,
];
const TYPED: [Row, string][] = [
  typed("ANR-51 a helper with a typed result behind a slot that says unknown", `type Host = () => unknown;\nconst read: Host = (): T[] => JSON.parse(${JSON_US});`, "(): unknown => read()", true),
  typed("ANR-56 a generic helper called with unknown", `function read<X>(s: string): X {\n  return JSON.parse(s);\n}`, `(): unknown => read<unknown>(${JSON_U})`),
  typed("ANR-67 a kept value in a later return", `const kept: unknown = JSON.parse(${JSON_U});\nconst early = Number("0") > 0;`, `(): unknown => {\n  if (early) return JSON.parse(${JSON_U});\n  return kept;\n}`),
];

/** Calls in a generic function: today's stop. The answer fits, and the
 * same call outside gets it. */
const GENERIC: [Row, string][] = [
  [row("ANR-71 a call with the generic function's own type", "interface R { a: number }\ndeclare function g<X>(): X;\n", `G.g = (): unknown => JSON.parse('{"a":1}');\nfunction get<X extends object>(): X {\n  return g<X>();\n}\nif (g<R>().a === 1) console.log("before");\nconsole.log(get<R>());\n`), INTO_BOX],
  [row("ANR-72 a call with a fixed type in a generic function", BOX, `G.f = (): unknown => JSON.parse('{"a":1}');\nfunction pair<X>(x: X): [X, number] {\n  return [x, f().a];\n}\nif (f().a === 1) console.log("before");\nconsole.log(pair("x"));\n`), INTO_BOX],
];

const T = (type: string): string => `interface R ${type}\ndeclare function f(): R;\ndeclare function l(): R[];\n`;
const misfit = (id: string, type: string, json: string, where: string, list = false): [Row, string] => [
  row(id, T(type), `G.${list ? "l" : "f"} = (): unknown => JSON.parse('${json}');\nconsole.log("before");\nconst r = ${list ? "l" : "f"}();\nconsole.log(r);\n`),
  `it was parsed for this call, but does not fit the type exactly: ${where}`,
];

/** New answers that do not fit the declared type exactly. */
const MISFITS: [Row, string][] = [
  misfit("ANR-21 an absent `T | undefined` key", "{ a: number; b: string | undefined }", '{"a":1}', "$ lacks the key 'b'"),
  misfit("ANR-22 the same in a list", "{ a: number; b: string | undefined }", '[{"a":1,"b":"x"},{"a":1}]', "$[1] lacks the key 'b'", true),
  misfit("ANR-23 the same in a nested record", "{ in: { a: number; b: string | undefined } }", '{"in":{"a":1}}', "$.in lacks the key 'b'"),
  misfit("ANR-24 an undeclared key", "{ a: number; spot: { x: number } }", '[{"a":1,"spot":{"x":1}},{"a":2,"spot":{"x":2,"z":3}}]', "$[1].spot has the undeclared key 'z'", true),
  misfit("ANR-25 another key order", "{ a: number; b: number }", '{"b":1,"a":2}', "$ has the key 'a' out of order: all types with these keys share the order a, b"),
  misfit("ANR-26 an optional key out of order", "{ a?: number; b: number }", '{"b":1,"a":2}', "$ has the key 'a' out of order: all types with these keys share the order a, b"),
  misfit("ANR-27 a missing key", "{ a: number; b: number }", '{"a":1}', "$ lacks the key 'b'"),
  misfit("ANR-28 a member of another kind", "{ a: number; b: { c: string }[] }", '{"a":1,"b":[{"c":"x"},{"c":5}]}', "$.b[1].c is number, not string"),
  misfit("ANR-29 null not declared", "{ a: number; b: string }", '{"a":1,"b":null}', "$.b is null, not string"),
  misfit("ANR-30 null in an optional member", "{ a: number; b?: { c: number } }", '{"a":1,"b":null}', "$.b is null, not "),
  misfit("ANR-31 number-like keys, the larger one written first", "{ 1: number; 2: number }", '{"2":1,"1":2}', "$ has the key '1' out of order: all types with these keys share the order 1, 2"),
  misfit("ANR-32 a key named __proto__", "{ a: number }", '{"a":1,"__proto__":{"b":1}}', "$ has the undeclared key '__proto__'"),
  misfit("ANR-33 a key named __proto__ in a dictionary", "{ d: Record<string, number> }", '{"d":{"a":1,"__proto__":2}}', "$.d has the key '__proto__'"),
  misfit("ANR-34 a tuple of another length", "{ p: [number, number] }", '{"p":[1]}', "$.p does not have length 2"),
  misfit("ANR-35 a union of records none of which fits", "{ u: { k: string; n: number } | { k: string; s: string } }", '{"u":{"k":"a","n":"x"}}', "$.u "),
  [
    row("ANR-37 an absent `T | undefined` key of a type a checked cast builds too (GH #1247)", T("{ a: number; b: string | undefined }"), `const text = '{"a":5,"b":"x"}';\nconst cast = JSON.parse(text) as R;\nG.f = (): unknown => JSON.parse('{"a":1}');\nif (cast.a !== 5) throw new Error("cast");\nconsole.log("before");\nconst r = f();\nconsole.log(r);\n`),
    "it was parsed for this call, but does not fit the type exactly: $ lacks the key 'b'",
  ],
  misfit("ANR-38 an absent optional key", "{ a: number; b?: string }", '{"a":1}', "$ lacks the key 'b' (needed even where the type has 'b?') (SEMANTICS.md S115)"),
  [
    row("ANR-40 an absent optional key after a cast to a type of the same shape without the `?`", T("{ a: number; b?: string }"), `const n = JSON.parse('{"a":3,"b":"x"}') as { a: number; b: string | undefined };\nif (JSON.stringify(n) === '{"a":3,"b":"x"}') console.log("before");\nG.f = (): unknown => JSON.parse('{"a":1}');\nconsole.log(f());\n`),
    "$ lacks the key 'b' (needed even where the type has 'b?')",
  ],
  misfit("ANR-36 a list where a record is declared", "{ a: number }", "[1]", "$ is array, not object"),
];

const NO_NOTES = row("ANR-41 a program with no such function carries nothing of this", LIST, `const l: { a: number }[] = [];\nG.g = (): unknown => {\n  throw new Error("none");\n};\nG.f = (): { a: number }[] => l;\nconsole.log(f() === l);\n`);

SAME.find((r) => r.id.startsWith("ANR-05"))!.files["read.ts"] = `export function read(text: () => string | undefined): unknown {
  const t = text();
  return t === undefined ? null : JSON.parse(t);
}
export const readAny = (t: string) => JSON.parse(t);
`;

describe("host functions that answer parsed JSON", () => {
  for (const r of SAME) {
    test(r.id, async () => {
      for (const lane of LANES) await checkRow(scratch, r, lane);
    }, 240_000);
  }
  for (const [r, fence] of [...HELD, ...TYPED, ...GENERIC, ...MISFITS]) {
    test(r.id, async () => {
      for (const lane of LANES) {
        const { node, got } = await runCrash(scratch, r, lane);
        expect(node.stdout.startsWith("before\n") && node.exitCode === 0, `${r.id}: Node ${JSON.stringify(node)}`).toBe(true);
        expect(got.stdout, r.id).toBe("before\n");
        expect(got.stderr, r.id).toContain("tsinter: unsupported: Cannot store object into a '");
        expect(got.stderr, r.id).toContain(fence);
        expect(got.stderr, r.id).toContain("(SEMANTICS.md S115) [SC1090]");
        expect(got.exitCode, r.id).toBe(1);
      }
    }, 240_000);
  }
  test(NO_NOTES.id, async () => {
    for (const [r, some] of [[NO_NOTES, false], [SAME[0]!, true]] as const) {
      const dir = mkdtempSync(join(scratch, "ir-"));
      for (const [name, src] of Object.entries(r.files)) writeFileSync(join(dir, name), src);
      const res = await compile(join(dir, "main.ts"), { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm", emitIr: true });
      expect(res.ok, r.id).toBe(true);
      expect(deserializeModule(readFileSync(res.irPath!, "utf8")).newResults !== undefined, r.id).toBe(some);
    }
  }, 120_000);
});
