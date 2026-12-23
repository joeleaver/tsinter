/* GH #928: for-await loops on a stream that is already destroyed, or that
 * failed by itself with `autoDestroy: false`. Node's eos() asks whether the
 * stream has an error, is destroyed, has closed and will emit 'close', and
 * each of these can be true without the next one. Every row equals Node on the
 * wasm and wasm-native lanes (gh928-rows.ts). */
import { testRows, type Row } from "./gh928-rows.js";

/** A Duplex whose `_destroy` calls back after 30 steps, or never. */
const DUPLEX = (callback: string): string => `class D extends Duplex {
  _read(): void {}
  _write(c: any, e: string, cb: (e?: Error | null) => void): void { cb(); }
  _destroy(e: Error | null, cb: (e?: Error | null) => void): void { log("_destroy", e ? e.message : "null"); ${callback} }
}
const d = new D();`;
const SLOW = DUPLEX(`later(() => { log("destroyed"); cb(e); }, 30);`);
const NEVER = DUPLEX("");
/** A stream `s` with `autoDestroy: false` whose write of "bad" and, on a
 * Duplex, whose `_final` fail. */
const OPEN = (kind: "Duplex" | "PassThrough", callback: string): string => `class O extends ${kind} {
  constructor() { super({ autoDestroy: false }); }
${kind === "Duplex" ? `  _read(): void {}
  _write(c: any, e: string, cb: (e?: Error | null) => void): void { if (c.toString() === "bad") cb(new Error("self")); else cb(); }
  _final(cb: (e?: Error | null) => void): void { cb(new Error("final")); }
` : ""}  _destroy(e: Error | null, cb: (e?: Error | null) => void): void { ${callback} }
}
const s = new O();`;
const row = (n: number, what: string, program: string, crashes = false): Row => ({ id: `GH928-${n} ${what}`, crashes, alone: true, cases: [program] });

const ROWS: Row[] = [
  // `_destroy` has not called back: only a stream that will emit 'close' to
  // the loop is waited for. (`stream.errored` stays null until then, not so
  // in Node: rows with an error don't print it.)
  row(37, "a destroyed Duplex, slow _destroy", `${SLOW} ev("d", d); d.destroy(); loop("a", d);`),
  row(38, "a Duplex destroyed with an error, slow _destroy", `${SLOW} ev("d", d); er("d", d); d.destroy(new Error("boom")); plain("a", d);`),
  row(39, "a destroyed Duplex, _destroy never calls back", `${NEVER} d.destroy(); loop("a", d); later(() => { log("t"); }, 40);`),
  row(40, "a Duplex destroyed with an error, _destroy never calls back", `${NEVER} d.destroy(new Error("boom")); plain("a", d); later(() => { log("t"); }, 40);`),
  row(41, "a destroyed PassThrough", `const d = new PassThrough({ destroy(e, cb) { later(() => { log("destroyed"); cb(e); }, 30); } }); d.destroy(); loop("a", d);`),
  row(42, "a destroyed Readable with emitClose: false", `const d = new Readable({ emitClose: false, read() {}, destroy(e, cb) { later(() => { log("destroyed"); cb(e); }, 30); } }); d.destroy(); loop("a", d);`),
  row(43, "a destroyed Readable with autoDestroy: false", `const d = new Readable({ autoDestroy: false, read() {}, destroy(e, cb) { later(() => { log("destroyed"); cb(e); }, 30); } }); d.destroy(); loop("a", d);`),
  row(44, "a second loop after break, slow _destroy", `${SLOW} ev("d", d); d.push("x"); async function m() { for await (const c of d) { log("m", c.toString()); break; } await plain("b", d); log("end"); } m();`),
  row(45, "a second loop after break, _destroy never calls back", `${NEVER} d.push("x"); async function m() { for await (const c of d) { log("m", c.toString()); break; } await plain("b", d); log("end"); } m();`),
  row(46, "_destroy calls back in setImmediate", `const d = new Duplex({ read() {}, write(c, e, cb) { cb(); }, destroy(e, cb) { setImmediate(() => { log("destroyed"); cb(e); }); } }); er("d", d); d.destroy(new Error("x")); plain("a", d);`),
  row(47, "two loops one after another", `${SLOW} er("d", d); d.destroy(new Error("x")); async function m() { await plain("a", d); await plain("b", d); log("end"); } m();`),
  row(48, "a destroyed Transform, the loop starts later", `class T extends Transform { _transform(c: any, e: string, cb: any): void { cb(null, c); } _destroy(e: Error | null, cb: (e?: Error | null) => void): void { later(() => { log("destroyed"); cb(e); }, 30); } }
const d = new T(); d.destroy(); later(() => { loop("a", d); }, 5);`),
  row(49, "the program exits after the loop", `${NEVER} d.destroy(); async function m() { try { for await (const c of d) log(c.toString()); } catch { } finally { log("cleanup"); } process.exit(0); } m(); later(() => { log("late"); }, 60);`),
  row(50, "a loop tried again after its body threw", `${NEVER} d.push("x"); async function m() { for (let i = 0; i < 3; i++) { try { for await (const c of d) { log(i, c.toString()); throw new Error("r"); } } catch { log(i, "retry"); } } } m();`),
  row(51, "autoDestroy: false, a second loop after break", `const d = new Readable({ autoDestroy: false, read() {}, destroy(e, cb) { log("nocb"); } }); d.push("x"); async function m() { for await (const c of d) { log("m", c.toString()); break; } await plain("b", d); log("end"); } m();`),
  // `autoDestroy: false`: Node's stream emits its own error at once and stays
  // open. Here it is destroyed and 'error' comes when `_destroy` has called
  // back, but its loops still read what is buffered, throw the stream's own
  // error, and handle it if they listened when the stream failed. (These rows
  // print neither `destroyed` nor anything between the failure and 'error'.)
  row(52, "push after the end, chunks are still read", `const s = new Readable({ autoDestroy: false, read() {} }); er("s", s); later(() => { s.push("1"); plain("a", s); s.push("2"); s.push(null); s.push("x"); }, 1);`),
  row(53, "failed in the body, _destroy never calls back", `const s = new Readable({ autoDestroy: false, read() {}, destroy(e, cb) {} }); s.push("1"); async function m() { try { for await (const c of s) { log("m", c.toString()); s.push(null); s.push("x"); } } catch (e) { log("caught", (e as Error).message); } } m(); later(() => { log("t"); }, 20);`),
  row(54, "an error nobody heard, a loop that started after it is in its body", `${OPEN("Duplex", "later(() => { cb(e); }, 10);")} s.push("1"); async function quiet() { try { for await (const c of s) { await sleep(20); } } catch { } } later(() => { s.write("bad"); }, 1); later(() => { quiet(); }, 5); later(() => { log("not reached"); }, 40);`, true),
  row(55, "the loop that heard the error has ended before _destroy calls back", `${OPEN("Duplex", "later(() => { cb(e); }, 10);")} s.push("1"); async function m() { try { for await (const c of s) { log("m", c.toString()); s.write("bad"); await sleep(3); } } catch (e) { log("caught", (e as Error).message); } } m(); later(() => { log("t"); }, 40);`),
  row(56, "a write after the end", `${OPEN("PassThrough", "cb(e);")} er("s", s); s.write("1"); s.end(); s.write("late"); plain("a", s); later(() => { log("t"); }, 20);`),
  row(57, "_final fails at once: the loop started after it still handles the error", `${OPEN("Duplex", "cb(e);")} s.push("1"); s.end(); plain("a", s); later(() => { log("t"); }, 20);`),
  row(58, "failed, then destroyed: the chunks are dropped", `const s = new Readable({ autoDestroy: false, read() {} }); er("s", s); s.push("1"); s.push(null); s.push("x"); s.destroy(); plain("a", s);`),
  row(65, "the loop throws the stream's error, not the one of _destroy", `${OPEN("Duplex", 'cb(new Error("hook"));')} plain("a", s); later(() => { s.write("bad"); }, 3); later(() => { log("t"); }, 20);`),
  row(66, "'error' reaches the listeners before the waiting loop, slow _destroy", `${OPEN("Duplex", "later(() => { cb(e); }, 10);")} er("s", s); s.write("bad"); plain("a", s); later(() => { log("t"); }, 40);`),
  row(67, "a write after the end in the body, _destroy never calls back", `const s = new Duplex({ autoDestroy: false, read() {}, write(c, e, cb) { cb(); }, destroy(e, cb) {} }); s.push("1"); async function m() { try { for await (const c of s) { log("m", c.toString()); s.end(); s.write("late"); } } catch (e) { log("caught", (e as Error).message); } } m(); later(() => { log("t"); }, 20);`),
  row(68, "callbacks of the writes behind a failing one come before 'error'", `${OPEN("Duplex", "cb(e);")} er("s", s); plain("a", s); later(() => { for (const x of ["1", "bad", "2", "3"]) s.write(x, () => log("cb", x)); }, 3); later(() => { log("t"); }, 20);`),
  row(69, "a failing write, then destroy() without an error", `const s = new Duplex({ read() {}, write(c, e, cb) { cb(new Error("self")); } }); s.push("1"); async function m() { try { for await (const c of s) { log("m", c.toString()); s.write("bad"); s.destroy(); } } catch (e) { log("caught", (e as Error).message); } } m(); later(() => { log("t"); }, 20);`),
  // 'end' is emitted also after destroy() if the last read had scheduled it.
  row(59, "destroyed in the body after the last chunk, _destroy never calls back", `const s = new Readable({ read() {}, destroy(e, cb) { log("_destroy"); } }); s.push("1"); s.push(null); async function m() { for await (const c of s) { log("m", c.toString()); s.destroy(); } log("over"); } m(); later(() => { log("t"); }, 20);`),
  // listenerCount with a computed name.
  row(60, "listenerCount of a computed 'error' in a loop", `const n = ["er", "ror"].join(""); const p = new PassThrough(); p.on("error", () => log("E")); p.write("1"); loopB("a", p, () => { p.removeAllListeners(n); log(p.listenerCount(n)); p.end(); });`),
  row(61, "listenerCount of a computed 'error' before a loop", `const n = ["er", "ror"].join(""); const p = new PassThrough(); p.on("error", () => log("E")); p.removeAllListeners(n); log(p.listenerCount(n)); p.end("1"); loop("a", p);`),
  row(62, "listenerCount of a computed 'error' on a Writable", `const n = ["er", "ror"].join(""); const w = new Writable({ write(c, e, cb) { cb(); } }); w.on("error", () => log("E")); w.removeAllListeners(n); log(w.listenerCount(n)); loop("a", Readable.from(["1"]));`),
  row(63, "removeAllListeners and listenerCount over a list of names", `const n = ["er", "ror"].join(""); const p = new Readable({ read() {} }); er("p", p); for (const x of ["close", "end", n]) p.removeAllListeners(x); for (const x of ["close", "end", n]) log(x, p.listenerCount(x)); p.push(null); loop("a", p);`),
  {
    id: "GH928-64 a CommonJS program",
    crashes: false,
    js: true,
    cases: [
      `const { Duplex } = require("node:stream");
const d = new Duplex({ read() {}, write(c, e, cb) { cb(); }, destroy(e, cb) { setImmediate(() => { console.log("destroyed"); cb(e); }); } });
d.destroy();
(async () => { try { for await (const c of d) console.log(c); } catch (e) {} console.log("over"); })();`,
    ],
  },
];

testRows("GH #928, a loop on a stream already destroyed", ROWS);
