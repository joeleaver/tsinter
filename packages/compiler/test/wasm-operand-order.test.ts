/* A lowering evaluates every operand once, in the order the source spells
 * them, also one it has no use for. Each row is a program that got another
 * order, or that lost an operand, compared with Node on both lanes. The
 * programs that start child processes are in
 * wasm-operand-order-child.test.ts. defineRows (u3u4-rows.ts) also checks
 * the emitted order of every row against its source (eval-order-trace.ts);
 * the last tests here check that check. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript5";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { evalOrderFaults, traceEvaluation, type Walk } from "./eval-order-trace.js";
import { defineRows, type Row } from "./u3u4-rows.js";

/** A counter, and a call that says when it runs. */
const SHARED = `let n = 0;
const up = (): number => ++n;
const say = <T>(tag: string, v: T): T => { console.log(tag); return v; };
`;
const EVENTS = `import { EventEmitter } from "node:events";\n`;
const STREAM = `import { Readable, Writable } from "node:stream";\n`;
const row = (id: string, src: string, imports = ""): Row => ({ id, entry: "main.ts", src: `${imports}${SHARED}${src}\nexport {};` });

const EMIT: Row[] = [
  row("E01 the receiver of emit runs before the arguments", `const em = new EventEmitter();
em.on("a", (x: number, y: number) => console.log(x, y));
const g = () => { n++; return em; };
console.log(g().emit("a", n, up()), g().emit("a", up(), n));`, EVENTS),
  row("E02 emit with a name known only at run time", `const em = new EventEmitter();
em.on("x1", (x: number, y: number) => console.log(x, y));
const g = () => { n++; return em; };
const name = (s: string): string => { n++; return s; };
g().emit(name("x1"), n, up());
g().emit(name("x" + 1), up(), n);`, EVENTS),
  row("E03 a dynamic emitter's receiver under a literal name", `const em = new EventEmitter();
const on = (e: string): void => { em.on(e, (k: number) => console.log(e, k)); };
on("a"); on("b");
const g = () => { n++; return em; };
g().emit("a", n);`, EVENTS),
  row("E04 a receiver that throws: no argument runs", `const em = new EventEmitter();
em.on("a", (x: number) => console.log(x));
const bad = (): EventEmitter => { throw new Error("receiver"); };
try { bad().emit("a", say("argument", 1)); } catch (e) { console.log((e as Error).message); }
em.emit("a", n);`, EVENTS),
  row("E05 the receiver and an argument print", `const em = new EventEmitter();
em.on("a", (x: number) => console.log(x));
say("receiver", em).emit("a", say("argument", 1));`, EVENTS),
];

const WRITES: Row[] = [
  row("W01 a typed array from a call, at a variable the call sets", `const u = new Uint8Array(12);
const f = new Float64Array(12);
const g = () => { n++; return u; };
const h = () => { n++; return f; };
g()[n] = up();
h()[n] = up() + n;
g()[n] += up();
console.log(Array.from(u).join(), Array.from(f).join());`),
  row("W02 a dynamic receiver from a call, at a variable the call sets", `const d: any = JSON.parse('{"n":[0,0,0,0,0,0,0,0,0,0,0]}');
const g = (): any => { n++; return d; };
g().n[n] = up();
g()["x" + n] = up() + n;
g().n[n] += up();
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
  row("C01 a field runs before a parameter's default", `class A { s = n; constructor(public y: number = up()) {} }
class B { s = up(); constructor(public y: number = n) {} }
console.log(new A(), new B(), new A(n), new B(n));`),
  row("C02 fields, defaults, parameter properties, body, each with its trace", `class A {
  u = say("field", 1);
  constructor(readonly p = say("default", 2), m = say("later default", p)) { console.log("body", this.u, this.p, m); }
}
new A();
class D extends A { w = say("own field", 3); constructor(k = say("own default", 4)) { super(k); console.log("own body", this.w); } }
new D();
class E extends A { v = say("only field", 5); }
new E();`),
  row("C03 destructured parameters", `class A { s = [n, up()]; constructor({ q = n }: { q?: number } = {}, [p, r = n]: number[] = [up()]) { console.log(this.s, q, p, r); } }
new A();
new A({ q: 7 }, [n]);`),
  row("C04 a base class under a derived one's defaults", `class A { u = up(); constructor(x: number = n) { console.log("A", x); } }
class B extends A { v = up(); constructor(x: number = n) { super(); console.log("B", x); } }
new B();`),
  row("C05 a field that throws: no default runs", `class A { u = this.f(); f(): number { throw new Error("field"); } constructor(x = up()) { console.log(x); } }
try { new A(); } catch (e) { console.log((e as Error).message); }
console.log(n);`),
];

const FSP = `import { promises as fsp } from "node:fs";
const NO = "/nonexistent-operand-order/f";
const why = async (p: () => Promise<void>): Promise<void> => { try { await p(); console.log("ok"); } catch (e) { console.log((e as Error).message); } };\n`;
const MODES: Row[] = [
  row("M01 fs.promises.writeFile: the path, the data, then the mode", `const ps = (s: string): string => { n++; return s; };
const main = async (): Promise<void> => {
  await why(() => fsp.writeFile(ps(NO), "x", { mode: -n }));
  await why(() => fsp.writeFile(NO, ps("x"), { flag: "wx", mode: -n }));
  await why(() => fsp.writeFile(ps(NO), ps("x"), { mode: -n - up() }));
};
void main();`, FSP),
  row("M02 a mode from a variable the path and the data write", `const main = async (): Promise<void> => {
  n = 1;
  await why(() => fsp.writeFile(NO + n++, "x" + n++, { mode: -n }));
  await why(() => fsp.writeFile(say("path", NO), say("data", "x"), { mode: say("mode", -1) }));
  await why(() => fsp.writeFile(say("path", NO), "x", { mode: -n, flag: (n++, "wx") }));
};
void main();`, FSP),
  row("M03 a path that is none, or throws, before a bad mode", `const main = async (): Promise<void> => {
  const five: any = 5;
  const bad = (): string => { throw new Error("path"); };
  await why(async () => fsp.writeFile(five, say("data", "x"), { mode: -1 }));
  await why(async () => fsp.writeFile(bad(), "x", { mode: -1 }));
};
void main();`, FSP),
];

const GETTERS: Row[] = [
  row("G01 a getter that changes a variable, beside a read of it", `const o = { get v(): number { n++; return 7; } };
const z = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
const b = new Uint8Array(12);
z[n] = o.v;
z[n] += o.v;
b[n] = o.v + n;
b[n] += o.v;
z[o.v] = n;
console.log(z.join(), Array.from(b).join(), [n, o.v, n], n + o.v + n);`),
  row("G02 process.env keys made from a variable", `process.env["K" + n] = "v" + up();
process.env["K" + n] = "w";
process.env["K" + n] += "x" + up() + n;
process.env["Q" + n] ??= "y" + up() + n;
console.log(process.env.K0, process.env.K1, process.env.K2, process.env.Q2, process.env.Q3);`),
];

const sink = `const got: string[] = [];
const sink = (name: string) => new Writable({ write(c: any, e: any, cb: () => void) { got.push(name + ":" + String(c)); cb(); } });
const w = sink("w");
const r = new Readable({ read() {} });
r.on("data", (d) => { got.push("r:" + String(d)); });
process.on("exit", () => { console.log(got.join(" "), n); });
const enc = (): "utf8" => { n++; got.push("enc"); return "utf8"; };\n`;
// The lowerings below know the encoding from its type and never pass it on.
const UNUSED: Row[] = [
  row("U01 write and end: the encoding runs", `${sink}w.write("a", enc());
w.write("b", enc(), () => { got.push("cb"); });
w.end("c", enc());`, STREAM),
  row("U02 push and unshift: the encoding runs", `${sink}r.push("a", enc());
r.unshift("b", enc());
r.push(null);`, STREAM),
  row("U03 setDefaultEncoding: the encoding runs", `${sink}w.setDefaultEncoding(enc()).write("a");`, STREAM),
  row("U04 a getter supplies the encoding", `${sink}const o = { get e(): "utf8" { n++; return "utf8"; } };
w.write("a", o.e);
r.push("b", o.e);
w.end("c", o.e);`, STREAM),
  row("U05 the chunk was read before the encoding ran", `${sink}let s = "one";
const two = (): "utf8" => { s = "two"; return "utf8"; };
w.write(s, two());
s = "one";
r.push(s, two());
s = "one";
r.unshift(s, two());
s = "one";
w.end(s, two());`, STREAM),
  row("U06 the stream was read before the encoding ran", `${sink}const other = sink("other");
let cur = w;
const swap = (): "utf8" => { cur = other; return "utf8"; };
cur.write("a", swap());
cur = w;
cur.setDefaultEncoding(swap());
cur = w;
cur.end("b", swap());`, STREAM),
  row("U07 the encoding is part of a larger expression", `${sink}w.write("a", (n++, "utf8"));
w.end("b", (n++, "utf-8"));`, STREAM),
  row("U08 an unknown encoding throws after its operands ran", `${sink}const from = () => { got.push("receiver"); return r; };
const bogus = (): "bogus" => { n++; got.push("encoding"); return "bogus"; };
// @ts-expect-error no such encoding
try { from().push(say("chunk", "x"), bogus()); } catch (e) { console.log((e as Error).message); }`, STREAM),
  { id: "U09 Readable.toWeb of a wrong type throws after its operands ran (JavaScript)", entry: "main.js", src: `import { Readable } from "node:stream";
const say = (tag, v) => { console.log(tag); return v; };
const r = new Readable({ read() {} });
try { Readable.toWeb((console.log("stream"), r), { ...say("spread", { a: 1 }), ["b" + say("key", 1)]: say("value", 2), type: "wrong", c: say("after", 3) }); } catch (e) { console.log(e.code, e.message); }` },
];

// The wasm test host has no sockets: only the emitted order is checked there.
const SOCKET: Row[] = [
  { id: "S01 a socket's write: the encoding runs (JavaScript)", entry: "main.js", spawns: true, src: `import net from "node:net";
let n = 0;
let s = "one";
const server = net.createServer((sock) => {
  sock.write(s, (n++, s = "two", "utf8"));
  sock.write(s, (n++, "utf8"));
  sock.end();
  server.close();
});
server.listen(0, "127.0.0.1", () => {
  const c = net.connect(server.address().port, "127.0.0.1");
  let all = "";
  c.on("data", (d) => { all += d.toString(); });
  c.on("close", () => { console.log(all, s, n); });
});` },
  { id: "S02 a string written as a \"buffer\" throws after its operands ran (JavaScript)", entry: "main.js", spawns: true, src: `import net from "node:net";
let n = 0;
const server = net.createServer((sock) => {
  try { (n++, sock).write((n++, "x"), (n++, "buffer")); } catch (e) { console.log(e.message, n); }
  sock.destroy();
  server.close();
});
server.listen(0, "127.0.0.1", () => {
  const c = net.connect(server.address().port, "127.0.0.1");
  c.on("close", () => { console.log("closed", n); });
});` },
];

defineRows("emit evaluates its receiver first", EMIT);
defineRows("an element write evaluates its receiver before its key", WRITES);
defineRows("a base class's fields run before its parameters' defaults", CONSTRUCTORS);
defineRows("fs.promises validates a mode after its operands", MODES);
defineRows("getters beside a read", GETTERS);
defineRows("an operand the lowering has no use for still runs", UNUSED);
defineRows("a socket's operands", SOCKET);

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
  /** The trace of the statement `src` starts at line 4, changed. */
  const changed = (trace: Walk[], change: (events: Walk["events"]) => Walk["events"]): Walk[] =>
    trace.map((w) => ({ ...w, events: change([...w.events]) }));

  test("names a variable read on the wrong side of a write", async () => {
    const { source, trace } = await traced(`console.log(n, n++);`);
    expect(evalOrderFaults(source, trace)).toEqual([]);
    expect(evalOrderFaults(source, changed(trace, (e) => e.reverse()))).toContain("`n` (line 4) is read after `n++` (line 4)");
  }, 120_000);
  test("names an operand that never runs", async () => {
    const { source, trace } = await traced(`console.log(1, up());`);
    expect(evalOrderFaults(source, trace)).toEqual([]);
    const text = source.text;
    const without = changed(trace, (e) => e.filter((v) => v.loc === undefined || text.slice(v.loc.start, v.loc.end) !== "up()"));
    expect(evalOrderFaults(source, without)).toEqual(["`up()` (line 4) never runs"]);
  }, 120_000);
});
