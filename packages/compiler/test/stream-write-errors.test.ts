/* Which callback of a write runs when, once a write has failed or the stream
 * is destroyed. Node answers every write that waits, and those made by their
 * callbacks meanwhile, before 'error' and 'close' (onwriteError, errorBuffer),
 * and hands none of them to `_write`; a write on a destroyed stream has a tick
 * of its own. tsinter doesn't do all of this yet: the rows of EQUAL equal Node,
 * those of WRONG hold what is printed instead (GH #1102; GH #1051 left it as it was). */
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

/** The rows that equal Node: what the program does, and which writes fail. */
const EQUAL: Record<string, string[]> = {
  "end-in-the-callback": ["sync-first", "sync-second", "async-first", "async-second"],
  "uncork-after-the-failure": ["async-first", "async-second"],
  "destroy-after": ["sync-first", "sync-second", "async-first", "async-second"],
  "end-callback": ["sync-second"],
  "no-drain": ["async-first", "async-second"],
  "waiting-without-callbacks": ["async-first", "async-second"],
  "end": ["async-second"],
  "end-in-the-listener": ["sync-second", "async-second"],
  "cork-and-a-later-write": ["async-first", "async-second"],
  "write-after-destroy": ["sync-second", "async-second"],
  "queued": ["async-first", "async-second"],
  "end-callback-without-a-chunk": ["sync-first", "sync-second", "async-second"],
  "cork": ["async-first", "async-second"],
  "destroy-in-the-callback": ["sync-second", "async-first", "async-second"],
  "throw-in-the-callback": ["sync-second", "async-first", "async-second"],
};

/** The rows that don't: what is printed instead, with Node's exit code. One or
 * two for each thing that goes wrong. */
const WRONG: Record<string, string> = {
  // The writes that wait are still handed to `_write`.
  "waiting-without-callbacks-sync-first": "_write a\n_write b\n_write c\n_write d\na\nd\nerror disk full\nclose\n",
  "chain-sync-second": "_write w0\ndone 0\n_write w1\ndone 1\n_write w2\ndone 2\ndone 3\nerror disk full\nclose\n",
  "queued-sync-second": "_write a\n_write b\nfalse\n_write c\nend 0\na\nb\nc\ntick\nerror disk full\nclose\n",
  // So is a write made by the failed one's callback, whose own callback comes out of turn.
  "chain-async-first": "_write w0\ndone 0\n_write w1\nerror disk full\nclose\ndone 1\ndone 2\ndone 3\n",
  "queued-and-nested-async-first": "_write a\na\n_write b\na2\nerror disk full\nclose\nb\nb2\nb3\n",
  "queued-and-nested-sync-first": "_write a\n_write b\na\n_write a2\nb\nb2\nb3\na2\nerror disk full\nclose\n",
  // The callback of end() is lost.
  "end-callback-async-first": "_write a\na\nerror disk full\nclose\n",
  "end-in-the-listener-async-first": "_write a\na\nerror disk full\nclose\n",
  // A late write's error takes the place of the first, or its callback comes too early.
  "end-sync-first": "_write a\n_write b\ntrue\na\nlate\nb\nerror write after end\nclose\n",
  "end-async-first": "_write a\ntrue\na\nlate\nb\nerror write after end\nclose\n",
  // 'drain' is emitted.
  "no-drain-sync-second": "_write a\n_write b\ndrain\na\nb\nerror disk full\nclose\n",
  // Of the corked writes, those behind the failure don't reach `_write`, or the first callback comes too early.
  "cork-sync-first": "corked\n_write a\nuncorked\na\nb\nc\nerror disk full\nclose\n",
  "cork-sync-second": "corked\n_write a\n_write b\na\nuncorked\nb\nc\nerror disk full\nclose\n",
  // Uncorking runs the waiting callbacks in another order.
  "uncork-after-the-failure-sync-first": "_write a\n_write b\n_write c\n_write d\nend 0\na\nb\nc\nd\nerror disk full\nclose\n",
  // The callback of a write on a closed stream runs inside write().
  "write-after-destroy-async-first": "_write a\na\nerror disk full\nclose\nlate\nwrote late\n",
  // 'error' comes before the callbacks of the chain.
  "exit-in-the-listener-async-first": "_write x\n_write x\nerror disk full\nafter 1\n",
  // The second write reached `_write` before the first one's callback threw.
  "throw-in-the-callback-sync-first": "_write a\n_write b\na\n",
  // `_write` is entered again before it has returned.
  "goes-on-after-the-callback-sync": "_write a\n_write b\nafter b\na\nafter a\n_write c\n_write d\n_write own\nafter own\nd\nafter d\nc\nafter c\nend\nb\nown\nerror disk full\nclose\n",
  "goes-on-after-the-callback-async": "_write a\nafter a\nend\n_write b\nafter b\na\nb\nc\nd\nown\nerror disk full\nclose\n",
};

const given = (row: Row): Row => {
  const stdout = WRONG[row.id];
  if (stdout === undefined) return row;
  return { ...row, gap: { issue: "GH #1102, the order of a failed write's callbacks", stdout, ...(row.exit === 1 ? { raises: /from the callback/ } : { exit: row.exit }) } };
};
const list: Row[] = [];
for (const [when, write] of Object.entries(WRITES)) {
  for (const [use, body] of Object.entries(USES)) {
    const id = `${use}-${when}`;
    if (EQUAL[use]?.includes(when) || id in WRONG) list.push({ id, src: stream(write) + body, exit: EXITS[use] });
  }
}

describe("the callbacks of writes on a stream whose write fails", () => {
  rows([...list, ...OWN].map(given));
});
