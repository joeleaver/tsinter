/* GH #970: a union variable without an initializer started as null, and a
 * read before its first assignment (`let x!: T`, or a closure that runs
 * first) crashed ("dereferencing a null pointer"). It now starts as a
 * union's undefined (SEMANTICS.md S119; backend/wasm/unassigned-unions.ts).
 *
 * Every row equals Node (spawned at test time) on both lanes, except the
 * known differences at the end, which pin what tsinter does. */
import { execFile, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, test } from "vitest";
import { fillUnassignedUnions } from "../src/backend/wasm/unassigned-unions.js";
import { compile } from "../src/index.js";
import { deserializeModule } from "../src/ir/serialize.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

const run = promisify(execFile);
const scratch = mkdtempSync(join(tmpdir(), "tsinter-gh970-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Out {
  stdout: string;
  stderr: string;
  exitCode: number;
}

interface Row {
  id: string;
  src: string;
  /** More modules, by file name. */
  files?: Record<string, string>;
}

const TYPES = `interface A { a: number }
interface C { c: number }
`;

const ROWS: Row[] = [
  {
    id: "UU-01 a closure reads a module variable before its assignment",
    src: `${TYPES}let cur: A | C | null;
const has = (): boolean => !!cur && cur !== null;
console.log(has()); cur = { a: 1 }; console.log(has()); cur = null; console.log(has());`,
  },
  {
    id: "UU-02 the issue: a loop body's variables, captured",
    src: `for (let i = 0; i < 3; i++) {
  let u!: string | number;
  let a!: number[];
  if (i === 0) { u = 1; a = [1]; }
  const f = (): void => { console.log(u, a); };
  f();
}`,
  },
  {
    id: "UU-03 every kind of union, read directly: tests, typeof, printing, text, JSON, ??",
    src: `${TYPES}let a!: A | C; let b!: A | null; let c!: string | number; let d!: string | null; let e!: boolean | null;
let f!: bigint | null; let g!: number[] | string; let h!: A | string;
console.log(a === undefined, b === undefined, c === undefined, d === undefined, e === undefined, f === undefined, g === undefined, h === undefined);
console.log(b === null, d === null, e === null, f === null, b == null, d == null);
console.log(typeof a, typeof b, typeof c, typeof d, typeof e, typeof f, typeof g, typeof h);
console.log(a, b, c, d, e, f, g, h, [a, d], { c });
console.log(\`\${c} \${d} \${e}\`, "" + c, String(d), JSON.stringify({ a, d }), JSON.stringify(c));
console.log(!!a, !c, d ? 1 : 2, d ?? "none", c ?? 7);`,
  },
  {
    id: "UU-04 a function's variable: direct, captured, var, assigned on one path, ??=",
    src: `type T = string | number;
function direct(): void { let x!: T; console.log(x); x = 1; console.log(x); }
function captured(): void { let x: T; const r = (): void => console.log(typeof x, x); r(); x = "s"; r(); }
function hoisted(): void { var x!: T; console.log(x); x = 2; const r = (): T => x; console.log(r()); }
function path(go: boolean): T { let x!: T; if (go) x = 3; return x; }
function fill(): T { let x!: T; x ??= "n"; return x; }
direct(); captured(); hoisted(); console.log(path(false), path(true), path(false), fill());`,
  },
  {
    id: "UU-05 a module var read above its line, and a namespace's variable",
    src: `const r = (): string => typeof v + String(v === null);
console.log(r());
var v: string | null;
console.log(r()); v = null; console.log(r());
namespace M { export let x: string | number; export const set = (): void => { x = 4; }; }
const q = (): void => console.log(M.x);
q(); M.set(); q();`,
  },
  {
    id: "UU-06 through an import, and a var of an import cycle",
    src: `import { read, set, x } from "./b.ts";
export var v: string | null;
export function show(): void { console.log("v", v); }
read(); console.log(x); set(); read(); console.log(x);
show(); v = "w"; show();`,
    files: {
      "b.ts": `import { show } from "./main.ts";
export let x: string | number;
export const read = (): void => { console.log(typeof x, x); };
export const set = (): void => { x = "b"; };
show();
`,
    },
  },
  {
    id: "UU-07 generators and async functions, across a suspension",
    src: `type T = { a: number } | null;
function* g(): Generator<number, void, unknown> {
  let x!: T; let y: T; const r = (): void => console.log("g", y);
  yield 1; console.log(x); r(); x = { a: 1 }; y = { a: 2 }; yield 2; console.log(x); r();
}
async function f(): Promise<void> {
  let x!: T; let y: T; const r = (): void => console.log("f", y);
  await 0; console.log(x); r(); x = { a: 1 }; y = null; await 0; console.log(x); r();
  for (let i = 0; i < 2; i++) { let z: T; const s = (): void => console.log("z", z); await 0; s(); z = { a: i }; await 0; s(); }
}
for (const n of g()) console.log(n);
void f();`,
  },
  {
    id: "UU-08 closures of each pass keep that pass's variable; a var is shared",
    src: `type T = string | number;
const lets: (() => T)[] = []; const vars: (() => T)[] = [];
for (let i = 0; i < 4; i++) {
  let x: T; var w: T;
  const r = (): T => x; const s = (): T => w;
  console.log(r(), s());
  if (i % 2 === 0) { x = i; w = "w" + i; }
  lets.push(r); vars.push(s);
}
console.log(lets.map((f) => f()), vars.map((f) => f()));`,
  },
  {
    id: "UU-09 the dead zone still throws, and ends at the declaration",
    src: `type T = string | null;
const read = (): string => { try { return String(x); } catch (e) { return (e as Error).name + ": " + (e as Error).message; } };
console.log(read());
let x: T;
console.log(read()); x = "v"; console.log(read());`,
  },
  {
    id: "UU-10 a member of it, and `#x in` it, throw Node's TypeError",
    src: `type U = { k: 1; a: number } | { k: 2; a: number };
class P { #x = 1; static has(v: P | Q): boolean { return #x in v; } static mixed(v: P | Q | null): boolean { return v !== null && #x in v; } } class Q { q = 1; }
let x: U; let p: P | Q; let m: P | Q | null;
const text = (f: () => unknown): void => { try { console.log(f()); } catch (e) { console.log((e as Error).name, (e as Error).message); } };
const all = (): void => { text(() => x.a); text(() => P.has(p)); text(() => P.mixed(m)); };
all(); x = { k: 1, a: 5 }; p = new P(); m = new Q(); all(); p = new Q(); m = new P(); all(); m = null; all();`,
  },
  {
    id: "UU-13 a list beside a number, narrowed past it: Node's TypeErrors, text included",
    src: `function go(k: number, use: number): string {
  let u!: number[] | number; const out: number[] = [];
  switch (k) { case 1: u = [1, 2]; break; case 2: u = 3; }
  const f = (): string => {
    if (typeof u === "number") return "n";
    if (use === 0) return "list " + u.length;
    if (use === 1) { for (const w of u) out.push(w); return out.join(); }
    if (use === 2) return u.map((x) => x + 1).join();
    out.push(...u); return out.join();
  };
  return f();
}
for (let use = 0; use < 4; use++) for (const k of [1, 2, 3]) { try { console.log(go(k, use)); } catch (e) { console.log(String(e), e instanceof TypeError); } }`,
  },
  {
    id: "UU-11 ways to leave a variable unassigned: break, continue, try, switch, a loop that may not run",
    src: `type T = string | number;
const out: T[] = [];
function brk(n: number): T { let x!: T; for (const k of [1, 2]) { if (k === n) break; x = k; } return x; }
function blk(go: boolean): T { let x!: T; here: { if (go) break here; x = 1; } return x; }
function cont(go: boolean): T { let x!: T; let i = 0; do { if (go) continue; x = i; } while (++i < 1); return x; }
function thrown(go: boolean): T { let x!: T; try { if (go) throw new Error("e"); x = 1; } catch { out.push("c"); } return x; }
function sw(k: number): T { let x!: T; switch (k) { case 0: x = 0; case 1: break; case 2: x = 2; break; default: x = "d"; } return x; }
function lazy(go: boolean): T { let x!: T; void (go && (x = 1)); return x; }
function tern(go: boolean): T { let x!: T; const y = go ? (x = 1) : 0; out.push(y); return x; }
for (const n of [1, 2]) console.log(brk(n), sw(n));
for (const go of [true, false]) console.log(blk(go), cont(go), thrown(go), lazy(go), tern(go));
console.log(sw(0), sw(9), out);`,
  },
];

/** Assigned before every read. */
const ASSIGNED: [string, string][] = [
  ["if and else", "let x: T; if (n > 0) x = n; else x = null; return x;"],
  ["a switch with a default", "let x: T; switch (n) { case 0: x = n; break; case 1: case 2: x = 2; break; default: x = null; } return x;"],
  ["a loop's test", "let x: T; let s = 0; while ((x = s < n ? s : null) !== null) s += x + 1; return s;"],
  ["an endless loop", "let x: T; for (;;) { x = n; break; } return x;"],
  ["try and catch", "let x: T; try { x = n; } catch { x = null; } return x;"],
  ["captured once assigned", "let x: T; x = n; const r = (): T => x; x = null; return r();"],
];

function write(name: string, src: string, files: Record<string, string> = {}): string {
  const dir = join(scratch, name);
  mkdirSync(dir, { recursive: true });
  const all = { "main.ts": src + "\n", "package.json": '{"type":"module"}', ...files };
  for (const [file, text] of Object.entries(all)) writeFileSync(join(dir, file), text);
  if (Object.keys(files).length > 0) {
    writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, allowImportingTsExtensions: true, noEmit: true, module: "nodenext", target: "esnext" } }));
  }
  return join(dir, "main.ts");
}

function nodeRun(file: string): Out {
  const r = spawnSync(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", file], { encoding: "utf8", input: "" });
  return { stdout: r.stdout, stderr: r.stderr, exitCode: r.status ?? -1 };
}

async function nativeRun(path: string): Promise<Out> {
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

type Lane = "wasm" | "wasm-native";

async function compiledRun(entry: string, backend: Lane): Promise<Out> {
  const dir = join(entry, "..");
  const res = await compile(entry, { outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"), outDir: dir, backend });
  if (!res.ok) throw new Error(`refused on ${backend}: ${JSON.stringify(res.diagnostics)}`);
  if (backend === "wasm-native") return nativeRun(res.binaryPath!);
  return runWasm(res.binaryPath!).then(
    (r) => ({ stdout: String(r.stdout), stderr: String(r.stderr), exitCode: r.exitCode }),
    // A trap is the tier's exit-1 channel: compare what it printed.
    () => runWasmToTrap(res.binaryPath!).then((r) => ({ stdout: String(r.stdout), stderr: String(r.stderr), exitCode: 1 })),
  );
}

describe.for(["wasm", "wasm-native"] as const)("GH #970: a union read before its first assignment (%s vs Node)", (lane) => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    const entry = write(`${row.id.split(" ")[0]}-${lane}`, row.src, row.files);
    const node = nodeRun(entry);
    expect(node.exitCode, JSON.stringify(node)).toBe(0);
    expect(await compiledRun(entry, lane), row.id).toEqual(node);
  }, 600_000);

  /* SEMANTICS.md S167: a loop body's variable no closure captures is not
   * emptied again. Its first pass reads undefined, as in Node; the third
   * line is the known difference (Node: undefined). */
  test("UU-12 (S167) a loop body's uncaptured union: undefined first, then the last pass's value", async () => {
    const entry = write(`UU-12-${lane}`, `for (let i = 0; i < 3; i++) { let x!: string | null; if (i === 1) x = "a"; console.log(x); }`);
    expect(nodeRun(entry).stdout).toBe("undefined\na\nundefined\n");
    expect(await compiledRun(entry, lane)).toMatchObject({ stdout: "undefined\na\na\n", exitCode: 0 });
  }, 600_000);
});

describe("GH #970: only a union that may be read first is given undefined", () => {
  const given = async (name: string, body: string): Promise<boolean> => {
    const entry = write(name.replaceAll(" ", "-"), `type T = number | null;\nfunction f(n: number): T { ${body} }\nconsole.log(f(0), f(1), f(5));`);
    const dir = join(entry, "..");
    const res = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm", emitIr: true });
    if (!res.ok || res.irPath === undefined) throw new Error(`${name}: no IR`);
    const ir = deserializeModule(readFileSync(res.irPath, "utf8"));
    return fillUnassignedUnions(ir, () => true) !== ir;
  };
  test.for(ASSIGNED)("%s: nothing", async ([name, body]) => {
    expect(await given(name, body)).toBe(false);
  });
  test("one path without an assignment: given", async () => {
    expect(await given("one path", "let x!: T; if (n > 0) x = n; return x;")).toBe(true);
  });
});
