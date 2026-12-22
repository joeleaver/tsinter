/* A child_process option's TYPE is not its value (SEMANTICS.md S162 item 8,
 * GH #722, builtins/child-option-guards.ts). A `stdio` typed "pipe", an
 * `encoding` typed "utf8", a `killSignal` typed "SIGTERM" or a `shell`
 * typed `false` may hold another value by the time the call runs; before
 * #722 the literal paths of spawnSync, spawn, execSync/execFileSync and
 * the promisified execFile lowered the type's value. Each row, on both
 * WasmGC lanes with the narrowing overlay off and on:
 *
 *   right   equals Node: a call whose unproven members hold what their
 *           types say runs as the literal does, whatever else the literal
 *           has, each operand read once at its place;
 *   stop    the call stops by name unless each such member holds a value
 *           lowered the same, after evaluating every operand in Node's
 *           order;
 *   bytes   members the text proves keep develop's code: the same binary
 *           as the literal, and an unproven one does not.
 * Commands are harmless (`echo`, `cat`, `node -e`). */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { check, type Row } from "./two-lane-rows.js";

/** `as<'pipe'>(v)` answers v while its type says 'pipe': a cast the type
 * checker takes on trust. */
const AS = "const as = <K extends string>(v: string): K => v as K;";
/** The same for a boolean. */
const ASB = "const asB = <B extends boolean>(v: boolean): B => v as B;";
/** `stale(v)` answers v while its type says 'utf8': a write through a
 * looser alias of the array the value comes from (the issue's kind). */
const STALE = `const set = <T>(o: T[], v: T): void => { o[0] = v; }; const sl: 'utf8'[] = ['utf8'];
const stale = (v: string): 'utf8' => { set<string>(sl, v); return sl[0]!; };`;
/** Prints a tag as it evaluates an operand: Node's order. */
const SAY = "const say = <T>(tag: string, v: T): T => { console.log(tag); return v; };";
const CP = `import { execFile, execFileSync, execSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
const execFileAsync = promisify(execFile);
${AS}\n${ASB}\n${STALE}\n${SAY}\nconst c = process.argv.length > 100;`;
const TYPES = JSON.stringify({ compilerOptions: { strict: true, skipLibCheck: true } });

/** Commands that print their directory, and that outlive a timeout. */
const DIR = `node -e "console.log(process.cwd())"`;
const SLOW = `["-e", "setTimeout(() => {}, 5000)"]`;
/** Operands that `later` rebinds, as a later operand of the same call does:
 * the call takes what each held at its place (GH #839). `later` also turns
 * the two guarded values, which hold their literals, into others. */
const HELD = `const PATH = process.env.PATH ?? "";
let cmd = 'cat; ${DIR}'; let file = "node"; let args = ["-e", "console.log('A', process.cwd())"]; let cwd = "/"; let inp = "in"; let tmo = 10000;
let env: { [k: string]: string } = { PATH, X: "1" }; let s: "pipe" = "pipe"; let ih: "inherit" = "inherit"; let k: "SIGTERM" = "SIGTERM"; let e: "utf8" = "utf8";
const later = <T>(v: T): T => {
  cmd = "echo B"; file = "echo"; args = ["B"]; cwd = "/usr"; inp = "late"; tmo = 1; env = { PATH, X: "2" };
  s = as<"pipe">("ignore"); ih = as<"inherit">("ignore"); k = as<"SIGTERM">("SIGKILL"); e = as<"utf8">("latin1");
  return v;
};`;

const RIGHT: { id: string; src: string; untyped?: true }[] = [
  // members the run-time readers refuse, beside a held value equal to its literal: an env literal with a spread, an env
  // record held in a variable (both refused at build when an unproven member sent the literal to a reader)
  ...([undefined, true] as const).map((untyped) => ({ id: `env-members${untyped ? "-shipped" : ""}`, untyped, src: `${CP}
let s: "pipe" = "pipe"; let ih: "inherit" = "inherit"; let e: "utf8" = "utf8";
const env: { [k: string]: string } = { PATH: process.env.PATH ?? "" }; env["X"] = "2";
console.log(execSync("echo $X", { stdio: s, encoding: "utf8", env: { ...process.env, X: "1" } }), execSync("echo $X", { stdio: s, encoding: "utf8", env: env }));
execSync("echo $X", { stdio: ih, env: env });
const P = ["-e", "console.log(process.env.X)"];
console.log(execFileSync("node", P, { stdio: s, encoding: "utf8", env: { ...process.env, X: "3" } }), execFileSync("node", P, { encoding: e, env: env }));
async function main(): Promise<void> {
  ${untyped ? "" : 'console.log((await execFileAsync("node", P, { encoding: e, env: { ...process.env, X: "4" } })).stdout, (await execFileAsync("node", P, { encoding: e, env: env })).stdout);'}
  const a: ChildProcess = spawn("node", P, { stdio: ih, env: { ...process.env, X: "5" } });
  a.on("exit", () => { spawn("node", P, { stdio: ["ignore", ih, "inherit"], env: env }); });
}
void main();` })),
  // execSync's shell beside a held stdio (the reader stops at any shell but /bin/sh); that develop runs /bin/sh is GH #841
  { id: "execsync-shell", src: `${CP}
let s: "pipe" = "pipe";
console.log(execSync("echo hi", { stdio: s, encoding: "utf8", shell: "/bin/bash" }));` },
  // each operand is read once, at its place, though a later one rebinds it: the command, args, cwd, input, timeout, env
  // and the guarded values, which held their literals. On each checked path: a conditional spread, no spread, an
  // encoding-less .toString(), spawnSync, spawn with a conditional detached, execFile
  { id: "held-spread", src: `${CP}\n${HELD}
console.log(execSync(cmd, { encoding: e, stdio: s, killSignal: k, cwd: cwd, input: inp, timeout: tmo, ...(c ? { env: { ...process.env } } : {}), maxBuffer: later(100000) }));` },
  { id: "held-spread-cond", src: `${CP}\n${HELD}
let on: boolean = true;
console.log(execSync("echo $X", { encoding: "utf8", stdio: s, ...(on ? { env: { PATH, X: "on" } } : {}), cwd: ((on = false), "/") }));` },
  { id: "held-plain", src: `${CP}\n${HELD}
console.log(execSync(cmd, { encoding: "utf8", stdio: [s, "pipe", s], input: inp, cwd: cwd, timeout: later(10000) }));` },
  { id: "held-direct", src: `${CP}\n${HELD}
console.log(execFileSync(file, args, { encoding: e, stdio: s, cwd: ((s = as<"pipe">("ignore")), (e = as<"utf8">("latin1")), (file = "echo"), (args = ["B"]), "/") }));` },
  { id: "held-tostring", untyped: true, src: `${CP}\n${HELD}
console.log(execSync(cmd, { stdio: s, input: inp, cwd: cwd, timeout: later(10000) }).toString());` },
  { id: "held-spawnsync", src: `${CP}\n${HELD}
console.log(spawnSync(file, args, { encoding: e, stdio: s, killSignal: k, timeout: later(10000) }).status);
const m = (v: string): "pipe" | "inherit" => v as "pipe" | "inherit"; let u: "pipe" | "inherit" = m("inherit");
console.log(spawnSync("echo", ["C"], { encoding: "utf8", stdio: u, timeout: ((u = "pipe"), 10000) }).status);` },
  { id: "held-spawn", src: `${CP}\n${HELD}
spawn(file, args, { cwd: cwd, stdio: ih, ...(c ? { detached: true } : {}), env: { PATH, X: later("x") } });` },
  { id: "held-execfile", src: `${CP}\n${HELD}
void execFileAsync(file, args, { encoding: e, killSignal: k, timeout: tmo, cwd: cwd, maxBuffer: later(100000) }).then((r) => { console.log(r.stdout); });` },
  // env: the record is the one held at its place, and its entries are those it has at the call
  { id: "held-env", src: `${CP}\n${HELD}
const write = (): string => { env["X"] = "written"; later(0); return "/"; };
const reset = (): void => { env = { PATH, X: "1" }; s = "pipe"; ih = "inherit"; e = "utf8"; };
console.log(execSync("echo $X", { encoding: "utf8", stdio: s, env: env, cwd: write() })); reset();
console.log(execSync("echo $X", { encoding: "utf8", stdio: s, ...(!c ? { env: env } : {}), cwd: write() })); reset();
console.log(execSync("echo $X", { encoding: "utf8", stdio: s, ...(c ? { env: env } : {}), cwd: write() })); reset();
const P = ["-e", "console.log(process.env.X)"];
async function main(): Promise<void> {
  console.log((await execFileAsync("node", P, { encoding: e, env: env, cwd: write() })).stdout); reset();
  console.log((await execFileAsync("node", P, { encoding: e, ...(c ? {} : { env: env }), cwd: write() })).stdout); reset();
  spawn("node", P, { stdio: ih, env: env, cwd: write() });
}
void main();` },
  // an operand that awaits
  { id: "await", src: `${CP}
const tick = async (v: string): Promise<string> => { await Promise.resolve(); return v; };
let s: "pipe" = "pipe"; let e: "utf8" = "utf8";
async function main(): Promise<void> {
  console.log(execSync(await tick("cat"), { encoding: e, stdio: s, input: await tick("in"), cwd: await tick("/") }));
  console.log((await execFileAsync(await tick("echo"), [await tick("A")], { encoding: e })).stdout);
}
void main();` },
  // an encoding-less execSync whose stdio or killSignal is unproven and whose Buffer is decoded; with @types/node this
  // shape is GH #38 on develop too
  { id: "execsync-encodingless", untyped: true, src: `import { execSync } from "node:child_process";
let s: "pipe" = "pipe";
console.log(execSync("echo one", { stdio: s }).toString());
function f(k: "SIGTERM"): void { console.log(execSync("echo two", { killSignal: k, timeout: 5000 }).toString()); }
f("SIGTERM");` },
  // every letter case of "utf8" and "utf-8" is Node's utf8, on every checked path
  { id: "utf8-spellings", src: `${CP}
console.log(execSync("echo a", { encoding: as<"utf8">("UTF8"), stdio: as<"pipe">("pipe") }));
console.log(execSync("echo b", { encoding: as<"utf8">("uTf-8"), ...(c ? { env: { ...process.env } } : {}) }));
console.log(JSON.stringify(spawnSync("echo", ["c"], { encoding: as<"utf8">("UTF-8") }).stdout));
console.log(execFileSync("echo", ["d"], { encoding: as<"utf-8">("Utf8"), ...(c ? { env: { ...process.env } } : {}) }));
async function main(): Promise<void> {
  console.log((await execFileAsync("echo", ["e"], { encoding: as<"utf8">("UTF8") })).stdout);
  console.log((await execFileAsync("echo", ["f"], { encoding: as<"utf8">("utF-8"), ...(c ? { env: { ...process.env } } : {}) })).stdout);
}
void main();` },
  // values that hold their literal run, every operand evaluated once in Node's order
  { id: "order", src: `${CP}
const a = spawnSync(say("cmd", "echo"), say("args", ["one"]), { timeout: say("timeout", 5000), stdio: say("stdio", as<"pipe">("pipe")), encoding: say("enc", stale("utf-8")), killSignal: say("kill", as<"SIGTERM">("SIGTERM")) });
console.log(JSON.stringify(a.stdout));
execSync(say("cmd2", "echo two"), { cwd: say("cwd", "/"), stdio: say("stdio2", as<"inherit">("inherit")), timeout: say("t2", 5000), maxBuffer: say("max2", 100000), encoding: "utf8" });
console.log(execSync(say("cmd3", "echo three"), { cwd: say("cwd3", "/"), ...(say("cond", c) ? { env: { ...process.env } } : {}), stdio: say("stdio3", as<"pipe">("pipe")), timeout: say("t3", 5000), encoding: "utf8" }));
console.log(execFileSync(say("file4", "echo"), say("args4", ["four"]), { shell: say("shell4", asB<false>(false)), encoding: say("enc4", stale("utf8")) }));` },
];

const stop = (what: string, lit: string, line: number): RegExp => new RegExp(`^tsinter: unsupported: an? ${what} whose value is not ${lit} \\(the argument's type names one value, but the program holds another — SEMANTICS\\.md S162\\) \\[SC1090 at [^\\]]*main\\.ts:${line}\\]$`);
/** A run-time reader's own stop (S122). */
const fence = (what: string, line: number): RegExp => new RegExp(`^tsinter: unsupported: .*${what}.* \\[SC2020 at [^\\]]*main\\.ts:${line}\\]$`);

// Each stop follows a call of the same kind on an earlier line whose value holds its literal and runs. CP is 9 lines.
const STOPS: { id: string; src: string; stdout: string; text: RegExp; untyped?: true; wasm?: true }[] = [
  // spawnSync: a stale stdio, entry, encoding or killSignal stops
  { id: "spawnsync-stdio", src: `${CP}
console.log(JSON.stringify(spawnSync("echo", ["one"], { stdio: as<"pipe">("pipe"), encoding: "utf8" }).stdout));
console.log(JSON.stringify(spawnSync("echo", ["two"], { stdio: as<"pipe">("ignore"), encoding: "utf8" }).stdout));`, stdout: '"one\\n"\n', text: stop("spawnSync stdio", "'pipe'", 11) },
  { id: "spawnsync-entry", src: `${CP}
console.log(JSON.stringify(spawnSync("echo", ["one"], { stdio: ["pipe", as<"pipe">("pipe"), "pipe"], encoding: "utf8" }).stdout));
console.log(JSON.stringify(spawnSync("echo", ["two"], { stdio: ["pipe", as<"pipe">("ignore"), "pipe"], encoding: "utf8" }).stdout));`, stdout: '"one\\n"\n', text: stop("spawnSync stdio entry", "'pipe'", 11) },
  { id: "spawnsync-encoding", src: `${CP}
console.log(JSON.stringify(spawnSync("echo", ["one"], { encoding: stale("utf-8"), timeout: 5000 }).stdout));
console.log(JSON.stringify(spawnSync("echo", ["two"], { encoding: stale("latin1"), timeout: 5000 }).stdout));`, stdout: '"one\\n"\n', text: stop("spawnSync encoding", "'utf8'", 11) },
  { id: "spawnsync-kill", src: `${CP}
console.log(spawnSync("node", ${SLOW}, { timeout: 100, killSignal: as<"SIGTERM">("SIGTERM") }).signal);
console.log(spawnSync("node", ${SLOW}, { timeout: 100, killSignal: as<"SIGTERM">("SIGKILL") }).signal);`, stdout: "SIGTERM\n", text: stop("spawnSync killSignal", "'SIGTERM'", 11) },
  // a stdio typed as a union of the modes holding another string: Node throws ERR_INVALID_ARG_VALUE (develop took a mode by
  // the string's length and first letter, and "peep" piped)
  { id: "spawnsync-union", src: `${CP}
const m = (v: string): "pipe" | "ignore" => v as "pipe" | "ignore";
console.log(JSON.stringify(spawnSync("echo", ["one"], { stdio: m("pipe"), encoding: "utf8" }).stdout));
try { console.log(JSON.stringify(spawnSync("echo", ["two"], { stdio: m("peep"), encoding: "utf8" }).stdout)); } catch { console.log("threw"); }`, stdout: '"one\\n"\n', text: stop("spawnSync stdio", "'pipe', 'ignore' or 'inherit'", 12) },
  // the operands evaluate in Node's order before the stop
  { id: "spawnsync-order", src: `${CP}
spawnSync(say("cmd", "echo"), say("args", ["one"]), { timeout: say("timeout", 5000), stdio: say("stdio", as<"pipe">("ignore")), killSignal: say("kill", as<"SIGTERM">("SIGTERM")) });`, stdout: "cmd\nargs\ntimeout\nstdio\nkill\n", text: stop("spawnSync stdio", "'pipe'", 10), wasm: true },
  // spawn with a piped slot
  { id: "spawn-piped", src: `${CP}
const a: ChildProcess = spawn("echo", ["one"], { stdio: ["ignore", "pipe", as<"ignore">("ignore")] });
a.stdout?.on("data", (d: Buffer) => process.stdout.write("got " + d.toString()));
a.on("exit", () => { console.log("exited"); spawn("echo", [], { stdio: ["ignore", "pipe", as<"ignore">("inherit")] }); });`, stdout: "got one\nexited\n", text: stop("spawn stdio entry", "'ignore'", 12) },
  // execSync beside the conditional env spread
  { id: "execsync-spread", src: `${CP}
console.log(execSync("echo one", { encoding: stale("utf-8"), ...(c ? { env: { ...process.env } } : {}) }));
console.log(execSync("echo two", { encoding: stale("latin1"), ...(c ? { env: { ...process.env } } : {}) }));`, stdout: "one\n\n", text: stop("execSync encoding", "'utf8'", 11) },
  // an encoding-less execSync decoded by .toString();
  // typed by the shipped declarations (with @types/node this shape is GH #38 on develop too)
  { id: "execsync-tostring", src: `import { execSync } from "node:child_process";\n${AS}
console.log(execSync("echo one", { stdio: [as<"pipe">("pipe"), "pipe", "pipe"] }).toString());
console.log(execSync("echo two", { stdio: [as<"pipe">("inherit"), "pipe", "pipe"] }).toString());`, stdout: "one\n\n", text: stop("execSync stdio entry", "'pipe'", 4), untyped: true },
  // execFileSync's boolean shell beside the conditional env spread: a held false runs, a held true stops
  { id: "execfilesync-shell-spread", src: `${CP}
console.log(execFileSync("echo", ["one"], { shell: asB<false>(false), encoding: "utf8", ...(c ? { env: { ...process.env } } : {}) }));
console.log(execFileSync("echo", ["two"], { shell: asB<false>(true), encoding: "utf8", ...(c ? { env: { ...process.env } } : {}) }));`, stdout: "one\n\n", text: stop("execFileSync shell", "false", 11) },
  // the conditional spread's env evaluates in its place, between the condition and the later members
  { id: "execsync-spread-order", src: `${CP}
console.log(execSync(say("cmd", "echo one"), { encoding: stale("utf-8"), ...(say("cond", !c) ? { env: { ...process.env, X: say("env", "1") } } : {}), timeout: say("t", 5000) }));
console.log(execSync(say("cmd", "echo two"), { encoding: stale("latin1"), ...(say("cond", !c) ? { env: { ...process.env, X: say("env", "1") } } : {}), timeout: say("t", 5000) }));`, stdout: "cmd\ncond\nenv\nt\none\n\ncmd\ncond\nenv\nt\n", text: stop("execSync encoding", "'utf8'", 11) },
  // the promisified execFile beside the conditional env spread
  { id: "execfile-spread", src: `${CP}
async function main(): Promise<void> {
  console.log((await execFileAsync("echo", ["one"], { killSignal: as<"SIGTERM">("SIGTERM"), ...(c ? { env: { ...process.env } } : {}) })).stdout);
  console.log((await execFileAsync("echo", ["two"], { killSignal: as<"SIGTERM">("SIGKILL"), ...(c ? { env: { ...process.env } } : {}) })).stdout);
}
void main();`, stdout: "one\n\n", text: stop("promisified execFile killSignal", "'SIGTERM'", 12) },
  // no spread: execSync's stdio, execFileSync's shell, spawn's stdio and slot, execFile's encoding and killSignal
  { id: "execsync-stdio", src: `${CP}
execSync("echo one", { stdio: as<"inherit">("inherit"), encoding: "utf8" });
execSync("echo two", { stdio: as<"pipe">("inherit"), encoding: "utf8" });`, stdout: "one\n", text: stop("execSync stdio", "'pipe'", 11) },
  { id: "execfilesync-shell", src: `${CP}
console.log(execFileSync("echo", ["one"], { shell: asB<false>(false), encoding: "utf8" }));
console.log(execFileSync("echo", ["two"], { shell: asB<false>(true), encoding: "utf8" }));`, stdout: "one\n\n", text: stop("execFileSync shell", "false", 11) },
  { id: "spawn-stdio", src: `${CP}
const a: ChildProcess = spawn("echo", ["one"], { stdio: as<"inherit">("inherit") });
a.on("exit", () => { spawn("echo", ["two"], { stdio: as<"ignore">("inherit") }); });`, stdout: "one\n", text: stop("spawn stdio", "'ignore'", 11) },
  { id: "spawn-entry", src: `${CP}
const a: ChildProcess = spawn("echo", ["one"], { stdio: ["ignore", as<"inherit">("inherit"), "inherit"] });
a.on("exit", () => { spawn("echo", ["two"], { stdio: ["ignore", as<"ignore">("inherit"), "inherit"] }); });`, stdout: "one\n", text: stop("spawn stdio entry", "'ignore'", 11) },
  { id: "execfile-kill", src: `${CP}
async function main(): Promise<void> {
  console.log((await execFileAsync("echo", ["one"], { timeout: 5000, killSignal: as<"SIGTERM">("SIGTERM") })).stdout);
  console.log((await execFileAsync("echo", ["two"], { timeout: 5000, killSignal: as<"SIGTERM">("SIGKILL") })).stdout);
}
void main();`, stdout: "one\n\n", text: stop("promisified execFile killSignal", "'SIGTERM'", 12) },
  { id: "execfile-buffer", src: `${CP}
async function main(): Promise<void> {
  console.log(typeof (await execFileAsync("echo", ["one"], { encoding: stale("utf8") })).stdout);
  console.log(typeof (await execFileAsync("echo", ["two"], { encoding: stale("buffer") })).stdout);
}
void main();`, stdout: "string\n", text: stop("promisified execFile encoding", "'utf8'", 12) },
  // a dropped execSync with a string input and the encoding "buffer": Node throws ERR_UNKNOWN_ENCODING. Held in the
  // literal, the member's guard stops; in an options value, the reader does ("" is no input, and runs)
  { id: "execsync-buffer-input", src: `${CP}
execSync("cat", { input: "in", encoding: stale("utf8") });
console.log("one");
try { execSync("cat", { input: "in", encoding: stale("buffer") }); console.log("two"); } catch { console.log("threw"); }`, stdout: "one\n", text: stop("execSync encoding", "'utf8'", 12) },
  { id: "execsync-buffer-value", src: `${CP}
const o = (encoding: string, input: string): { encoding: "utf8"; input: string } => ({ input, encoding: as<"utf8">(encoding) });
const a = o("utf8", "in"); execSync("cat", a); const b = o("buffer", ""); execSync("cat", b); execFileSync("cat", [], b);
console.log("one"); const d = o("buffer", "in");
try { execSync("cat", d); console.log("two"); } catch { console.log("threw"); }`, stdout: "one\n", text: fence('execSync with a string input and the encoding "buffer"', 13) },
  // a guarded value that did not hold its literal at its place stops, though a later operand gives it that value
  { id: "held-spread", src: `${CP}
let s: "pipe" = as<"pipe">("ignore"); const fix = <T>(v: T): T => { s = "pipe"; return v; };
console.log(execSync("echo one", { encoding: "utf8", stdio: s, ...(c ? { env: { ...process.env } } : {}), timeout: fix(5000) }));`, stdout: "", text: stop("execSync stdio", "'pipe'", 11) },
  { id: "held-tostring", untyped: true, src: `${CP}
let s: "pipe" = as<"pipe">("ignore"); const fix = <T>(v: T): T => { s = "pipe"; return v; };
console.log(execSync("echo one", { stdio: [s, "pipe", "pipe"], timeout: fix(5000) }).toString());`, stdout: "", text: stop("execSync stdio entry", "'pipe'", 11) },
  { id: "held-spawnsync", wasm: true, src: `${CP}
let s: "pipe" = as<"pipe">("ignore");
console.log(spawnSync("echo", ["one"], { encoding: "utf8", stdio: s, timeout: ((s = "pipe"), 5000) }).stdout);`, stdout: "", text: stop("spawnSync stdio", "'pipe'", 11) },
  { id: "held-spawn", src: `${CP}
let s: "inherit" = as<"inherit">("ignore"); const fix = <T>(v: T): T => { s = "inherit"; return v; };
spawn("echo", ["one"], { stdio: s, ...(c ? { detached: true } : {}), cwd: fix("/") });`, stdout: "", text: stop("spawn stdio", "'inherit'", 11) },
];

const typed = (r: Row, untyped?: true): Row => (untyped ? r : { ...r, nodeTypes: true, tsconfig: TYPES });

// The wasm lane's test host runs no child (wasm-host.ts's cpCall is loud by design): there every program builds, and a
// stop before the first child runs.
for (const backend of ["wasm", "wasm-native"] as const) {
  for (const overlay of [false, true]) {
    const on = (r: Row): Row => (overlay ? { ...r, narrowingOverlay: true } : r);
    describe(`S162 child_process options (${backend}, overlay ${overlay ? "on" : "off"})`, () => {
      for (const r of RIGHT) {
        const row = on(typed({ id: `cp-${r.id}`, src: r.src }, r.untyped));
        test(`right: ${r.id}`, () => (backend === "wasm" ? builds(row, backend) : check(row, backend)), 120_000);
      }
      for (const r of STOPS) {
        const row = on(typed({ id: `cp-stop-${r.id}`, src: r.src, fence: { text: r.text, stdout: r.stdout } }, r.untyped));
        test(`stop: ${r.id}`, () => (backend === "wasm" && r.wasm !== true ? builds(row, backend) : check(row, backend)), 120_000);
      }
    });
  }
}

const scratch = mkdtempSync(join(tmpdir(), "tsinter-s162-child-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** The program built at one entry path per lane, one after another:
 * stop texts and a wasm-native executable's symbol table name the file
 * built. */
async function binary(src: string, backend: "wasm" | "wasm-native", row?: Row): Promise<Buffer> {
  const dir = join(scratch, `same-${backend}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir);
  const entry = join(dir, "main.ts");
  writeFileSync(entry, src + "\n");
  if (row?.nodeTypes === true) symlinkSync(join(import.meta.dirname, "../../../tests/fixtures/node-types/node_modules"), join(dir, "node_modules"));
  if (row?.tsconfig !== undefined) writeFileSync(join(dir, "tsconfig.json"), row.tsconfig);
  const res = await compile(entry, { outPath: join(dir, "main.out"), outDir: dir, backend, narrowingOverlay: row?.narrowingOverlay });
  if (!res.ok) throw new Error(`${row?.id ?? "bytes"} refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  return readFileSync(res.binaryPath!);
}

/** The row's program builds (the wasm lane, whose test host runs no child). */
async function builds(row: Row, backend: "wasm" | "wasm-native"): Promise<void> {
  expect((await binary(row.src, backend, row)).length).toBeGreaterThan(0);
}

/** Every guarded member of every call, spelled by `v`: a const (of a
 * const), a cast, parentheses, or the literal itself. */
const CALLS = (v: (lit: string) => string): string => `import { execFileSync, execSync, spawn, spawnSync } from "node:child_process";
const PIPE = "pipe"; const IG = "ignore"; const IGG = IG; const ENC = "utf8"; const K = "SIGTERM"; const NO = false; const NO2 = NO;
let w: "utf8" = "utf8"; w = "utf8";
const c = process.argv.length > 100;
console.log(spawnSync("echo", ["a"], { stdio: ${v("PIPE")}, encoding: ${v("ENC")}, killSignal: ${v("K")}, timeout: 1000 }).stdout);
console.log(spawnSync("echo", ["b"], { stdio: [${v("PIPE")}, ${v("IGG")}, "inherit"], encoding: ${v("ENC")} }).stdout);
console.log(execSync("echo c", { stdio: ${v("PIPE")}, encoding: ${v("ENC")}, killSignal: ${v("K")} }));
console.log(execSync("echo d", { stdio: [${v("PIPE")}, "pipe", ${v("IG")}], encoding: ${v("ENC")}, ...(c ? { env: { ...process.env } } : {}) }));
console.log(execFileSync("echo", ["e"], { shell: ${v("NO2")}, encoding: ${v("ENC")} }));
console.log(execFileSync("echo", ["f"], { shell: ${v("NO")}, killSignal: ${v("K")}, encoding: "utf8" }));
spawn("echo", ["g"], { stdio: ["ignore", "inherit", ${v("IG")}], cwd: "/", ...(c ? { detached: true } : {}) });
spawn("echo", ["h"], { stdio: ${v("IG")} });`;
const LIT: Record<string, string> = { PIPE: '"pipe"', IG: '"ignore"', IGG: '"ignore"', ENC: '"utf8"', K: '"SIGTERM"', NO: "false", NO2: "false" };

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`S162 proven child_process options keep their bytes (${backend})`, () => {
    test("a const, a const of a const, a cast, parentheses, a boolean const", async () => {
      const proven = (n: string): string => (n === "K" ? `(${n} as "SIGTERM")` : n === "PIPE" ? `((${n}))` : n);
      const a = await binary(CALLS(proven), backend);
      const b = await binary(CALLS((n) => LIT[n]!), backend);
      expect(a.equals(b)).toBe(true);
    }, 120_000);
    test("a `let` is not proven: its call is checked", async () => {
      const let_ = (n: string): string => (n === "ENC" ? "w" : LIT[n]!);
      const a = await binary(CALLS(let_), backend);
      const b = await binary(CALLS((n) => LIT[n]!), backend);
      expect(a.equals(b)).toBe(false);
    }, 120_000);
  });
}
