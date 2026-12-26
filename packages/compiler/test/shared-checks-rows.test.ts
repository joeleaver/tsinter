/* GH #1051: the check after every runtime call that can throw, seen from the
 * program: what a call raises ends its function there, and a catch or finally
 * around it runs, as in Node. A call that Node does not let throw raises
 * nothing where the program calls it. Every row equals Node. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const LANES = ["wasm", "wasm-native"] as const;
const rows = (list: Row[]): void => describe.each(LANES)("%s", (lane) => test.each(list)("$id", (row) => check(row, lane), 60_000));

const CAUGHT = `catch (e) { console.log("caught", (e as Error).message); }`;

describe("a listener's error ends the call it runs in", () => {
  rows([
    { id: "push-encoded-unshift-string", src: `import { Readable } from "node:stream";
const r = new Readable({ read() {} });
r.on("data", (c: Buffer) => { throw new Error("data " + c.toString()); });
setImmediate(() => {
  for (const f of [(): void => { r.push("61", "hex"); console.log("on1"); }, (): void => { r.unshift("b"); console.log("on2"); }, (): void => { r.push("c"); console.log("on3"); }])
    try { f(); } ${CAUGHT}
});` },
  ]);
});

describe("a refused value ends the call", () => {
  rows([
    { id: "weak-set-and-map", src: `const ws = new WeakSet<object>(); const wm = new WeakMap<object, number>(); const bad: any = JSON.parse("1");
function add(): void { try { ws.add(bad); console.log("ran on"); } finally { console.log("finally"); } }
function put(): void { wm.set(bad, 1); console.log("ran on"); }
try { add(); } ${CAUGHT}
try { put(); } ${CAUGHT}
try { JSON.parse("1"); } catch { console.log("too late"); }` },
    { id: "own-symbols-of-nothing", src: `function n(v: any): number { const k = Object.getOwnPropertySymbols(v).length; console.log("ran on"); return k; }
console.log(n({ a: Symbol("b") }));
try { n(undefined); } ${CAUGHT}
try { n(null); } ${CAUGHT}` },
    // GH #967.
    { id: "bigint-as-json", src: `import { format } from "node:util";
function f(b: bigint): string { const s = format("%j", b); console.log("ran on"); return s; }
class K { s: string; constructor(b: bigint) { this.s = format("%j", b); console.log("ran on in new"); } }
try { f(1n); } ${CAUGHT}
try { new K(2n); } ${CAUGHT}
try { console.log("%j", 3n); console.log("ran on 3"); } ${CAUGHT}` },
  ]);
});

/** A `_destroy`, `_read` or `_final` that throws a value that is no Error. */
const quietCall = (id: string, stream: string, call: string): Row => ({ id, src: `import { Readable, Writable } from "node:stream";
const s = ${stream};
s.on("error", () => {});
s.on("close", () => { console.log("close"); });
function go(): void { ${call}; console.log("returned"); }
try { go(); } catch { console.log("wrong"); }
try { JSON.parse("1"); } catch { console.log("too late"); }
console.log("end");` });

describe("what Node keeps for a later event is not raised by the call", () => {
  rows([
    quietCall("destroy-throws-a-string", `new Readable({ read() {}, destroy() { throw "text"; } })`, "s.destroy()"),
    quietCall("destroy-with-an-error", `new Readable({ read() {}, destroy() { throw "text"; } })`, `s.destroy(new Error("why"))`),
    quietCall("destroy-throws-zero", `new Readable({ read() {}, destroy() { throw 0; } })`, "s.destroy()"),
    quietCall("read-throws-a-string", `new Readable({ read() { throw "text"; } })`, "s.read()"),
    quietCall("final-throws-a-string", `new Writable({ write(c, e, cb) { cb(); }, final() { throw "text"; } })`, "s.end()"),
    quietCall("final-throws-zero", `new Writable({ write(c, e, cb) { cb(); }, final() { throw 0; } })`, "s.end()"),
    quietCall("destroy-throws-after-calling-back", `new Readable({ read() {}, destroy(e, cb) { cb(e); throw new Error("too late"); } })`, "s.destroy()"),
    // The callback of a write on a destroyed stream has a tick of its own.
    { id: "write-on-a-destroyed-stream", src: `import { Writable } from "node:stream";
let fail: ((e?: Error | null) => void) | null = null;
const w = new Writable({ write(c, e, cb) { fail = cb; } });
w.on("error", (e: Error) => { console.log("error", e.message); });
w.on("close", () => { console.log("close"); });
w.write("one", () => { console.log("cb one"); });
setTimeout(() => {
  if (fail) fail(new Error("bad"));
  w.write("two", () => { console.log("cb two"); });
  console.log("after");
}, 1);` },
  ]);
});

describe("the check stands before what comes next", () => {
  rows([
    { id: "in-one-arm-only", src: `const ws = new WeakSet<object>(); const bad: any = JSON.parse("1");
function go(on: boolean): string { const k = ws.add(bad) !== null && on ? JSON.stringify({ a: 1 }) : "none"; console.log("ran on"); return k; }
try { go(true); } ${CAUGHT}
try { go(false); } ${CAUGHT}` },
    { id: "before-the-next-operand", src: `const ws = new WeakSet<object>(); const bad: any = JSON.parse("1");
function next(): number { console.log("next operand"); return 1; }
function two(a: WeakSet<object>, b: number): void { console.log("called", b); }
try { two(ws.add(bad), next()); } ${CAUGHT}` },
  ]);
});
