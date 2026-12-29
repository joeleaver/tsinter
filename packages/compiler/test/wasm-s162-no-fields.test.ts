/* `fields[k]` in a generic function whose record is a literal `{}` in one
 * instance (GH #1168, SEMANTICS.md S162; corpus 3280 to 3282 are what runs):
 *
 *   stop     where Node's answer has no place: an Object.prototype member's
 *            name, a key added through `any`, a wider record from a callback;
 *   refused  as before the entry, instance named, where a key may have been
 *            lost on the way into `{}` or Object.prototype may be given one;
 *   library  a scalar export that calls the function so. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { check, type Row } from "./two-lane-rows.js";

const LANES = ["wasm", "wasm-native"] as const;
/** Prints 0 for a record whose keys were lost, where Node prints 1. */
const MAKE = `function make<F extends { [k: string]: string }>(fields: F): number {
  let n = 0;
  for (const k of Object.keys(fields)) if (fields[k] !== undefined) n++;
  return n;
}
const e = {}; const w = { a: "x" };`;
const GET = "function get<F extends { [k: string]: string }>(o: F, k: string): boolean { return o[k] === undefined; }";

const STOPS: Row[] = [
  { id: "proto-name", src: `${GET}\nfor (const k of ["q", "toString"]) console.log(get({}, k));`,
    fence: { text: /a keyed read of a record without fields, with a key naming an Object\.prototype member the record does not own \(Node answers the inherited member — SEMANTICS\.md S162\) \[SC1090 at .*:1\]/, stdout: "true\n" } },
  { id: "any-key", src: `${MAKE}\nconsole.log(make(e)); (e as any).a = "x"; console.log(make(e));`,
    fence: { text: /Cannot add a property to a '\{\}' shared from typed code: it has a fixed shape \(SEMANTICS\.md S115\)/, stdout: "0\n" } },
  { id: "callback", src: `${MAKE}\nconsole.log(make(e)); const mk: () => typeof e = () => w; console.log(make(mk()));`,
    fence: { text: /function invoked through a '\(\) => \{\}' slot/, stdout: "0\n" } },
];

/** An event without fields beside one with, each with its listeners. */
const EVENTS = `interface Ev<F> { fields: F; listeners: ((e: F) => void)[]; }
function define<F extends { [k: string]: string }>(name: string, fields: F): Ev<F> {
  let n = 0;
  for (const k of Object.keys(fields)) if (fields[k] !== undefined) n++;
  console.log(name, n);
  return { fields, listeners: [] };
}
function on<F>(ev: Ev<F>, f: (e: F) => void): void { ev.listeners.push(f); }
function emit<F>(ev: Ev<F>, e: F): void { for (const l of ev.listeners) l(e); }
const ready = define("ready", {}); const hit = define("hit", { by: "string" });
on(ready, (e) => console.log("ready", Object.keys(e).length)); on(hit, (e) => console.log("hit", e.by));
emit(ready, {}); emit(hit, { by: "x" });`;

const LOST: Record<string, string> = {
  "json-cast": `console.log(make({}), make(JSON.parse('{"a":"x"}') as typeof e));`,
  "spread-wider": "const s: typeof e = { ...w }; console.log(make(s));",
  "getter": `const s: typeof e = { get a(): string { return "x"; } }; console.log(make(s));`,
  "record-cast": `function via<F extends { [k: string]: string }>(r: Record<string, string>, f: F): number { return make(r as F); }\nconsole.log(via({ a: "x" }, {}));`,
  "rest": `let r = e; let x: string;\nfunction h(v: { x: string }): number { ({ x, ...r } = v); return make(r); }\nconsole.log(h(JSON.parse('{"x":"1","a":"x"}') as { x: string }));`,
  "rest-declared": `function h({ x, ...r }: { x: string }): number { return make(r) + x.length; }\nconsole.log(make({}), h(JSON.parse('{"x":"1","a":"x"}') as { x: string }));`,
  "any-function-result": `const h: any = () => w;\nconsole.log(make({}), make((h as () => typeof e)()));`,
  "any-function-argument": `const f: any = ({ q }: { q: typeof e }) => make(q);\nconsole.log(make({}), f({ q: w }));`,
  "any-function-returned": `const f: any = () => (x: typeof e) => make(x);\nconsole.log(make({}), f()(w));`,
  "patched": `(Object.prototype as any).b = "y";\nconsole.log(make({}));`,
  "patched-alias": `const O: any = Object; O.prototype.b = "y";\nconsole.log(make({}));`,
  "patched-global-alias": `const g = globalThis; (g.Object.prototype as any).b = "y";\nconsole.log(make({}));`,
  "patched-global-parameter": `function patch(g: typeof globalThis): void { (g.Object.prototype as any).b = "y"; }\npatch(globalThis);\nconsole.log(make({}));`,
};

describe.concurrent.each(LANES)("a keyed read of a literal {} (%s)", (lane) => {
  test.each(STOPS)("stop: $id", (row) => check(row, lane));
  test("runs: events with listeners", () => check({ id: "events", src: EVENTS }, lane));
  test.each(Object.entries(LOST))("refused: %s", (id, src) =>
    check({ id, src: `${MAKE}\n${src}`, refuses: /SC1090/, refusesText: /dynamic keyed reads of '\{\}' .* \(instantiating 'make' with <\{\}>\)/ }, lane));
  test("refused: a wider record assigned", () =>
    check({ id: "assigned", src: `${MAKE}\nlet s = {}; s = w; console.log(make(s));`, refuses: /SC/ }, lane));
});

const dir = mkdtempSync(join(tmpdir(), "tsinter-no-fields-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("library: a scalar export calls it with {}", async () => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "main.ts"), `${MAKE}\nexport function f(): number { return make({}) * 10 + make({ a: "x" }); }\n`);
  writeFileSync(join(dir, "package.json"), '{"type":"module"}');
  writeFileSync(join(dir, "profile.json"), JSON.stringify({ profile_format: 2, emission: "wasm", imports: {}, exports: { f: { params: [], result: "f64" } } }));
  const built = await compile(join(dir, "main.ts"), { backend: "wasm", outPath: join(dir, "m.wasm"), outDir: dir, library: { profilePath: join(dir, "profile.json") } });
  expect(built.ok ? [] : built.diagnostics.map((d) => d.message)).toEqual([]);
  const module = await WebAssembly.compile(readFileSync(join(dir, "m.wasm")));
  const imports: Record<string, Record<string, () => number>> = {};
  for (const i of WebAssembly.Module.imports(module)) (imports[i.module] ??= {})[i.name] = () => 0;
  const { exports } = await WebAssembly.instantiate(module, imports);
  (exports["_initialize"] as (() => void) | undefined)?.();
  expect((exports["f"] as () => number)()).toBe(1);
});
