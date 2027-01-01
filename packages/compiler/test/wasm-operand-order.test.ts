/* A lowering evaluates the operands it takes once, in the order the source
 * spells them. Each row is a program that got another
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

// The encoding is known from its type: evaluating it could only reach code
// tsinter does not support (SEMANTICS.md S168).
const UNREAD: Row[] = [
  { ...row("U01 a stream's encoding", `const stop = (): "utf8" => { eval("1"); return "utf8"; };
const got: string[] = [];
const w = new Writable({ write(c: any, e: any, cb: () => void) { got.push("w:" + String(c)); cb(); } });
const r = new Readable({ read() {} });
r.on("data", (d) => { got.push("r:" + String(d)); });
process.on("exit", () => { console.log(got.join(" ")); });
w.write("a", stop());
r.push("b", stop());
w.setDefaultEncoding(stop());
w.end("c", stop());`, STREAM), skips: ["stop()"] },
];

const STRINGS: Row[] = [
  row("S01 split keeps the separator before the limit changes it", `let sep = ",";
const limit = (): number => { sep = "b"; return 2; };
console.log("a,b".split(sep, limit()), sep);`),
  row("S02 split keeps the receiver before looking up the separator", `const separators = [","];
let s = "a,b";
const pick = (): number => { s = "q"; return 0; };
console.log(s.split(separators[pick()]!), s);`),
  row("S03 at reads the receiver before its relative index", `let s = "abc";
const index = (): number => { s = "xyz"; return -2; };
console.log(s.at(index()), s);`),
  row("S04 string indexing reads the receiver before the key", `let s = "abc";
const index = (): number => { s = "xyz"; return 1; };
console.log(s[index()], s);`),
  row("S05 replace keeps the receiver and pattern before getting the function", `let s = "aba";
let pattern = /a/;
const replacer = () => { s = "zaz"; pattern = /z/; return (m: string) => "<" + m + ">"; };
console.log(s.replace(pattern, replacer()), s);`),
  row("S06 split reads its receiver before a limit changes it", `let s = "a,b";
const limit = (): number => { s = "new"; return 1; };
console.log(s.split(",", limit()), s);`),
  row("S07 split keeps an absent separator after an effectful lookup", `let s = "a,b";
const separators: string[] = [];
const pick = (): number => { s = "new"; return 0; };
console.log(s.split(separators[pick()]!), s);`),
  row("S08 replace keeps the pattern even with a fixed receiver", `let pattern = /a/;
const next = () => { pattern = /b/; return (m: string) => m.toUpperCase(); };
console.log("aba".replace(pattern, next()));`),
  row("S09 a position argument changes the search text", `let find = "bc";
const pos = (): number => { find = "yz"; return 1; };
console.log("abc".startsWith(find, pos()));`),
  row("S10 a position argument changes the last search text", `let find = "bc";
const pos = (): number => { find = "yz"; return 1; };
console.log("abc".lastIndexOf(find, pos()));`),
  row("S11 a length argument changes the starting offset", `let start = 1;
const len = (): number => { start = 0; return 2; };
console.log("abc".substr(start, len()));`),
];

defineRows("emit evaluates its receiver first", EMIT);
defineRows("a string operation reads its operands in order", STRINGS);
defineRows("an element write evaluates its receiver before its key", WRITES);
defineRows("a base class's fields run before its parameters' defaults", CONSTRUCTORS);
defineRows("fs.promises validates a mode after its operands", MODES);
defineRows("getters beside a read", GETTERS);
defineRows("an operand the lowering has no use for is not evaluated", UNREAD);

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
