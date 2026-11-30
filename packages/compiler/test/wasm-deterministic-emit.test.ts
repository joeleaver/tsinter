/* GH #223: the compiler's output is a function of the program alone.
 *
 * The same sources must compile to the same bytes wherever the project
 * sits, however many programs the process compiled before, and in
 * whatever order — build reproducibility, and Playweft's one deterministic
 * module per game (docs/design/wasm-library-mode.md). The bug this row
 * pins: runtime-fence messages carried the absolute source path
 * (`[SC1090 at /tmp/x/main.ts:5]`), so a program with a fence site (a lambda handed to
 * Array.prototype.map, for one) compiled to different bytes in every temp
 * directory. They now name the file relative to the
 * entry's directory (diagnostics/site-path.ts).
 *
 * Each program is compiled in two directories whose paths differ in
 * length, the second pass in reverse order, all in this one process; the
 * bytes (the module on the wasm lane, the translated C on wasm-native, the
 * module and its contract in library mode) must be identical. A row also
 * checks that a fence still names its site, now in the relative form. */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasmToTrap } from "./wasm-host.js";

/** Programs as file maps; `main.ts` (or `main.mjs`) is the entry. Each leans on a part of
 * the emitter that numbers or orders things: lifted lambdas and closures,
 * classes and vtables, generators, async state machines, dynamic objects
 * and their inline caches, Map/Set of functions, interned strings, and
 * fence sites in the entry and in an imported module. */
const PROGRAMS: Record<string, Record<string, string>> = {
  lambdas: {
    "main.ts": `const xs = [3, 1, 2];
const f = (a: number) => a * 2;
let k = 10;
const g = (a: number) => a + k;
const adder = (n: number) => (x: number) => x + n;
console.log(xs.map(f).map(g).join(","), adder(1)(2), adder(5)(5));
function counter() { let c = 0; return { inc: () => ++c, get: () => c }; }
const c1 = counter(); c1.inc(); c1.inc();
console.log(c1.get(), xs.filter((x) => x > 1).sort((a, b) => a - b).join(":"));`,
  },
  classes: {
    "main.ts": `abstract class Shape { abstract area(): number; describe(): string { return this.constructor.name + " " + this.area().toFixed(2); } }
class Circle extends Shape { constructor(readonly r: number) { super(); } area() { return Math.PI * this.r * this.r; } }
class Rect extends Shape { constructor(readonly w: number, readonly h: number) { super(); } area() { return this.w * this.h; } }
const shapes: Shape[] = [new Circle(1), new Rect(2, 3), new Circle(0.5)];
for (const s of shapes) console.log(s.describe());
console.log(shapes.reduce((t, s) => t + s.area(), 0).toFixed(3));`,
  },
  generators: {
    "main.ts": `function* range(n: number) { for (let i = 0; i < n; i++) yield i * i; }
function* pairs<T>(xs: T[]) { for (let i = 0; i + 1 < xs.length; i += 2) yield [xs[i], xs[i + 1]] as const; }
const sq: number[] = [];
for (const v of range(5)) sq.push(v);
console.log(sq.join(","));
for (const p of pairs(["a", "b", "c", "d"])) console.log(p[0] + p[1]);`,
  },
  async: {
    "main.ts": `const sleep = (v: number) => new Promise<number>((res) => setTimeout(() => res(v), 0));
async function sum(xs: number[]): Promise<number> { let t = 0; for (const x of xs) t += await sleep(x); return t; }
async function main() { const r = await Promise.all([sum([1, 2]), sum([3, 4])]); console.log(r[0], r[1]); }
main().then(() => console.log("done"));`,
  },
  dynamic: {
    "main.ts": `const o: any = { a: 1, b: "two", nested: { c: [1, 2, 3] } };
o.d = (x: number) => x * 3;
for (const k of Object.keys(o)) console.log(k, typeof o[k]);
const m = new Map<string, (x: number) => number>([["dbl", (x) => x * 2], ["neg", (x) => -x]]);
const s = new Set<() => string>([() => "one", () => "two"]);
for (const [k, f] of m) console.log(k, f(4));
for (const f of s) console.log(f());
console.log(JSON.stringify(o), o.d(2));`,
  },
  modules: {
    "main.ts": `import { scale, label } from "./util/math.ts";
const pts = [[1, 2], [3, 4]].map(([x, y]) => scale(x, y));
console.log(label(pts.length), pts.join(";"));`,
    "util/math.ts": `export const scale = (x: number, y: number) => x * 10 + y;
export function label(n: number): string { const words = ["zero", "one", "two"]; return words.map((w) => w.toUpperCase())[n] ?? "many"; }`,
  },
};

// A JavaScript statement with no lowering becomes a fence carrying the
// diagnostic (lower-stmts.ts): its site, and a message that itself names a
// file (createRequire's missing document).
PROGRAMS["captured"] = {
  "main.mjs": `import { createRequire } from "node:module";
import { mk } from "./lib/mk.mjs";
const require = createRequire(import.meta.url);
function first() { const [p] = mk(); return p; }
function doc() { return require("./nope.json"); }
console.log("start");
if (process.argv.length > 99) { first(); doc(); }`,
  "lib/mk.mjs": `class K { constructor() { this.v = 1; } }
export function mk() { return new K(); }`,
};

// A CommonJS file requiring an ES module that uses top-level await: the
// require is a fence (Node throws ERR_REQUIRE_ASYNC_MODULE there).
PROGRAMS["requiresTla"] = {
  "main.mjs": `import { f } from "./lib/c.cjs";
console.log("start", f());`,
  "lib/c.cjs": `const m = require("./t.mjs");
exports.f = function () { return m.v; };`,
  "lib/t.mjs": `export const v = await Promise.resolve(3);`,
};

/** A JavaScript module whose statement asks createRequire for a document. */
const requires = (spec: string, files: Record<string, string> = {}): Record<string, string> => ({
  "main.mjs": `import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
function doc() { return require(${JSON.stringify(spec)}); }
console.log("start");
if (process.argv.length > 99) doc();`,
  ...files,
});
// A captured message names files in its own text, not only at its site: a
// document that is not JSON, and one asked for by an absolute path (the
// program's own text, so it stands as written).
PROGRAMS["jsonTrailingComma"] = requires("./bad.json", { "bad.json": `{ "a": 1, }` });
PROGRAMS["jsonComment"] = requires("./bad.json", { "bad.json": `{ "a": 1 } // c` });
PROGRAMS["jsonEmpty"] = requires("./bad.json", { "bad.json": "" });
PROGRAMS["absoluteSpecifier"] = requires("/nope/doc.json");
// The checker prints a module's type with the module's absolute path, and
// cuts a long text at a length that counts it.
const typeTextBody = `import * as z from "./y.mjs";
export function fill() { return Buffer.alloc(3, z); }
export function wide() { return Buffer.alloc(3, { a: z, b: z, cccccccccccccccccccc: z, d: z, e: z, f: 1, g: "two", h: z }); }`;
PROGRAMS["typeText"] = {
  "main.mjs": `import { fill, wide } from "./lib/t.mjs";
console.log("start");
if (process.argv.length > 99) { fill(); wide(); }`,
  "lib/t.mjs": typeTextBody,
  "lib/y.mjs": `export const q = 1;`,
};

/** The library-mode rows (tests/library-wasm) compiled here as well. */
const LIB_ROWS = ["game-coin", "game-forest"];
const libRowsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "tests", "library-wasm");

const scratch = mkdtempSync(join(tmpdir(), "tsinter-det-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function writeProgram(dir: string, files: Record<string, string>): string {
  for (const [name, src] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), src + "\n");
  }
  return join(dir, files["main.mjs"] !== undefined ? "main.mjs" : "main.ts");
}

/** Every output file of one build, as name → bytes (hex). */
function outputs(dir: string, names: string[]): Record<string, string> {
  return Object.fromEntries(names.map((n) => [n, readFileSync(join(dir, n)).toString("hex")]));
}

async function buildWasm(root: string, name: string): Promise<Record<string, string>> {
  const dir = join(root, name);
  const entry = writeProgram(dir, PROGRAMS[name]!);
  const res = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm" });
  if (!res.ok) throw new Error(`${name} refused: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  return outputs(dir, ["p.wasm"]);
}

async function buildNative(root: string, name: string): Promise<Record<string, string>> {
  const dir = join(root, name);
  const entry = writeProgram(dir, PROGRAMS[name]!);
  const res = await compile(entry, { outPath: join(dir, "program"), outDir: dir, backend: "wasm-native" });
  if (!res.ok) throw new Error(`${name} refused: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  return { c: readFileSync(res.cPath).toString("hex") };
}

async function buildLib(root: string, row: string): Promise<Record<string, string>> {
  const dir = join(root, row);
  cpSync(join(libRowsDir, row), dir, { recursive: true });
  const out = join(dir, "out");
  const profile = readdirSync(dir).includes("profile.json") ? { profilePath: join(dir, "profile.json") } : {};
  const res = await compile(join(dir, "main.ts"), { backend: "wasm", outPath: join(out, "m.wasm"), outDir: out, library: profile });
  if (!res.ok) throw new Error(`${row} refused: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  return outputs(out, readdirSync(out).filter((n) => n.endsWith(".wasm") || n.endsWith(".json")).sort());
}

/** Compiles `names` under a short and a long directory, the second pass
 * in reverse order, and returns both passes' outputs by name. */
async function twoPasses(
  lane: string,
  names: string[],
  build: (root: string, name: string) => Promise<Record<string, string>>,
): Promise<[Record<string, Record<string, string>>, Record<string, Record<string, string>>]> {
  const short = join(scratch, `${lane}-a`);
  const long = join(scratch, `${lane}-a-much-longer-directory-name`, "nested");
  const first: Record<string, Record<string, string>> = {};
  const second: Record<string, Record<string, string>> = {};
  for (const n of names) first[n] = await build(short, n);
  for (const n of [...names].reverse()) second[n] = await build(long, n);
  return [first, second];
}

describe("GH #223: deterministic output", () => {
  test("wasm lane: same bytes in any directory, any order", async () => {
    const [a, b] = await twoPasses("wasm", Object.keys(PROGRAMS), buildWasm);
    for (const n of Object.keys(PROGRAMS)) expect(b[n], n).toEqual(a[n]);
  }, 300_000);

  test("wasm-native lane: same translated C in any directory, any order", async () => {
    const names = Object.keys(PROGRAMS).filter((n) => !["classes", "generators", "async"].includes(n));
    const [a, b] = await twoPasses("native", names, buildNative);
    for (const n of names) expect(b[n], n).toEqual(a[n]);
  }, 600_000);

  test("library mode: same module and contract in any directory, any order", async () => {
    const [a, b] = await twoPasses("lib", LIB_ROWS, buildLib);
    for (const r of LIB_ROWS) {
      expect(Object.keys(a[r]!).length, r).toBeGreaterThan(0);
      expect(b[r], r).toEqual(a[r]);
    }
  }, 300_000);

  test("library mode: a captured message's own text", async () => {
    const build = async (dir: string): Promise<Record<string, string>> => {
      const entry = writeProgram(dir, {
        "main.ts": `import { fill, wide } from "./lib/t.mjs";\nexport function run(n: number): number { if (n > 99) { fill(); wide(); } return n; }`,
        "lib/t.mjs": typeTextBody,
        "lib/y.mjs": `export const q = 1;`,
      });
      const out = join(dir, "out");
      const res = await compile(entry, { backend: "wasm", outPath: join(out, "m.wasm"), outDir: out, library: {} });
      if (!res.ok) throw new Error(res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | "));
      expect(readFileSync(join(out, "m.wasm")).includes(Buffer.from(`typeof import("lib/y")`, "utf16le"))).toBe(true);
      return outputs(out, ["m.wasm"]);
    };
    expect(await build(join(scratch, "libtext-much-longer", "deeper", "still"))).toEqual(await build(join(scratch, "libtext")));
  }, 120_000);

  // A package is named by its name, so how it got here does not show: copied
  // into node_modules, or linked from anywhere (--provenance-sources compiles
  // one from a cache under the user's home).
  test("a package compiles to the same bytes wherever it is installed or linked from", async () => {
    const pk = {
      "package.json": `{ "name": "pk", "version": "1.0.0", "main": "./i.js", "types": "./i.d.ts" }`,
      "i.d.ts": `export declare function run(): number;`,
      "i.js": `exports.run = function () { const m = require("./t.mjs"); return m.v; };`,
      "t.mjs": `export const v = await Promise.resolve(3);`,
    };
    for (const backend of ["wasm", "wasm-native"] as const) {
      const built: string[] = [];
      for (const [k, store] of ["app/node_modules/pk", "store/pk", "a/b/c/store/pk-1.0.0"].entries()) {
        const root = join(scratch, `linked-${backend}-${k}`);
        writeProgram(join(root, store), pk);
        const entry = writeProgram(join(root, "app"), {
          "package.json": `{ "name": "app", "dependencies": { "pk": "1.0.0" } }`,
          "main.mjs": `import { run } from "pk";\nconsole.log("b", run());`,
        });
        if (k > 0) {
          mkdirSync(join(root, "app", "node_modules"));
          symlinkSync(join(root, store), join(root, "app", "node_modules", "pk"), "dir");
        }
        const res = await compile(entry, { outPath: join(root, "p.wasm"), outDir: root, backend, npmStatic: ["pk"] });
        if (!res.ok) throw new Error(res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | "));
        built.push(readFileSync(backend === "wasm" ? res.binaryPath! : res.cPath).toString("hex"));
      }
      expect(built[1], backend).toBe(built[0]);
      expect(built[2], backend).toBe(built[0]);
    }
  }, 300_000);

  // A refusal over a type can have its site at the type's declaration, in the
  // checker's own library files, wherever tsinter is installed and on
  // whichever platform.
  test("a site in the checker's library files is named by the package", async () => {
    const n = 30;
    const at = (k: number): string => `N${k % n}`;
    const nodes = Array.from({ length: n }, (_, i) =>
      `export interface N${i} { kind: "n${i}"; left: ${at(i + 1)} | ${at(i + 2)} | null; right: Array<${at(i + 3)} | ${at(i + 5)}>; meta: { start: number; inner: ${at(i + 7)} | ${at(i + 11)} | null } }`);
    const dir = join(scratch, "lib-site");
    const entry = writeProgram(dir, {
      "ty.ts": `${nodes.join("\n")}\nexport type Node = ${Array.from({ length: n }, (_, i) => `N${i}`).join(" | ")};`,
      "main.mjs": `/** @typedef {import("./ty.ts").Node} Node */
console.log("start");
function f() { console.log((/** @type {Array<Node>} */ ([])).map((x) => x.kind)); }
if (process.argv.length > 99) f();`,
    });
    const before = process.env.TSINTER_RECURSIVE_GROUPS;
    process.env.TSINTER_RECURSIVE_GROUPS = "off";
    try {
      for (const backend of ["wasm", "wasm-native"] as const) {
        const res = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend });
        if (!res.ok) throw new Error(res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | "));
        // the module, or the executable the translated C was built into
        const bytes = readFileSync(res.binaryPath!);
        expect(bytes.includes(Buffer.from("[SC1090 at typescript/lib/lib.es5.d.ts:", "utf16le")), backend).toBe(true);
        expect(bytes.includes(Buffer.from("@typescript/typescript-", "utf16le")), backend).toBe(false);
      }
    } finally {
      if (before === undefined) delete process.env.TSINTER_RECURSIVE_GROUPS;
      else process.env.TSINTER_RECURSIVE_GROUPS = before;
    }
  }, 300_000);

  test("a fence names its site relative to the entry's directory", async () => {
    // A write past the array's end makes `map` a hole fence (S119); the
    // fence sits in the imported module, so the name carries its folder.
    const dir = join(scratch, "fence-site");
    const entry = writeProgram(dir, {
      "main.ts": `import { run } from "./lib/holes.ts";\nconsole.log("before");\nrun();`,
      "lib/holes.ts": `export function run(): void {\n  const xs = [1, 2];\n  xs[4] = 5;\n  console.log(xs.map((x) => x * 2).length);\n}`,
    });
    const res = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm" });
    if (!res.ok) throw new Error(res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | "));
    const r = await runWasmToTrap(res.binaryPath!);
    expect(String(r.stdout)).toBe("before\n");
    expect(String(r.stderr)).toMatch(/ \[SC1090 at lib\/holes\.ts:4\]\n$/);
    expect(readFileSync(res.binaryPath!).includes(Buffer.from(dir, "utf16le"))).toBe(false);
  }, 120_000);

  // The resolver names a package's files by real path and the project's as
  // the entry spells them; the fence must not show the difference.
  test("a project reached through a symlink compiles to the same bytes", async () => {
    const dir = join(scratch, "linked", "real");
    writeProgram(dir, {
      "package.json": `{ "dependencies": { "pk": "1.0.0" } }`,
      "main.mjs": `import { createRequire } from "node:module";
import { run } from "pk";
const require = createRequire(import.meta.url);
function doc() { return require("./nope.json"); }
console.log("b", run());
if (process.argv.length > 99) doc();`,
      "node_modules/pk/package.json": `{ "name": "pk", "version": "1.0.0", "main": "./i.js", "types": "./i.d.ts" }`,
      "node_modules/pk/i.d.ts": `export declare function run(): number;`,
      "node_modules/pk/i.js": `exports.run = function () { const m = require("./t.mjs"); return m.v; };`,
      "node_modules/pk/t.mjs": `export const v = await Promise.resolve(3);`,
    });
    const link = join(scratch, "link-to-project");
    symlinkSync(dir, link, "dir");
    const bytes: Buffer[] = [];
    for (const d of [dir, link]) {
      const res = await compile(join(d, "main.mjs"), { outPath: join(d, "p.wasm"), outDir: d, backend: "wasm", npmStatic: ["pk"] });
      if (!res.ok) throw new Error(res.diagnostics.map((x) => `${x.code} ${x.message}`).join(" | "));
      bytes.push(readFileSync(res.binaryPath!));
    }
    expect(bytes[0]!.includes(Buffer.from("[SC1090 at pk/i.js:1]", "utf16le"))
      || bytes[0]!.includes(Buffer.from("[SC1090 at pk/i.js:1]", "latin1"))).toBe(true);
    expect(bytes[1]!.equals(bytes[0]!)).toBe(true);
  }, 120_000);

  // lower-modules.ts words a refusal for an `import` of a top-level-await
  // module inside a CommonJS file, and names the module by its absolute
  // path. That text is a compile diagnostic, never in the module: the
  // preflight refuses the importing file first, as Node does, and the
  // lowering would stop the compile there rather than leave a fence.
  test.each(["main.ts", "main.cts"])("an import in a CommonJS %s is refused before the top-level-await fence", async (name) => {
    const dir = join(scratch, `cjs-import-${name}`);
    writeProgram(dir, {
      "package.json": `{ "type": "commonjs" }`,
      [name]: `import { v } from "./lib/t.mjs";\nconsole.log(v);`,
      "lib/t.mjs": `export const v = await Promise.resolve(3);`,
    });
    const res = await compile(join(dir, name), { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm" });
    expect(res.ok ? [] : res.diagnostics.map((d) => d.code)).toContain("SC1013");
  }, 60_000);
});
