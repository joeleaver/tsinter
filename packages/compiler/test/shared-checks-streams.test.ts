/* GH #1051: the shared check after a runtime call, and the streams' own code
 * around it. On a stream Node ends the program at once where a callback
 * throws; the runtime here goes on to the end of what it does, with the
 * exception pending. Two things follow in a checked module
 * (streamb/held-throw.ts): nothing of the program's runs meanwhile, or its
 * checks would take the exception for their own call's, and a callback that
 * Node runs later doesn't raise inside the program's call. Every row equals
 * Node. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const LANES = ["wasm", "wasm-native"] as const;
const rows = (list: Row[]): void => describe.each(LANES)("%s", (lane) => test.each(list)("$id", (row) => check(row, lane), 60_000));

/** `quiet` meets a checked runtime call that doesn't throw, inside a try: with
 * an exception already pending the catch would swallow it. */
const PRE = `import { Readable, Transform, Writable } from "node:stream";
const ws = new WeakSet<object>(); const ok: any = JSON.parse("{}");
const quiet = (): void => { try { ws.add(ok); } catch {} };
const own = (): void => { throw new Error("own"); };
`;
const ENDED: Record<string, string> = {
  "a-failed-write-with-another-waiting": `const w = new Writable({ write(c, e, cb) { cb(new Error("bad")); } });
w.on("error", () => {}); w.write("a", own); w.write("b", quiet);`,
  "a-write-with-another-behind": `const w = new Writable({ write(c, e, cb) { cb(); } });
w.write("a", own); w.write("b", quiet);`,
  "a-failed-write-then-destroy": `const w = new Writable({ write(c, e, cb) { cb(new Error("bad")); }, destroy(e, cb) { quiet(); cb(e); } });
w.on("error", () => {}); w.write("a", own);`,
  "finish-then-destroy": `const w = new Writable({ write(c, e, cb) { cb(); }, destroy(e, cb) { quiet(); cb(e); } });
w.on("finish", own); w.end();`,
  "the-end-callback-then-finish": `const w = new Writable({ write(c, e, cb) { cb(); } });
w.on("finish", quiet); w.end(own);`,
  "data-then-transform": `const t = new Transform({ transform(c, e, cb) { quiet(); cb(null, c); } });
t.on("data", own); t.write("a"); t.write("b");`,
  "data-then-read": `let n = 0;
const r = new Readable({ read() { quiet(); if (n++ < 3) this.push("x"); } });
r.on("data", own);`,
  "readable-then-read": `const r = new Readable({ read() { quiet(); } });
r.on("readable", own); r.push("x");`,
  "drain-then-the-write-callback": `const w = new Writable({ highWaterMark: 1, write(c, e, cb) { setTimeout(() => { cb(); }, 1); } });
w.on("drain", own); w.write("aa", quiet);`,
  "prefinish-then-final": `const w = new Writable({ write(c, e, cb) { setTimeout(() => { cb(); }, 1); }, final(cb) { quiet(); cb(); } });
w.on("prefinish", own); w.write("a", quiet); w.end();`,
};

describe("a callback's error ends the program, whatever the stream still has to do", () => {
  rows(Object.entries(ENDED).map(([id, src]) => ({ id, exit: 1, src: PRE + src })));
});

describe("a callback that is due before the one that throws", () => {
  rows([{ id: "the-write-callback-and-prefinish", exit: 1, src: `${PRE}const w = new Writable({ write(c, e, cb) { setTimeout(() => { cb(); }, 1); } });
w.on("prefinish", own);
w.write("a", () => { console.log("written"); ws.add(ok); console.log("and on"); });
w.end();` }]);
});

/** The callback of a write on a destroyed stream has a tick of its own. */
const LATE = `${PRE}let fail: (e?: Error | null) => void = () => {};
const w = new Writable({ write(c, e, cb) { fail = cb; } });
w.on("error", () => {});
`;
describe("a callback that Node runs later throws", () => {
  rows([
    { id: "a-write-on-a-destroyed-stream", exit: 1, src: `${LATE}w.write("one");
function late(): void { w.write("two", own); console.log("ran on"); }
setTimeout(() => { fail(new Error("bad")); late(); console.log("after"); }, 1);` },
    { id: "a-write-in-the-callback-of-a-failed-one", exit: 1, src: `${PRE}const w = new Writable({ write(c, e, cb) { cb(new Error("bad")); } });
w.on("error", () => { console.log("too late"); });
w.write("a", () => { w.write("b", own); console.log("after"); });` },
  ]);
});

describe("the callback of end()", () => {
  rows([{ id: "comes-after-a-failed-final", exit: 1, src: `import { Writable } from "node:stream";
const out = new Writable({ write(chunk, enc, cb) { cb(); }, final(cb) { cb(new Error("disk full")); } });
out.on("error", (e) => { console.error(e.message); process.exit(1); });
out.write("row", () => { console.log("row written"); });
out.end(() => { console.log("saved"); });` }]);
});
