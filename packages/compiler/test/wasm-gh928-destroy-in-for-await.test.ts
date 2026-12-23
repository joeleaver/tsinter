/* GH #928: `destroy(err)` inside a stream's own `for await` loop ended the
 * program with an uncaught error, although the loop threw the error and a
 * `catch` handled it; and the loop ended before 'close' instead of after.
 *
 * Every row equals Node (spawned at test time) on the wasm and wasm-native
 * lanes. A row's programs run one after another in one program, 20 ms apart,
 * except the crashing ones, which are alone. */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-gh928-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const PRELUDE = `import { Readable, PassThrough, Transform, Duplex, Writable, pipeline, finished } from "node:stream";
const log = (...a: any[]): void => { console.log(a.map(String).join(" ")); };
const sleep = (ms: number): Promise<void> => new Promise<void>((r) => { setTimeout(() => r(), ms); });
const ev = (n: string, s: Readable): void => { s.on("close", () => log(n, "close")); s.on("end", () => log(n, "end")); };
const er = (n: string, s: Readable): void => { s.on("error", (e: Error) => log(n, "error", e.name, e.message)); };
const st = (s: Readable): string => [s.destroyed, s.readableEnded, s.errored ? s.errored.message : "null"].join("/");
async function loop(n: string, s: Readable, body?: (c: string) => void): Promise<void> {
  try { for await (const c of s) { log(n, "chunk", c.toString()); if (body) body(c.toString()); } log(n, "done", st(s)); }
  catch (e) { log(n, "caught", (e as Error).name, (e as Error).message, st(s)); }
}
void [pipeline, finished, Writable, Transform, Duplex, PassThrough, sleep, ev, er, loop];
`;

interface Row {
  id: string;
  /** The program ends with an uncaught error in Node. */
  crashes: boolean;
  cases: string[];
}

const ROWS: Row[] = [
  {
    id: "GH928-01 the issue: destroy(err) in the body, PassThrough, Readable, Transform, Duplex",
    crashes: false,
    cases: [
      `const s = new PassThrough(); s.write("q");
loop("L", s, () => { s.destroy(new Error("boom")); });`,
      `const s = new Readable({ read() {} }); s.push("q");
loop("L", s, () => { s.destroy(new Error("boom")); });`,
      `const s = new Transform({ transform(c: any, e: any, cb: any) { cb(null, c); } }); s.write("q");
loop("L", s, () => { s.destroy(new Error("boom")); });`,
      `const s = new Duplex({ read() {}, write(c: any, e: any, cb: any) { cb(); } }); s.push("q");
loop("L", s, () => { s.destroy(new Error("boom")); });`,
    ],
  },
  {
    id: "GH928-02 the same with 'error' and 'close' listeners: 'close' before the loop's error",
    crashes: false,
    cases: [
      `const s = new PassThrough(); s.write("q"); ev("s", s); er("s", s);
loop("L", s, () => { s.destroy(new Error("boom")); });`,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s); er("s", s);
loop("L", s, () => { s.destroy(new Error("boom")); });`,
    ],
  },
  {
    id: "GH928-03 the stream is destroyed before the loop starts, in the same turn",
    crashes: false,
    cases: [
      `const s = new PassThrough(); s.write("q"); ev("s", s); s.destroy(new Error("boom"));
loop("L", s);`,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s); s.destroy(new Error("boom"));
loop("L", s);`,
      `const s = new PassThrough(); s.write("q"); s.on("close", () => log("close")); s.on("error", () => {});
s.destroy(new Error("boom")); loop("L", s);`,
    ],
  },
  {
    id: "GH928-04 the stream is closed before the loop starts: one tick, then the error",
    crashes: false,
    cases: [
      `const s = new PassThrough(); s.write("q"); s.on("close", () => log("close")); s.on("error", () => {}); s.destroy(new Error("boom"));
setTimeout(() => { loop("L", s); process.nextTick(() => log("tick")); Promise.resolve().then(() => log("micro")); }, 2);`,
    ],
  },
  {
    id: "GH928-05 from a timer, from another stream's listener, while the body waits",
    crashes: false,
    cases: [
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s);
loop("L", s); setTimeout(() => { s.destroy(new Error("boom")); }, 2);`,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s); const w = new PassThrough(); w.on("data", () => { s.destroy(new Error("other")); });
loop("L", s, () => { w.write("x"); });`,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s);
async function m() { try { for await (const c of s) { log(c.toString()); s.destroy(new Error("boom")); await sleep(3); log("body end"); } } catch (e) { log("caught", (e as Error).message); } }
m();`,
    ],
  },
  {
    id: "GH928-06 chunks still buffered are dropped",
    crashes: false,
    cases: [
      `const s = new Readable({ objectMode: true, read() {} }); s.push("a"); s.push("b"); s.push("c");
loop("L", s, () => { s.destroy(new Error("boom")); });`,
      `const s = Readable.from(["a", "b", "c"]); ev("s", s);
loop("L", s, (c) => { if (c === "b") s.destroy(new Error("boom")); });`,
    ],
  },
  {
    id: "GH928-07 the loop ends by itself: after 'close', and a half-open Duplex is aborted",
    crashes: false,
    cases: [
      `const s = Readable.from(["a", "b", "c"]); ev("s", s);
loop("L", s);`,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s); er("s", s); s.push(null);
loop("L", s).then(() => { log("after", st(s)); });`,
      `const s = new PassThrough(); s.write("q"); ev("s", s); er("s", s); s.end();
loop("L", s).then(() => { log("after", st(s)); });`,
      `const s = new Duplex({ read() {}, write(c: any, e: any, cb: any) { cb(); } }); s.push("q"); ev("s", s); er("s", s); s.push(null);
loop("L", s).then(() => { log("after", st(s)); });`,
      `const s = new PassThrough(); ev("s", s); er("s", s); s.end();
loop("L", s);`,
    ],
  },
  {
    id: "GH928-08 autoDestroy and emitClose off",
    crashes: false,
    cases: [
      `const s = new Readable({ autoDestroy: false, read() {} }); s.push("q"); s.push(null); ev("s", s);
loop("L", s).then(() => { log(st(s)); s.on("error", (e: Error) => log("err", e.message)); s.destroy(new Error("x")); });`,
      `const s = new Readable({ emitClose: false, read() {} }); s.push("q"); s.push(null); ev("s", s);
loop("L", s);`,
      `const s = new Readable({ emitClose: false, read() {} }); s.push("q"); ev("s", s);
loop("L", s, () => { s.destroy(new Error("boom")); });`,
    ],
  },
  {
    id: "GH928-09 destroy(err), then break, return or throw",
    crashes: false,
    cases: [
      `const s = new PassThrough(); s.write("q"); ev("s", s);
async function f() { for await (const c of s) { log(c.toString()); s.destroy(new Error("boom")); break; } log(st(s)); }
f();`,
      `const s = new PassThrough(); s.write("q");
async function f() { for await (const c of s) { s.destroy(new Error("boom")); return c.toString(); } return ""; }
f().then((v) => log(v, st(s)));`,
      `const s = new Readable({ read() {} }); s.push("q"); ev("s", s);
async function f() { try { for await (const c of s) { s.destroy(new Error("boom")); throw new Error("t" + c.toString()); } } catch (e) { log((e as Error).message, st(s)); } }
f();`,
    ],
  },
  {
    id: "GH928-10 several loops over one stream",
    crashes: false,
    cases: [
      `const s = new Readable({ read() {} }); s.push("q"); s.push(null); ev("s", s);
loop("1", s).then(() => loop("2", s)).then(() => loop("3", s));`,
      `const s = new PassThrough(); s.write("q");
loop("1", s, () => { s.destroy(new Error("boom")); }).then(() => loop("2", s)).then(() => loop("3", s));`,
    ],
  },
  {
    id: "GH928-11 pipeline and finished on the same stream",
    crashes: false,
    cases: [
      `const a = new PassThrough(); const s = new PassThrough(); ev("s", s); pipeline(a, s, (e: any) => { log("pl", e ? e.message : "ok"); });
a.write("q"); loop("L", s, () => { s.destroy(new Error("boom")); });`,
      `const a = new PassThrough(); const s = new PassThrough(); ev("s", s); pipeline(a, s, (e: any) => { log("pl", e ? e.message : "ok"); });
a.write("q"); loop("L", s, () => { a.destroy(new Error("boom")); });`,
      `const s = new Readable({ read() {} }); s.push("q"); finished(s, (e: any) => { log("fin", e ? e.message : "ok"); }); ev("s", s);
loop("L", s, () => { s.destroy(new Error("boom")); });`,
    ],
  },
  {
    id: "GH928-12 no loop: 'error' and 'close' in one tick",
    crashes: false,
    cases: [
      `const s = new Readable({ read() {} }); s.on("error", () => { log("error"); Promise.resolve().then(() => log("micro")); process.nextTick(() => log("tick")); }); s.on("close", () => log("close"));
s.destroy(new Error("boom"));`,
    ],
  },
  {
    id: "GH928-13 nobody handles it: before a loop that starts too late",
    crashes: true,
    cases: [
      `const s = new Readable({ read() {} }); s.push("q"); s.destroy(new Error("boom")); setTimeout(() => { loop("L", s); }, 2);`,
    ],
  },
  {
    id: "GH928-14 nobody handles another stream's error",
    crashes: true,
    cases: [
      `const s = new Readable({ read() {} }); s.push("q");
const t = new Readable({ read() {} });
loop("L", s, () => { s.destroy(new Error("boom")); }); setTimeout(() => { log("t"); t.destroy(new Error("other")); }, 2); setTimeout(() => log("never"), 5);`,
    ],
  },
  {
    id: "GH928-15 autoDestroy off: the listeners go with the loop",
    crashes: true,
    cases: [
      `const s = new Readable({ autoDestroy: false, read() {} }); s.push("q"); s.push(null);
loop("L", s).then(() => { log(st(s)); s.destroy(new Error("x")); setTimeout(() => log("never"), 2); });`,
    ],
  },
  {
    id: "GH928-16 the loop's own error, uncaught",
    crashes: true,
    cases: [
      `const s = new Readable({ read() {} }); s.push("q");
async function m() { for await (const c of s) { log(c.toString()); s.destroy(new Error("boom")); } }
m();`,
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
  if (row.crashes) return `${PRELUDE}${row.cases.join("\n")}\n`;
  const fns = row.cases.map((c, i) => `function case${i}(): void {\n${c}\n}\nsetTimeout(() => { log("-- ${i}"); case${i}(); }, ${i * 20});\n`);
  return `${PRELUDE}${fns.join("")}`;
}

describe.for(["wasm", "wasm-native"] as const)("GH #928: errors and 'close' around a for-await loop (%s lane)", (backend) => {
  test.for(ROWS.map((r) => [r.id, r] as const))("%s: as Node", async ([, row]) => {
    const dir = join(scratch, `${row.id.split(" ")[0]}-${backend}`);
    mkdirSync(dir, { recursive: true });
    const entry = join(dir, "main.ts");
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
