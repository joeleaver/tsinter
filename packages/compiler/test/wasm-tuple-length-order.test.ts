/* The operands around a tuple's length run in JavaScript's order
 * (SEMANTICS.md S164). A tuple that shares its storage with an array has a
 * length any call can change, so a lowering that evaluates an operand
 * early, late or twice answers with the wrong one. Each row is a program
 * that did, compared with Node on both lanes; where the same reordering
 * shows without a tuple, a row says so with a plain variable or a trace.
 * defineRows (u3u4-rows.ts) also checks the emitted order of every row
 * against its source (eval-order-trace.ts); the last tests here check
 * that check. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript5";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { lengthOrderFaults, traceEvaluation, type Walk } from "./eval-order-trace.js";
import { defineRows, type Row } from "./u3u4-rows.js";

/** One object under both types, and calls that grow it. */
const SHARED = `const t: [number, number] = [1, 2];
const a: number[] = t;
const push = (v = 9): number => { a.push(v); return v; };
const say = <T>(tag: string, v: T): T => { console.log(tag); return v; };
`;
const EVENTS = `import { EventEmitter } from "node:events";\n`;
const STREAM = `import { Duplex, Readable, Transform, Writable } from "node:stream";\n`;
const FSP = `import { promises as fsp } from "node:fs";
const NO = "/nonexistent-tuple-order/f";
const why = async (p: () => Promise<void>): Promise<void> => { try { await p(); console.log("ok"); } catch (e) { console.log((e as Error).message); } };\n`;
const row = (id: string, src: string, imports = ""): Row => ({ id, entry: "main.ts", src: `${imports}${SHARED}${src}\nexport {};` });

const EMIT: Row[] = [
  row("E01 the receiver of emit runs before the arguments", `const em = new EventEmitter();
em.on("a", (n: number, m: number) => console.log(n, m));
const g = () => { push(); return em; };
console.log(g().emit("a", t.length, push()), g().emit("a", push(), t.length));`, EVENTS),
  row("E02 emit with a name known only at run time", `const em = new EventEmitter();
em.on("x1", (n: number, m: number) => console.log(n, m));
const g = () => { push(); return em; };
const name = (s: string): string => { push(); return s; };
g().emit(name("x1"), t.length, push());
g().emit(name("x" + 1), push(), t.length);`, EVENTS),
  row("E03 a dynamic emitter's receiver under a literal name", `const em = new EventEmitter();
const on = (n: string): void => { em.on(n, (k: number) => console.log(n, k)); };
on("a"); on("b");
const g = () => { push(); return em; };
g().emit("a", t.length);`, EVENTS),
  row("E04 a receiver that throws: no argument runs", `const em = new EventEmitter();
em.on("a", (n: number) => console.log(n));
const bad = (): EventEmitter => { throw new Error("receiver"); };
try { bad().emit("a", say("argument", 1)); } catch (e) { console.log((e as Error).message); }
em.emit("a", t.length);`, EVENTS),
  row("E05 the receiver and an argument print", `const em = new EventEmitter();
em.on("a", (n: number) => console.log(n));
say("receiver", em).emit("a", say("argument", 1));`, EVENTS),
];

const STREAMS: Row[] = [
  row("O01 a callback made ahead of highWaterMark", `const wf = () => { push(); return (c: any, e: any, cb: any) => { cb(); }; };
const w = new Writable({ write: wf(), highWaterMark: t.length });
const rf = () => { push(); return (n: number) => {}; };
const r = new Readable({ read: rf(), highWaterMark: t.length });
console.log(w.writableHighWaterMark, r.readableHighWaterMark);`, STREAM),
  row("O02 Transform and Duplex, both marks", `const tf = () => { push(); return (c: any, e: any, cb: any) => { cb(); }; };
const x = new Transform({ readableHighWaterMark: t.length, transform: tf(), writableHighWaterMark: t.length });
const rf = () => { push(); return (n: number) => {}; };
const d = new Duplex({ write: tf(), read: rf(), highWaterMark: t.length });
console.log(x.readableHighWaterMark, x.writableHighWaterMark, d.readableHighWaterMark, d.writableHighWaterMark);`, STREAM),
  row("O03 a subclass's super(options)", `const wf = () => { push(); return (c: any, e: any, cb: any) => { cb(); }; };
class W extends Writable { constructor() { super({ write: wf(), highWaterMark: t.length }); } }
console.log(new W().writableHighWaterMark);`, STREAM),
  row("O04 options with a variable: in order, once each", `let n = 1;
const wf = () => { n++; return (c: any, e: any, cb: any) => { cb(); }; };
const w = new Writable({ write: wf(), highWaterMark: n });
const d = new Duplex({ highWaterMark: say("mark", ++n), read() {}, write: say("write", (c: any, e: any, cb: any) => { cb(); }) });
console.log(n, w.writableHighWaterMark, d.readableHighWaterMark, d.writableHighWaterMark);`, STREAM),
  row("O05 options in a const were evaluated with it", `const wf = () => { push(); return (c: any, e: any, cb: any) => { cb(); }; };
const o = { write: wf(), highWaterMark: t.length };
push();
const w = new Writable(o);
console.log(w.writableHighWaterMark, t.length);
let n = 5;
const p = { read() {}, highWaterMark: n, autoDestroy: n > 3 };
n = 1;
class R extends Readable { constructor() { super(p); } }
console.log(new Readable(p).readableHighWaterMark, new R().readableHighWaterMark);`, STREAM),
];

const WRITES: Row[] = [
  row("W01 a typed array from a call, at a length", `const u = new Uint8Array(12);
const f = new Float64Array(12);
const g = () => { push(); return u; };
const h = () => { push(); return f; };
g()[t.length] = push(4);
h()[t.length] = push(5) + t.length;
g()[t.length] += push(6);
console.log(Array.from(u).join(), Array.from(f).join());`),
  row("W02 a dynamic receiver from a call, at a length", `const d: any = JSON.parse('{"n":[0,0,0,0,0,0,0,0,0,0,0]}');
const g = (): any => { push(); return d; };
g().n[t.length] = push(4);
g()["x" + t.length] = push(5) + t.length;
g().n[t.length] += push(6);
console.log(d.n, Object.keys(d));`),
  row("W03 a typed array the right side replaces", `const u = new Uint8Array(4);
const v = new Uint8Array(4);
let w = u;
let i = 1;
w[i] = (w = v, i = 2, 7);
console.log(Array.from(u).join(), Array.from(v).join());
say("array", u)[say("index", 3)] = say("value", 8);
console.log(Array.from(u).join());`),
];

const CONSTRUCTORS: Row[] = [
  row("C01 a field runs before a parameter's default", `class A { s = t.length; constructor(public y: number = push()) {} }
class B { s = push(); constructor(public y: number = t.length) {} }
console.log(new A(), new B(), new A(t.length), new B(t.length));`),
  row("C02 fields, defaults, parameter properties, body, each with its trace", `class A {
  u = say("field", 1);
  constructor(readonly n = say("default", 2), m = say("later default", n)) { console.log("body", this.u, this.n, m); }
}
new A();
class D extends A { w = say("own field", 3); constructor(k = say("own default", 4)) { super(k); console.log("own body", this.w); } }
new D();
class E extends A { v = say("only field", 5); }
new E();`),
  row("C03 destructured parameters", `class A { s = [t.length, push()]; constructor({ q = t.length }: { q?: number } = {}, [p, r = t.length]: number[] = [push(1)]) { console.log(this.s, q, p, r); } }
new A();
new A({ q: 7 }, [t.length]);`),
  row("C04 a base class under a derived one's defaults", `class A { u = push(1); constructor(n: number = t.length) { console.log("A", n); } }
class B extends A { v = push(1); constructor(n: number = t.length) { super(); console.log("B", n); } }
new B();`),
  row("C05 a field that throws: no default runs", `class A { u = this.f(); f(): number { throw new Error("field"); } constructor(n = push()) { console.log(n); } }
try { new A(); } catch (e) { console.log((e as Error).message); }
console.log(t.length);`),
];

const MODES: Row[] = [
  row("M01 fs.promises.writeFile: the path, the data, then the mode", `const ps = (s: string): string => { push(); return s; };
const main = async (): Promise<void> => {
  await why(() => fsp.writeFile(ps(NO), "x", { mode: -t.length }));
  await why(() => fsp.writeFile(NO, ps("x"), { flag: "wx", mode: -t.length }));
  await why(() => fsp.writeFile(ps(NO), ps("x"), { mode: -t.length - push(1) }));
};
void main();`, FSP),
  row("M02 a mode from a variable the path and the data write", `const main = async (): Promise<void> => {
  let n = 1;
  await why(() => fsp.writeFile(NO + n++, "x" + n++, { mode: -n }));
  await why(() => fsp.writeFile(say("path", NO), say("data", "x"), { mode: say("mode", -1) }));
  await why(() => fsp.writeFile(say("path", NO), "x", { mode: -n, flag: (n++, "wx") }));
};
void main();`, FSP),
  row("M03 a path that is none, or throws, before a bad mode", `const main = async (): Promise<void> => {
  const five: any = 5;
  const bad = (): string => { throw new Error("path"); };
  await why(async () => fsp.writeFile(five, say("data", "x"), { mode: -t.length }));
  await why(async () => fsp.writeFile(bad(), "x", { mode: -t.length }));
};
void main();`, FSP),
];

const CHILD = `import { execFile, execFileSync, execSync, spawn, spawnSync } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile);
const root = (deep: boolean): string => (deep ? "/usr" : "/");\n`;
// No row may depend on timing: a child reads whatever input it is given
// (else the parent's write can fail with EPIPE), output is printed whole
// and not per chunk, a timeout meant to pass is minutes long, and one
// meant to strike does so long before the child would end.
const spawns = (id: string, src: string): Row => ({ ...row(id, src, CHILD), spawns: true });
const CHILDREN: Row[] = [
  spawns("X01 execSync: options in source order", `console.log(execSync("pwd; cat", { cwd: root(t.length > 2), input: "i" + push(), encoding: "utf8" }));
console.log(execSync("pwd; cat", { timeout: 600000 + push(), input: "i" + t.length, cwd: root(t.length > 4), encoding: "utf8" }));
console.log(execSync("echo $A; cat", { env: { ...process.env, A: "e" + t.length }, input: "i" + push(), encoding: "utf8" }));`),
  spawns("X02 execSync: a conditional env, and options nothing takes", `console.log(execSync("pwd; echo $A; cat", { cwd: root(t.length > 2), ...(push() > 1 ? { env: { ...process.env, A: "e" + t.length } } : {}), input: "i" + push(), encoding: "utf8" }));
const utf8 = (): "utf8" => { push(); return "utf8"; };
console.log(execSync("pwd", { maxBuffer: 9000 * push(), encoding: utf8(), cwd: root(t.length > 5) }), t.length);`),
  spawns("X03 execFileSync: the file and the arguments first", `const sh = (): string => { push(); return "sh"; };
console.log(execFileSync(sh(), ["-c", "pwd; cat; echo " + t.length + push()], { cwd: root(t.length > 3), input: "i" + push(), encoding: "utf8" }), t.length);`),
  spawns("X04 spawnSync: stdio ahead of the timeout", `const io = (): "ignore" | "inherit" => { push(); return "ignore"; };
const utf8 = (): "utf8" => { push(); return "utf8"; };
console.log(spawnSync("sh", ["-c", "exec sleep 20"], { stdio: io(), timeout: t.length > 2 ? 100 : 600000 }).status);
console.log(spawnSync("sh", ["-c", "sleep 1"], { timeout: t.length > 3 ? 100 : 600000, encoding: utf8() }).status, t.length);`),
  spawns("X05 spawn: cwd ahead of env", `const c = spawn("sh", ["-c", "pwd; echo $A"], { cwd: root(push() > 1), env: { ...process.env, A: "e" + t.length }, windowsHide: push() > 1, stdio: ["ignore", "pipe", "pipe"] });
let all = "";
c.stdout!.on("data", (d) => { all += d.toString(); });
c.stdout!.on("end", () => console.log(all, t.length));`),
  spawns("X06 promisified execFile", `const main = async (): Promise<void> => {
  const { stdout: one } = await run("sh", ["-c", "pwd; echo $A"], { env: { ...process.env, A: "e" + t.length }, cwd: root(push() > 1), timeout: 600000 + push() });
  console.log(one, t.length);
  const { stdout: two } = await run("sh", ["-c", "pwd; echo $A"], { cwd: root(t.length > 4), maxBuffer: 9000 * push(), ...(t.length > 1 ? { env: { ...process.env, A: "e" + push() + t.length } } : {}) });
  console.log(two, t.length);
};
void main();`),
  spawns("X07 a variable the options write", `let n = 1;
const up = (): string => { n++; return "x" + n; };
console.log(execSync("pwd; cat; echo $A", { cwd: root(n > 1), input: up(), env: { ...process.env, A: up() }, timeout: 600000 * n, encoding: "utf8" }), n);`),
];

const GETTERS: Row[] = [
  row("G01 a getter that changes the array, beside a length", `const o = { get v(): number { push(); return 7; } };
const z = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
const b = new Uint8Array(12);
z[t.length] = o.v;
z[t.length] += o.v;
b[t.length] = o.v + t.length;
b[t.length] += o.v;
z[o.v] = t.length;
console.log(z.join(), Array.from(b).join(), [t.length, o.v, t.length], t.length + o.v + t.length);`),
  row("G02 a getter's value replaces a length", `const o: { v: number | string } = { get v() { push(); return t.length; } };
switch (o.v) { case t.length: console.log("same", t.length); break; default: console.log("other", t.length); }
console.log(t.length, typeof o.v === "string", t.length);`),
  row("G03 process.env keys made from a length", `process.env["K" + t.length] = "v" + push();
process.env["K" + t.length] = "w";
process.env["K" + t.length] += "x" + push() + t.length;
process.env["Q" + t.length] ??= "y" + push() + t.length;
console.log(process.env.K2, process.env.K3, process.env.K4, process.env.Q4, process.env.Q5);`),
];

defineRows("S164 emit evaluates its receiver first", EMIT);
defineRows("S164 a stream's options evaluate once, in source order", STREAMS);
defineRows("S164 an element write evaluates its receiver before its key", WRITES);
defineRows("S164 a base class's fields run before its parameters' defaults", CONSTRUCTORS);
defineRows("S164 fs.promises validates a mode after its operands", MODES);
defineRows("S164 a child process's options evaluate once, in source order", CHILDREN);
defineRows("S164 getters beside a length", GETTERS);

describe("the evaluation-order check", () => {
  const dir = mkdtempSync(join(tmpdir(), "tsinter-order-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const traced = async (src: string): Promise<{ source: ts.SourceFile; trace: Walk[] }> => {
    const entry = join(dir, "main.ts");
    const text = `${SHARED}${src}\nexport {};\n`;
    writeFileSync(entry, text);
    const { result, trace } = await traceEvaluation(() => compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm" }));
    if (!result.ok) throw new Error(result.diagnostics.map((d) => d.message).join(" | "));
    return { source: ts.createSourceFile(entry, text, ts.ScriptTarget.Latest, true), trace };
  };
  const reversed = (trace: Walk[]): Walk[] => trace.map((w) => ({ ...w, events: [...w.events].reverse() }));

  test("names a length read on the wrong side of a call", async () => {
    const { source, trace } = await traced(`console.log(t.length, push());`);
    expect(lengthOrderFaults(source, trace)).toEqual([]);
    expect(lengthOrderFaults(source, reversed(trace))).toEqual(["`t.length` (line 5) is read after `push()` (line 5)"]);
  }, 120_000);
  test("a pattern's default comes after the value it takes apart", () => {
    const text = "const [p, q = t.length] = [push()];";
    const source = ts.createSourceFile("main.ts", text, ts.ScriptTarget.Latest, true);
    const loc = (part: string) => ({ file: "main.ts", start: text.indexOf(part), end: text.indexOf(part) + part.length });
    const walked = (...parts: [kind: string, part: string][]): Walk[] =>
      [{ stmt: { kind: "varDecl", loc: loc(text) }, outer: null, fn: {}, events: parts.map(([kind, part]) => ({ kind, loc: loc(part) })) }];
    const length: [string, string] = ["tupleLength", "t.length"];
    const call: [string, string] = ["call", "push()"];
    expect(lengthOrderFaults(source, walked(call, length))).toEqual([]);
    expect(lengthOrderFaults(source, walked(length, call))).toEqual(["`t.length` (line 1) is read before `push()` (line 1)"]);
  });
});
