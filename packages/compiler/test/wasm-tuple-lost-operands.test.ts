/* An operand the lowering leaves out (SEMANTICS.md S168) may push onto the
 * array a tuple is (S164), and `t.length` would not show it. So a program
 * that leaves out an operand with effects keeps its tuples and arrays
 * apart, and S125 judges the copy: refused where the program could tell,
 * and otherwise compiled as it always was. One row per operand that is
 * left out. */
import { defineRows, type Row } from "./u3u4-rows.js";

const COPY = /SC1090 .*COPY.*S125/;
const CHILD = `import { execFile, execFileSync, execSync, spawn, spawnSync } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile);\n`;
const STREAM = `import { Duplex, Readable, Writable } from "node:stream";\n`;
/** One object under both types, and calls that grow it. */
const SHARED = `const t: [number, number] = [1, 2];
const a: number[] = t;
const push = (v = 9): number => { a.push(v); return v; };
const utf8 = (): "utf8" => { push(); return "utf8"; };
const io = (): "ignore" => { push(); return "ignore"; };\n`;
const lost = (id: string, imports: string, src: string): Row =>
  ({ id, entry: "main.ts", refused: COPY, src: `${imports}${SHARED}${src}\nconsole.log(t.length);\nexport {};` });

defineRows("S164 no tuple opens beside a child process's operand that is left out", [
  lost("L01 execSync: encoding", CHILD, `execSync("true", { encoding: utf8() });`),
  lost("L02 execFileSync: maxBuffer", CHILD, `execFileSync("true", [], { maxBuffer: 9000 + push() });`),
  lost("L03 execSync: windowsHide", CHILD, `execSync("true", { windowsHide: push() > 1 });`),
  lost("L04 execSync: killSignal", CHILD, `const k = (): "SIGTERM" => { push(); return "SIGTERM"; };
execSync("true", { killSignal: k() });`),
  lost("L05 execSync: stdio", CHILD, `execSync("true", { stdio: io() });`),
  lost("L06 execSync: shell", CHILD, `execSync("true", { shell: push() > 1 });`),
  lost("L07 execSync: an input that is undefined", CHILD, `execSync("true", { input: void push() });`),
  lost("L08 execSync: two conditional envs", CHILD, `execSync("true", { ...(push() > 1 ? { env: { A: "1" } } : {}), ...(t.length > 1 ? { env: { A: "2" } } : {}) });`),
  lost("L09 spawnSync: encoding", CHILD, `spawnSync("true", [], { encoding: utf8() });`),
  lost("L10 spawnSync: stdio", CHILD, `spawnSync("true", [], { stdio: io() });`),
  lost("L11 spawnSync: one of three stdio", CHILD, `spawnSync("true", [], { stdio: ["ignore", io(), "ignore"] });`),
  lost("L12 spawnSync: killSignal", CHILD, `const k = (): "SIGKILL" => { push(); return "SIGKILL"; };
spawnSync("true", [], { killSignal: k() });`),
  lost("L13 spawnSync: windowsHide", CHILD, `spawnSync("true", [], { windowsHide: push() > 1 });`),
  lost("L14 spawn: stdio", CHILD, `spawn("true", [], { stdio: io() });`),
  lost("L15 spawn: one of three stdio", CHILD, `spawn("true", [], { stdio: ["ignore", io(), "ignore"] });`),
  lost("L16 spawn: windowsHide", CHILD, `spawn("true", [], { stdio: "ignore", windowsHide: push() > 1 });`),
  lost("L17 spawn: a detached a later one overrides", CHILD, `spawn("true", [], { stdio: "ignore", ...(push() > 1 ? { detached: true } : {}), ...(t.length > 5 ? { detached: true } : {}) });`),
  lost("L18 promisified execFile: encoding", CHILD, `const main = async (): Promise<void> => { const { stdout } = await run("true", [], { encoding: utf8() }); console.log(stdout); };
void main();`),
  lost("L19 promisified execFile: maxBuffer", CHILD, `const main = async (): Promise<void> => { const { stdout } = await run("true", [], { maxBuffer: 9000 + push() }); console.log(stdout); };
void main();`),
  lost("L20 promisified execFile: windowsHide", CHILD, `const main = async (): Promise<void> => { const { stdout } = await run("true", [], { windowsHide: push() > 1 }); console.log(stdout); };
void main();`),
  lost("L21 promisified execFile: killSignal", CHILD, `const k = (): "SIGTERM" => { push(); return "SIGTERM"; };
const main = async (): Promise<void> => { const { stdout } = await run("true", [], { killSignal: k() }); console.log(stdout); };
void main();`),
]);

const SINK = `const w = new Writable({ write(c: any, e: any, cb: () => void) { cb(); } });\n`;
defineRows("S164 no tuple opens beside a stream's operand that is left out", [
  lost("L30 write: encoding", STREAM, `${SINK}w.write("a", utf8());`),
  lost("L31 end: encoding", STREAM, `${SINK}w.end("a", utf8());`),
  lost("L32 setDefaultEncoding", STREAM, `${SINK}w.setDefaultEncoding(utf8());`),
  lost("L33 push: encoding", STREAM, `new Readable({ read() {} }).push("a", utf8());`),
  lost("L34 unshift: encoding", STREAM, `new Readable({ read() {} }).unshift("a", utf8());`),
  lost("L35 push: everything, where the encoding is unknown", STREAM, `const s = (): string => { push(); return "a"; };
// @ts-ignore: Node throws on the name
try { new Readable({ read() {} }).push(s(), "nope"); } catch (e) { console.log((e as Error).message); }`),
  lost("L36 defaultEncoding", STREAM, `new Readable({ read() {}, defaultEncoding: utf8(), highWaterMark: t.length });`),
  lost("L37 a highWaterMark that both sides override", STREAM, `new Duplex({ highWaterMark: push(), readableHighWaterMark: 5, read() {}, write(c: any, e: any, cb: () => void) { cb(); }, writableHighWaterMark: t.length });`),
  lost("L38 a subclass's highWaterMark beside an unknown encoding", STREAM, `// @ts-ignore: Node throws on the name
class R extends Readable { constructor() { super({ read() {}, highWaterMark: push(), encoding: "nope" }); } }
try { new R(); } catch (e) { console.log((e as Error).message); }`),
]);

/** A copy no program can tell from the tuple: accepted before tuples opened. */
const READS = `const t: [number, number] = [1, 2];
const sum = (xs: readonly number[]): number => xs.reduce((p, q) => p + q, 0);
let n = 0;
const step = (): number => ++n;\n`;
defineRows("S164 a program that leaves out an operand compiles as it did", [
  { id: "L50 a tuple only read as an array", entry: "main.ts", skips: ["utf8()"],
    src: `${STREAM}${READS}const utf8 = (): "utf8" => { step(); return "utf8"; };
${SINK}w.write("a", utf8());
console.log(sum(t), t.length, t);` },
  { id: "L51 an operand without effects leaves the tuple an array", entry: "main.ts",
    src: `${STREAM}${SHARED}${SINK}const enc = "utf8" as const;
w.write("a", enc);
new Readable({ read() {}, defaultEncoding: enc, highWaterMark: push() });
console.log(t.length, a.length);` },
  { id: "L52 an operand that is evaluated leaves the tuple an array", entry: "main.ts", spawns: true,
    src: `${CHILD}${SHARED}console.log(execSync("pwd", { cwd: push() > 1 ? "/usr" : "/", encoding: "utf8" }), t.length, a.length);` },
]);
