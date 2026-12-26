/* GH #1051: which callback of a write runs when, once a write has failed or
 * the stream is destroyed. Node answers every write that waits, and those
 * made by their callbacks meanwhile, before 'error' and 'close'
 * (onwriteError, errorBuffer); a write on a destroyed stream has a tick of its
 * own. Every row equals Node. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const LANES = ["wasm", "wasm-native"] as const;
const rows = (list: Row[]): void => describe.each(LANES)("%s", (lane) => test.each(list)("$id", (row) => check(row, lane), 60_000));

const FAIL = `new Error("disk full")`;
/** `_write` bodies: which write fails, and when its callback is called. */
const WRITES: Record<string, string> = {
  "sync-first": `cb(${FAIL});`,
  "sync-second": `if (++n === 2) cb(${FAIL}); else cb();`,
  "async-first": `setTimeout(() => { cb(${FAIL}); }, 1);`,
  "async-second": `const bad = ++n === 2; setTimeout(() => { if (bad) cb(${FAIL}); else cb(); }, 1);`,
};
const stream = (write: string): string => `import { Writable } from "node:stream";
let n = 0;
const w = new Writable({ write(c, e, cb) { console.log("_write", c.toString()); ${write} } });
w.on("error", (e: Error) => { console.log("error", e.message); });
w.on("close", () => { console.log("close"); });
const say = (s: string) => (): void => { console.log(s); };
`;
/** What the program does with it. */
const USES: Record<string, string> = {
  "chain": `function next(i: number): void { if (i < 4) w.write("w" + i, () => { console.log("done", i); next(i + 1); }); }
next(0);`,
  "queued": `w.write("a", say("a")); console.log(w.write("b", say("b"))); w.write("c", say("c"));
process.nextTick(say("tick")); console.log("end", w.writableLength);`,
  "queued-and-nested": `w.write("a", () => { console.log("a"); w.write("a2", say("a2")); });
w.write("b", () => { console.log("b"); w.write("b2", () => { console.log("b2"); w.write("b3", say("b3")); }); });`,
  "end": `w.write("a", () => { console.log("a"); w.write("late", say("late")); }); w.write("b", say("b")); w.end(); console.log(w.writableEnded);`,
  "end-callback": `w.write("a", say("a")); w.end("b", say("ended"));`,
  "end-callback-without-a-chunk": `w.write("a", say("a")); w.end(say("ended"));`,
  "end-in-the-callback": `w.write("a", () => { console.log("a"); w.end(say("ended")); });`,
  "end-in-the-listener": `w.on("error", () => { w.end(say("ended")); }); w.write("a", say("a"));`,
  "no-drain": `w.on("drain", say("drain")); w.write("a", say("a")); w.write("b", say("b"));`,
  "cork": `w.cork(); w.write("a", say("a")); w.write("b", say("b")); w.write("c", say("c")); console.log("corked"); w.uncork(); console.log("uncorked");`,
  "uncork-after-the-failure": `w.write("a", say("a")); w.write("b", say("b")); w.cork(); w.write("c", say("c")); w.uncork(); w.write("d", say("d")); console.log("end", w.writableLength);`,
  "cork-and-a-later-write": `w.cork(); w.write("a", say("a")); w.write("b", say("b")); w.write("c", say("c")); w.uncork(); setTimeout(() => { w.write("later", say("later")); }, 0);`,
  "waiting-without-callbacks": `w.write("a", say("a")); w.write("b"); w.write("c"); w.write("d", say("d")); w.end();`,
  "destroy-in-the-callback": `w.write("a", () => { console.log("a"); w.destroy(new Error("mine")); }); w.write("b", say("b"));`,
  "destroy-after": `w.write("a", say("a")); w.destroy(new Error("mine"));`,
  "write-after-destroy": `w.on("close", () => { w.write("late", say("late")); console.log("wrote late"); }); w.write("a", say("a"));`,
  "exit-in-the-listener": `let done = 0; w.on("error", () => { console.log("after", done); process.exit(2); });
function next(i: number): void { if (i < 4) w.write("x", () => { done++; next(i + 1); }); }
next(0);`,
  "throw-in-the-callback": `w.write("a", () => { console.log("a"); throw new Error("from the callback"); }); w.write("b", say("b"));`,
};

/** A `_write` that goes on after its callback, and makes writes itself. */
const OWN: Row[] = [["sync", `cb(s === "b" ? ${FAIL} : null);`], ["async", `if (s === "a") setTimeout(() => { cb(); }, 1); else cb(s === "b" ? ${FAIL} : null);`]].map(([when, answer]) => ({
  id: `goes-on-after-the-callback-${when}`,
  src: `import { Writable } from "node:stream";
const say = (s: string) => (): void => { console.log(s); };
const w = new Writable({ write(c, e, cb) {
  const s: string = c.toString();
  console.log("_write", s);
  ${answer}
  console.log("after", s);
  if (s === "a") w.write("own", say("own"));
} });
w.on("error", (e: Error) => { console.log("error", e.message); });
w.on("close", () => { console.log("close"); });
w.cork(); for (const s of ["a", "b", "c", "d"]) w.write(s, say(s)); w.uncork();
console.log("end");`,
}));

const EXITS: Record<string, number> = { "exit-in-the-listener": 2, "throw-in-the-callback": 1 };

const list: Row[] = [];
for (const [when, write] of Object.entries(WRITES))
  for (const [use, body] of Object.entries(USES)) list.push({ id: `${use}-${when}`, src: stream(write) + body, exit: EXITS[use] });

describe("the callbacks of writes on a stream whose write fails", () => {
  rows([...list, ...OWN]);
});
