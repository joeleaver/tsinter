/* GH #1051: a value that is no Error, thrown by the program's `_read`,
 * `_final` or `_destroy`, reaches whoever Node hands it to. Every row equals
 * Node (SEMANTICS.md S175: what a program can't read of it). */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const LANES = ["wasm", "wasm-native"] as const;
const rows = (list: Row[]): void => describe.each(LANES)("%s", (lane) => test.each(list)("$id", (row) => check(row, lane), 60_000));

const IMPORT = `import { Readable, Writable, finished, pipeline } from "node:stream";\n`;
const HOOKS = (v: string): Record<string, [make: string, go: string]> => ({
  read: [`new Readable({ read() { throw ${v}; } })`, "s.read();"],
  flowing: [`new Readable({ read() { throw ${v}; } })`, `s.on("data", () => {});`],
  final: [`new Writable({ write(c, e, cb) { cb(); }, final() { throw ${v}; } })`, "s.end();"],
  destroy: [`new Writable({ write(c, e, cb) { cb(); }, destroy() { throw ${v}; } })`, "s.destroy();"],
});
/** `none` for no listener. */
const LISTENERS: Record<string, string> = {
  "none": "",
  "silent": "() => {}",
  "rethrows": "(e) => { throw e; }",
  "throws-its-own": `(e) => { throw new Error("own"); }`,
  "exits": `() => { console.log("failed"); process.exit(3); }`,
  "sets-the-code": "() => { process.exitCode = 4; }",
  "shows-an-any": `(e: any) => { console.log("got", typeof e, e, String(e), e instanceof Error); }`,
  "shows-as-text": "(e) => { console.log(`got ${e}`, String(e)); }",
  "keeps-it": `(e) => { last = e; }`,
  "catches-it-again": `(e) => { try { throw e; } catch (x) { console.log("again", typeof x, x); } }`,
};
const EXITS: Record<string, number> = { "none": 1, "rethrows": 1, "throws-its-own": 1, "exits": 3, "sets-the-code": 4 };
const VALUES: Record<string, string> = { string: `"plain"`, number: "42", object: "{ a: 1 }" };

const listened: Row[] = [];
for (const [value, v] of Object.entries(VALUES)) {
  for (const [hook, [make, go]] of Object.entries(HOOKS(v))) {
    if (value !== "string" && hook !== "read") continue;
    for (const [how, fn] of Object.entries(LISTENERS)) {
      if (value === "object" && how === "shows-as-text") continue;
      listened.push({ id: `${hook}-${value}-${how}`, exit: EXITS[how], src: `${IMPORT}let last: Error | null = null;
const s = ${make};
${fn === "" ? "" : `s.on("error", ${fn});`}
s.on("close", () => { console.log("close", last !== null); });
console.log("start");
${go}
console.log("end");` });
    }
  }
}

describe("a thrown value and an 'error' listener", () => {
  rows(listened);
});

const R = `const r = new Readable({ read() { throw "plain"; } });\n`;
const W = `const w = new Writable({ write(c, e, cb) { cb(); } });\n`;
describe("a thrown value and what else watches the stream", () => {
  rows([
    { id: "finished", src: `${IMPORT}${R}finished(r, (e: any) => { console.log("finished", e); }); r.resume();` },
    { id: "finished-rethrows", exit: 1, src: `${IMPORT}${R}finished(r, (e) => { if (e) throw e; }); r.resume();` },
    { id: "pipeline", exit: 5, src: `${IMPORT}${R}${W}pipeline(r, w, (e: any) => { console.log("pipeline", e); process.exitCode = e === "plain" ? 5 : 0; });` },
    { id: "for-await", src: `${IMPORT}${R}async function m(): Promise<void> { try { for await (const c of r) console.log(c); } catch (e) { console.log("caught", typeof e, e); } }
r.on("error", () => {});
m();` },
    { id: "promised-pipeline", exit: 6, src: `import { pipeline } from "node:stream/promises";
import { Readable, Writable } from "node:stream";
${R}${W}pipeline(r, w).catch((e: unknown) => { console.log(e === "plain", e); process.exit(6); });` },
    { id: "errored", src: `${IMPORT}${R}r.on("error", () => {}); r.on("close", () => { const e: any = r.errored; console.log(e, r.destroyed); }); r.resume();` },
    { id: "a-stream-that-stays", src: `${IMPORT}const r = new Readable({ autoDestroy: false, read() { throw "plain"; } });
r.on("error", (e: any) => { console.log("error", e, r.destroyed); }); r.on("close", () => { console.log("close"); }); r.read();` },
  ]);
});
