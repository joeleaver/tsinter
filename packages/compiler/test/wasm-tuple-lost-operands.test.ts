/* An operand the lowering leaves out (SEMANTICS.md S168) may push onto the
 * array a tuple is (S164), and `t.length` would not show it. So a program
 * that leaves out an operand with effects keeps its tuples and arrays
 * apart, and S125 judges the copy: refused where the program could tell,
 * and otherwise compiled as it always was. One row per operand that is
 * left out, and one per kind of code that runs with no call in the source
 * (a class's computed name and an http2 server's options are refused for
 * other reasons first). */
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

/** Code that runs with no call in the operand. */
const IT = `const it = { *[Symbol.iterator](): Generator<number> { push(); yield 1; } };\n`;
const TS = `class Str { toString(): string { push(); return "9000"; } }
class Num { valueOf(): number { push(); return 9000; } }
const str: any = new Str(), num: any = new Num();\n`;
const JS = `import { Readable } from "node:stream";
/** @type {[number, number]} */
const t = [1, 2];
/** @type {number[]} */
const a = t;
const s = () => { a.push(9); return Readable.from(["a"]); };\n`;
defineRows("S164 no tuple opens beside a left-out operand that runs code with no call", [
  lost("L40 an iterator: maxBuffer", CHILD, `${IT}execSync("true", { maxBuffer: 9000 + [...it].length });`),
  lost("L41 an iterator: encoding", CHILD, `${IT}execSync("true", { encoding: [...it].length > 5 ? "utf8" : "utf8" });`),
  lost("L42 an iterator: windowsHide", CHILD, `${IT}spawnSync("true", [], { windowsHide: [...it].length > 5 });`),
  lost("L43 an iterator: a stream's encoding", STREAM, `${IT}${SINK}w.write("a", [...it].length > 5 ? "utf8" : "utf8");`),
  lost("L44 a template's toString", CHILD, `${TS}execSync("true", { windowsHide: \`${"$"}{str}\` === "" });`),
  lost("L45 a sum's toString", CHILD, `${TS}execSync("true", { windowsHide: "" + str === "" });`),
  lost("L46 a comparison's valueOf", CHILD, `${TS}execSync("true", { windowsHide: num > 9001 });`),
  lost("L47 a class's static block", CHILD, `execSync("true", { windowsHide: typeof class { static { push(); } } === "string" });`),
  lost("L48 a class's static field", CHILD, `execSync("true", { windowsHide: typeof class { static n = push(); } === "string" });`),
  lost("L50 a tagged template", CHILD, `function tag(_: TemplateStringsArray): boolean { push(); return true; }
execSync("true", { windowsHide: tag\`x\` });`),
  lost("L51 await", CHILD, `const then = async (): Promise<boolean> => { push(); return true; };
const main = async (): Promise<void> => { execSync("true", { windowsHide: await then() }); };
void main();`),
  lost("L54 a getter, read by a member", CHILD, `const o = { get enc(): "utf8" { push(); return "utf8"; } };
spawnSync("true", [], { encoding: o.enc });`),
  lost("L55 a getter, read by a spread of a literal", CHILD, `spawnSync("true", [], { encoding: typeof { ...{ get x(): number { push(); return 1; } } } === "string" ? "utf8" : "utf8" });`),
  lost("L56 a variable that no longer holds the string it was tested for", CHILD, `class V { valueOf(): number { push(); return 9; } toString(): string { push(); return "9"; } }
let v: string | V = "a"; const set = (): void => { v = new V(); }; set();
spawnSync("true", [], { windowsHide: \`${"$"}{v}\` === "" });`),
  lost("L57 void of a conversion", "", `const num = { valueOf(): number { push(); return 1; } };
const u = void +num; console.log(u);`),
  { id: "L52 Readable.toWeb with an unknown type", entry: "main.mjs", refused: COPY,
    src: `${JS}try { Readable.toWeb(s(), { type: "nope" }); } catch (e) { console.log("threw"); }\nconsole.log(t.length);` },
  { id: "L58 an option key Node does not document", entry: "main.mjs", refused: COPY,
    src: `import * as qs from "node:querystring";
/** @type {[number, number]} */
const t = [1, 2];
/** @type {number[]} */
const a = t;
const push = () => { a.push(9); };
class V { valueOf() { push(); return 1; } }
/** @type {any} */
const v = new V();
if (t.length > 5) push();
console.log(qs.parse("a=1", "&", "=", { wibble: +v }).a, t.length);` },
  lost("L53 http2.connect: an option", `import { connect } from "node:http2";\n`, `const c = connect("http://127.0.0.1:1", { maxSessionMemory: push() });
c.on("error", () => {}); c.destroy();`),
]);

/** A copy no program can tell from the tuple: accepted before tuples opened. */
const READS = `const t: [number, number] = [1, 2];
const sum = (xs: readonly number[]): number => xs.reduce((p, q) => p + q, 0);
let n = 0;
const step = (): number => ++n;\n`;
defineRows("S164 a program that leaves out an operand compiles as it did", [
  { id: "L60 a tuple only read as an array", entry: "main.ts", skips: ["utf8()"],
    src: `${STREAM}${READS}const utf8 = (): "utf8" => { step(); return "utf8"; };
${SINK}w.write("a", utf8());
console.log(sum(t), t.length, t);` },
  { id: "L66 BigInt of the length ahead of a write to the copy", entry: "main.ts", skips: ["utf8()"],
    src: `${STREAM}${READS}const utf8 = (): "utf8" => { step(); return "utf8"; };
${SINK}w.write("a", utf8());
const a: number[] = t;
console.log(BigInt(t.length), -BigInt(t.length), ~BigInt(t.length));
a.push(3); console.log(a.length, a);` },
  { id: "L67 the same where the copy is made for a union", entry: "main.ts",
    src: `const t: [number, number] = [1, 2];
const a: number[] | null = t;
console.log(BigInt(t.length)); a!.push(3); console.log(a!.length);
const m: [number, string] = [1, "x"]; const b: (number | string)[] = m;
console.log(BigInt(m.length)); b[0] = 7; console.log(b);
const f = (xs?: number[]): void => { xs!.push(3); console.log(xs!.length); };
const o: [number, number] = [1, 2]; console.log(BigInt(o.length)); f(o); export {};` },
  { id: "L61 an operand without effects leaves the tuple an array", entry: "main.ts",
    src: `${STREAM}${SHARED}${SINK}const enc = "utf8" as const;
w.write("a", enc);
new Readable({ read() {}, defaultEncoding: enc, highWaterMark: push() });
console.log(t.length, a.length);` },
  { id: "L62 an operand that is evaluated leaves the tuple an array", entry: "main.ts", spawns: true,
    src: `${CHILD}${SHARED}console.log(execSync("pwd", { cwd: push() > 1 ? "/usr" : "/", encoding: "utf8" }), t.length, a.length);` },
  { id: "L65 a getter that is run though its value is not used", entry: "main.ts", spawns: true,
    src: `${CHILD}${SHARED}const o = { get hide(): boolean { return push() > 100; } };
execSync("true", { windowsHide: o.hide });
console.log(t.length, a.length);` },
  { id: "L63 left-out operands that run no code leave the tuple an array", entry: "main.ts", spawns: true,
    src: `${CHILD}${SHARED}const MB = 1024 * 1024;
const enc = "utf8";
const opts: { encoding: "utf8"; hide?: boolean } = { encoding: "utf8" };
let quiet = true;
execSync("true", { encoding: "utf8" });
execSync("true", { encoding: enc, maxBuffer: 10 * MB, windowsHide: !quiet });
execSync("true", { encoding: opts.encoding, windowsHide: opts.hide ?? (quiet ? true : false) });
execSync("true", { encoding: opts["encoding"], windowsHide: \`${"$"}{enc}-${"$"}{MB}\`.length > 99 || typeof quiet === "string" });
spawnSync("true", [], { encoding: enc as "utf8", killSignal: "SIGTERM", windowsHide: quiet && t.length > 1 });
a.push(3);
console.log(t.length, a.length, t[0]);` },
  { id: "L64 a stream's, too", entry: "main.ts",
    src: `${STREAM}${SHARED}${SINK}const opts: { encoding: "utf8" } = { encoding: "utf8" };
w.write("a", opts.encoding);
w.setDefaultEncoding("utf8");
w.end("b", (opts.encoding)!);
new Readable({ read() {}, defaultEncoding: opts.encoding, highWaterMark: push() });
console.log(t.length, a.length);` },
]);
