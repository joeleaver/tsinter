/* A rest-parameter arrow that is only ever called: paperclip's
 * `const one = (...scopes: string[]) => [scopes.map(auth)]`
 * (packages/shared/src/google-workspace-connectors.ts) lowers like a
 * function declaration, with each call packing its surplus arguments into
 * the rest array (lowering/calls/generic-fn-bindings.ts bindingRestFnNodeOf). Taken as a
 * VALUE (GH #725) it keeps its typed rest: a call through the value packs
 * the same way, and the `.length` read and an export work as in Node.
 *
 * Every row equals Node (spawned at test time), on the wasm lane and, in
 * the second describe, on the wasm-native lane, or is refused by name
 * where noted. */
import { execFile, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

const run = promisify(execFile);
const scratch = mkdtempSync(join(tmpdir(), "tsinter-rest-arrow-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Out {
  stdout: string;
  stderr: string;
  exitCode: number;
}

interface Row {
  id: string;
  /** The entry's source (written as main.ts). */
  src: string;
  /** Node's exit status for the row (default 0); the tier's must match. */
  exit?: number;
  /** The build refuses, and some diagnostic's message contains this. */
  refusedMsg?: string;
  /** Ends with an uncaught error: Node and this tier exit with `exit`,
   * stdout matches exactly, and the tier's stderr contains `contains`
   * (Node's stack trace names its own file paths). */
  uncaught?: { exit: number; contains: string };
}

const OMITTED_REFUSAL = "slot whose parameter 2 may be omitted";

const ROWS: Row[] = [
  {
    id: "RA-01 paperclip's shape: a called-only rest arrow over a module function, called from map callbacks inside an object literal, with one, two and three arguments",
    src: `const auth = (scope: string) => \`https://www.googleapis.com/auth/\${scope}\`;
const one = (...scopes: string[]) => [scopes.map(auth)];
const gmail: [string, string[][]][] = [
  ...["get_message", "get_thread"].map((name): [string, string[][]] => [name, one("gmail.readonly")]),
  ["create_draft", one("gmail.compose")],
];
const toolScopes: Record<string, Record<string, string[][]>> = {
  docs: { read_doc: one("documents.readonly", "documents"), update_doc: one("documents") },
  calendar: { suggest_time: one("calendar.events.freebusy", "calendar.events", "calendar.readonly") },
};
for (const [tool, groups] of gmail) console.log("gmail", tool, JSON.stringify(groups));
for (const [service, tools] of Object.entries(toolScopes)) {
  for (const [tool, groups] of Object.entries(tools)) console.log(service, tool, JSON.stringify(groups));
}
console.log(JSON.stringify(one()));`,
  },
  {
    id: "RA-02 zero surplus arguments, leading fixed parameters, a block body, recursion through the binding, a spread into the rest, and arguments evaluated left to right",
    src: `const tag = (label: string, ...parts: number[]): string => {
  if (parts.length === 0) return label + ":empty";
  return label + ":" + parts.join("+") + "=" + parts.reduce((a, b) => a + b, 0);
};
const sum = (acc: number, ...xs: number[]): number => (xs.length === 0 ? acc : sum(acc + xs[0]!, ...xs.slice(1)));
let n = 0;
const next = (): number => ++n;
console.log(tag("none"));
console.log(tag("three", next(), next(), next()));
console.log(sum(0, 1, 2, 3, 4), sum(5));
const more = [10, 20];
console.log(tag("spread", 1, ...more, 2));
console.log(n);`,
  },
  {
    id: "RA-03 a rest arrow taken as a value and called through it (GH #725)",
    src: `const count = (...xs: string[]) => xs.length;
const alias = count;
console.log(alias("a", "b"));`,
  },
  {
    id: "RA-04 a rest arrow whose length is read through a Function value (the length counts the leading parameter only, GH #725)",
    src: `const count = (first: string, ...xs: string[]) => xs.length;
const asFn: Function = count;
console.log(count("a"), count("a", "b", "c"), asFn.length);`,
  },
  {
    id: "RA-05 an exported rest arrow (another module can take it as a value, GH #725)",
    src: `export const count = (...xs: string[]) => xs.length;
console.log(count("a", "b"));`,
  },
  {
    id: "RA-06 an early call of a rest arrow throws Node's TDZ ReferenceError: from a function declaration, a const-arrow caller, a class method and an escaping callback, then runs once the binding is initialized",
    src: `function early() { return one(1, 2); }
const viaArrow = () => one(3);
class Box { get() { return one(4, 5, 6); } }
const callbacks: (() => number[])[] = [() => one()];
const attempt = (label: string, f: () => number[]) => {
  try { console.log(label, f()); } catch (e) { console.log(label, "threw", (e as Error).name, (e as Error).message); }
};
attempt("decl", early);
attempt("arrow", viaArrow);
attempt("method", () => new Box().get());
attempt("callback", callbacks[0]!);
const one = (...xs: number[]) => xs;
attempt("decl", early);
attempt("arrow", viaArrow);
attempt("method", () => new Box().get());
attempt("callback", callbacks[0]!);`,
  },
  {
    id: "RA-07 an uncaught early call of a rest arrow in an ES module ends the run as Node does (exit 1)",
    src: `export {};
function early() { return one("a"); }
console.log("before");
console.log(early());
const one = (...xs: string[]) => xs.length;
console.log("never");`,
    uncaught: { exit: 1, contains: "ReferenceError" },
  },
  {
    id: "RA-08 an early call of a generic arrow binding throws Node's TDZ ReferenceError (GH #241), then runs once initialized",
    src: `function early() { return id(7); }
try { console.log(early()); } catch (e) { console.log("threw", (e as Error).name, (e as Error).message); }
const id = <T,>(x: T): T => x;
console.log(early(), id("s"));`,
  },
  {
    id: "RA-09 a rest arrow returned, stored and called from dynamic code with zero, one and many arguments (GH #725)",
    src: `const mk = (k: number) => (...xs: number[]): number => xs.reduce((s, x) => s + x, k);
const G = globalThis as any;
G.sum = mk(1);
const held: any = mk(10);
const pair = [2, 3];
const typed = mk(100);
console.log(mk(1)(2, 3), G.sum(), G.sum(4), G.sum(4, 5, 6), typed(4, ...pair), held(1, 2), held.length);`,
  },
  {
    id: "RA-10 a fixed-arity function into a rest-typed slot refuses by name (the slot's callers pass any number of arguments)",
    src: `const pairSum = (a: number, b: number): number => a + b;
const asRest: (...xs: number[]) => number = pairSum;
console.log(asRest(1, 2));`,
    refusedMsg: "'(number, number) => number' values where '(...number[]) => number' is expected",
  },
  {
    id: "RA-11 a rest parameter whose elements do not compile refuses by name",
    src: `const countMaps = (...ms: Map<string, number>[]): number => ms.length;
const stored = countMaps;
console.log(stored(new Map()));`,
    refusedMsg: "has type 'Map<string, number>[]', which has no compiled calling convention",
  },
  {
    id: "RA-12 a typed-rest callback cast past what a builtin passes refuses by name",
    src: `const tag = (...xs: string[]): string => xs.join("|");
console.log([1, 2].map(tag as unknown as (v: number) => string).join(","));`,
    refusedMsg: "callbacks with a typed rest parameter whose elements cannot take every argument the builtin passes",
  },
  {
    id: "RA-13 a rest of typed composite elements called from the global object refuses by name (each call would copy the caller's objects, S115)",
    src: `const pts = (...ps: number[][]): number => ps.length;
(globalThis as any).pts = pts;
console.log((globalThis as any).pts([1], [2]));`,
    refusedMsg: "with a rest parameter 'ps' of typed 'number[]' elements",
  },
  {
    id: "RA-14 a rest of typed composite elements boxed into an any, whose elements the program writes, refuses by name (S125)",
    src: `const pts = (...ps: number[][]): number => { ps[0]!.push(1); return ps.length; };
const box: any = pts;
const a = [1];
console.log(box(a), a.length);`,
    refusedMsg: "its rest parameter 'ps' with elements typed 'number[]'",
  },  // GH #725 review: a func-typed slot passes `undefined` for an omitted
  // optional argument, which a rest array cannot tell from an explicit
  // `undefined` (Node's rest length differs), so a typed rest refuses any
  // slot whose packed parameter may be omitted.
  {
    id: "RA-15 a typed rest in a slot with one optional parameter refuses by name: a binding and an argument (Node packs only the arguments passed)",
    src: `type Cb = (msg: string, extra?: string) => void;
const log = (...parts: (string | undefined)[]): void => console.log(parts.length, parts.join("/"));
const cb: Cb = log;
cb("hi");
function useCb(f: Cb) { f("from-useCb"); }
useCb(log);`,
    refusedMsg: OMITTED_REFUSAL,
  },
  {
    id: "RA-16 a typed rest in a slot with two optional parameters refuses by name",
    src: `type Cb2 = (a: string, b?: string, c?: string) => void;
const log = (...parts: (string | undefined)[]): void => console.log(parts.length);
const two: Cb2 = log;
two("x");`,
    refusedMsg: OMITTED_REFUSAL,
  },
  {
    id: "RA-17 a typed rest in a slot typed from a function with a default parameter refuses by name",
    src: `function withDef(a: string, b: number = 1): void { console.log(a, b); }
withDef("w");
const count = (...xs: (string | number | undefined)[]): void => console.log(xs.length);
const d: typeof withDef = count;
d("q");`,
    refusedMsg: OMITTED_REFUSAL,
  },
  {
    id: "RA-18 a leading parameter and a rest of a union with undefined, in a slot whose second parameter is optional, refuses by name",
    src: `type HOpt = (a: string, b?: number) => string;
function uRest(a: string, ...xs: (number | undefined)[]): string { return a + xs.length; }
const ho: HOpt = uRest;
console.log(ho("o"), ho("o", undefined));`,
    refusedMsg: OMITTED_REFUSAL,
  },
  {
    id: "RA-19 a typed rest stored in a record field, a class field and a Map whose slot has an optional parameter refuses by name",
    src: `type Cb = (msg: string, extra?: string) => void;
const log = (...parts: (string | undefined)[]): void => console.log(parts.length);
const rec: { f: Cb } = { f: log };
rec.f("r");
class H { f: Cb; constructor(f: Cb) { this.f = f; } }
new H(log).f("c");
const m = new Map<string, Cb>();
m.set("k", log);
m.get("k")!("m");`,
    refusedMsg: OMITTED_REFUSAL,
  },
  {
    id: "RA-20 omitted versus explicit undefined through the value itself and from dynamic code; slots whose packed parameters are all required; builtin callbacks (forEach, map, filter, some, every, sort, find) over elements that may be undefined; a record field, a class field and a Record entry",
    src: `const log = (...parts: (string | undefined)[]): string => parts.length + ":" + parts.join("/");
console.log(log("hi"), log("hi", undefined), log());
const lv = log;
console.log(lv("hi"), lv("hi", undefined), lv(undefined, undefined, "z"));
const sh = (...xs: (number | string)[]): string => xs.length + ":" + xs.join("/");
const sa: any = sh;
console.log(sa(1), sa(1, undefined), sa());
type Two = (a: string, b: string) => string;
const t2: Two = log;
console.log(t2("p", "q"));
function uRest(a: string, ...xs: (number | undefined)[]): string { return a + xs.length + "[" + xs.join(",") + "]"; }
type H2 = (a: string, b: number, c: number) => string;
const h2: H2 = uRest;
console.log(h2("o", 1, 2));
const words: (string | undefined)[] = ["a", undefined, "c"];
const seen: string[] = [];
words.forEach((...xs: (string | undefined | number | (string | undefined)[])[]) => { seen.push(String(xs.length) + (xs[0] === undefined ? "u" : "s")); });
console.log(seen.join(","));
console.log(words.map((...xs: unknown[]) => xs.length).join());
console.log([1, 2, 3].map((...xs: (number | number[])[]) => xs.length + "@" + String(xs[1])).join());
console.log([1, 2, 3].filter((...xs: (number | number[])[]) => xs.length === 3 && xs[1] !== 1).join());
console.log([1, 2, 3].some((...xs: (number | number[])[]) => xs.length !== 3), [1, 2].every((...xs: (number | number[])[]) => xs.length === 3));
console.log([3, 1, 2].sort((...xs: number[]) => xs.length === 2 ? xs[0]! - xs[1]! : 99).join());
console.log([1, 2, 3].find((...xs: (number | number[])[]) => xs.length === 3 && xs[0] === 2));
const r: { f: Two } = { f: log };
console.log(r.f("r1", "r2"));
class Holder { cb: H2; constructor(cb: H2) { this.cb = cb; } run(): string { return this.cb("k", 7, 8); } }
console.log(new Holder(uRest).run());
const recs: Record<string, Two> = { a: log };
console.log(recs["a"]!("x", "y"));`,
  },
];

function write(row: Row, backend: string): string {
  const dir = join(scratch, `${row.id.split(" ")[0]}-${backend}`);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, "main.ts");
  writeFileSync(entry, row.src + "\n");
  return entry;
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

async function check(row: Row, backend: "wasm" | "wasm-native"): Promise<void> {
  const entry = write(row, backend);
  const dir = join(entry, "..");
  const res = await compile(entry, { outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"), outDir: dir, backend });
  if (row.refusedMsg !== undefined) {
    expect(res.ok, row.id).toBe(false);
    expect(res.diagnostics.some((d) => d.message.includes(row.refusedMsg!)), JSON.stringify(res.diagnostics)).toBe(true);
    return;
  }
  if (!res.ok) throw new Error(`${row.id} refused on ${backend}: ${JSON.stringify(res.diagnostics)}`);
  const node = nodeRun(entry);
  const got: Out = backend === "wasm"
    ? await runWasm(res.binaryPath!).then(
        (r) => ({ stdout: String(r.stdout), stderr: String(r.stderr), exitCode: r.exitCode }),
        // A trap is the tier's exit-1 channel: compare what it printed.
        () => runWasmToTrap(res.binaryPath!).then((r) => ({ stdout: String(r.stdout), stderr: String(r.stderr), exitCode: 1 })),
      )
    : await nativeRun(res.binaryPath!);
  if (row.uncaught !== undefined) {
    expect(node.exitCode, JSON.stringify(node)).toBe(row.uncaught.exit);
    expect(got.exitCode, row.id).toBe(row.uncaught.exit);
    expect(got.stdout, row.id).toBe(node.stdout);
    expect(node.stderr, row.id).toContain(row.uncaught.contains);
    expect(got.stderr, row.id).toContain(row.uncaught.contains);
    return;
  }
  expect(node.exitCode, JSON.stringify(node)).toBe(row.exit ?? 0);
  expect(got, row.id).toEqual(node);
}

describe("called-only rest arrows (wasm lane vs Node)", () => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await check(row, "wasm");
  });
});

describe("called-only rest arrows (wasm-native lane vs Node)", () => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s", async ([, row]) => {
    await check(row, "wasm-native");
  }, 600_000);
});
