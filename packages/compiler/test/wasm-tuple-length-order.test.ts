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

defineRows("S164 emit evaluates its receiver first", EMIT);
defineRows("S164 a stream's options evaluate once, in source order", STREAMS);
defineRows("S164 an element write evaluates its receiver before its key", WRITES);
defineRows("S164 a base class's fields run before its parameters' defaults", CONSTRUCTORS);
defineRows("S164 fs.promises validates a mode after its operands", MODES);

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
