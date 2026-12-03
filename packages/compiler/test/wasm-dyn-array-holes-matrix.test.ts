/* GH #214 H1 + H2: the holes MATRIX (docs/design/dynamic-array-holes.md
 * §6). Every way a program has of making a hole in a dynamic array, times
 * every observer of §3.1, each cell against Node at test time, on both
 * lanes.
 *
 * The holes come from the real writers (H2): `delete a[i]`, a write past
 * the end, a growing `length`, `map` over an array its callback shrinks,
 * and `Object.assign` of index keys. The source is plain TypeScript, so
 * Node runs the same program.
 *
 * One program per observer runs it over every SHAPE (a fresh array each),
 * printing a marker line before each; a cell is one shape's slice of the
 * output. Operations that stay refused on a dynamic array are FENCE cells:
 * they assert the refusal's text, not Node's answer. The NODE ROWS at the
 * end are fixes a program can see in one line each (apply's copy,
 * live-length walks, the `any[]` producers, the writers' edges). */
import { execFile, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

const run = promisify(execFile);
const scratch = mkdtempSync(join(tmpdir(), "tsinter-h1-holes-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Out {
  stdout: string;
  stderr: string;
  exitCode: number;
}
type Lane = "wasm" | "wasm-native";
const LANES: Lane[] = ["wasm", "wasm-native"];

function nodeRun(file: string): Out {
  const r = spawnSync(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", file], { encoding: "utf8", input: "" });
  return { stdout: r.stdout, stderr: r.stderr, exitCode: r.status ?? -1 };
}

async function laneRun(lane: Lane, path: string): Promise<Out> {
  if (lane === "wasm") {
    try {
      const r = await runWasm(path);
      return { stdout: String(r.stdout), stderr: String(r.stderr), exitCode: r.exitCode };
    } catch (e) {
      if (!(e instanceof WebAssembly.RuntimeError)) throw e;
      // A trap is the tier's exit-1 channel (a named fence, S122): the
      // output that preceded it, exit 1, as the native lane reports it.
      const r = await runWasmToTrap(path);
      return { stdout: String(r.stdout), stderr: String(r.stderr), exitCode: 1 };
    }
  }
  try {
    const p = run(path, [], { encoding: "utf8" });
    p.child.stdin?.end();
    const r = await p;
    return { stdout: r.stdout, stderr: r.stderr, exitCode: 0 };
  } catch (e) {
    const err = e as { stdout: string; stderr: string; code: number };
    return { stdout: err.stdout, stderr: err.stderr, exitCode: err.code };
  }
}

/** A compile refusal, or the program's run. */
type Built = { refused: string } | { got: Out };

/** Compiles `src` (as `id`, a `main.<ext>` entry) on `lane` and runs it. */
async function buildRun(id: string, src: string, lane: Lane, ext = "ts"): Promise<{ built: Built; entry: string }> {
  const dir = join(scratch, `${id}-${lane}`);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, `main.${ext}`);
  writeFileSync(entry, src + "\n");
  const res = await compile(entry, { outPath: join(dir, lane === "wasm" ? "p.wasm" : "program"), outDir: dir, backend: lane });
  if (!res.ok) return { built: { refused: res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ") }, entry };
  return { built: { got: await laneRun(lane, res.binaryPath) }, entry };
}

/* ---- the shapes: every way of making a hole --------------------------- */

/** Each shape builds a fresh array into `a`. */
const SHAPES: Record<string, string> = {
  // §3.1's mk(): a run of two holes between present elements
  mid: `a = JSON.parse("[1, 2, 3, 4]"); delete a[1]; delete a[2];`,
  single: `a = JSON.parse('[1, "two", 3]'); delete a[1];`,
  lead: `a = JSON.parse("[1, 2, 3]"); delete a[0];`,
  tail: `a = JSON.parse("[1, 2, 3]"); delete a[2];`,
  all: `a = JSON.parse("[1, 2]"); delete a[0]; delete a[1];`,
  // a hole next to an explicit undefined: they must stay told apart
  undef: `a = JSON.parse("[1, 0, 3, 4]"); a[1] = undefined; delete a[2];`,
  objs: `a = JSON.parse('[{"k": 1}, [2], {"k": 3}, "s"]'); delete a[1];`,
  // the index from a variable, through an alias
  alias: `a = JSON.parse("[5, 6, 7, 8, 9]"); const b: any = a; for (let i = 1; i < 5; i += 2) delete b[i];`,
  // holes carried by a hole-keeping copy (slice), not made in place
  copied: `const s: any = JSON.parse("[1, 2, 3, 4]"); delete s[2]; a = s.slice();`,
  nested: `a = JSON.parse("[[1, 2, 3], 4, 5]"); delete a[0][1]; delete a[1];`,
  // printing's grid and its 100-entry limit, counted in entries
  long: `a = JSON.parse("[" + Array.from({ length: 30 }, (_, i) => i).join(",") + "]"); for (const i of [2, 3, 4, 10, 20, 29]) delete a[i];`,
  gappy: `a = JSON.parse("[" + Array.from({ length: 250 }, (_, i) => i).join(",") + "]"); for (let i = 1; i < 200; i += 2) delete a[i];`,
  wide: `a = JSON.parse("[" + Array.from({ length: 160 }, (_, i) => i).join(",") + "]"); for (let i = 1; i < 151; i++) delete a[i];`,
  // the writers of H2: §3.1's mk() itself, a write past the end
  past: `a = JSON.parse("[1]"); a[3] = 4;`,
  far: `a = JSON.parse('["x"]'); a[180] = "y";`,
  // past the end through a static any[] and unknown[] (TypeScript's routes)
  "any[]": `const t: any[] = [1, 2]; t[5] = 6; a = t;`,
  "unknown[]": `const u: unknown[] = [1]; u[2] = "z"; a = u;`,
  grow: `a = JSON.parse("[1, 2]"); a.length = 5;`,
  // truncation nulls what it vacates, so growing again exposes holes,
  // never the old values (design rule 4)
  regrow: `a = JSON.parse("[1, 2, 3, 4]"); a.length = 1; a.length = 4;`,
  "pop regrow": `a = JSON.parse("[1, 2, 3, 4]"); a.pop(); a.pop(); a[3] = 9;`,
  "map shrink": `const s: any = JSON.parse("[1, 2, 3, 4]"); a = s.map((x: any, i: number) => { if (i === 0) s.length = 2; return x * 2; });`,
  assign: `a = Object.assign(JSON.parse("[1]"), { 3: 4 });`,
};

/* ---- the observers: §3.1, one per cell column ------------------------- */

/** Each observer reads `a` (fresh per shape) and prints. `L()` is a fresh
 * empty dynamic array. */
const OBSERVERS: Record<string, string> = {
  "index reads": `console.log(a[0], a[1], a[2], a[a.length - 1], a.length);`,
  at: `console.log(a.at(0), a.at(1), a.at(-1), a.at(-2));`,
  "for-of": `const v = L(); for (const x of a) v.push(x); console.log(v);`,
  "for index": `const v = L(); for (let i = 0; i < a.length; i++) v.push(a[i]); console.log(v);`,
  forEach: `const v = L(); console.log(a.forEach((x: any, i: number) => { v.push(i); }), v);`,
  map: `const v = L(); const r = a.map((x: any, i: number) => { v.push(i); return typeof x; }); console.log(v, r, r.length, 1 in r);`,
  filter: `const v = L(); console.log(a.filter((x: any, i: number) => { v.push(i); return true; }), v);`,
  some: `const v = L(); console.log(a.some((x: any, i: number) => { v.push(i); return x === undefined; }), v);`,
  every: `const v = L(); console.log(a.every((x: any, i: number) => { v.push(i); return x !== undefined; }), v);`,
  find: `const v = L(); console.log(a.find((x: any, i: number) => { v.push(i); return false; }), v, a.find((x: any) => x === undefined));`,
  findIndex: `const v = L(); console.log(a.findIndex((x: any, i: number) => { v.push(i); return false; }), v, a.findIndex((x: any) => x === undefined));`,
  findLast: `const v = L(); console.log(a.findLast((x: any, i: number) => { v.push(i); return false; }), v);`,
  findLastIndex: `const v = L(); console.log(a.findLastIndex((x: any, i: number) => { v.push(i); return x === undefined; }), v);`,
  flatMap: `const v = L(); console.log(a.flatMap((x: any, i: number) => { v.push(i); return [i, typeof x]; }), v);`,
  // the callback's RESULT is the holey array: flattening skips its holes
  "flatMap holey result": `const one: any = JSON.parse("[1, 2]"); const f: any = one.flatMap((x: any) => a); console.log(f, f.length, 1 in f);`,
  reduce: `const v = L(); console.log(a.reduce((s: any, x: any, i: number) => { v.push(i); return s + "," + x; }), v);`,
  "reduce init": `console.log(a.reduce((s: any, x: any, i: number) => s + "," + i, "s"));`,
  reduceRight: `const v = L(); console.log(a.reduceRight((s: any, x: any, i: number) => { v.push(i); return s + "," + x; }), v);`,
  "reduceRight init": `console.log(a.reduceRight((s: any, x: any, i: number) => s + "," + i, "s"));`,
  search: `console.log(a.indexOf(undefined), a.lastIndexOf(undefined), a.includes(undefined), a.indexOf(undefined, -2), a.includes(undefined, 1));`,
  "search present": `console.log(a.indexOf(a[0]), a.lastIndexOf(a[a.length - 1]), a.includes(a[0]), a.indexOf(4), a.lastIndexOf(1));`,
  "Object.keys": `console.log(Object.keys(a), Object.values(a), Object.entries(a));`,
  "for-in": `const v = L(); for (const k in a) v.push(k); console.log(v);`,
  "object spread": `console.log({ ...a });`,
  assign: `console.log(Object.assign({}, a));`,
  gOPN: `console.log(Object.getOwnPropertyNames(a));`,
  "in and hasOwn": `console.log(0 in a, 1 in a, 2 in a, Object.hasOwn(a, 1), a.hasOwnProperty(2), Object.hasOwn(a, a.length - 1));`,
  gOPD: `console.log(Object.getOwnPropertyDescriptor(a, 0), Object.getOwnPropertyDescriptor(a, 1), Object.getOwnPropertyDescriptor(a, 2));`,
  inspect: `console.log(a, [a], { a });`,
  "util.inspect": `console.log(util.inspect(a), util.inspect({ k: [a] }, { depth: 0 }), util.format("%j|%s", a, a));`,
  // deep equality: a hole is not an undefined element (a.toReversed()
  // twice is a's elements with every hole filled)
  deepStrictEqual: `const u: any = a.toReversed().toReversed();
    try { assert.deepStrictEqual(a, u); console.log("filled: equal"); } catch (e: any) { console.log(e.message); }`,
  "deepStrictEqual copies": `try { assert.deepStrictEqual(a, a.slice()); assert.deepStrictEqual(a, structuredClone(a)); console.log("copies: equal"); } catch (e: any) { console.log(e.message); }`,
  notDeepStrictEqual: `const u: any = a.toReversed().toReversed();
    try { assert.notDeepStrictEqual(a, u); console.log("filled: differ"); } catch (e: any) { console.log(e.message); }`,
  slice: `console.log(a.slice(), a.slice(1), a.slice(-2));`,
  splice: `console.log(a.splice(1, 1), a);`,
  "splice insert": `console.log(a.splice(1, 0, "i", "j"), a);`,
  "splice rest": `console.log(a.splice(1), a);`,
  concat: `console.log(a.concat(a), L().concat(0, a, 9));`,
  reverse: `console.log(a.reverse());`,
  shift: `console.log(a.shift(), a);`,
  unshift: `console.log(a.unshift(0), a);`,
  pop: `console.log(a.pop(), a.length, a, a.pop(), a);`,
  push: `console.log(a.push(5), a);`,
  fill: `console.log(a.fill(7, 1, 2));`,
  "length shrink": `a.length = 1; console.log(a, a.length, 1 in a); a.length = 0; console.log(a);`,
  flat: `const w = L(); w.push(a); console.log(a.flat(), w.flat(2));`,
  sort: `console.log(a.sort(), a.length);`,
  "sort cmp": `console.log(a.sort((x: any, y: any) => (String(x) < String(y) ? -1 : 1)));`,
  toSorted: `console.log(a.toSorted(), a);`,
  toReversed: `console.log(a.toReversed(), a);`,
  with: `console.log(a.with(0, 9), a);`,
  spread: `console.log([...a], [0, ...a, 9]);`,
  destructuring: `const [x = "d", y = "d", ...r] = a; console.log(x, y, r);`,
  apply: `const f: any = function (...r: any[]) { return r; }; const r = f.apply(null, a); console.log(r, 1 in r, r.length);`,
  "apply mutating": `const f: any = function (...r: any[]) { a.length = 0; return r; }; console.log(f.apply(null, a), a);`,
  // the same vector through a static any[] (an alias, not a copy)
  "any[] alias": `const t: any[] = a; const v = L(); t.forEach((x: any, i: number) => { v.push(i); });
    console.log(v, t.map((x: any) => typeof x), t.indexOf(undefined), t.includes(undefined), t.filter((x: any) => true), t.some((x: any) => x === undefined));
    console.log(t.reduce((s: any, x: any) => s + "," + x, ""), t.join("-"), t, t.length, t[1], 1 in t);
    const w: any[] = L(); for (const x of t) w.push(x); console.log(w, [...t], JSON.stringify(t));`,
  "any[] alias sort": `const t: any[] = a; t.sort(); console.log(t, t.length);`,
  join: `console.log(a.join(), a.join("-"), String(a), a + "", \`\${a}\`);`,
  JSON: `console.log(JSON.stringify(a), JSON.stringify({ a }), JSON.stringify(a, null, 1));`,
  structuredClone: `const b = structuredClone(a); console.log(b, 1 in b, b.length);`,
  // a TYPED callback parameter over the dynamic array (map keeps the holes
  // of the numeric projection)
  "typed callback": `const n: any = a.map((x: any) => (typeof x === "number" ? x : 0)); const v = L();
    n.forEach((x: number, i: number) => { v.push(i + ":" + (x + 1)); });
    console.log(v, n.filter((x: number) => x > 0), n.some((x: number) => x > 100), n.findIndex((x: number) => x === undefined));`,
};

/** Operations that stay refused on a dynamic array (design §6): the cell
 * asserts the refusal names itself (a run-time fence, S122). Loose deep
 * equality (`assert.deepEqual`) has no lowering at all (SC2020), so its
 * column is the strict one's. */
const FENCES: Record<string, { src: string; text: string }> = {
  "keys()": { src: `console.log([...a.keys()]);`, text: "'Array.prototype.keys' on a dynamic value is not supported yet" },
  "values()": { src: `console.log([...a.values()]);`, text: "'Array.prototype.values' on a dynamic value is not supported yet" },
  "entries()": { src: `console.log([...a.entries()]);`, text: "'Array.prototype.entries' on a dynamic value is not supported yet" },
  // Array.from of an existing array is not lowered on wasm at all (dyn or any[]): a compile refusal, so no hole reaches it.
  "Array.from(array)": { src: `const t: any[] = a; console.log(Array.from(t));`, text: "the wasm backend does not support this construct yet (expr:jsOp)" },
  toSpliced: { src: `console.log(a.toSpliced(0, 1));`, text: "'Array.prototype.toSpliced' on a dynamic value is not supported yet" },
  copyWithin: { src: `console.log(a.copyWithin(0, 2));`, text: "'Array.prototype.copyWithin' on a dynamic value is not supported yet" },
  freeze: { src: `Object.freeze(a); console.log(a);`, text: "Object.freeze/seal/preventExtensions of a dynamic array or function is not supported yet" },
  defineProperty: { src: `Object.defineProperty(a, 5, { value: 1 }); console.log(a);`, text: "Object.defineProperty on an array is not supported yet" },
  // A TypeScript `any` target of the n-ary form has no frontend lowering
  // (it was refused before H2 too); the runtime copy it would reach is
  // the JavaScript row "Object.assign onto an array from several sources"
  "Object.assign from several sources": { src: `console.log(Object.assign(a, JSON.parse("{}"), JSON.parse("{}")));`, text: "'Object.assign' is part of the standard library types but has no scriptc lowering yet" },
};

const PRELUDE = `import * as assert from "node:assert";
import * as util from "node:util";
function L(): any { return JSON.parse("[]"); }
function mk(s: string): any {
  let a: any = undefined;
${Object.entries(SHAPES)
  .map(([k, v]) => `  if (s === ${JSON.stringify(k)}) { ${v} }`)
  .join("\n")}
  return a;
}`;

const MARK = "@@shape ";

/** The program for one observer: every shape in turn. */
function program(body: string): string {
  return `${PRELUDE}
for (const s of ${JSON.stringify(Object.keys(SHAPES))}) {
  console.log(${JSON.stringify(MARK)} + s);
  const a: any = mk(s);
  try {
    ${body}
  } catch (e: any) {
    console.log("threw " + e.name + ": " + e.message);
  }
}`;
}

/** stdout split into each shape's slice. */
function cells(stdout: string): Map<string, string> {
  const out = new Map<string, string>();
  let cur = "";
  for (const line of stdout.split("\n")) {
    if (line.startsWith(MARK)) {
      cur = line.slice(MARK.length);
      out.set(cur, "");
    } else if (cur !== "") out.set(cur, out.get(cur)! + line + "\n");
  }
  return out;
}

const slug = (s: string): string => s.replace(/[^A-Za-z0-9]+/g, "-");
const memo = new Map<string, Promise<{ node: Out; got: Out }>>();

/** One observer's program on `lane`, built once, with Node's run. */
function observed(name: string, body: string, lane: Lane): Promise<{ node: Out; got: Out }> {
  const key = `${name}|${lane}`;
  let p = memo.get(key);
  if (p === undefined) {
    p = (async () => {
      const { built, entry } = await buildRun(`obs-${slug(name)}`, program(body), lane);
      if ("refused" in built) throw new Error(`${name} refused on ${lane}: ${built.refused}`);
      return { node: nodeRun(entry), got: built.got };
    })();
    memo.set(key, p);
  }
  return p;
}

describe("dynamic-array holes matrix (GH #214 H1, H2)", () => {
  for (const lane of LANES) {
    for (const [obs, body] of Object.entries(OBSERVERS)) {
      describe(`${obs} [${lane}]`, () => {
        test("the program ends as Node's does", async () => {
          const { node, got } = await observed(obs, body, lane);
          expect(got.stderr).toBe(node.stderr);
          expect(got.exitCode).toBe(node.exitCode);
        }, 300_000);
        for (const shape of Object.keys(SHAPES)) {
          test(`× ${shape}`, async () => {
            const { node, got } = await observed(obs, body, lane);
            expect(cells(got.stdout).get(shape)).toBe(cells(node.stdout).get(shape));
          }, 300_000);
        }
      });
    }
    for (const [op, f] of Object.entries(FENCES)) {
      test(`fence: ${op} on a dynamic array refuses by name [${lane}]`, async () => {
        const src = `${PRELUDE}\nconst a: any = mk("mid");\n${f.src}`;
        const { built } = await buildRun(`fence-${slug(op)}`, src, lane);
        const said = "refused" in built ? built.refused : built.got.stderr;
        if (!("refused" in built)) expect(built.got.exitCode).not.toBe(0);
        expect(said).toContain(f.text);
      }, 300_000);
    }
  }
});

/* ---- Node rows: H1's fixes a program could see without holes ---------- */

const NODE_ROWS: Record<string, string> = {
  // apply copies the argument vector (design rule 3): the callee's
  // arguments are not the array it was applied over
  "apply: the callee changes the array it was applied over": `const a: any = JSON.parse("[1, 2, 3]");
const f: any = function (...r: any[]) { a.push(4); a[0] = 9; return r; };
const r = f.apply(null, a);
console.log(r, a, r === a);
const g: any = function (x: any, y: any) { a.length = 0; return [x, y]; };
console.log(g.apply(null, a), a.length);`,
  // §3.2: join and JSON read the length once and each element live
  "join: a toString that shrinks the array": `const a: any = JSON.parse("[1, 0, 3, 4]");
a[1] = { toString() { a.length = 1; return "o"; } };
console.log(a.join("-"), a.length);`,
  "JSON: a toJSON that shrinks the array": `const a: any = JSON.parse("[1, 0, 3, 4]");
a[1] = { toJSON() { a.length = 1; return "o"; } };
console.log(JSON.stringify(a), a.length);`,
  "find: a callback that shrinks the array": `const a: any = JSON.parse("[1, 2, 3, 4]");
const seen: any = JSON.parse("[]");
console.log(a.findLast((x: any, i: number) => { seen.push(i, x); if (i === 3) a.length = 1; return false; }), seen);
const b: any = JSON.parse("[1, 2, 3]");
console.log(b.find((x: any, i: number) => { if (i === 0) b.pop(); return x === undefined; }), b);`,
  "forEach and reduce: a callback that shrinks the array": `const a: any = JSON.parse("[1, 2, 3, 4]");
const seen: any = JSON.parse("[]");
a.forEach((x: any, i: number) => { seen.push(i); if (i === 0) a.length = 2; });
const r: any = JSON.parse("[1, 2, 3]");
console.log(seen, r.reduce((s: any, x: any, i: number, arr: any) => { arr.pop(); return s + x; }));`,
  "for-of: a body that shrinks the array": `const a: any = JSON.parse("[1, 2, 3, 4]");
for (const x of a) { console.log(x); if (x === 1) a.splice(1, 2); }
console.log(a);`,
  "vacated slots: pop, shift, splice, length, then push": `const a: any = JSON.parse("[1, 2, 3, 4, 5]");
a.pop(); a.shift(); a.splice(1, 1); a.length = 1;
a.push("p");
console.log(a, a.length, 1 in a, 3 in a);`,
  // the any[] producers that wrote null for undefined (design §4)
  "any[] sort with undefined": `const a: any[] = [3, undefined, 1, "b", undefined, 2];
a.sort();
console.log(a, a.length, 5 in a);
const b: any[] = [3, undefined, 1];
b.sort((x: any, y: any) => x - y);
console.log(b, 2 in b, b.toSorted());`,
  "any[] pop of an empty array": `const a: any[] = [];
console.log(a.pop(), a.length);`,
  // H2: Object.assign onto an array target writes its index keys through
  "Object.assign onto an array": `console.log(Object.assign(JSON.parse("[]"), JSON.parse("[1, 2]")), Object.assign(JSON.parse("[]"), JSON.parse("[1, 2]")).length);
const n: any = JSON.parse("[9]");
console.log(Object.assign(n, JSON.parse("[1, 2]")), n.length);
const z: any = Object.assign(JSON.parse("[1]"), { 3: 4, length: 6 });
console.log(z, z.length, 2 in z);
const t: any[] = [9];
console.log(Object.assign(t, [1, 2]), Object.assign(JSON.parse("[1, 2, 3]"), { length: 1 }));`,
  // H2 review: Object.assign reads (Get) and writes (Set) one member at a
  // time, so a getter sees the earlier writes; a key a getter deleted is
  // skipped, a value it changed is read as it is now, a key it made
  // enumerable is copied — onto an array and onto a plain object alike
  "Object.assign onto an array: getters see the earlier writes": `const g: any = JSON.parse("[]");
const s: any = JSON.parse("{}");
Object.defineProperty(s, "0", { get() { g.length = 0; return "x"; }, enumerable: true });
Object.defineProperty(s, "1", { get() { return g.length; }, enumerable: true });
console.log(Object.assign(g, s), g.length);`,
  "Object.assign: a getter deletes, changes or reveals a later key of its source": `const t: any = JSON.parse('{"0": 0, "1": "b", "2": "c"}');
Object.defineProperty(t, "0", { get() { delete t[1]; t[2] = "C"; return "a"; }, enumerable: true, configurable: true });
console.log(Object.assign(JSON.parse("[]"), t), Object.keys(t));
const p: any = JSON.parse('{"0": 0, "1": "b", "2": "c"}');
Object.defineProperty(p, "0", { get() { delete p[1]; return "a"; }, enumerable: true, configurable: true });
console.log(Object.assign({}, p), Object.assign(JSON.parse("{}"), p));
const u: any = JSON.parse("{}");
Object.defineProperty(u, "0", { get() { Object.defineProperty(u, "1", { enumerable: true }); return "a"; }, enumerable: true, configurable: true });
Object.defineProperty(u, "1", { value: "b", enumerable: false, configurable: true, writable: true });
console.log(Object.assign(JSON.parse("[]"), u));`,
  // the same walk where getters come only from literals (no object
  // model): each getter sees the members written before it
  "Object.assign: literal getters see the earlier writes": `const t: any = JSON.parse("{}");
const ls: any = { get a() { return 1; }, get b() { return t.a; }, c: 3 };
console.log(Object.assign(t, ls), Object.assign(JSON.parse("[]"), JSON.parse('{"1": "y", "0": "x"}')));`,
  // H2: map whose callback shrinks its array leaves holes past the cut
  "map shrink": `const a: any = JSON.parse("[1, 2, 3, 4]");
const r = a.map((x: any, i: number) => { if (i === 0) a.length = 2; return x; });
console.log(r, 3 in r, r.length, Object.keys(r));`,
  // H2: growth edges — a write at the end appends (no hole), a growing
  // length then a write inside it, delete past the end is a no-op
  "writer edges": `const a: any = JSON.parse("[1]");
a[1] = 2; a.length = 3; a[2] = 3; console.log(a, Object.keys(a));
console.log(delete a[10], a.length, delete a[0], a, a.length);
a.length = 0; a[2] = "c"; console.log(a, a.length, 0 in a);`,
};

/** Node rows written as JavaScript (`main.cjs`): shapes whose TypeScript
 * spelling the frontend refuses (see FENCES), reaching the same runtime. */
const JS_NODE_ROWS: Record<string, string> = {
  // H2 review: several sources onto an array, null and undefined skipped
  "Object.assign onto an array from several sources": `'use strict';
const m = JSON.parse("[5, 6]");
const n = JSON.parse("null");
const u = JSON.parse("[]")[0];
const ab = "ab";
console.log(Object.assign(m, n, u, JSON.parse('{"0": "z"}'), JSON.parse("[1]"), ab, JSON.parse('{"3": 4}')) === m, m, m.length);
const e = JSON.parse("[7]");
console.log(Object.assign(e, n, u), Object.assign(e, ...JSON.parse('[{"1": 8}, null, {"length": 3}]')));`,
};

describe("H1 and H2 Node rows (GH #214)", () => {
  for (const lane of LANES) {
    for (const [id, src] of Object.entries(NODE_ROWS)) {
      test(`${id} [${lane}]`, async () => {
        const { built, entry } = await buildRun(`row-${slug(id)}`, src, lane);
        if ("refused" in built) throw new Error(`${id} refused on ${lane}: ${built.refused}`);
        expect(built.got).toEqual(nodeRun(entry));
      }, 300_000);
    }
    for (const [id, src] of Object.entries(JS_NODE_ROWS)) {
      test(`${id} [${lane}]`, async () => {
        const { built, entry } = await buildRun(`row-${slug(id)}`, src, lane, "cjs");
        if ("refused" in built) throw new Error(`${id} refused on ${lane}: ${built.refused}`);
        expect(built.got).toEqual(nodeRun(entry));
      }, 300_000);
    }
  }
});

/* ---- H2's named stops: where the writers still refuse ---------------- */

const STOPS: Record<string, { src: string; stdout: string; text: string }> = {
  // S152: a write leaving holes past the dense limit (2^26 elements)
  "far write past the dense limit": {
    src: `const a: any = JSON.parse("[1]");\nconsole.log("before");\na[67108864] = 1;\nconsole.log(a.length);`,
    stdout: "before\n",
    text: "a write that grows a dynamic array past 67108864 elements while leaving holes (Node keeps a sparse array; this build allocates every hole — SEMANTICS.md S152) is not supported",
  },
  "length growth past the dense limit": {
    src: `const a: any = JSON.parse("[1]");\nconsole.log("before");\na.length = 67108865;\nconsole.log(a.length);`,
    stdout: "before\n",
    text: "a write that grows a dynamic array past 67108864 elements while leaving holes",
  },
  // S152 (H2 review): a push at exactly the limit stops by name rather
  // than doubling the storage past what either lane can allocate (the
  // first write fills the array to 2^26: the design note's measured run)
  "push past the dense limit": {
    src: `const a: any = JSON.parse("[1]");\na[67108863] = 2;\nconsole.log("before", a.length);\na.push(3);\nconsole.log(a.length);`,
    stdout: "before 67108864\n",
    text: "growing a dynamic array past 67108864 elements (this build's limit on an array's storage — SEMANTICS.md S152) is not supported",
  },
  // S016: an array has no property table, so a non-index key stops
  "Object.assign of a non-index key onto an array": {
    src: `const a: any = JSON.parse("[1]");\nconsole.log("before");\nObject.assign(a, { 2: 3, nope: 1 });\nconsole.log(a);`,
    stdout: "before\n",
    text: "Cannot create property 'nope' on array",
  },
  // S016's index band: 2^32 - 2 is an index to Node, not here — the
  // non-index fence, uncatchable
  "a write at 2^32 - 2 onto an array": {
    src: `const a: any = JSON.parse("[1]");\nconsole.log("before");\ntry { a[4294967294] = 1; } catch (e) { console.log("caught"); }\nconsole.log(a.length);`,
    stdout: "before\n",
    text: "Cannot create property '4294967294' on array (the checked-dynamic tree has no member slot for it — SEMANTICS.md S016)",
  },
  // S110 (f), S115: a view of typed storage has no holes to leave
  "delete through a view": {
    src: `const t: number[] = [1, 2, 3];\nconst v: any = t;\nconsole.log("before");\ndelete v[1];\nconsole.log(t);`,
    stdout: "before\n",
    text: "'delete' of an element of an array shared from typed code (the hole Node leaves; typed storage has none — SEMANTICS.md S115) is not supported yet",
  },
  // S119 (b), design decision 3: once a typed array had a hole, an
  // undefined element of a dynamic array may be that hole copied in
  "typed hole, then a dynamic undefined": {
    src: `const n: number[] = [];\nn[2] = 1;\nconsole.log(n.length);\nconst j: any = JSON.parse("[1]");\nj.push(undefined);\nconsole.log(Object.keys(j));`,
    stdout: "3\n",
    text: "observing a dynamic array element that holds undefined once the program has made a hole in a typed array",
  },
};

describe("H2 named stops (GH #214)", () => {
  for (const lane of LANES) {
    for (const [id, f] of Object.entries(STOPS)) {
      test(`${id} [${lane}]`, async () => {
        const { built } = await buildRun(`stop-${slug(id)}`, f.src, lane);
        if ("refused" in built) throw new Error(`${id} refused on ${lane}: ${built.refused}`);
        expect(built.got.stdout).toBe(f.stdout);
        expect(built.got.exitCode).toBe(1);
        expect(built.got.stderr).toContain(f.text);
      }, 300_000);
    }
  }
});
