/* GH #928: `destroy(err)` inside a stream's own `for await` loop ended the
 * program with an uncaught error, although the loop threw the error and a
 * `catch` handled it; and the loop ended before 'close' instead of after.
 *
 * Every row equals Node (spawned at test time) on the wasm and wasm-native
 * lanes. A row's programs run one after another in one program, 50 ms apart,
 * except the crashing and the `alone` ones. */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-gh928-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** Helpers and imports, added to a program only where it uses them. */
const HELPERS: [string, string][] = [
  [
    "log",
    `const log = (...a: any[]): void => { console.log(a.map(String).join(" ")); };`,
  ],
  [
    "sleep",
    `const sleep = (ms: number): Promise<void> => new Promise<void>((r) => { setTimeout(() => r(), ms); });`,
  ],
  [
    "ev",
    `const ev = (n: string, s: Readable): void => { s.on("close", () => log(n, "close")); s.on("end", () => log(n, "end")); };`,
  ],
  [
    "er",
    `const er = (n: string, s: Readable): void => { s.on("error", (e: Error) => log(n, "error", e.name, e.message)); };`,
  ],
  [
    "st",
    `const st = (s: Readable): string => [s.destroyed, s.readableEnded, s.errored ? s.errored.message : "null"].join("/");`,
  ],
  [
    "loop",
    `async function loop(n: string, s: Readable): Promise<void> {
  try { for await (const c of s) { log(n, "chunk", c.toString()); } log(n, "done", st(s)); }
  catch (e) { log(n, "caught", (e as Error).name, (e as Error).message, st(s)); }
}`,
  ],
  [
    "loopB",
    `async function loopB(n: string, s: Readable, body: (c: string) => void): Promise<void> {
  try { for await (const c of s) { log(n, "chunk", c.toString()); body(c.toString()); } log(n, "done", st(s)); }
  catch (e) { log(n, "caught", (e as Error).name, (e as Error).message, st(s)); }
}`,
  ],
];
const STREAM_NAMES = ["Readable", "Writable", "PassThrough", "Transform", "Duplex", "pipeline", "finished"];

function withHelpers(body: string): string {
  let text = body;
  for (const [name, source] of [...HELPERS].reverse()) if (new RegExp(`\\b${name}\\(`).test(text)) text = `${source}\n${text}`;
  const names = STREAM_NAMES.filter((n) => new RegExp(`\\b${n}\\b`).test(text));
  return `import { ${names.join(", ")} } from "node:stream";\n${text}\n`;
}

interface Row {
  id: string;
  /** The program ends with an uncaught error in Node. */
  crashes: boolean;
  cases: string[];
  /** The one case runs at the top level, not from a timer. */
  alone?: true;
  /** The one case is a whole CommonJS program. */
  js?: true;
}

const ROWS: Row[] = [
  {
    id: "GH928-00 the issue's own program, in JavaScript",
    crashes: false,
    js: true,
    cases: [
      `const { PassThrough } = require("node:stream");
const b = new PassThrough();
b.write("q");
async function m() {
  try { for await (const c of b) { console.log(c.toString()); b.destroy(new Error("boom")); } }
  catch (e) { console.log("err", e.message); }
}
m();
`,
    ],
  },
  {
    id: "GH928-01 the issue: destroy(err) in the body; PassThrough, Readable, Transform, Duplex",
    crashes: false,
    cases: [
      `const s = new PassThrough(); s.write("q");
loopB("L", s, (c) => { s.destroy(new Error("boom")); });`,
      `const s = new Readable({ read() {} }); s.push("q");
loopB("L", s, (c) => { s.destroy(new Error("boom")); });`,
      `const s = new Transform({ transform(c, e, cb) { cb(null, c); } }); s.write("q");
loopB("L", s, (c) => { s.destroy(new Error("boom")); });`,
      `const s = new Duplex({ read() {}, write(c, e, cb) { cb(); } }); s.push("q");
loopB("L", s, (c) => { s.destroy(new Error("boom")); });`,
    ],
  },
  {
    id: "GH928-02 with 'error' and 'close' listeners: both before the loop's error",
    crashes: false,
    cases: [
      `const s = new PassThrough(); s.write("q"); ev("s", s); er("s", s);
loopB("L", s, (c) => { s.destroy(new Error("boom")); });`,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s); er("s", s);
loopB("L", s, (c) => { s.destroy(new Error("boom")); });`,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s);
loopB("L", s, (c) => { s.destroy(new Error("boom")); process.nextTick(() => log("tick")); Promise.resolve().then(() => log("micro")); setTimeout(() => { log("timer"); }, 0); });`,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s); er("s", s);
loopB("L", s, (c) => { s.destroy(new Error("boom")); s.destroy(new Error("second")); });`,
    ],
  },
  {
    id: "GH928-03 destroyed before the loop starts, in the same turn: 'close' first, no chunk",
    crashes: false,
    cases: [
      `const s = new PassThrough(); s.write("q"); ev("s", s); s.destroy(new Error("boom"));
loop("L", s);`,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s); s.destroy(new Error("boom"));
loop("L", s);`,
      `const s = new PassThrough(); s.write("q"); s.on("close", () => log("close")); s.on("error", () => {});
s.destroy(new Error("boom")); loop("L", s);`,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s); er("s", s); s.destroy(new Error("boom"));
Promise.resolve().then(() => { loop("L", s); });`,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s); s.destroy(new Error("boom")); process.nextTick(() => log("t1"));
loop("L", s); process.nextTick(() => log("t2")); Promise.resolve().then(() => log("m"));`,
    ],
  },
  {
    id: "GH928-04 closed before the loop starts: one tick, then the error",
    crashes: false,
    cases: [
      `const s = new PassThrough(); s.write("q"); s.on("close", () => log("close")); s.on("error", () => {}); s.destroy(new Error("boom"));
setTimeout(() => { loop("L", s); process.nextTick(() => log("tick")); Promise.resolve().then(() => log("micro")); }, 2);`,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s); s.destroy(); setTimeout(() => { loop("L", s); }, 2);`,
    ],
  },
  {
    id: "GH928-05 from a timer, from another stream's listener, while the body waits",
    crashes: false,
    cases: [
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s);
loop("L", s); setTimeout(() => { s.destroy(new Error("boom")); }, 2);`,
      `const s = new PassThrough(); s.write("q"); ev("s", s); er("s", s);
loop("L", s); setTimeout(() => { s.destroy(new Error("boom")); }, 2);`,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s); const w = new PassThrough(); w.on("data", () => { s.destroy(new Error("other")); });
loopB("L", s, (c) => { w.write("x"); });`,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s);
async function m() { try { for await (const c of s) { log(c.toString()); s.destroy(new Error("boom")); await sleep(3); log("body end"); } } catch (e) { log("caught", (e as Error).message); } }
m();`,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s);
async function m() { try { for await (const c of s) { log(c.toString()); setTimeout(() => { s.destroy(new Error("boom")); }, 1); await sleep(4); log("body end"); } } catch (e) { log("caught", (e as Error).message); } }
m();`,
      `const a = new PassThrough(); const b = new PassThrough(); a.write("a"); b.write("b"); ev("a", a); ev("b", b);
loopB("A", a, (c) => { b.destroy(new Error("fromA")); }); loopB("B", b, (c) => { a.destroy(new Error("fromB")); });`,
    ],
  },
  {
    id: "GH928-06 chunks still buffered are dropped",
    crashes: false,
    cases: [
      `const s = Readable.from(["a", "b", "c"]);
loopB("L", s, (c) => { s.destroy(new Error("boom")); });`,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s);
loopB("L", s, (c) => { s.push("r"); s.destroy(new Error("boom")); });`,
    ],
  },
  {
    id: "GH928-07 destroy() without an error",
    crashes: false,
    cases: [
      `const s = new PassThrough(); s.write("q"); ev("s", s);
loopB("L", s, (c) => { s.destroy(); });`,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s);
loopB("L", s, (c) => { s.destroy(); });`,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s);
loop("L", s); setTimeout(() => { s.destroy(); }, 2);`,
      `const s = new PassThrough(); s.write("q"); ev("s", s); s.destroy(); loop("L", s);`,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s);
async function m() { try { for await (const c of s) { log(c.toString()); s.destroy(); await sleep(3); log("body end"); } } catch (e) { log("caught", (e as Error).message); } }
m();`,
    ],
  },
  {
    id: "GH928-08 the loop ends by itself: after 'close'; a half-open Duplex is aborted",
    crashes: false,
    cases: [
      `let n = 0;
const s = new Readable({ read() { setTimeout(() => { n++; if (n < 4) s.push("c" + n); else s.push(null); }, 1); } }); ev("s", s);
loop("L", s);`,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s); er("s", s); s.push(null);
loop("L", s).then(() => { log("after", st(s)); });`,
      `const s = new PassThrough(); s.write("q"); ev("s", s); er("s", s); s.end();
loop("L", s).then(() => { log("after", st(s)); });`,
      `const s = new Duplex({ read() {}, write(c, e, cb) { cb(); } }); s.push("q"); ev("s", s); er("s", s); s.push(null);
loop("L", s).then(() => { log("after", st(s)); });`,
      `const s = new Duplex({ read() {}, write(c, e, cb) { cb(); } }); s.push("q"); ev("s", s); er("s", s); s.push(null); s.end();
loop("L", s);`,
      `const s = new Duplex({ read() {}, write(c, e, cb) { setTimeout(() => { log("written"); cb(); }, 2); } }); s.push("q"); s.push(null); s.end("x"); ev("s", s); er("s", s);
loop("L", s);`,
      `const s = new Duplex({ allowHalfOpen: false, read() {}, write(c, e, cb) { cb(); } }); s.push("q"); s.push(null); ev("s", s); er("s", s);
loop("L", s);`,
      `const s = new PassThrough(); ev("s", s); er("s", s); s.end();
loop("L", s);`,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s); s.on("end", () => { log("in end"); s.destroy(new Error("late")); }); s.push(null);
loop("L", s);`,
    ],
  },
  {
    id: "GH928-09 autoDestroy and emitClose off",
    crashes: false,
    cases: [
      `const s = new Readable({ autoDestroy: false, read() {} }); s.push("q"); s.push(null); ev("s", s);
loop("L", s).then(() => { log(st(s)); s.on("error", (e: Error) => log("err", e.message)); s.destroy(new Error("x")); });`,
      `const s = new Readable({ autoDestroy: false, read() {} }); s.push("q"); ev("s", s);
async function m() { for await (const c of s) { log(c.toString()); break; } log(st(s)); }
m();`,
      `const s = new PassThrough({ autoDestroy: false }); s.write("q"); s.end(); ev("s", s);
loop("L", s).then(() => { log(st(s)); });`,
      `const s = new Readable({ emitClose: false, read() {} }); s.push("q"); s.push(null); ev("s", s);
loop("L", s);`,
      `const s = new Readable({ emitClose: false, read() {} }); s.push("q"); ev("s", s);
loopB("L", s, (c) => { s.destroy(new Error("boom")); });`,
    ],
  },
  {
    id: "GH928-10 break, return and throw, alone and after destroy(err)",
    crashes: false,
    cases: [
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s); er("s", s);
async function m() { for await (const c of s) { log(c.toString()); break; } log(st(s)); }
m();`,
      `const s = new Duplex({ read() {}, write(c, e, cb) { cb(); } }); s.push("q"); ev("s", s); er("s", s);
async function m() { for await (const c of s) { log(c.toString()); break; } log(st(s)); }
m();`,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s);
async function f(): Promise<string> { for await (const c of s) { return c.toString(); } return "none"; }
f().then((v) => { log(v, st(s)); });`,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s); er("s", s);
async function f() { try { for await (const c of s) { throw new Error("t" + c.toString()); } } catch (e) { log((e as Error).message, st(s)); } }
f();`,
      `const s = new Readable({ read() {} }); s.push("q");
async function f() { try { for await (const c of s) { throw new Error("t" + c.toString()); } } catch (e) { log((e as Error).message, st(s)); } }
f();`,
      `const s = new PassThrough(); s.write("q"); ev("s", s);
async function f() { for await (const c of s) { log(c.toString()); s.destroy(new Error("boom")); break; } log(st(s)); }
f();`,
      `const s = new PassThrough(); s.write("q");
async function f(): Promise<string> { for await (const c of s) { s.destroy(new Error("boom")); return c.toString(); } return ""; }
f().then((v) => { log(v, st(s)); });`,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s);
async function f() { try { for await (const c of s) { s.destroy(new Error("boom")); throw new Error("t" + c.toString()); } } catch (e) { log((e as Error).message, st(s)); } }
f();`,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s);
async function f() { for await (const c of s) { log(c.toString()); break; } s.destroy(new Error("boom")); log(st(s)); }
f();`,
    ],
  },
  {
    id: "GH928-11 several loops over one stream",
    crashes: false,
    cases: [
      `const s = new Readable({ read() {} }); s.push("q"); s.push(null); ev("s", s);
loop("1", s).then(() => loop("2", s)).then(() => loop("3", s));`,
      `const s = new PassThrough(); s.write("q");
loopB("1", s, (c) => { s.destroy(new Error("boom")); }).then(() => loop("2", s)).then(() => loop("3", s));`,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s);
async function m() { for await (const c of s) { log(c.toString()); break; } await loop("2", s); await loop("3", s); }
m();`,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s);
loopB("1", s, (c) => { s.destroy(); }).then(() => loop("2", s));`,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s);
async function a() { for await (const c of s) { log("a", c.toString()); await sleep(2); break; } log("a out"); }
a(); setTimeout(() => { loop("b", s); }, 1);`,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s);
async function a() { for await (const c of s) { log("a", c.toString()); await sleep(3); } log("a out"); }
a(); setTimeout(() => { loop("b", s); }, 1); setTimeout(() => { s.push("r"); s.push(null); }, 2);`,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s);
async function a() { try { for await (const c of s) { log("a", c.toString()); await sleep(3); } log("a out"); } catch (e) { log("a caught", (e as Error).message); } }
a(); setTimeout(() => { loop("b", s); }, 1); setTimeout(() => { s.destroy(new Error("boom")); }, 2);`,
      `const a = Readable.from(["1", "2"]); const s = new PassThrough(); s.write("q"); ev("s", s); ev("a", a);
async function m() { try { for await (const c of a) { log("a", c.toString()); for await (const d of s) { log("s", d.toString()); s.destroy(new Error("boom")); } } } catch (e) { log("caught", (e as Error).message, a.destroyed); } }
m();`,
    ],
  },
  {
    id: "GH928-12 pipeline on the same stream",
    crashes: false,
    cases: [
      `const a = new PassThrough(); const s = new PassThrough(); ev("s", s);
pipeline(a, s, (err: Error | null | undefined) => { log("pl", err ? err.message : "ok"); });
a.write("q"); loopB("L", s, (c) => { s.destroy(new Error("boom")); });`,
      `const a = new PassThrough(); const s = new PassThrough(); ev("s", s);
pipeline(a, s, (err: Error | null | undefined) => { log("pl", err ? err.message : "ok"); });
a.write("q"); loopB("L", s, (c) => { a.destroy(new Error("boom")); });`,
      `const a = new PassThrough(); const s = new PassThrough(); ev("s", s);
pipeline(a, s, (err: Error | null | undefined) => { log("pl", err ? err.message : "ok"); });
a.write("q");
async function m() { for await (const c of s) { log(c.toString()); break; } log(st(s)); }
m();`,
    ],
  },
  {
    id: "GH928-13 the source's own errors: read(), transform(), an asynchronous _destroy",
    crashes: false,
    cases: [
      `let n = 0;
const s = new Readable({ read() { if (n++ === 0) { s.push("a"); } else { throw new Error("rd"); } } }); ev("s", s);
loop("L", s);`,
      `const s = new Transform({ transform(c, e, cb) { if (c.toString() === "bad") cb(new Error("tf")); else cb(null, c); } }); ev("s", s);
s.write("ok"); loop("L", s); setTimeout(() => { s.write("bad"); }, 2);`,
      `let n = 0;
const s = new Readable({ read() { setTimeout(() => { n++; if (n < 4) s.push("c" + n); else s.destroy(new Error("src")); }, 1); } }); ev("s", s);
loop("L", s);`,
      `const s = new Readable({ read() {}, destroy(e, cb) { log("_destroy", e ? e.message : "null"); setTimeout(() => { cb(e); }, 2); } }); s.push("q"); ev("s", s);
loopB("L", s, (c) => { s.destroy(new Error("boom")); });`,
      `const s = new Readable({ read() {}, destroy(e, cb) { log("_destroy", e ? e.message : "null"); setTimeout(() => { cb(e); }, 2); } }); s.push("q"); ev("s", s); s.destroy(new Error("boom"));
loop("L", s);`,
      `const s = new Readable({ read() {}, destroy(e, cb) { cb(new Error("from _destroy")); } }); s.push("q"); ev("s", s);
loopB("L", s, (c) => { s.destroy(); });`,
    ],
  },
  {
    id: "GH928-14 no loop: the order of 'error', 'close', ticks and microtasks",
    crashes: false,
    cases: [
      `const s = new Readable({ read() {} }); s.on("error", () => { log("error"); Promise.resolve().then(() => log("micro")); process.nextTick(() => log("tick")); }); s.on("close", () => log("close"));
s.destroy(new Error("boom"));`,
      `const s = new Readable({ read() {} }); s.on("close", () => log("close"));
const p = new Promise<string>((res) => { s.on("error", (e: Error) => { res(e.message); }); });
async function m() { log("got", await p); log("then"); }
m(); s.destroy(new Error("boom"));`,
      `const s = new Readable({ read() {} }); ev("s", s); er("s", s);
s.destroy(new Error("boom")); log("sync", st(s)); process.nextTick(() => log("tick")); Promise.resolve().then(() => log("micro")); `,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s); er("s", s); s.on("data", (c) => { log("data", c.toString()); s.destroy(new Error("boom")); process.nextTick(() => log("tick")); Promise.resolve().then(() => log("micro")); });`,
      `const s = new Readable({ read() {} }); const t = new Readable({ read() {} }); ev("s", s); er("s", s); ev("t", t); er("t", t);
s.destroy(new Error("boom")); t.destroy(new Error("other"));`,
    ],
  },
  {
    id: "GH928-15 nobody handles it: before a loop that starts too late",
    crashes: true,
    cases: [
      `const s = new Readable({ read() {} }); s.push("q"); s.destroy(new Error("boom")); setTimeout(() => { loop("L", s); }, 2);`,
    ],
  },
  {
    id: "GH928-16 nobody handles another stream's error",
    crashes: true,
    cases: [
      `const s = new Readable({ read() {} }); s.push("q");
const t = new Readable({ read() {} });
loopB("L", s, (c) => { s.destroy(new Error("boom")); }); setTimeout(() => { log("t"); t.destroy(new Error("other")); }, 2); setTimeout(() => { log("never"); }, 5);`,
    ],
  },
  {
    id: "GH928-17 autoDestroy off: the listeners go with the loop",
    crashes: true,
    cases: [
      `const s = new Readable({ autoDestroy: false, read() {} }); s.push("q"); s.push(null);
loop("L", s).then(() => { log(st(s)); s.destroy(new Error("x")); setTimeout(() => { log("never"); }, 2); });`,
    ],
  },
  {
    id: "GH928-18 the loop's own error, uncaught",
    crashes: true,
    cases: [
      `const s = new Readable({ read() {} }); s.push("q");
async function m() { for await (const c of s) { log(c.toString()); s.destroy(new Error("boom")); } }
m();`,
    ],
  },
  {
    id: "GH928-19 an 'error' listener that throws, without a loop: no 'close'",
    crashes: true,
    cases: [
      `const s = new Readable({ read() {} }); s.on("error", () => { throw new Error("in listener"); }); s.on("close", () => log("close"));
s.destroy(new Error("boom"));`,
    ],
  },
  {
    id: "GH928-20 nobody handles it, and there is no loop: no 'close', no timer",
    crashes: true,
    cases: [
      `const s = new Readable({ read() {} }); ev("s", s);
s.destroy(new Error("boom")); process.nextTick(() => log("tick")); Promise.resolve().then(() => log("micro")); setTimeout(() => { log("never"); }, 2);`,
    ],
  },
  {
    id: "GH928-21 Readable.from: destroy(err) in the middle",
    crashes: false,
    alone: true,
    cases: [
      `const s = Readable.from(["a", "b", "c"]); ev("s", s);
loopB("L", s, (c) => { if (c === "b") s.destroy(new Error("boom")); });`,
    ],
  },
  {
    id: "GH928-22 Readable.from: destroy(err) at the last chunk, and again after the loop",
    crashes: false,
    alone: true,
    cases: [
      `const s = Readable.from(["a", "b"]); ev("s", s);
loopB("L", s, (c) => { if (c === "b") s.destroy(new Error("late")); }).then(() => { s.destroy(new Error("again")); });`,
    ],
  },
  {
    id: "GH928-23 Readable.from: a loop to the end",
    crashes: false,
    alone: true,
    cases: [
      `const s = Readable.from(["a", "b", "c"]); ev("s", s);
loop("L", s);`,
    ],
  },
  {
    id: "GH928-24 a loop that ends by itself, among ticks and microtasks of its 'close'",
    crashes: false,
    alone: true,
    cases: [
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s); s.push(null); s.on("close", () => { process.nextTick(() => log("tick")); Promise.resolve().then(() => log("m1")).then(() => log("m2")).then(() => log("m3")).then(() => log("m4")); });
loop("L", s);`,
    ],
  },
  {
    id: "GH928-25 removeAllListeners('error') in the body takes the loop's listener: unhandled again",
    crashes: true,
    cases: [
      `const s = new Readable({ read() {} }); s.push("q");
loopB("L", s, (c) => { s.removeAllListeners("error"); s.destroy(new Error("boom")); }); setTimeout(() => { log("never"); }, 8);`,
    ],
  },
  {
    id: "GH928-26 removeAllListeners() in the body: unhandled again",
    crashes: true,
    cases: [
      `const s = new Readable({ read() {} }); s.push("q");
loopB("L", s, (c) => { s.removeAllListeners(); s.destroy(new Error("boom")); }); setTimeout(() => { log("never"); }, 8);`,
    ],
  },
  {
    id: "GH928-27 removeAllListeners(name) with a computed name: unhandled again",
    crashes: true,
    cases: [
      `const s = new Readable({ read() {} }); s.push("q"); const nm = ["err", "or"].join("");
loopB("L", s, (c) => { s.removeAllListeners(nm); s.destroy(new Error("boom")); }); setTimeout(() => { log("never"); }, 8);`,
    ],
  },
];

interface Out {
  stdout: string;
  exitCode: number;
}

function spawned(cmd: string, args: string[]): Out & { stderr: string } {
  const r = spawnSync(cmd, args, { encoding: "utf8", input: "" });
  return { stdout: r.stdout, stderr: r.stderr, exitCode: r.status ?? -1 };
}

function source(row: Row): string {
  if (row.js) return row.cases[0]!;
  if (row.crashes || row.alone) return withHelpers(row.cases.join("\n"));
  const fns = row.cases.map((c, i) => `function case${i}(): void {\n${c}\n}\nsetTimeout(() => { log("-- ${i}"); case${i}(); }, ${i * 50});`);
  return withHelpers(fns.join("\n"));
}

describe.for(["wasm", "wasm-native"] as const)("GH #928: errors and 'close' around a for-await loop (%s lane)", (backend) => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s: as Node", async ([, row]) => {
    const dir = join(scratch, `${row.id.split(" ")[0]}-${backend}`);
    mkdirSync(dir, { recursive: true });
    const entry = join(dir, row.js ? "main.cjs" : "main.ts");
    writeFileSync(entry, source(row));
    const res = await compile(entry, { outPath: join(dir, backend === "wasm" ? "p.wasm" : "program"), outDir: dir, backend });
    if (!res.ok) throw new Error(`${row.id} refused on ${backend}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
    const node = spawned(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", entry]);
    expect(node.exitCode !== 0, node.stderr).toBe(row.crashes);
    if (backend === "wasm-native") {
      const own = spawned(res.binaryPath!, []);
      expect(own.stdout).toBe(node.stdout);
      expect(own.exitCode !== 0, own.stderr).toBe(row.crashes);
    } else {
      // Each throws where the other is expected.
      const own = row.crashes ? await runWasmToTrap(res.binaryPath!) : await runWasm(res.binaryPath!);
      expect(own.stdout).toBe(node.stdout);
    }
  }, 600_000);
});
