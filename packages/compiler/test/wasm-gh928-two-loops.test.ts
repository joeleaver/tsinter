/* GH #928: several for-await loops over one stream. Node keeps everything
 * about a loop with that loop: its 'error' listener, how it ends, the read it
 * waits for, its clean-up. Every row equals Node on the wasm and wasm-native
 * lanes (gh928-rows.ts). */
import { testRows, type Row } from "./gh928-rows.js";

const ROWS: Row[] = [
  // Several loops over one stream: Node keeps the state per loop.
  {
    id: "GH928-28 two and three loops started together on an ended or destroyed stream",
    crashes: false,
    cases: [
      `const s = new Readable({ read() {} }); ev("s", s); s.push("1"); s.push(null); loop("a", s); loop("b", s);`,
      `const s = new Duplex({ read() {}, write(c, e, cb) { cb(); } }); ev("s", s); s.push("1"); s.push(null); loop("a", s); loop("b", s); loop("c", s);`,
      `const s = new PassThrough(); ev("s", s); s.write("1"); s.destroy(new Error("boom")); loop("a", s); loop("b", s);`,
      `const s = new Readable({ autoDestroy: false, read() {} }); ev("s", s); s.push(null); loop("a", s); loop("b", s);`,
      `const s = new Readable({ emitClose: false, read() {} }); ev("s", s); s.push("1"); s.destroy(); loop("a", s); loop("b", s);`,
      `const s = new Readable({ read() {}, destroy(e, cb) { later(() => { cb(e); }, 5); } }); ev("s", s); s.destroy(new Error("boom")); loop("a", s); loop("b", s);`,
    ],
  },
  {
    id: "GH928-29 each loop has its own 'error' listener: one started while another is in its body",
    crashes: false,
    alone: true,
    cases: [
      `const s = new Readable({ read() {} }); s.push("q"); slow("a", s, 8);
later(() => { s.removeAllListeners("error"); loop("b", s); }, 1); later(() => { s.destroy(new Error("boom")); }, 3); later(() => { log("still"); }, 20);`,
    ],
  },
  {
    id: "GH928-30 one loop's end does not touch another's: a Duplex with its writable half open",
    crashes: false,
    cases: [
      `const s = new Duplex({ read() {}, write(c, e, cb) { cb(); } }); ev("s", s); s.push("1"); slow("a", s, 12);
later(() => { loop("b", s); }, 2); later(() => { s.push(null); }, 4);`,
      `const s = new Duplex({ read() {}, write(c, e, cb) { cb(); } }); s.push("1");
async function m() { try { for await (const a of s) { log("o", a.toString()); for await (const b of s) { log("i", b.toString()); } log("inner out"); } log("out"); } catch (e) { log("caught", (e as Error).message); } }
m(); later(() => { s.push("2"); }, 2); later(() => { s.push(null); }, 4);`,
    ],
  },
  {
    id: "GH928-31 the next read of a loop after another has ended takes no extra tick",
    crashes: false,
    alone: true,
    cases: [
      `const s = new Readable({ read() {} });
async function w(n: string, ms: number) { try { for await (const c of s) { log(n, c.toString()); await sleep(ms); log(n, "body end"); process.nextTick(() => log(n, "tick")); Promise.resolve().then(() => 1).then(() => 2).then(() => 3).then(() => 4).then(() => 5).then(() => log(n, "m6")); } log(n, "done"); } catch (e) { log(n, "caught", (e as Error).message); } }
s.push("1"); w("a", 12); later(() => { s.push("2"); w("b", 2); }, 2); later(() => { s.push(null); }, 6);`,
    ],
  },
  {
    id: "GH928-32 one loop breaks or throws while another is in its body",
    crashes: false,
    cases: [
      `const s = new PassThrough(); ev("s", s); s.write("1"); slow("a", s, 12);
later(async () => { for await (const c of s) { log("b", c.toString()); break; } log("b out", st(s)); }, 2); later(() => { s.write("2"); }, 4);`,
      `const s = new Readable({ read() {} }); ev("s", s); s.push("1"); slow("a", s, 12);
later(() => { loopB("b", s, () => { throw new Error("body"); }); }, 2); later(() => { s.push("2"); }, 4);`,
    ],
  },
  {
    id: "GH928-33 listenerCount('error') counts the loops",
    crashes: false,
    cases: [
      `const s = new Readable({ read() {} }); const nm = ["err", "or"].join(""); const n = (): void => { log(s.listenerCount("error"), s.listenerCount(nm)); };
n(); s.push("1"); slow("a", s, 6); n(); s.on("error", () => {}); n(); later(() => { slow("b", s, 6); n(); s.push("2"); }, 1); later(() => { s.removeAllListeners("error"); n(); s.push(null); }, 3); later(n, 25);`,
      `const s = new Readable({ autoDestroy: false, read() {} }); s.push(null); loop("a", s).then(() => { log(s.listenerCount("error")); }); log(s.listenerCount("error"));`,
    ],
  },
  {
    id: "GH928-34 removeAllListeners('error') takes every loop's listener: unhandled again",
    crashes: true,
    cases: [
      `const s = new Readable({ read() {} }); s.push("1"); slow("a", s, 9);
later(() => { slow("b", s, 9); s.push("2"); }, 1); later(() => { s.removeAllListeners("error"); }, 3); later(() => { s.destroy(new Error("boom")); }, 4); later(() => { log("never"); }, 20);`,
    ],
  },
  {
    id: "GH928-35 a loop started in a listener of 'end', 'error' or 'close' does not hear of that event",
    crashes: false,
    cases: [
      `const s = new Readable({ read() {} }); s.on("end", () => { log("end"); loop("b", s); }); s.on("close", () => log("close")); s.push("1"); s.push(null); loop("a", s);`,
      `const s = new Readable({ read() {} }); s.on("error", () => { log("err"); loop("b", s); }); s.on("close", () => log("close")); s.push("1"); loop("a", s); later(() => { s.destroy(new Error("boom")); }, 2);`,
      `const s = new Readable({ read() {} }); s.on("close", () => { log("close"); loop("b", s); }); s.push("1"); s.push(null); loop("a", s);`,
      `const s = new Readable({ autoDestroy: false, read() {} }); s.on("end", () => { loop("b", s); s.destroy(new Error("late")); }); s.push("1"); s.push(null); loop("a", s);`,
    ],
  },
  {
    id: "GH928-36 an error while both loops are in their bodies: each throws it right after its own body",
    crashes: false,
    alone: true,
    cases: [
      `const s = new Readable({ read() {} });
async function w(n: string, ms: number) { try { for await (const c of s) { log(n, c.toString()); await sleep(ms); log(n, "body end"); process.nextTick(() => log(n, "tick")); Promise.resolve().then(() => 1).then(() => 2).then(() => 3).then(() => 4).then(() => 5).then(() => log(n, "m6")); } log(n, "done"); } catch (e) { log(n, "caught", (e as Error).message); } }
s.push("1"); w("a", 12); later(() => { s.push("2"); w("b", 2); }, 2); later(() => { s.destroy(new Error("x")); }, 3);`,
    ],
  },
];

/** The programs of the review of PR #982, by their names there: right before
 * #928's first fix, wrong with one record per stream. Each is a program of
 * its own, so that each turns red by itself. */
const REVIEW: [string, string][] = [
  // two loops that start together on an ended or destroyed stream
  ["two-after-break", `const s = new Readable({ read() {} }); s.push("q"); async function m() { for await (const c of s) { log(c.toString()); break; } await Promise.all([loop("a", s), loop("b", s)]); log("all"); } m();`],
  ["two-autodestroy-off", `const s = new Readable({ autoDestroy: false, read() {} }); s.push("q"); s.push(null); loop("0", s);
later(() => { loop("a", s); loop("b", s); }, 5);`],
  ["two-between-end-close", `const s = new Readable({ read() {}, destroy(e, cb) { later(() => cb(e), 6); } }); s.push("q"); s.push(null); s.on("end", () => log("end")); loop("a", s);
later(() => { loop("b", s); }, 3);`],
  ["two-destroyed-err-sync", `const s = new Readable({ read() {} }); s.on("error", () => {}); s.destroy(new Error("boom")); loop("a", s); loop("b", s);`],
  ["two-destroyed-noerr-sync", `const s = new Readable({ read() {} }); s.destroy(); loop("a", s); loop("b", s);`],
  ["two-destroyed-noerr", `const s = new Readable({ read() {} }); s.destroy();
later(() => { loop("a", s); loop("b", s); }, 5);`],
  ["two-ended-all", `const s = new Readable({ read() {} }); s.push("q"); s.push(null); async function m() { await loop("0", s); await Promise.all([loop("a", s), loop("b", s)]); log("all"); } m();`],
  ["two-ended-data", `const s = new Readable({ read() {} }); s.push("q"); s.push(null); s.on("data", (d) => log("d", d.toString()));
later(() => { loop("a", s); loop("b", s); loop("c", s); }, 5);`],
  ["two-ended-du-open", `const s = new Duplex({ read() {}, write(c, e, cb) { cb(); } }); s.push("x"); s.push(null); s.on("data", (d) => log("d", d.toString()));
later(() => { loop("a", s); loop("b", s); }, 5);`],
  ["two-ended-du", `const s = new Duplex({ read() {}, write(c, e, cb) { cb(); } }); s.push("x"); s.push(null); s.end(); s.on("data", (d) => log("d", d.toString()));
later(() => { loop("a", s); loop("b", s); }, 5);`],
  ["two-ended-pt", `const s = new PassThrough(); s.end("x"); s.on("data", (d) => log("d", d.toString()));
later(() => { loop("a", s); loop("b", s); }, 5);`],
  ["two-ended-sync", `const s = new Readable({ read() {} }); s.push("q"); s.push(null); loop("0", s).then(() => { loop("a", s); loop("b", s); });`],
  ["two-ended-timer", `const s = new Readable({ read() {} }); s.push("q"); s.push(null); loop("0", s);
later(() => { loop("a", s); loop("b", s); }, 5);`],
  ["two-from-ended", `const s = Readable.from(["a", "b"]); loop("0", s);
later(() => { loop("a", s); loop("b", s); }, 5);`],
  ["two-in-close-listener", `const s = new Readable({ read() {} }); s.push("q"); s.push(null); s.on("close", () => { log("close"); loop("b", s); }); loop("a", s);`],
  ["d2-late-pair", `const s = new Readable({ read() {} }); s.push("q"); s.push(null); async function read(n: string): Promise<void> { let t = ""; for await (const c of s) t += c.toString(); log(n, JSON.stringify(t)); } async function m() { await read("first"); await Promise.all([read("x"), read("y")]); log("end"); } m();`],
  ["d2-one-then-two-err", `const s = new Readable({ read() {} }); s.push("q"); async function m() { await loopB("a", s, () => s.destroy()); await Promise.all([loop("b", s), loop("c", s)]); log("end"); } m();`],
  // a second loop's own 'error' listener
  ["ral-err-then-second", `const s = new Readable({ read() {} }); s.push("q"); slow("a", s, 8);
later(() => { s.removeAllListeners("error"); loop("b", s); }, 1);
later(() => { s.destroy(new Error("boom")); }, 3);
later(() => { log("still"); }, 20);`],
  ["ral-then-second-never", `const s = new Readable({ read() {} }); s.push("q"); async function a() { for await (const c of s) { log("a", c.toString()); await new Promise<void>(() => {}); } } a();
later(() => { s.removeAllListeners("error"); loop("b", s); }, 1);
later(() => { s.destroy(new Error("boom")); }, 3);
later(() => { log("still"); }, 6);`],
  ["ral-then-second", `const s = new Readable({ read() {} }); s.push("q"); async function a() { for await (const c of s) { log("a", c.toString()); await sleep(1000); break; } } a();
later(() => { s.removeAllListeners("error"); loop("b", s); }, 1);
later(() => { s.destroy(new Error("boom")); }, 3);
later(() => { log("still"); process.exit(0); }, 6);`],
  // another loop's end leaves this one's state alone
  ["d2-du-open", `const s = new Duplex({ read() {}, write(c, e, cb) { cb(); } }); s.push("1"); slow("a", s, 12);
later(() => { s.push("2"); slow("b", s, 2); }, 2);
later(() => { s.push(null); }, 6);`],
  ["d2-du-nested", `const s = new Duplex({ read() {}, write(c, e, cb) { cb(); } }); s.push("1"); async function m() { try { for await (const a of s) { log("o", a.toString()); for await (const b of s) { log("i", b.toString()); } log("inner out"); } log("out"); } catch (e) { log("caught", (e as Error).message); } } m();
later(() => { s.push("2"); }, 2);
later(() => { s.push(null); }, 4);`],
  // no extra tick after another loop's end
  ["d2-rd-ticks", `const s = new Readable({ read() {} }); async function w(n: string, ms: number) { try { for await (const c of s) { log(n, c.toString()); await sleep(ms); log(n, "body end"); process.nextTick(() => log(n, "tick")); Promise.resolve().then(() => 1).then(() => 2).then(() => 3).then(() => 4).then(() => 5).then(() => log(n, "m6")); } log(n, "done"); } catch (e) { log(n, "caught", (e as Error).message); } } s.push("1"); w("a", 12);
later(() => { s.push("2"); w("b", 2); }, 2);
later(() => { s.push(null); }, 6);`],
  ["d2-rd-err-ticks", `const s = new Readable({ read() {} }); async function w(n: string, ms: number) { try { for await (const c of s) { log(n, c.toString()); await sleep(ms); log(n, "body end"); process.nextTick(() => log(n, "tick")); Promise.resolve().then(() => 1).then(() => 2).then(() => 3).then(() => 4).then(() => 5).then(() => log(n, "m6")); } log(n, "done"); } catch (e) { log(n, "caught", (e as Error).message); } } s.on("error", () => {}); s.push("1"); w("a", 12);
later(() => { s.push("2"); w("b", 2); }, 2);
later(() => { s.destroy(new Error("x")); }, 6);`],
  ["d2-rd-err-ticks-nol", `const s = new Readable({ read() {} }); async function w(n: string, ms: number) { try { for await (const c of s) { log(n, c.toString()); await sleep(ms); log(n, "body end"); process.nextTick(() => log(n, "tick")); Promise.resolve().then(() => 1).then(() => 2).then(() => 3).then(() => 4).then(() => 5).then(() => log(n, "m6")); } log(n, "done"); } catch (e) { log(n, "caught", (e as Error).message); } } s.push("1"); w("a", 12);
later(() => { s.push("2"); w("b", 2); }, 2);
later(() => { s.destroy(new Error("x")); }, 6);`],
  ["x-nested-same-ticks", `const s = Readable.from(["1", "2", "3"]); async function m() { for await (const a of s) { log("o", a); for await (const b of s) { log("i", b); } process.nextTick(() => log("tick")); Promise.resolve().then(() => 1).then(() => 2).then(() => 3).then(() => 4).then(() => log("m5")); } log("out"); } m();`],
];

testRows("GH #928: several for-await loops over one stream", [
  ...ROWS,
  ...REVIEW.map(([name, program]): Row => ({ id: `GH928-review-${name}`, crashes: false, alone: true, cases: [program] })),
]);
