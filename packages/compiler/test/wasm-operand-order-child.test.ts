/* The options of a child process evaluate once, in source order, and what
 * the `env` object holds is read in the call, after the last of them. The
 * wasm lane's test host starts no processes: there a row compiles, and its
 * emitted order is checked (eval-order-trace.ts, which cannot see when an
 * object's contents are read); wasm-native runs it beside Node.
 *
 * No row may depend on timing: a child reads whatever input it is given
 * (else the parent's write can fail with EPIPE), output is printed whole
 * and not per chunk, a timeout meant to pass is minutes long, and one
 * meant to strike does so long before the child would end. */
import { defineRows, type Row } from "./u3u4-rows.js";

const CHILD = `import { type ChildProcess, execFile, execFileSync, execSync, spawn, spawnSync } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile);
let n = 0;
const up = (): number => ++n;
const root = (deep: boolean): string => (deep ? "/usr" : "/");
const say = <T>(tag: string, v: T): T => { n++; console.log(tag); return v; };
const show = (c: ChildProcess): void => {
  let all = "";
  c.stdout?.on("data", (d) => { all += d.toString(); });
  c.stdout?.on("end", () => { console.log(all.trim(), n); });
};\n`;
const row = (id: string, src: string): Row => ({ id, entry: "main.ts", src: `${CHILD}${src}\nexport {};`, spawns: true });

const ORDER: Row[] = [
  row("X01 execSync: options in source order", `console.log(execSync("pwd; cat", { cwd: root(n > 0), input: "i" + up(), encoding: "utf8" }));
console.log(execSync("pwd; cat", { timeout: 600000 + up(), input: "i" + n, cwd: root(n > 1), encoding: "utf8" }));
console.log(execSync("echo $A; cat", { env: { ...process.env, A: "e" + n }, input: "i" + up(), encoding: "utf8" }));`),
  row("X02 execSync: a conditional env, and options nothing takes", `console.log(execSync("pwd; echo $A; cat", { cwd: root(n > 0), ...(up() > 0 ? { env: { ...process.env, A: "e" + n } } : {}), input: "i" + up(), encoding: "utf8" }));
const utf8 = (): "utf8" => { n++; return "utf8"; };
console.log(execSync("pwd", { maxBuffer: 9000 * up(), encoding: utf8(), cwd: root(n > 3) }), n);`),
  row("X03 execFileSync: the file and the arguments first", `const sh = (): string => { n++; return "sh"; };
console.log(execFileSync(sh(), ["-c", "pwd; cat; echo " + n + up()], { cwd: root(n > 1), input: "i" + up(), encoding: "utf8" }), n);`),
  row("X04 spawnSync: stdio ahead of the timeout", `const io = (): "ignore" | "inherit" => { n++; return "ignore"; };
const utf8 = (): "utf8" => { n++; return "utf8"; };
console.log(spawnSync("sh", ["-c", "exec sleep 20"], { stdio: io(), timeout: n > 0 ? 100 : 600000 }).status);
console.log(spawnSync("sh", ["-c", "sleep 1"], { timeout: n > 1 ? 100 : 600000, encoding: utf8() }).status, n);`),
  row("X05 spawn: cwd ahead of env", `show(spawn("sh", ["-c", "pwd; echo $A"], { cwd: root(up() > 0), env: { ...process.env, A: "e" + n }, windowsHide: up() > 1, stdio: ["ignore", "pipe", "pipe"] }));`),
  row("X06 promisified execFile", `const main = async (): Promise<void> => {
  const { stdout: one } = await run("sh", ["-c", "pwd; echo $A"], { env: { ...process.env, A: "e" + n }, cwd: root(up() > 0), timeout: 600000 + up() });
  console.log(one, n);
  const { stdout: two } = await run("sh", ["-c", "pwd; echo $A"], { cwd: root(n > 2), maxBuffer: 9000 * up(), ...(n > 1 ? { env: { ...process.env, A: "e" + up() + n } } : {}) });
  console.log(two, n);
};
void main();`),
  row("X07 a variable the options write", `n = 1;
const set = (): string => { n++; return "x" + n; };
console.log(execSync("pwd; cat; echo $A", { cwd: root(n > 1), input: set(), env: { ...process.env, A: set() }, timeout: 600000 * n, encoding: "utf8" }), n);`),
  row("X08 each option prints once, and the env is made once (#821)", `const env = () => { console.log("env"); return { A: "1", PATH: process.env.PATH! }; };
console.log(execSync("echo $A", { windowsHide: say("hide", true), env: env(), maxBuffer: say("max", 9999), cwd: say("cwd", "/"), encoding: say("enc", "utf8" as const) }), n);
console.log(execSync("echo $A", { maxBuffer: say("max", 9999), ...(say("cond", n > 0) ? { env: env() } : {}), windowsHide: say("hide", true), encoding: "utf8" }), n);
console.log(execFileSync("sh", ["-c", "echo $A"], { windowsHide: say("hide", true), env: env(), maxBuffer: say("max", 9999), encoding: "utf8" }), n);`),
];

const INPUT: Row[] = [
  row("I01 an input that is undefined by its type still runs", `const none = (): undefined => { n++; return undefined; };
console.log(execSync("pwd; cat", { input: none(), cwd: root(n > 0), encoding: "utf8" }), n);
console.log(execFileSync("sh", ["-c", "pwd; cat"], { input: none(), cwd: root(n > 1), encoding: "utf8" }), n);`),
  row("I02 getters supply the encoding and an undefined input (#860)", `const o = { get e(): "utf8" { n++; return "utf8"; }, get i(): undefined { n++; return undefined; } };
console.log(execSync("echo a", { encoding: o.e, input: o.i }), n);
console.log(execFileSync("echo", ["a"], { input: o.i, encoding: o.e }), n);`),
  row("I03 an input only narrowing calls undefined (#720)", `let b: string | undefined = undefined;
const put = (): string => { b = "fed"; return "/"; };
console.log(execSync("cat", { input: b, encoding: "utf8" }), n);
console.log(execSync("cat", { cwd: put(), input: b, encoding: "utf8" }));
b = undefined;
put();
console.log(execFileSync("cat", [], { input: (b), encoding: "utf8" }));
const o: { i?: string } = {};
o.i = undefined;
const fill = (): void => { o.i = "filled"; };
fill();
console.log(execSync("cat", { input: o.i, encoding: "utf8" }));`),
];

/** Every way to call, with these options, a shell that prints $A-$B; `o`
 * ends in a comma or is empty. spawn takes no conditional spread beside a
 * piped stdio (refused by name), so those options leave it out. */
const everywhere = (o: string): string => `const S = "echo $A-$B; pwd";
const go = async (): Promise<void> => {
  reset(); console.log("execSync", execSync(S, { ${o} encoding: "utf8" }).trim());
  reset(); console.log("execFileSync", execFileSync("sh", ["-c", S], { ${o} encoding: "utf8" }).trim());
  reset(); const { stdout } = await run("sh", ["-c", S], { ${o} encoding: "utf8" }); console.log("execFile", stdout.trim());
  ${o.includes("...(") ? "" : 'reset(); show(spawn("sh", ["-c", S], { ' + o + ' stdio: ["ignore", "pipe", "pipe"] }));'}
};
void go();`;
/** An `env` object, what puts it back, and a cwd that changes it. */
const OBJECTS: Record<string, string> = {
  "process.env": `const env = process.env; const reset = (): void => { process.env.A = "1"; process.env.B = "1"; };
const cwd = (): string => { process.env.A = "2"; delete process.env.B; return "/"; };`,
  "a Record": `const env: Record<string, string> = { A: "1", B: "1", PATH: process.env.PATH! }; const reset = (): void => { env.A = "1"; env.B = "1"; };
const cwd = (): string => { env.A = "2"; delete env.B; return "/"; };`,
  "a plain object": `const env = { A: "1", B: "1", PATH: process.env.PATH! }; const reset = (): void => { env.A = "1"; env.B = "1"; };
const cwd = (): string => { env.A = "2"; env.B = ""; return "/"; };`,
};
const ENV: Row[] = Object.entries(OBJECTS).flatMap(([name, make], i) => {
  // The alias of process.env is a copy (#30): the options name it itself.
  const env = name === "process.env" ? "process.env" : "env";
  const v = (k: string, o: string): Row => row(`N${i + 1}${k} of ${name}`, `${make}\n${everywhere(o)}`);
  return [
    v("a a change after env shows", `env: ${env}, cwd: cwd(),`),
    v("b a change before env shows", `cwd: cwd(), env: ${env},`),
    v("c a change after a conditional env shows", `...(n >= 0 ? { env: ${env} } : {}), cwd: cwd(),`),
    v("d a change after a real copy does not", `env: { ...${env} }, cwd: cwd(),`),
    v("e a change after a conditional real copy does not", `...(n >= 0 ? { env: { ...${env}, X: "1" } } : {}), cwd: cwd(),`),
  ];
});
const PICKS: Row[] = [
  row("P01 a change by the timeout, the input, maxBuffer and windowsHide", `const env: Record<string, string> = { A: "0", PATH: process.env.PATH! };
const set = <T>(v: T): T => { env.A = "" + up(); return v; };
console.log(execSync("echo $A", { env, timeout: set(600000), encoding: "utf8" }));
console.log(execSync("echo $A; cat", { env, input: set("i"), encoding: "utf8" }));
console.log(execSync("echo $A", { env, maxBuffer: set(9999), encoding: "utf8" }));
console.log(execSync("echo $A", { env, windowsHide: set(true), encoding: "utf8" }));
show(spawn("sh", ["-c", "echo $A"], { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: set(true) }));`),
  row("P02 a change by a sequence, as #873 has it", `process.env.MODE = "dev";
console.log(execSync("echo $MODE", { env: process.env, timeout: (n++, process.env.MODE = "prod", 600000), encoding: "utf8" }).trim());
const e: Record<string, string> = { MODE: "dev", PATH: process.env.PATH ?? "" };
console.log(execSync("echo $MODE", { env: e, timeout: (n++, e.MODE = "prod", 600000), encoding: "utf8" }).trim());`),
  row("P03 a variable set to another object keeps the first", `type E = Record<string, string>;
const one: E = { A: "one", PATH: process.env.PATH! };
const two: E = { A: "two", PATH: process.env.PATH! };
let cur = one;
const reset = (): void => { cur = one; one.A = "one"; };
const cwd = (): string => { one.A = "one, changed"; cur = two; return "/"; };
${everywhere("env: cur, cwd: cwd(),")}`),
  row("P04 process.env chosen by a ternary, by ??, by a call and in a sequence", `type E = Record<string, string | undefined>;
const other: E = { A: "other", PATH: process.env.PATH };
const none: E | undefined = n > 5 ? other : undefined;
const get = () => process.env;
const cwd = (): string => { process.env.A = "" + up(); other.A = "other" + n; return "/"; };
console.log(execSync("echo $A", { env: n === 0 ? process.env : other, cwd: cwd(), encoding: "utf8" }));
console.log(execSync("echo $A", { env: n === 0 ? process.env : other, cwd: cwd(), encoding: "utf8" }));
console.log(execSync("echo $A", { env: none ?? process.env, cwd: cwd(), encoding: "utf8" }));
console.log(execSync("echo $A", { env: get(), cwd: cwd(), encoding: "utf8" }));
console.log(execSync("echo $A", { env: (n++, process.env), cwd: cwd(), encoding: "utf8" }), n);`),
  row("P05 the last env whose condition holds wins", `type E = Record<string, string>;
const a: E = { A: "a", B: "", PATH: process.env.PATH! };
const b: E = { A: "b", B: "", PATH: process.env.PATH! };
const d: E = { A: "d", B: "", PATH: process.env.PATH! };
const reset = (): void => { a.B = ""; b.B = ""; d.B = ""; };
const cwd = (): string => { a.B = "1"; b.B = "2"; d.B = "3"; return "/"; };
const yes = (): boolean => up() > 0;
const no = (): boolean => up() < 0;
const S = "echo $A-$B";
const main = async (): Promise<void> => {
  console.log(execSync(S, { env: d, ...(yes() ? { env: a } : {}), ...(no() ? { env: b } : {}), cwd: cwd(), encoding: "utf8" }), n);
  console.log(execSync(S, { ...(yes() ? { env: a } : {}), ...(no() ? {} : { env: b }), cwd: cwd(), encoding: "utf8" }), n);
  console.log(execSync(S, { ...(yes() ? { env: a } : {}), env: d, ...(no() ? { env: b } : {}), cwd: cwd(), encoding: "utf8" }), n);
  const { stdout: one } = await run("sh", ["-c", S], { env: d, ...(no() ? { env: a } : {}), cwd: cwd() });
  const { stdout: two } = await run("sh", ["-c", S], { ...(yes() ? { env: a } : {}), ...(no() ? { env: b } : {}), cwd: cwd() });
  console.log(one, two, n);
};
void main();`),
  row("P06 a stdio slot made by a call that changes the env", `const env: Record<string, string> = { A: "1", PATH: process.env.PATH! };
const fd = (): number => { env.A = "2"; return 1; };
spawn("sh", ["-c", "echo $A"], { env, stdio: ["ignore", fd(), "inherit"] });`),
];

const FILES: Row[] = [
  // The wasm test host has no files to make, so this one runs where the
  // child processes do.
  row("F01 fs.promises.mkdir, recursive, with a mode", `import * as fs from "node:fs";
const dir = fs.mkdtempSync("/tmp/tsinter-order-");
await fs.promises.mkdir(dir + "/a" + n++ + "/b", { recursive: true, mode: 0o700 + n });
console.log(execSync("stat -c %a a0/b", { cwd: dir, encoding: "utf8" }), n);
let at = dir + "/one";
const mode = (): number => { at = dir + "/two"; return 0o700; };
await fs.promises.mkdir(at, { recursive: true, mode: mode() });
console.log(fs.readdirSync(dir).sort().join());
fs.rmSync(dir, { recursive: true });`),
];

defineRows("a child process's options evaluate once, in source order", ORDER);
defineRows("a child process's input", INPUT);
defineRows("a child process's env is read in the call", ENV);
defineRows("which env a child process gets", PICKS);
defineRows("a new directory's path is read before its mode", FILES);
