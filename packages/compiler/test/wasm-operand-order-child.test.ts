/* The options a child process takes evaluate once, in source order (those
 * it does not take are not evaluated: SEMANTICS.md S168). What an `env`
 * object holds Node reads in the call, after the last of them; here that is
 * so for process.env, and for a program's own object where the operand that
 * changes it is one the runtime call takes before `env` (S168). The wasm
 * lane's test host starts no processes: there a row compiles, and its
 * emitted order is checked (eval-order-trace.ts, which cannot see when an
 * object's contents are read); wasm-native runs it beside Node.
 *
 * No row may depend on timing: a child reads whatever input it is given
 * (else the parent's write can fail with EPIPE), output is printed whole
 * and not per chunk, a timeout meant to pass is minutes long, and one
 * meant to strike does so long before the child would end. */
import { everywhere, row } from "./child-order-rows.js";
import { defineRows, type Row } from "./u3u4-rows.js";

const ORDER: Row[] = [
  row("X01 execSync: options in source order", `console.log(execSync("pwd; cat", { cwd: root(n > 0), input: "i" + up(), encoding: "utf8" }));
console.log(execSync("pwd; cat", { timeout: 600000 + up(), input: "i" + n, cwd: root(n > 1), encoding: "utf8" }));
console.log(execSync("echo $A; cat", { env: { ...process.env, A: "e" + n }, input: "i" + up(), encoding: "utf8" }));`),
  row("X02 execSync: a conditional env", `console.log(execSync("pwd; echo $A; cat", { cwd: root(n > 0), ...(up() > 0 ? { env: { ...process.env, A: "e" + n } } : {}), input: "i" + up(), encoding: "utf8" }), n);
console.log(execSync("pwd; echo $A", { ...(up() > 9 ? {} : { env: { ...process.env, A: "e" + up() } }), cwd: root(n > 3), encoding: "utf8" }), n);`),
  row("X03 execFileSync: the file and the arguments first", `const sh = (): string => { n++; return "sh"; };
console.log(execFileSync(sh(), ["-c", "pwd; cat; echo " + n + up()], { cwd: root(n > 1), input: "i" + up(), encoding: "utf8" }), n);`),
  row("X04 spawnSync: stdio ahead of the timeout", `const io = (): "ignore" | "inherit" => { n++; return "ignore"; };
console.log(spawnSync("sh", ["-c", "exec sleep 20"], { stdio: io(), timeout: n > 0 ? 100 : 600000 }).status);
console.log(spawnSync("sh", ["-c", "sleep 1"], { timeout: n > 1 ? 100 : 600000, encoding: "utf8" }).status, n);`),
  row("X05 spawn: cwd ahead of env", `show(spawn("sh", ["-c", "pwd; echo $A"], { cwd: root(up() > 0), env: { ...process.env, A: "e" + n }, stdio: ["ignore", "pipe", "pipe"] }));`),
  row("X06 promisified execFile", `const main = async (): Promise<void> => {
  const { stdout: one } = await run("sh", ["-c", "pwd; echo $A"], { env: { ...process.env, A: "e" + n }, cwd: root(up() > 0), timeout: 600000 + up() });
  console.log(one, n);
  const { stdout: two } = await run("sh", ["-c", "pwd; echo $A"], { cwd: root(n > 1), ...(up() > 1 ? { env: { ...process.env, A: "e" + up() + n } } : {}) });
  console.log(two, n);
};
void main();`),
  row("X07 a variable the options write", `n = 1;
const set = (): string => { n++; return "x" + n; };
console.log(execSync("pwd; cat; echo $A", { cwd: root(n > 1), input: set(), env: { ...process.env, A: set() }, timeout: 600000 * n, encoding: "utf8" }), n);`),
  row("X08 the env is made once (#821)", `const env = () => { console.log("env"); return { A: "1", PATH: process.env.PATH! }; };
console.log(execSync("echo $A", { env: env(), cwd: say("cwd", "/"), encoding: "utf8" }), n);
console.log(execSync("echo $A", { ...(say("cond", n > 0) ? { env: env() } : {}), cwd: say("cwd", "/"), encoding: "utf8" }), n);
console.log(execFileSync("sh", ["-c", "echo $A"], { env: env(), timeout: say("timeout", 600000), encoding: "utf8" }), n);`),
];

const INPUT: Row[] = [
  row("I03 an input only narrowing calls undefined (#720)", `let b: string | undefined = undefined;
const put = (): string => { b = "fed"; return "/"; };
console.log(execSync("cat", { input: b, encoding: "utf8" }), n);
console.log(execSync("cat", { cwd: put(), input: b, encoding: "utf8" }));
b = undefined;
put();
console.log(execFileSync("cat", [], { input: (b), encoding: "utf8" }));`),
];

/** Calls that reach code tsinter does not support, as Node never minds. */
const STOPS = `const stop = <T>(v: T): T => { eval("1"); return v; };\n`;
/** The text of its options that are not evaluated, and the program. The
 * order check says nothing of a promisified execFile's (a named stop is
 * part of that call) nor of one on a condition: there only the run tells,
 * which `stop` would end. */
const unread = (id: string, skips: string[], src: string): Row => ({ ...row(id, STOPS + src), skips });
const UNREAD: Row[] = [
  unread("V01 options the call does not take", [`stop(9999)`, `stop(true)`, `stop("utf8" as const)`, `stop("SIGTERM" as const)`], `console.log(execSync("echo a", { maxBuffer: stop(9999), windowsHide: stop(true), encoding: stop("utf8" as const), cwd: root(up() > 1) }));
console.log(execFileSync("pwd", [], { maxBuffer: stop(9999), windowsHide: stop(true), encoding: stop("utf8" as const), cwd: root(up() > 1) }));
console.log(spawnSync("pwd", [], { windowsHide: stop(true), encoding: stop("utf8" as const), timeout: 600000 + up() }).status);
console.log(spawnSync("sleep", ["1"], { killSignal: stop("SIGTERM" as const), encoding: "utf8", timeout: 600000 + up() }).status);
show(spawn("pwd", [], { windowsHide: stop(true), cwd: root(up() > 1), stdio: ["ignore", "pipe", "pipe"] }));`),
  row("V02 options promisified execFile does not take", `${STOPS}const main = async (): Promise<void> => {
  const { stdout } = await run("pwd", [], { maxBuffer: stop(9999), windowsHide: stop(true), encoding: stop("utf8" as const), cwd: root(up() > 0) });
  console.log(stdout, n);
};
void main();`),
  row("V03 an env a later one overrides", `${STOPS}type E = Record<string, string>;
const a: E = { A: "a", PATH: process.env.PATH! };
const b: E = { A: "b", PATH: process.env.PATH! };
const first = n === 0;
console.log(execSync("echo $A", { env: stop(a), ...(first ? { env: b } : {}), cwd: root(up() > 0), encoding: "utf8" }));
console.log(execSync("echo $A", { ...(first ? { env: stop(a) } : {}), ...(first ? { env: b } : {}), cwd: root(up() > 0), encoding: "utf8" }));
console.log(execFileSync("sh", ["-c", "echo $A"], { ...(first ? { env: stop(a) } : {}), ...(first ? { env: b } : {}), encoding: "utf8" }));`),
  unread("V04 an env or a condition before an env that is always there", [`stop(true)`], `type E = Record<string, string>;
const a: E = { A: "a", PATH: process.env.PATH! };
const b: E = { A: "b", PATH: process.env.PATH! };
console.log(execSync("echo $A", { ...(stop(true) ? { env: stop(a) } : {}), env: b, cwd: root(up() > 0), encoding: "utf8" }));
const main = async (): Promise<void> => {
  const { stdout } = await run("sh", ["-c", "echo $A"], { ...(stop(true) ? { env: stop(a) } : {}), env: b, cwd: root(up() > 0) });
  console.log(stdout);
};
void main();`),
  unread("V05 a detached that a later one overrides", [`stop(true)`], `spawn("echo", ["a"], { ...(stop(true) ? { detached: true } : {}), detached: false, cwd: root(up() > 0), stdio: "inherit" }).on("exit", () => {
  spawn("echo", ["b"], { ...(stop(true) ? { detached: true } : {}), ...(up() > 0 ? { detached: false } : {}), stdio: "inherit" });
});`),
  // (Where the later one is not chosen, Node's child gets the earlier one's
  // variables and ours the parent's, S168: these commands use none.)
  row("V06 promisified execFile: an env before a conditional one", `${STOPS}type E = Record<string, string>;
const a: E = { A: "a", PATH: process.env.PATH! };
const b: E = { A: "b", PATH: process.env.PATH! };
const main = async (): Promise<void> => {
  const { stdout: one } = await run("echo", ["one"], { env: stop(a), ...(up() > 9 ? { env: b } : {}) });
  const { stdout: two } = await run("echo", ["two"], { ...(stop(n < 9) ? { env: b } : {}), ...(up() > 9 ? { env: b } : {}) });
  const { stdout: three } = await run("sh", ["-c", "echo $A"], { env: stop(a), ...(up() > 0 ? { env: b } : {}), cwd: root(up() > 9) });
  console.log(one, two, three, n);
};
void main();`),
];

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
  // (Reads through an alias of process.env see a copy (#30), so `{ ...env }`
  // names it itself. Other ways to it: wasm-child-env-value.test.ts.)
  const env = name === "process.env" ? "process.env" : "env";
  const v = (k: string, o: string): Row => row(`N${i + 1}${k} of ${name}`, `${make}\n${everywhere(o)}`);
  return [
    // (spawn's runtime call takes its cwd after env: S168.)
    row(`N${i + 1}a a change after env shows of ${name}`, `${make}\n${everywhere(`env: ${env}, cwd: cwd(),`, name === "process.env")}`),
    v("b a change before env shows", `cwd: cwd(), env: ${env},`),
    v("c a change after a conditional env shows", `...(n >= 0 ? { env: ${env} } : {}), cwd: cwd(),`),
    v("d a change after a real copy does not", `env: { ...${env} }, cwd: cwd(),`),
    v("e a change after a conditional real copy does not", `...(n >= 0 ? { env: { ...${env}, X: "1" } } : {}), cwd: cwd(),`),
  ];
});
const PICKS: Row[] = [
  row("P01 a change by the timeout before env, and by the input and the cwd after it", `const env: Record<string, string> = { A: "0", PATH: process.env.PATH! };
const set = <T>(v: T): T => { env.A = "" + up(); return v; };
console.log(execSync("echo $A", { timeout: set(600000), env, encoding: "utf8" }));
console.log(execSync("echo $A; cat", { env, input: set("i"), encoding: "utf8" }));
show(spawn("sh", ["-c", "echo $A"], { cwd: set("/"), env, stdio: ["ignore", "pipe", "pipe"] }));`),
  row("P02 a change by a sequence, as #873 has it", `process.env.MODE = "dev";
console.log(execSync("echo $MODE", { env: process.env, timeout: (n++, process.env.MODE = "prod", 600000), encoding: "utf8" }).trim());`),
  row("P03 a variable set to another object keeps the first", `type E = Record<string, string>;
const one: E = { A: "one", PATH: process.env.PATH! };
const two: E = { A: "two", PATH: process.env.PATH! };
let cur = one;
const reset = (): void => { cur = one; one.A = "one"; };
const cwd = (): string => { one.A = "one, changed"; cur = two; return "/"; };
${everywhere("env: cur, cwd: cwd(),", false)}
// (spawn copies an own env before its cwd, S168: here only the variable changes.)
const next = (): string => { cur = two; return "/"; };
void go().then(() => { reset(); show(spawn("sh", ["-c", S], { env: cur, cwd: next(), stdio: ["ignore", "pipe", "pipe"] })); });`),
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
// (No calls: they are asked from the last back, and only as far as needed.)
const yes = n === 0;
const no = n > 0;
const S = "echo $A-$B";
console.log(execSync(S, { env: d, ...(yes ? { env: a } : {}), ...(no ? { env: b } : {}), cwd: cwd(), encoding: "utf8" }), n);
console.log(execSync(S, { ...(yes ? { env: a } : {}), ...(no ? {} : { env: b }), cwd: cwd(), encoding: "utf8" }), n);
console.log(execSync(S, { ...(yes ? { env: a } : {}), env: d, ...(no ? { env: b } : {}), cwd: cwd(), encoding: "utf8" }), n);
console.log(execFileSync("sh", ["-c", S], { ...(yes ? { env: a } : {}), ...(no ? { env: b } : {}), cwd: cwd(), encoding: "utf8" }), n);`),
  row("P06 a stdio slot made by a call that changes the env", `const env: Record<string, string> = { A: "1", PATH: process.env.PATH! };
const fd = (): number => { env.A = "2"; return 1; };
spawn("sh", ["-c", "echo $A"], { env, stdio: ["ignore", fd(), "inherit"] });`),
];

/** A getter, for which execSync has always copied its env at its place. */
const GETTER = `const G = { get g(): string { return "/"; } }; console.log(G.g);\n`;
/** Programs that a read of the env's contents in the call would stop. */
const LATER_WRITES: Row[] = ["", GETTER].flatMap((getter, i) => [
  row(`Q${i}1 a name deleted that the type says is there`, `${getter}process.env.STAGE = "dev";
const later = <T>(v: T): T => { delete process.env.STAGE; return v; };
const S = "echo [$STAGE]";
console.log(execSync(S, { env: process.env as { STAGE: string }, cwd: later("/"), encoding: "utf8" }));
process.env.STAGE = "dev";
console.log(execSync(S, { env: process.env as { STAGE: string }, timeout: later(600000), encoding: "utf8" }));
process.env.STAGE = "dev";
console.log(execSync(S, { env: process.env as Record<string, string>, timeout: later(600000), encoding: "utf8" }));`),
  row(`Q${i}2 undefined written into the program's own object, through any`, `${getter}type N = { STAGE: string; NEW: string };
const o: N = { STAGE: "w", NEW: "n" };
const later = <T>(v: T): T => { (o as any).NEW = undefined; console.log("later"); return v; };
console.log(execSync("cat >/dev/null; echo hi", { encoding: "utf8", env: o as Record<string, string | undefined>, ${getter === "" ? "timeout: later(600000)" : 'cwd: later("/")'} }));`),
]);

/** An own object whose string field, or entry, holds undefined: Node leaves
 * that one out. `later` writes it, ahead of `env`. */
const HOLDS = `type N = { STAGE: string; NEW: string; PATH: string };
const o: N = { STAGE: "w", NEW: "n", PATH: process.env.PATH! };
const reset = (): void => { o.STAGE = "w"; o.NEW = "n"; };
const later = <T>(v: T): T => { (o as any).NEW = undefined; return v; };
const S = "echo [\${STAGE-none}][\${NEW-none}]";\n`;
const UNDEFINED: Row[] = ["Record<string, string | undefined>", "Record<string, string>", "{ STAGE: string }", "N"].flatMap((type, i) => [
  row(`T${i}1 undefined in a string field, env as ${type}`, `${HOLDS}const main = async (): Promise<void> => {
  console.log(execSync(S, { timeout: later(600000), env: o as ${type}, encoding: "utf8" })); reset();
  console.log(execSync(S, { cwd: later("/"), env: o as ${type}, encoding: "utf8" })); reset();
  console.log(execFileSync("sh", ["-c", S], { timeout: later(600000), env: o as ${type}, encoding: "utf8" })); reset();
  console.log(execSync(S, { timeout: later(600000), ...(n === 0 ? { env: o as ${type} } : {}), encoding: "utf8" })); reset();
  const { stdout } = await run("sh", ["-c", S], { timeout: later(600000), env: o as ${type} }); console.log(stdout); reset();
  show(spawn("sh", ["-c", S], { cwd: later("/"), env: o as ${type}, stdio: ["ignore", "pipe", "pipe"] }));
};
void main();`),
  row(`T${i}2 the same in a program with a getter`, `${GETTER}${HOLDS}console.log(execSync(S, { cwd: later("/"), env: o as ${type}, encoding: "utf8" })); reset();
console.log(execFileSync("sh", ["-c", S], { timeout: later(600000), env: o as ${type}, encoding: "utf8" }));`),
]);
UNDEFINED.push(
  row("T41 undefined in an entry of a Record", `const env: Record<string, string> = { A: "1", B: "2", PATH: process.env.PATH! };
const later = <T>(v: T): T => { (env as any).B = undefined; return v; };
console.log(execSync("echo $A[\${B-none}]", { timeout: later(600000), env, encoding: "utf8" }));
console.log(execSync("echo $A[\${B-none}]", { env: { ...env, C: "3" }, encoding: "utf8" }));
console.log(execSync("echo $A[\${B-none}]", { env: { ...process.env, ...env }, encoding: "utf8" }));`),
  row("T42 null in an entry is the text null, undefined beside it is left out", `const env: Record<string, string | null | undefined> = { A: null, B: undefined, C: "c", PATH: process.env.PATH! };
// @ts-ignore no such env
console.log(execSync("echo [\${A-none}][\${B-none}][\${C-none}]", { env, encoding: "utf8" }));
const f: { A: string | null; PATH: string } = { A: n > 5 ? "x" : null, PATH: process.env.PATH! };
// @ts-ignore no such env
console.log(execFileSync("sh", ["-c", "echo [\${A-none}]"], { env: f, encoding: "utf8" }));`),
);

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
defineRows("an operand a child process does not take is not evaluated", UNREAD);
defineRows("a child process's env is read in the call", ENV);
defineRows("which env a child process gets", PICKS);
defineRows("a later option writes into the env", LATER_WRITES);
defineRows("undefined in the program's own env object", UNDEFINED);
defineRows("a new directory's path is read before its mode", FILES);
