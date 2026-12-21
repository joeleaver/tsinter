/* Where a `() => void` function's result is kept before a promise adopts it
 * (SEMANTICS.md S083; thenables/void-places.ts, void-vars.ts): a
 * `void | Promise<void>` variable, parameter or result, and a void field or
 * element. The place holds the object, so it is asked for a `then` when the
 * promise adopts it (GH #717, #755), and the promise, which is waited for.
 *
 * `node` is what Node prints. A row whose object gets its `then` after it
 * was kept is one where Node calls it; this tier stops by name there, as
 * for a void variable (wasm-thenable-stops.test.ts). */
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";
import { DROPPED } from "./void-result-rows.js";
import { checkFenced, checkRefuses, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

let scratch: string;
beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), "tsinter-void-places-"));
  await writeFile(join(scratch, "package.json"), '{"type":"module"}\n');
});
afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

const PRELUDE = `
const log = (s: string): void => { console.log(s); };
type Then = (done: (x: number) => void) => void;
interface P { n: number; then?: Then }
const o: P = { n: 1 };
const f: () => void = () => o;
const t: Then = (done) => { log("then"); done(1); };
const g: () => void = async () => { await null; await null; await null; log("in"); };
const ticks = (): void => { void Promise.resolve().then(() => log("1")).then(() => log("2")).then(() => log("3")).then(() => log("4")).then(() => log("5")); };
`;

async function build(id: string, body: string): Promise<{ ok: true; path: string } | { ok: false; message: string }> {
  const entry = join(scratch, `${id.replaceAll(/\W+/g, "-")}.ts`);
  await writeFile(entry, `${PRELUDE}${body}\nexport {};\n`);
  const res = await compile(entry, { outPath: entry.replace(".ts", ".wasm"), outDir: scratch, backend: "wasm" });
  return res.ok ? { ok: true, path: res.binaryPath } : { ok: false, message: res.diagnostics.map((d) => d.message).join(" | ") };
}

/* Node prints `node`; this tier prints it too, or stops by name where
 * `node` is null (Node calls a `then` added after the value was kept). */
async function matches(id: string, body: string, node: string | null): Promise<void> {
  const built = await build(id, body);
  if (!built.ok) throw new Error(`${id} refused: ${built.message}`);
  if (node !== null) return void expect((await runWasm(built.path)).stdout).toBe(node);
  const run = await runWasmToTrap(built.path);
  expect(run.stdout).toBe("");
  expect(run.stderr).toContain("an object with a 'then' method not typed PromiseLike, is not supported yet");
}

const WAITED = "1\n2\nin\n3\na\n4\n5\n";
const NONE = "a\n1\n2\n3\n4\n5\n";

test.each<[string, string, string | null]>([
  // #717
  ["then added after", "const r: void | Promise<void> = f(); o.then = t; void (async () => { await r; log('a'); })();", null],
  ["no then", "const r: void | Promise<void> = f(); void (async () => { await r; log('a'); })(); ticks();", NONE],
  ["a promise", "const r: void | Promise<void> = g(); void (async () => { await r; log('a'); })(); ticks();", WAITED],
  ["assigned later", "let r: void | Promise<void>; r = f(); o.then = t; void (async () => { await r; log('a'); })();", null],
  ["a local", "void (async () => { const r: void | Promise<void> = f(); o.then = t; await r; log('a'); })();", null],
  ["returned from an async function", "void (async (): Promise<void> => { const r: void | Promise<void> = f(); o.then = t; return r; })().then(() => log('a'));", null],
  ["undefined | Promise<void>", "const r: undefined | Promise<void> = f() as undefined; o.then = t; void (async () => { await r; log('a'); })();", null],
  ["undefined | Promise<void>, a promise", "const r: undefined | Promise<void> = g() as undefined; void (async () => { await r; log('a'); })(); ticks();", WAITED],
  ["a parameter", "const h = async (x: void | Promise<void>): Promise<void> => { o.then = t; await x; log('a'); }; void h(f());", null],
  ["a parameter, a promise", "const h = async (x: void | Promise<void>): Promise<void> => { await x; log('a'); }; void h(g()); ticks();", WAITED],
  ["a parameter, no then", "const h = async (x: void | Promise<void>): Promise<void> => { await x; log('a'); }; void h(f()); ticks();", NONE],
  ["a result", "const k = (): void | Promise<void> => f(); const r = k(); o.then = t; void (async () => { await r; log('a'); })();", null],
  ["a result, a promise", "function k(): void | Promise<void> { return g(); } void (async () => { await k(); log('a'); })(); ticks();", WAITED],
])("a void | Promise<void> place: %s", async (id, body, node) => {
  await matches(`union-${id}`, body, node);
});

test.each<[string, string, string | null]>([
  // #755
  ["a field", "const box = { r: f() }; o.then = t; void (async () => { await box.r; log('a'); })();", null],
  ["a field, no then", "const box = { r: f() }; void (async () => { await box.r; log('a'); })(); ticks();", NONE],
  ["a field, a promise", "const box = { r: g() }; void (async () => { await box.r; log('a'); })(); ticks();", WAITED],
  ["a field assigned", "const box: { r: void } = { r: undefined }; box.r = f(); o.then = t; void (async () => { await box.r; log('a'); })();", null],
  ["an optional chain", "const box: { r: void } | undefined = { r: f() }; o.then = t; void (async () => { await box?.r; log('a'); })();", null],
  ["a then callback's result", "const box = { r: f() }; o.then = t; void Promise.resolve().then(() => box.r).then(() => log('a'));", null],
  ["an element", "const arr = [f()]; o.then = t; void (async () => { await arr[0]; log('a'); })();", null],
  ["an element, a promise", "const arr = [g()]; void (async () => { await arr[0]; log('a'); })(); ticks();", WAITED],
  ["an element pushed", "const arr: void[] = []; arr.push(f()); o.then = t; void (async () => { await arr[0]; log('a'); })();", null],
  ["a tuple element", "const tp: [number, void] = [1, f()]; o.then = t; void (async () => { await tp[1]; log('a'); })();", null],
  ["a variable stored in a field", "const r = f(); const box = { r }; o.then = t; void (async () => { await box.r; log('a'); })();", null],
])("a void field or element: %s", async (id, body, node) => {
  await matches(`slot-${id}`, body, node);
});

/* Unions with no place for both a promise and an object beside their own
 * arms, and `c && f()`, refuse by name where they are written. */
test.each<[string, string, string]>([
  ["void | number", "const r: void | number = f(); o.then = t; void (async () => { await r; log('a'); })();", "function results kept in a 'number | undefined' that a promise may adopt"],
  ["void | Promise<number>", "const r: void | Promise<number> = g(); void (async () => { await r; log('a'); })();", "function results kept in a 'Promise<number> | undefined' that a promise may adopt"],
  ["void | string, assigned", "let r: void | string = 's'; r = f(); void (async () => { await r; log('a'); })();", "function results kept in a 'string | undefined' that a promise may adopt"],
  ["a field read in a branch", "const c = Math.random() < 2; const box = { r: f() }; o.then = t; void (async () => { await (c ? box.r : undefined); log('a'); })();", "union types must match exactly: expected 'void'"],
  ["a logical expression", "const c = true; o.then = t; void (async () => { await (c && f()); log('a'); })();", "logical operators on mixed operand types"],
])("refused by name: %s", async (id, body, message) => {
  const built = await build(`refused-${id}`, body);
  expect(built.ok).toBe(false);
  if (!built.ok) expect(built.message).toContain(message);
});

/* A union of the program's that never takes a void value, beside one that
 * does, keeps its own arms. */
test("void | number without a void value is a plain union", async () => {
  await matches("plain-union", "const n: void | number = 3; const r: void | Promise<void> = f(); void (async () => { await n; await r; log('a'); })(); ticks();", "1\na\n2\n3\n4\n5\n");
});

/* Both lanes, each against Node's own run (checkRow, checkFenced). A void
 * field or element takes the given type only where a promise may adopt a
 * value from it (void-places.ts follows each adopted value back to the
 * slots it was kept in); every other void field and element keeps the
 * unit-only union, and prints as it does in a program with no adoption. */
const lanes = scratchDir("void-places-lanes");
let rowNo = 0;
const laneRow = (id: string, body: string): Row => ({ id: `VP${++rowNo} ${id}`, files: { "main.ts": `${PRELUDE}${body}\nexport {};\n` } });
const ADOPT = "const box = { r: f() }; void (async () => { await box.r; log('adopt'); })();";

test.each<[string, string]>([
  ["no adoption: void fields, elements and tuples print as undefined", "const q = { v: log('q') }; console.log(q.v, q); const arr: void[] = [undefined]; console.log(arr[0], arr); for (const x of arr) console.log(x); const tp: [number, void] = [1, undefined]; console.log(tp[1], tp); const w: { v: void } = { v: undefined }; const w2 = w; console.log(w2.v, String(w2.v), `${w2.v}`, w2.v === undefined, JSON.stringify(w2));"],
  ["an unrelated void field beside an adopted one", `${ADOPT} const q = { v: log('q') }; console.log(q.v, q);`],
  ["a void[] beside an adopted field", `${ADOPT} const arr: void[] = [undefined]; console.log(arr[0]); for (const x of arr) console.log(x);`],
  ["a [number, void] beside an adopted field", `${ADOPT} const tp: [number, void] = [1, undefined]; console.log(tp[1], tp);`],
  ["a { v: void } through a variable beside an adopted field", `${ADOPT} const w: { v: void } = { v: undefined }; const w2 = w; console.log(w2.v, String(w2.v), \`\${w2.v}\`, w2.v === undefined, JSON.stringify(w2));`],
  ["an unrelated field and tuple beside an adopted element", "const arr = [f()]; void (async () => { await arr[0]; log('adopt'); })(); const q = { v: log('q') }; console.log(q.v, q); const tp: [number, void] = [1, undefined]; console.log(tp[1], tp);"],
  ["a void | number field beside an adopted field", "const x: void | number = f(); const box: { s: void | number } = { s: x }; const b2 = { r: f() }; void (async () => { await b2.r; log('a'); })(); console.log(typeof box);"],
  ["a branch's void value in a void | Promise<void>, no then", "const c = Math.random() < 2; const r: void | Promise<void> = c ? f() : Promise.resolve(); void (async () => { await r; log('a'); })(); ticks();"],
  ["a branch's promise in a void | Promise<void>", "const c = Math.random() < 2; const r: void | Promise<void> = c ? g() : Promise.resolve(); void (async () => { await r; log('a'); })(); ticks();"],
  ["a void value in a (void | Promise<void>)[] literal, no then", "const rs: (void | Promise<void>)[] = [f()]; void (async () => { await rs[0]; log('a'); })(); ticks();"],
  ["a promise in a { r: void | Promise<void> } literal", "const box: { r: void | Promise<void> } = { r: g() }; void (async () => { await box.r; log('a'); })(); ticks();"],
  ["a field read copied to a variable, a promise", "const box = { r: g() }; const k = box.r; void (async () => { await k; log('a'); })(); ticks();"],
])("both lanes: %s", async (id, body) => {
  const r = laneRow(id, body);
  await checkRow(lanes, r, "wasm");
  await checkRow(lanes, r, "wasm-native");
});

/* A `then` added after the value was kept, where the place is written
 * through a branch, a literal or a copy: Node calls it; both lanes stop by
 * name before anything prints. */
const LATE = "resolving a promise with a '{ n: number; then: ((number) => void) => void | undefined }' a callback returned, an object with a 'then' method not typed PromiseLike, is not supported yet";
test.each<[string, string]>([
  ["a branch of a void | Promise<void>", "const c = Math.random() < 2; const r: void | Promise<void> = c ? f() : Promise.resolve(); o.then = t; void (async () => { await r; log('a'); })();"],
  ["an element of a (void | Promise<void>)[] literal", "const rs: (void | Promise<void>)[] = [f()]; o.then = t; void (async () => { await rs[0]; log('a'); })();"],
  ["a property of a { r: void | Promise<void> } literal", "const box: { r: void | Promise<void> } = { r: f() }; o.then = t; void (async () => { await box.r; log('a'); })();"],
  ["a field read copied to a variable", "const box = { r: f() }; const k = box.r; o.then = t; void (async () => { await k; log('a'); })();"],
  ["a field destructured", "const box = { r: f() }; const { r } = box; o.then = t; void (async () => { await r; log('a'); })();"],
  ["an element iterated", "const arr = [f()]; o.then = t; void (async () => { for (const x of arr) await x; log('a'); })();"],
  ["a void variable passed as a void | Promise<void>", "const r = f(); const h = async (x: void | Promise<void>): Promise<void> => { o.then = t; await x; log('a'); }; void h(r);"],
])("stops by name on both lanes: %s", async (id, body) => {
  await matches(`late-${id}`, body, null);
  await checkFenced(lanes, laneRow(`late-${id}`, body), "wasm-native", "", LATE);
});

/* Flows the follow-back of void-places.ts does not see (#785's second
 * review): an array method, a tuple's rest elements, and the same tuple or
 * record seen through a wider type. Node prints `then\na\n` in each. The
 * pop rows are followed and stop by name like any late `then`; the others
 * are refused by name where they are written (thenables/lost-void.ts): the
 * place the result was dropped in never held the object. */
const MODULE_A = "const f: () => void = () => o;\ninterface P { n: number; then?: (d: (x: number) => void) => void }\nexport const o: P = { n: 1 };\nexport const arr = [f()];\nexport const pushed: void[] = [];\npushed.push(f());\n";
const MAIN = (read: string): string => `import { o, arr, pushed } from "./a.ts";\no.then = (d) => { console.log("then"); d(1); };\nvoid (async () => { await ${read}; console.log("a"); })();\n`;
const nodeSays = (entry: string): string => execFileSync(process.execPath, [entry], { encoding: "utf8" });
async function writeEntry(id: string, body: string): Promise<string> {
  const entry = join(scratch, `node-${id.replaceAll(/\W+/g, "-")}.ts`);
  await writeFile(entry, `${PRELUDE}${body}\nexport {};\n`);
  return entry;
}

test.each<[string, string]>([
  ["an element popped", "const arr = [f()]; o.then = t; void (async () => { await arr.pop(); log('a'); })();"],
  ["an element pushed, then popped", "const arr: void[] = []; arr.push(f()); o.then = t; void (async () => { await arr.pop(); log('a'); })();"],
  ["an element popped in a then callback", "const arr = [f()]; o.then = t; void Promise.resolve().then(() => arr.pop()).then(() => log('a'));"],
])("missed flows, followed: stops by name on both lanes: %s", async (id, body) => {
  const row = laneRow(`flow-${id}`, body);
  expect(nodeSays(await writeEntry(`flow-${id}`, body))).toBe("then\na\n");
  await matches(`flow-${id}`, body, null);
  await checkFenced(lanes, row, "wasm-native", "", LATE);
});

test.each<[string, string]>([
  ["an exported element popped", "arr.pop()"],
  ["an exported element pushed", "pushed[0]"],
])("missed flows through an export: stops by name on both lanes: %s", async (id, read) => {
  const files = { "a.ts": MODULE_A, "main.ts": MAIN(read) };
  const dir = join(scratch, `export-${id.replaceAll(/\W+/g, "-")}`);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "package.json"), '{"type":"module"}\n');
  for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text);
  expect(nodeSays(join(dir, "main.ts"))).toBe("then\na\n");
  const res = await compile(join(dir, "main.ts"), { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm" });
  if (!res.ok) throw new Error(res.diagnostics.map((d) => d.message).join(" | "));
  const run = await runWasmToTrap(res.binaryPath);
  expect(run.stdout).toBe("");
  expect(run.stderr).toContain("an object with a 'then' method not typed PromiseLike, is not supported yet");
  await checkFenced(lanes, { id: `VP${++rowNo} export ${id}`, files }, "wasm-native", "", LATE);
});

const LOST = "a 'void | number' that may hold what a '() => void' function returned, from a place that does not keep it";
const LOST_ADOPTED = `awaiting ${LOST}`;
const LOST_COPIED = "a void value copied into a place a promise may adopt it from, out of a place that does not keep what a '() => void' function returned";
test.each<[string, string, string]>([
  ["a tuple's rest element", "const tp: [number, void] = [1, f()]; const [, ...rs] = tp; o.then = t; void (async () => { await rs[0]; log('a'); })();", LOST_COPIED],
  ["a tuple seen as a wider array", "const tp: [number, void] = [1, f()]; const xs: (number | void)[] = tp; o.then = t; void (async () => { await xs[1]; log('a'); })();", LOST_ADOPTED],
  ["a record seen through a wider type", "const box = { r: f() }; const b: { r: void | number } = box; o.then = t; void (async () => { await b.r; log('a'); })();", LOST_ADOPTED],
  ["a record seen through a wider type, returned from an async function", "const box = { r: f() }; const b: { r: void | number } = box; o.then = t; void (async () => { return b.r; })().then(() => log('a'));", `an async function returning ${LOST}`],
  ["a record seen through a wider type, given back by a then callback", "const box = { r: f() }; const b: { r: void | number } = box; o.then = t; void Promise.resolve().then(() => b.r).then(() => log('a'));", `a then callback returning ${LOST}`],
])("missed flows, refused by name on both lanes: %s", async (id, body, message) => {
  expect(nodeSays(await writeEntry(`lost-${id}`, body))).toBe("then\na\n");
  const row = laneRow(`lost-${id}`, body);
  await checkRefuses(lanes, row, `SC1090 ${message}`, undefined, "wasm");
  await checkRefuses(lanes, row, `SC1090 ${message}`, undefined, "wasm-native");
});

/* The same flows with no `then` ever added: an element popped prints
 * Node's output; the others are refused all the same (the tier cannot
 * tell the object is never given one). */
test("missed flows, no then: an element popped matches Node on both lanes", async () => {
  const r = laneRow("flow no then: an element popped", "const arr = [f()]; void (async () => { await arr.pop(); log('a'); })(); ticks();");
  await checkRow(lanes, r, "wasm");
  await checkRow(lanes, r, "wasm-native");
});

/* #785's third review. A promise returned by a `() => void` function,
 * kept in a void field or element and awaited inside a branch that tests
 * it against undefined: TypeScript narrows the read to `never` there, so
 * the place is found by the slot's declared type, not the read's. A cast
 * out of void is refused by name (lost-void.ts). Node prints `in p a` and
 * `p a`. */
const PROMISE_PRELUDE = `
const pr = (): Promise<number> => new Promise((res) => setTimeout(() => { console.log("p"); res(1); }, 10));
const g: () => void = () => pr();
`;
const promiseRow = (id: string, body: string): Row => ({ id: `VP${++rowNo} ${id}`, files: { "main.ts": `${PROMISE_PRELUDE}${body}\nexport {};\n` } });
async function nodeSaysOf(row: Row): Promise<string> {
  const entry = join(scratch, `node-${row.id.replaceAll(/\W+/g, "-")}.ts`);
  await writeFile(entry, row.files["main.ts"]!);
  return nodeSays(entry);
}

test.each<[string, string]>([
  ["a field", "const o = { r: g() }; if (o.r !== undefined) { console.log('in'); await o.r; } console.log('a');"],
  ["an element", "const xs = [g()]; if (xs[0] !== undefined) { console.log('in'); await xs[0]; } console.log('a');"],
  ["a tuple element", "const tp: [number, void] = [1, g()]; if (tp[1] !== undefined) { console.log('in'); await tp[1]; } console.log('a');"],
  ["a field with an object, copied to a variable", "const q: { n: number; then?: () => void } = { n: 1 }; const h: () => void = () => q; const o = { r: h() }; const k = o.r; if (k !== undefined) console.log('in'); await k; await g(); console.log('a');"],
  ["a field fed from a void variable", "const x = g(); const o = { r: x }; if (o.r !== undefined) { console.log('in'); await o.r; } console.log('a');"],
  ["a field read copied to a variable", "const o = { r: g() }; const k = o.r; if (k !== undefined) { console.log('in'); await k; } console.log('a');"],
])("narrowed reads match Node on both lanes: %s", async (id, body) => {
  const r = promiseRow(`narrowed ${id}`, body);
  expect(await nodeSaysOf(r)).toBe("in\np\na\n");
  await checkRow(lanes, r, "wasm");
  await checkRow(lanes, r, "wasm-native");
});

/* The same, read through a type whose field has no place for the object
 * (`{ r: void | number }`): narrowed to `number` inside the branch, and
 * refused by the type of the field it is read from (lost-void.ts). */
test("narrowed read through a wider type: refused by name on both lanes", async () => {
  const r = promiseRow("narrowed through a wider type", "const box = { r: g() }; const b: { r: void | number } = box; if (b.r !== undefined) { console.log('in'); await b.r; } console.log('a');");
  expect(await nodeSaysOf(r)).toBe("in\np\na\n");
  await checkRefuses(lanes, r, `SC1090 ${LOST_ADOPTED}`, undefined, "wasm");
  await checkRefuses(lanes, r, `SC1090 ${LOST_ADOPTED}`, undefined, "wasm-native");
});

/* A cast out of void (`as undefined`, `<undefined>`) of a call's or a
 * variable's value converts nothing: what the function gave is still there
 * to await (void-narrow.ts). Node's type stripping does not take `<T>e`, so
 * that row runs on both lanes against the Node run of the same program
 * spelled with `as`. */
test.each<[string, string, string?]>([
  ["a variable", "const x = g() as undefined; await x; console.log('a');"],
  ["an old-style assertion", "const x = <undefined>g(); await x; console.log('a');", "const x = g() as undefined; await x; console.log('a');"],
  ["a void variable", "const v = g(); const x = v as undefined; await x; console.log('a');"],
])("casts out of void keep the value on both lanes: %s", async (id, body, nodeBody) => {
  const r = promiseRow(`cast ${id}`, body);
  expect(await nodeSaysOf(nodeBody === undefined ? r : promiseRow(`cast ${id} (as)`, nodeBody))).toBe("p\na\n");
  if (nodeBody !== undefined) {
    const entry = join(scratch, "cast-assertion.ts");
    await writeFile(entry, r.files["main.ts"]!);
    for (const backend of ["wasm", "wasm-native"] as const) {
      const res = await compile(entry, { outPath: join(scratch, `cast-assertion.${backend}`), outDir: scratch, backend });
      if (!res.ok) throw new Error(`${id} refused: ${res.diagnostics.map((d) => d.message).join(" | ")}`);
      const out = backend === "wasm" ? (await runWasm(res.binaryPath)).stdout : execFileSync(res.binaryPath, { encoding: "utf8" });
      expect(String(out), backend).toBe("p\na\n");
    }
    return;
  }
  await checkRow(lanes, r, "wasm");
  await checkRow(lanes, r, "wasm-native");
});

/* A cast to `undefined` hides from the place it goes to that it holds a void
 * result: a promise lost there stops by name at run time (void-kept.ts). */
test.each<[string, string]>([
  ["a field", "const o = { r: g() as undefined }; await o.r; console.log('a');"],
  ["through void, in a field", "const o = { r: g() as void as undefined }; await o.r; console.log('a');"],
  ["a variable in a field", "const x = g() as undefined; const o = { r: x }; await o.r; console.log('a');"],
  ["an element", "const xs = [g() as undefined]; await xs[0]; console.log('a');"],
  ["an optional parameter", "const f = async (x?: number): Promise<void> => { await x; }; await f(g() as undefined); console.log('a');"],
])("casts out of void into a place with no room for the value stop by name on both lanes: %s", async (id, body) => {
  const r = promiseRow(`cast dropped ${id}`, body);
  expect(await nodeSaysOf(r)).toBe("p\na\n");
  await checkFenced(lanes, r, "wasm", "", DROPPED);
  await checkFenced(lanes, r, "wasm-native", "", DROPPED);
});

/* Casts that keep the value or hold no void result build and match Node:
 * no void operand (`undefined as void as undefined`), into a
 * `void | Promise<void>` place. */
test.each<[string, string, string]>([
  ["undefined through void", "const u = undefined as void as undefined; console.log(u); const r: void | Promise<void> = g(); await r; console.log('a');", "undefined\np\na\n"],
  ["into an undefined | Promise<void>", "const r: undefined | Promise<void> = g() as undefined; await r; console.log('a');", "p\na\n"],
  ["to undefined | Promise<void>, untyped (the program drops nothing)", "const x = g() as undefined | Promise<void>; await x; console.log('a');", "p\na\n"],
  ["into a { r: undefined | Promise<void> } field", "const o: { r: undefined | Promise<void> } = { r: g() as undefined }; await o.r; console.log('a');", "p\na\n"],
])("casts that keep the value match Node on both lanes: %s", async (id, body, node) => {
  const r = promiseRow(`cast kept ${id}`, body);
  expect(await nodeSaysOf(r)).toBe(node);
  await checkRow(lanes, r, "wasm");
  await checkRow(lanes, r, "wasm-native");
});

/* The cast refusal fires only where the guard does: in a program that drops
 * what a void function returning something a promise adopts gave. Here no
 * void function returns anything, so the cast is plain `undefined`. */
const plainRow = (id: string, body: string): Row => ({ id: `VP${++rowNo} ${id}`, files: { "main.ts": `${body}\nexport {};\n` } });
test.each<[string, string]>([
  ["empty body", "function h(): void {} const q = h() as undefined; console.log(q);"],
  ["bare return", "function h(): void { return; } const q = h() as undefined; console.log(q);"],
  ["through unknown", "function h(): void {} const q = (h() as unknown) as undefined; console.log(q);"],
])("a cast out of void in a program that drops nothing adoptable matches Node on both lanes: %s", async (id, body) => {
  const r = plainRow(`cast nodrop ${id}`, body);
  expect(await nodeSaysOf(r)).toBe("undefined\n");
  await checkRow(lanes, r, "wasm");
  await checkRow(lanes, r, "wasm-native");
});

/* The same cast in a program that drops an awaitable void result (`g()`
 * wrapped into a `number | void` element): the value it reads is undefined
 * (h returns nothing), so it matches Node. */
test("a cast out of void in a program that drops an awaitable result matches Node on both lanes", async () => {
  const body = "function h(): void {} const q = h() as undefined; console.log(q); const xs: (number | void)[] = [g()]; console.log(xs.length);";
  const r = promiseRow("cast dropping", body);
  expect(await nodeSaysOf(r)).toBe("undefined\n1\np\n");
  await checkRow(lanes, r, "wasm");
  await checkRow(lanes, r, "wasm-native");
});

/* A generator's `void` return makes `next().value` a `number | void`: a cast
 * of it to `number` is no void function's result, and builds (corpus 2012). */
test("a cast of a generator's number | void value matches Node on both lanes", async () => {
  const r = plainRow("cast generator value", "function* gen(): Generator<number, void> { yield 1; } const it = gen(); console.log(it.next().value as number);");
  expect(await nodeSaysOf(r)).toBe("1\n");
  await checkRow(lanes, r, "wasm");
  await checkRow(lanes, r, "wasm-native");
});
