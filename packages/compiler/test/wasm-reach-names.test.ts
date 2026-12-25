/* A program's own names and text are not runtime calls (GH #1006): which
 * host imports a module declares follows from the calls its code makes,
 * never from what its variables, parameters, functions, properties and
 * strings are called. In library mode an import too many refuses the build
 * (SC4026), so
 *
 *   - libraries that use the runtime's key names for things of their own
 *     build, import nothing and answer as Node;
 *   - an ordinary program does the same with no import but the ones the same
 *     program with other names has;
 *   - for each group of keys, a program that really makes the call imports
 *     what it needs and runs as Node, and a library that makes one is still
 *     refused;
 *   - a job the compiler queues itself (a thenable's await) is no timer and
 *     no queueMicrotask of the program's (GH #1003). */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm } from "./wasm-host.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-reach-names-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** The vendored @types/node. */
const NODE_TYPES = join(import.meta.dirname, "../../../tests/fixtures/node-types/node_modules");
const TSCONFIG = JSON.stringify({ compilerOptions: { strict: true, skipLibCheck: true } });
const NODE_FLAGS = ["--experimental-transform-types", "--disable-warning=ExperimentalWarning"];
let made = 0;

/** Writes `src` to a folder of its own and builds it there. */
async function build(src: string, how: { backend?: "wasm" | "wasm-native"; library?: true; js?: true | undefined; nodeTypes?: true | undefined }) {
  const dir = join(scratch, `p${made++}`);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, how.js ? "main.js" : "main.ts");
  writeFileSync(join(dir, "package.json"), `{"type":"module"}`);
  if (how.nodeTypes) {
    symlinkSync(NODE_TYPES, join(dir, "node_modules"));
    writeFileSync(join(dir, "tsconfig.json"), TSCONFIG);
  }
  writeFileSync(entry, src);
  const backend = how.backend ?? "wasm";
  const res = await compile(entry, {
    outPath: join(dir, backend === "wasm" ? "m.wasm" : "program"),
    outDir: dir,
    backend,
    ...(how.library ? { library: {} } : {}),
  });
  return { entry, res, said: res.ok ? "" : res.diagnostics.map((d) => `${d.code} ${d.message}`).join("\n") };
}

function importsOf(wasm: string): string[] {
  return WebAssembly.Module.imports(new WebAssembly.Module(readFileSync(wasm))).map((i) => i.name).sort();
}

function node(args: string[]): { stdout: string; stderr: string; exitCode: number } {
  const r = spawnSync(process.execPath, [...NODE_FLAGS, ...args], { encoding: "utf8", input: "" });
  return { stdout: r.stdout, stderr: r.stderr, exitCode: r.status ?? -1 };
}

/** Builds a library exporting `step(n: number): number`, and compares three
 * calls on one instance with Node's. */
async function libraryAnswersAsNode(src: string): Promise<void> {
  const { entry, res, said } = await build(src, { library: true });
  if (!res.ok) throw new Error(said);
  expect(importsOf(res.binaryPath)).toEqual([]);
  const { exports } = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(res.binaryPath)), {});
  const step = exports["step"] as (n: number) => number;
  const want = node(["--input-type=module", "-e", `const m = await import(${JSON.stringify(entry)}); console.log(JSON.stringify([m.step(1), m.step(2), m.step(3)]));`]);
  expect(want.stderr).toBe("");
  expect([step(1), step(2), step(3)]).toEqual(JSON.parse(want.stdout));
}

/** The key prefixes a plain name can look like: a local's IR id is
 * `<name>.<number>`. */
const PREFIX_NAMES = ["transform", "readable", "writable", "duplex", "passthrough", "timers", "tp", "fh"];

/** `name` as a module variable, function, parameter, local, property,
 * method and string. */
const everyRole = (name: string): string => `let total = 0;
class Holder {
  ${name}: number;
  constructor(${name}: number) { this.${name} = ${name}; }
  get(): number { return this.${name}; }
}
class Doer {
  ${name}(by: number): number { return by * 2; }
}
namespace Inner {
  export function ${name}(x: number): number { return x + 1; }
}
function use(${name}: number): number { return ${name} * 3; }
export function step(n: number): number {
  const ${name} = total + n;
  const bag = { ${name}: ${name} + 1 };
  const text = "${name}." + String(n);
  const each = [1, 2].map((${name}) => ${name} + n);
  total += use(${name}) + bag.${name} + text.length + new Holder(n).get() + new Doer().${name}(n) + Inner.${name}(n) + each[1]!;
  return total;
}
`;

/** Whole keys whose import a library module may not have. */
const KEYS = [
  "timers.setTimeout", "tp.setTimeout", "process.activeResources", "fs.existsChk", "date.now",
  "fs.toUnixTimestamp", "perf.now", "process.argv", "process.env", "process.cwd", "process.platform", "path.resolve",
  "url.pathToFileURL", "os.tmpdir", "process.pid", "process.isTTY", "os.hostChoice", "stream.hostDefaultHwm",
  "transform.new", "procStream", "process.emitWarning", "process.kill", "process.chdir",
  "process.umask", "process.exit",
  "fs.readFileSync", "fsp.readFile", "fh.read", "cp.spawnSync", "cp.spawn", "child.kill", "stream.onData",
];

/** Keys that change an ordinary module only, or no import: text of the
 * ordinary program below beside the others. */
const OTHER_KEYS = ["math.random", "procStream.write", "process.onExit", "process.onUnhandledRejection", "process.onRejectionHandled"];

describe("libraries whose own names are the runtime's (wasm lane vs Node)", () => {
  test("the issue's program: a variable named transform", async () => {
    const { res, said } = await build(
      `let total = 0;
export function step(): void {
  const transform = total + 1;
  total += transform;
}
`,
      { library: true },
    );
    if (!res.ok) throw new Error(said);
    expect(importsOf(res.binaryPath)).toEqual([]);
  });

  test.for(PREFIX_NAMES)("%s in every role", async (name) => {
    await libraryAnswersAsNode(everyRole(name));
  });

  test("a module variable and a function named as a key prefix", async () => {
    await libraryAnswersAsNode(`let readable = 1;
function transform(timers: number): number { return timers + readable; }
export function step(n: number): number { readable += n; return transform(n); }
`);
  });

  test.for(KEYS)("the string and property %s", async (key) => {
    await libraryAnswersAsNode(`const names = [${JSON.stringify(key)}, "other"];
export function step(n: number): number {
  const bag = { ${JSON.stringify(key)}: n };
  let sum = bag[${JSON.stringify(key)}];
  for (const name of names) if (name === ${JSON.stringify(key)}) sum += name.length;
  return sum;
}
`);
  });
});

test("an ordinary program with such names imports nothing extra", async () => {
  const ALL = [...KEYS, ...OTHER_KEYS];
  const program = (names: string[], keys: string[]): string => `const keys = ${JSON.stringify(keys)};
${names.map((n, i) => `function f${i}(${n}: number): number { const bag = { ${n} }; return bag.${n} + ${i}; }`).join("\n")}
console.log(keys.length, ${names.map((_, i) => `f${i}(${i})`).join(", ")});
`;
  const named = await build(program(PREFIX_NAMES, ALL), {});
  const plain = await build(program(PREFIX_NAMES.map((_, i) => `plain${i}`), ALL.map((_, i) => `text ${i}`)), {});
  if (!named.res.ok || !plain.res.ok) throw new Error(named.said + plain.said);
  expect(importsOf(named.res.binaryPath)).toEqual(importsOf(plain.res.binaryPath));
  expect(await runWasm(named.res.binaryPath)).toEqual(node([named.entry]));
});

/** One real use per group: what it must import, and the program (`js`: a
 * JavaScript one; `nodeTypes`: typed by the vendored @types/node). */
const REAL: { group: string; imports: string[]; src: string; js?: true; nodeTypes?: true }[] = [
  { group: "timers", imports: ["now"], src: `setTimeout(() => console.log("late"), 1); console.log("first");` },
  { group: "timers/promises", imports: ["now"], src: `import { setTimeout as wait } from "node:timers/promises"; await wait(1); console.log("late");` },
  { group: "Math.random", imports: ["seed"], src: `const r = Math.random(); console.log(r >= 0 && r < 1);` },
  { group: "Date.now", imports: ["wallClock"], src: `console.log(Date.now() > 1e12);` },
  { group: "performance.now", imports: ["now"], src: `console.log(performance.now() >= 0);` },
  { group: "host strings and numbers", imports: ["hostNum", "hostStr"], src: `import { resolve } from "node:path"; console.log(process.cwd() === resolve("."), process.pid > 0);` },
  { group: "a process stream as a value", imports: ["hostNum"], js: true, src: `const say = (text, to = process.stdout) => { to.write(text + (to.isTTY ? "tty" : "") + "\\n"); }; say("to out"); say("to err", process.stderr);` },
  { group: "process.kill", imports: ["kill"], src: `console.log(process.kill(process.pid, 0));` },
  { group: "process.chdir", imports: ["chdir"], src: `process.chdir("/"); console.log(process.cwd());` },
  { group: "process.umask", imports: ["umask"], src: `process.umask(0o22); console.log(process.umask());` },
  { group: "process.exit and its listeners", imports: ["exit"], src: `process.on("exit", (code) => console.log("exit", code)); process.exit(3);` },
  { group: "unhandledRejection", imports: [], src: `process.on("unhandledRejection", (why) => console.log("seen", String(why))); void Promise.reject(new Error("no"));` },
  { group: "fs", imports: ["fsCall"], src: `import { existsSync } from "node:fs"; console.log(existsSync("/"), existsSync("/no/such/entry"));` },
  { group: "fs/promises", imports: ["fsCall"], src: `import { stat } from "node:fs/promises"; console.log((await stat("/")).isDirectory());` },
  { group: "a synchronous child", imports: ["cpCall", "hostNum", "hostStr"], src: `import { spawnSync } from "node:child_process"; const r = spawnSync("echo", ["hi"], { encoding: "utf8" }); console.log(r.status, r.signal, r.stdout);` },
  { group: "a child with events", imports: ["cpCall", "evPoll", "now"], src: `import { spawn } from "node:child_process"; const c = spawn("sh", ["-c", "echo hi"], { stdio: ["ignore", "pipe", "ignore"] }); c.stdout?.on("data", (d: Buffer) => console.log(d.toString())); c.on("exit", (code, signal) => console.log(code, signal));` },
  { group: "a stream", imports: ["hostNum"], src: `import { Transform } from "node:stream"; const transform = new Transform({ transform(chunk: Buffer, _enc: string, done: (e: Error | null, out?: Buffer) => void) { done(null, chunk); } }); transform.on("data", (d: Buffer) => console.log(d.toString())); transform.write("abc"); transform.end();` },
  // Each of these reaches an import with no other key of its group beside it.
  { group: "win32.toNamespacedPath alone", imports: ["hostStr"], src: `import { win32 } from "node:path"; console.log(win32.toNamespacedPath("C:\\\\a\\\\b"));` },
  { group: "toNamespacedPath alone", imports: ["hostStr"], src: `import { toNamespacedPath } from "node:path"; console.log(toNamespacedPath("/a/b"));` },
  { group: "a spawnSync result's signal, no child started", imports: ["hostNum"], nodeTypes: true, src: `import type { SpawnSyncReturns } from "node:child_process"; function how(r: SpawnSyncReturns<string> | null): string { return r === null ? "none" : String(r.signal); } console.log(how(null));` },
  { group: "a spawnSync result's error, no child started", imports: ["hostNum"], nodeTypes: true, src: `import type { SpawnSyncReturns } from "node:child_process"; function how(r: SpawnSyncReturns<string> | null): string { if (r === null) return "none"; return r.error === undefined ? "ok" : r.error.message; } console.log(how(null));` },
  { group: "a spawnSync result's error code, no child started", imports: ["hostNum"], nodeTypes: true, src: `import type { SpawnSyncReturns } from "node:child_process"; function how(r: SpawnSyncReturns<string> | null): string { if (r === null) return "none"; const e = r.error as NodeJS.ErrnoException | undefined; return e === undefined ? "ok" : String(e.code); } console.log(how(null));` },
  { group: "a spawnSync result's error errno, no child started", imports: ["hostNum"], nodeTypes: true, src: `import type { SpawnSyncReturns } from "node:child_process"; function how(r: SpawnSyncReturns<string> | null): string { if (r === null) return "none"; const e = r.error as NodeJS.ErrnoException | undefined; return e === undefined ? "ok" : String(e.errno); } console.log(how(null));` },
  { group: "a child's signalCode, no child started", imports: ["hostNum"], nodeTypes: true, src: `import type { ChildProcess } from "node:child_process"; function how(c: ChildProcess | null): string { return c === null ? "none" : String(c.signalCode); } console.log(how(null));` },
  { group: "a child's exit listener, no child started", imports: ["hostNum"], nodeTypes: true, src: `import type { ChildProcess } from "node:child_process"; function watch(c: ChildProcess | null): void { if (c !== null) c.on("exit", (code, signal) => console.log(code, signal)); } watch(null); console.log("done");` },
  { group: "a child's exit listener passed as a variable, no child started", imports: ["hostNum"], nodeTypes: true, src: `import type { ChildProcess } from "node:child_process"; type Listener = (code: number | null, signal: NodeJS.Signals | null) => void; const say: Listener = (code, signal) => console.log(code, signal); function watch(c: ChildProcess | null, listener: Listener): void { if (c !== null) { c.on("exit", listener); c.once("exit", say); } } watch(null, say); console.log("done");` },
];

describe("real uses keep their imports and run as Node (wasm-native lane)", () => {
  test.for(REAL.map((r) => [r.group, r] as const))("%s", async ([, row]) => {
    const src = row.src + "\nexport {};\n";
    const how = { js: row.js, nodeTypes: row.nodeTypes };
    const wasm = await build(src, how);
    if (!wasm.res.ok) throw new Error(wasm.said);
    expect(importsOf(wasm.res.binaryPath)).toEqual(expect.arrayContaining(row.imports));
    const { entry, res, said } = await build(src, { ...how, backend: "wasm-native" });
    if (!res.ok) throw new Error(said);
    const r = spawnSync(res.binaryPath, [], { encoding: "utf8", input: "" });
    expect({ stdout: r.stdout, stderr: r.stderr, exitCode: r.status }).toEqual(node([entry]));
  }, 600_000);
});

describe("a library that really uses the runtime is still refused", () => {
  test.for([
    ["a timer", `export function step(): void { setTimeout(() => {}, 1); }`],
    ["Date.now", `export function step(): number { return Date.now(); }`],
    ["performance.now", `export function step(): number { return performance.now(); }`],
    ["process.pid", `export function step(): number { return process.pid; }`],
    ["process.exit", `export function step(): void { process.exit(1); }`],
    ["fs", `import { existsSync } from "node:fs"; export function step(): boolean { return existsSync("/"); }`],
    ["a child", `import { spawnSync } from "node:child_process"; export function step(): void { spawnSync("true"); }`],
    ["a stream", `import { Transform } from "node:stream"; export function step(): void { const transform = new Transform(); transform.end(); }`],
  ] as const)("%s", async ([, src]) => {
    const { res, said } = await build(src + "\n", { library: true });
    expect(res.ok).toBe(false);
    expect(said).toMatch(/SC4\d\d\d /);
  });
});

/** Awaits an object with its own `then`: `LINE` runs beside it. */
const awaitsThenable = (line: string): string => `const u: PromiseLike<void> = {
  then<A = void, B = never>(done?: ((value: void) => A | PromiseLike<A>) | null, failed?: ((reason: unknown) => B | PromiseLike<B>) | null): PromiseLike<A | B> {
    console.log("then");
    return Promise.resolve().then(done, failed);
  },
};
const wait = async (): Promise<void> => { console.log("before"); await u; console.log("after"); };
${line}
`;

describe("a job the compiler queues is no timer and not the program's queueMicrotask (GH #1003)", () => {
  test.for([
    ["a thenable's await alone", "void wait();", ["write"]],
    ["beside a timer", "void wait(); setTimeout(() => console.log('late'), 1);", ["now", "write"]],
    ["p.then(a, b)", "void wait; void Promise.resolve(1).then((n) => console.log(n), () => console.log('no'));", ["write"]],
  ] as const)("%s", async ([, line, imports]) => {
    const { entry, res, said } = await build(awaitsThenable(line) + "export {};\n", {});
    if (!res.ok) throw new Error(said);
    expect(importsOf(res.binaryPath)).toEqual(imports);
    expect(await runWasm(res.binaryPath)).toEqual(node([entry]));
  });

  test("a library's refusal names the program's own call, once", async () => {
    const src = awaitsThenable("export function step(): void { void wait(); queueMicrotask(() => {}); }").replace(/console\.log\([^)]*\);/g, "");
    const { res, said } = await build(src, { library: true });
    if (res.ok) throw new Error("built");
    expect(res.diagnostics.length, said).toBe(1);
    expect(said).toContain("SC4026 queueMicrotask");
    expect(src.slice(res.diagnostics[0]!.loc.start)).toMatch(/^queueMicrotask\(/);
  });
});
