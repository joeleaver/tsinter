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
  {
    id: "UU-14 a loop that runs zero times, and a do...while left by a break",
    src: `type T = string | number;
function wh(n: number): T { let x!: T; let i = 0; while (i < n) { x = i; i++; } return x; }
function fo(n: number): T { let x!: T; for (let i = 0; i < n; i++) x = i; return x; }
function of(xs: number[]): T { let x!: T; for (const k of xs) x = k; return x; }
function dw(n: number): T { let x!: T; do { if (n === 0) break; x = n; } while (--n > 5); return x; }
function lab(n: number): T { let x!: T; out: do { do { if (n === 0) break out; x = n; } while (--n > 5); } while (n > 9); return x; }
for (const n of [0, 2]) console.log(wh(n), fo(n), of([1, 2].slice(0, n)), dw(n), lab(n));`,
  },
  {
    id: "UU-15 a condition that assigns on one side only",
    src: `type T = string | null;
const y = (n: number): boolean => n > 0;
function and(n: number): string { let x!: T; if (y(n) && (x = "a") !== null) return String(x); return String(x); }
function or(n: number): string { let x!: T; if (y(n) || (x = "b") === null) return String(x); return String(x); }
function not(n: number): string { let x!: T; if (!(y(n) && (x = "c") !== null)) return String(x); return String(x); }
function loop(n: number): string { let x!: T; while (y(n) && (x = "d" + n) !== null) n--; return String(x); }
function value(n: number): string { let x!: T; const r = y(n) && (x = "e") !== null; return String(r) + String(x); }
for (const f of [and, or, not, loop, value]) console.log(f(0), f(1), f(2));`,
  },
  {
    id: "UU-16 a namespace's union keeps what was written before its line",
    src: `interface Plugin { name: string }
namespace App { export const install = (p: Plugin | null): void => { App.active = p; }; }
App.install({ name: "core" });
namespace App { export let active: Plugin | null; export const label = (): string => App.active ? App.active.name : "none"; }
console.log(App.label());
class P { p = 1; } class Q { q = 1; }
namespace M {
  export const show = (): void => { console.log(x, c, f === null ? "null" : typeof f, s, d); };
  show();
  const early = (): void => { x = "x"; c = new Q(); f = (): string => "f!"; s = "s"; d = "d"; };
  early(); show();
  export let x: string | number;
  export let c: P | Q; export let f: (() => string) | null; export let s: string; export let d: string | null, e: string | null = "e";
  show();
}
console.log(M.x, M.f !== null && M.f(), M.d, M.e);
namespace A { export namespace B { const go = (): void => { v = "in"; }; go(); export let v: string | number; } }
console.log(A.B.v);`,
  },
  {
    id: "UU-17 a var written before its line, declared twice, in a loop, in a switch",
    src: `type T = string | number;
early();
var v!: T; console.log(v); var v!: T; console.log(v);
for (let i = 0; i < 3; i++) { var a!: T; console.log(a); a = i; }
for (const k of [1, 0, 1]) { switch (k) { case 0: var s!: T; console.log(0, s); break; case 1: console.log(1, s); s = "s"; } }
function early(): void { v = 1; }
function f(): void {
  var v!: T; console.log(v); v = 1; var v!: T; console.log(v);
  for (let i = 0; i < 3; i++) { var c!: T; const r = (): T => c; console.log(r()); c = i; }
}
f();`,
  },
  {
    id: "UU-18 an array callback in an async function: every method, before and after an await",
    src: `type T = string | number;
async function f(): Promise<void> {
  for (let p = 0; p < 2; p++) {
    [1, 2, 3].forEach((n) => { let x!: T; if (n === 1) x = n; console.log(x); });
    console.log([1, 2].map((n) => { let x!: T; if (n > 9) x = n; return typeof x; }).join());
    console.log([1, 2].filter((n) => { let x!: T; if (n > 1) x = n; return x === undefined; }).join());
    console.log([1, 2].reduce((a, n) => { let x!: T; if (n > 1) x = n; return a + typeof x; }, ""));
    console.log([1, 2].some((n) => { let x!: T; if (n > 1) x = n; return typeof x === "number"; }), [2, 1].every((n) => { let x!: T; if (n > 1) x = n; return x !== undefined; }));
    console.log([1, 2].find((n) => { let x!: T; if (n > 1) x = n; return x !== undefined; }), [1, 2].findIndex((n) => { let x!: T; if (n > 1) x = n; return x !== undefined; }));
    console.log([2, 1].sort((a, b) => { let x!: T; if (a > 9) x = a; return x === undefined ? a - b : 0; }).join());
    await 0;
  }
}
void f();`,
  },
  {
    id: "UU-19 an array callback in a generator, in callbacks, captured, and in try, catch and finally",
    src: `type T = string | null;
function* g(): Generator<number, void, unknown> {
  let o!: T;
  yield 1;
  [1, 2].forEach((a) => { let w!: T; if (a > 1) w = "w"; [3].forEach((b) => { let x!: T; if (b > 9) x = "x"; [4].forEach(() => { let y!: T; console.log(w, x, y); }); }); w = null; });
  [1, 2].forEach((n) => { let x!: T; const r = (): T => x; console.log(r()); x = "r" + n; console.log(r()); });
  try { yield 2; [1, 2].forEach((n) => { let x!: T; console.log(x, o); if (n === 2) throw new Error("e" + String(x)); x = "a"; o = x; }); }
  catch (e) { console.log((e as Error).message, o); [1].forEach(() => { let y!: T; console.log(y); }); }
  finally { [1, 2].forEach((n) => { let z!: T; console.log("finally", z); z = "z" + n; }); yield 3; }
}
for (const n of g()) console.log(n);`,
  },
  {
    id: "UU-20 an array callback beside a top-level await, and in an async method",
    src: `type T = string | null;
class A { k = 1; async m(): Promise<void> { await 0; [1, 2].forEach((n) => { let x!: T; console.log(this.k, x); x = "a" + n; }); } }
await 0;
[1, 2].forEach((n) => { let x!: T; if (n === 1) x = "a"; console.log(x); });
await new A().m();
export {};`,
  },
  {
    id: "UU-21 a namespace's variable written before the namespace ran, the error swallowed: nothing is stored",
    src: `function verbose(): boolean { try { return Settings.verbose; } catch { return false; } }
function log(s: string): void { console.log(verbose() === false ? s : "[v] " + s); }
log("start");
const bump = (): void => { try { Stats.hits = (Stats.hits ?? 0) + 1; } catch { /* not ready */ } };
bump(); bump();
const set = (): void => { try { M.n = "u"; } catch { /* not ready */ } try { M.b = true; } catch { /* not ready */ } };
set();
namespace Settings { export let verbose: boolean; }
namespace Stats { export let hits: number; }
namespace M { export let n: string | undefined; export let b: boolean; export const show = (): void => console.log(n, b); }
Settings.verbose = true; log("end"); bump(); console.log(Stats.hits); M.show();
namespace A { export const w = (): void => { try { A.B.n = 3; } catch { /* not ready */ } }; w(); export namespace B { export let n: number; } }
console.log(A.B.n);`,
  },
  {
    id: "UU-22 a namespace's variable read before the namespace ran, the error swallowed",
    src: `let sum = 0; const add = (): void => { try { sum += M.n; } catch { /* not ready */ } };
const see = (): void => {
  let hit = "none";
  try { if (M.n === 5) hit = "n"; } catch { /* not ready */ }
  try { if (M.x === 4 || M.x) hit = "x"; } catch { /* not ready */ }
  try { if (M.o === "o") hit = "o"; } catch { /* not ready */ }
  try { if (M.A.c) hit = "c"; } catch { /* not ready */ }
  console.log(hit);
};
add(); see();
namespace M { export let n: number; export let x: string | number; export let o: string | undefined; export namespace A { export let c: { a: number } | null; } }
see(); M.n = 2; add(); console.log(sum); M.x = 4; see(); M.A.c = { a: 1 }; see();`,
  },
  {
    id: "UU-23 a namespace beside a function, a class, an enum; dotted; between and after its blocks",
    src: `type T = string | number;
function F(): void { F.x = 1; }
F(); namespace F { export let x: T; export let y: T; } console.log(F.x, F.y);
class C { static up(): void { C.x = 2; } }
C.up(); namespace C { export let x: T; export let y: T; } console.log(C.x, C.y);
enum E { P, Q }
const e = (): void => { E.x = 3; }; e(); namespace E { export let x: T; export let y: T; } console.log(E.x, E.y);
namespace D { export const id = 1; }
const d = (): void => { D.x = 4; }; d();
namespace D { export let x: T; export let y: T; } console.log(D.x, D.y);
const l = (): void => { D.y = 5; }; l(); namespace D { export const last = 1; } console.log(D.x, D.y);
namespace G.H { const g = (): void => { x = 6; }; g(); export let x: T; export let y: T; } console.log(G.H.x, G.H.y);`,
  },
  {
    id: "UU-24 a namespace's variables that are not exported",
    src: `type T = string | number;
namespace M {
  const early = (): void => { try { n = 5; } catch { /* dead zone */ } try { b = true; } catch { /* dead zone */ } try { u = "u"; } catch { /* dead zone */ } };
  const see = (): void => { let hit = 0; try { if (x === 4 || x) hit = 1; } catch { /* dead zone */ } try { if (o) hit = 2; } catch { /* dead zone */ } console.log(hit); };
  early(); see();
  let n: number; let b: boolean; let u: string | undefined; let x: T; let o: string | undefined; var v: T;
  export const show = (): void => console.log(n, b, u, x, o, v);
  export const set = (): void => { n = 1; b = false; u = "w"; x = "x"; o = "o"; v = 2; };
}
M.show(); M.set(); M.show();`,
  },
  {
    id: "UU-25 the walk goes left to right, and what may be skipped assigns nothing",
    src: `type T = string | null;
class O { m(v: T): T { return v; } }
const two = (a: T, b: T): string => typeof a + typeof b; const s = (v: T): string => String(v);
function pair(a: string, b: T): string { return a + "," + String(b) + ","; }
function args(): string { let x!: T; return two(x, (x = "a")) + two(x, x); }
function called(): string { let x!: T; return pair(s(x), (x = "a")) + s(x); }
function compare(): string { let x!: T; const r = s(x) !== s((x = "a")); return String(r) + s(x); }
function nullish(l: number | null): string { let x!: T; const r = l ?? ((x = "a") === null ? 1 : 2); return String(r) + s(x); }
function optional(o: O | null): string { let x!: T; const r = o?.m((x = "a")); return String(r) + s(x); }
console.log(args(), called(), compare(), nullish(0), nullish(null), optional(null), optional(new O()));`,
  },
];

/** Assigned before every read. */
const ASSIGNED: [string, string][] = [
  ["if and else", "let x: T; if (n > 0) x = n; else x = null; return x;"],
  ["a switch with a default", "let x: T; switch (n) { case 0: x = n; break; case 1: case 2: x = 2; break; default: x = null; } return x;"],
  ["a loop's test", "let x: T; let s = 0; while ((x = s < n ? s : null) !== null) s += x + 1; return s;"],
  ["an endless loop", "let x: T; for (;;) { x = n; break; } return x;"],
  ["try and catch", "let x: T; try { x = n; } catch { x = null; } return x;"],
  ["the right side of &&", "let x: T; if (n > 0 && (x = n > 1 ? null : n) !== null) return x; return 0;"],
  ["a loop's test behind &&", "let x: T; let s = 0; while (s < 9 && (x = s < n ? s : null) !== null) s += x + 1; return s;"],
  ["a negated ||", "let x: T; if (!(n < 0 || (x = n) === null)) return x; return 0;"],
  ["a field", "let x: T; const o = { p: (x = n) === 1, q: typeof x }; console.log(o.p, o.q); return x;"],
  ["an element", "let x: T; const l = [(x = n) === 1, x === 1]; console.log(l); return x;"],
  ["an argument", "let x: T; if (n > 99) { const r = f((x = n) === 1 ? 0 : 1); return r === x ? 0 : x; } return 0;"],
  ["a text", "let x: T; const s = `${(x = n) === 1}${typeof x}`; console.log(s); return x;"],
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

  /* SEMANTICS.md S119, a known difference, as before #970: a namespace's
   * line empties a number, a boolean and a `T | undefined` (Node keeps the
   * 4, true and "u" written inside the namespace), and a union or a string
   * keeps what was written before the namespace ran (Node throws there and
   * stores nothing: undefined). */
  test("UU-26 (S119) a namespace's variable written before its line, by type", async () => {
    const entry = write(`UU-26-${lane}`, `const out = (): void => { try { M.x = 1; } catch { /* not ready */ } try { M.s = "s"; } catch { /* not ready */ } };
out();
namespace M {
  const early = (): void => { n = 4; b = true; u = "u"; }; early();
  export let n: number; export let b: boolean; export let u: string | undefined; export let x: string | number; export let s: string;
}
console.log(M.n, M.b, M.u, M.x, M.s);`);
    expect(nodeRun(entry).stdout).toBe("4 true u undefined undefined\n");
    expect(await compiledRun(entry, lane)).toMatchObject({ stdout: "undefined undefined undefined 1 s\n", exitCode: 0 });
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
    if (!res.ok || res.irPath === undefined) throw new Error(`${name}: no IR, ${res.ok ? "" : JSON.stringify(res.diagnostics)}`);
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
