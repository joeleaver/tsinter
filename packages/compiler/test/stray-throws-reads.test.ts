/* GH #1051, SEMANTICS.md S175: a module that is built without the shared
 * checks (ir/shared-checks.ts) has a test for a pending exception only where one
 * stood before those checks existed. stray-throws.test.ts compares it with the
 * module built while the checks are off for all, which can't see a check that
 * is written either way. So the number of times each function reads the
 * exception cell is written down here. The numbers were counted in the modules
 * that the compiler built before the shared checks existed (387b9b3b4).
 *
 * When a number changes, look in the emitter for what reads the cell now, or
 * no longer does, in the function named:
 * - A new test after a runtime call or a hook, which ends the function early,
 *   is a fault: in Node the function that ran the hook goes on. The check has
 *   to ask `checksCalls` first (in the stream runtime: `deps.checked`). Leave
 *   the number alone.
 * - Any other reason is one that the compiler would have had without the
 *   shared checks too: a stream function split in two, a `try` or a `finally`
 *   that is built another way. Write the new number down. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { Assembler } from "../src/backend/wasm/emitter.js";
import { decodeModule, readBlockType, Reader, skipImmediates } from "../src/backend/wasm-decode.js";
import { compile } from "../src/index.js";

const dir = mkdtempSync(join(tmpdir(), "tsinter-reads-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const GLOBAL_GET = 0x23;
/** block, loop, if; else, end: skipImmediates leaves these to the reader. */
const OPENS = new Set([0x02, 0x03, 0x04]);
const ENDS = new Set([0x05, 0x0b]);

/** How often each function of the module reads the kind of the pending
 * exception, by name; one that never does is left out. */
async function reads(src: string, of: (name: string) => boolean): Promise<Record<string, number>> {
  const file = join(dir, "main.ts");
  writeFileSync(file, src);
  const proto = Assembler.prototype;
  const { finish } = proto;
  let bytes: Uint8Array | null = null;
  let kindG: number | null = null;
  proto.finish = function (this: Assembler) {
    kindG = this.excField?.kindG ?? null;
    return (bytes = finish.call(this));
  };
  try {
    const built = await compile(file, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm" });
    if (!built.ok) throw new Error(built.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | "));
  } finally {
    proto.finish = finish;
  }
  if (bytes === null || kindG === null) throw new Error("no module with an exception cell was built");
  const m = decodeModule(bytes);
  const found: Record<string, number> = {};
  m.bodies.forEach(({ code }, i) => {
    const name = m.names.get(m.imports.length + i) ?? `function ${i}`;
    if (!of(name)) return;
    const r = new Reader(code);
    while (r.pos < code.length) {
      const op = r.u8();
      if (OPENS.has(op)) readBlockType(r);
      else if (ENDS.has(op)) continue;
      else if (op !== GLOBAL_GET) skipImmediates(op, r);
      else if (r.uleb() === kindG) found[name] = (found[name] ?? 0) + 1;
    }
  });
  return found;
}

const isRuntime = (name: string): boolean => name.startsWith("%w.");

test("the program's functions", async () => {
  expect(await reads(`import { Readable } from "node:stream";
const s = new Readable({ read() { throw "plain"; } });
s.on("error", () => {});
const ws = new WeakSet<object>(), wm = new WeakMap<object, number>();
const key: any = JSON.parse("{}");
function add(): void { ws.add(key); console.log("added"); }
function set(): void { wm.set(key, 1); console.log("set"); }
function pause(): void { s.pause(); console.log("paused"); }
function decode(): void { s.setEncoding("utf8"); console.log("decodes"); }
function join(): void { Buffer.concat([]); console.log("joined"); }
function format(): void { console.log("%j", 1n); console.log("formatted"); }
function read(): void { s.read(); console.log("read"); }
function all(): void { add(); set(); pause(); decode(); join(); format(); read(); }
try { all(); } catch { console.log("caught"); }
`, (name) => !isRuntime(name))).toEqual({ "%init.0": 3, "%main": 1, all: 1 });
}, 60_000);

test("the stream runtime's functions", async () => {
  expect(await reads(`import { Readable, Writable, Transform } from "node:stream";
const r = new Readable({ read() { throw "plain"; }, destroy(e, cb) { cb(e); } });
const w = new Writable({ write(c, e, cb) { cb(); }, final(cb) { cb(); }, destroy(e, cb) { cb(e); } });
const t = new Transform({ transform(c, e, cb) { cb(null, c); } });
r.on("error", () => {}); w.on("error", () => {}); t.on("error", () => {});
r.on("data", () => {}); r.on("end", () => {}); w.on("drain", () => {}); w.on("finish", () => {}); w.on("prefinish", () => {});
r.push("a"); r.unshift("b"); r.setEncoding("utf8"); r.read(); r.pause(); r.resume(); r.pipe(t).pipe(w);
w.cork(); w.write("a", () => {}); w.uncork(); w.end("b", () => {}); r.destroy(); w.destroy();
`, (name) => name.startsWith("%w.rs."))).toEqual({ "%w.rs.flow": 1, "%w.rs.callRead": 1, "%w.rs.destroyErr": 1, "%w.rs.settleConsumer": 1 });
}, 60_000);
