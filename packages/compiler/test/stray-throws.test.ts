/* GH #1051, SEMANTICS.md S175: a program whose stream hooks may throw a value
 * that is no Error is built without the shared checks (ir/shared-checks.ts), so
 * that the function which ran the hook goes on, as in Node. Such a module is
 * the one that switching the checks off for every module gives, byte for byte.
 * (What the analysis counts then is held by runtime-throws.test.ts.) Before
 * the checks existed it was the same but for emitWarning's own code. */
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, test } from "vitest";
import { SHARED_CHECKS } from "../src/backend/shared/runtime-throws.js";
import { compile } from "../src/index.js";
import { runCrash } from "./top10-paperclip-rows.js";
import { check, type Row } from "./two-lane-rows.js";

const LANES = ["wasm", "wasm-native"] as const;
const dir = mkdtempSync(join(tmpdir(), "tsinter-strays-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(() => { SHARED_CHECKS.on = true; });

const IMPORT = `import { Readable, Writable } from "node:stream";\n`;
const READ = `${IMPORT}const s = new Readable({ read() { throw "plain"; } });\ns.on("error", () => {});\n`;
/** A runtime call that only the shared check covers, in a branch not taken. */
const UNUSED: Record<string, string> = {
  "nothing": "",
  "emitWarning": `if (on) process.emitWarning("m");`,
  "pause": "if (on) other.pause();",
  "setEncoding": `if (on) other.setEncoding("utf8");`,
  "concat": "if (on) Buffer.concat([]);",
  "weak-set": "if (on) ws.add(key);",
  "weak-map": "if (on) wm.set(key, 1);",
  "bigint-as-json": `if (on) console.log("%j", 1n);`,
};
const ranOn = Object.entries(UNUSED).map(([id, unused]): Row => ({ id, src: `${READ}const other = new Readable({ read() {} });
const ws = new WeakSet<object>(), wm = new WeakMap<object, number>(); const key: any = JSON.parse("{}");
function f(on: boolean): void { ${unused} console.log("f"); }
function go(): void { s.read(); f(false); console.log("after"); }
try { go(); } catch { }
console.log("end");` }));

/** `_destroy` and `_final`, and what makes the value. */
const HOOKS: Row[] = [
  { id: "destroy", src: `${IMPORT}const s = new Readable({ read() {}, destroy() { throw "text"; } });
s.on("error", () => {}); function go(): void { s.destroy(); console.log("after"); } try { go(); } catch {}` },
  { id: "final", src: `${IMPORT}const s = new Writable({ write(c, e, cb) { cb(); }, final() { throw 42; } });
s.on("error", () => {}); function go(): void { s.end(); console.log("after"); } try { go(); } catch {}` },
  { id: "thrown-elsewhere", src: `${IMPORT}function bad(): never { throw { code: 1 }; }
const s = new Readable({ read() { bad(); } });
s.on("error", () => {}); function go(): void { s.read(); console.log("after"); } try { go(); } catch {}` },
  { id: "into-a-generator", src: `${IMPORT}function* g(): Generator<number, void, void> { yield 1; }
const s = new Readable({ read() { const it = g(); it.next(); it.throw("plain"); } });
s.on("error", () => {}); function go(): void { s.read(); console.log("after"); } try { go(); } catch {}` },
  // Typed as an Error, but the slot holds nothing.
  { id: "an-empty-slot", src: `${IMPORT}const errs: Error[] = [];
const s = new Readable({ read() { throw errs[0]!; } });
s.on("error", () => {}); function go(): void { s.read(); console.log("after"); } try { go(); } catch {}` },
  { id: "a-hook-given-later", src: `${IMPORT}const s = Readable.from(["a"]); s._destroy = () => { throw "text"; };
s.on("error", () => {}); function go(): void { s.destroy(); console.log("after"); } try { go(); } catch {}` },
  // Node has no __island_eval: there the hook throws a ReferenceError, and go() runs on as well.
  { id: "in-the-engine", dynamic: true, src: `${IMPORT}const s = new Readable({ read() { __island_eval("throw 'text'"); } });
s.on("error", () => {}); function go(): void { s.read(); console.log("after"); } try { go(); } catch {}` },
];

const bytes = async (row: Row, on: boolean): Promise<string> => {
  SHARED_CHECKS.on = on;
  const file = join(dir, "main.ts");
  writeFileSync(file, row.src + "\n");
  const outPath = join(dir, "p.wasm");
  const built = await compile(file, { outPath, outDir: dir, backend: "wasm", dynamic: row.dynamic });
  if (!built.ok) throw new Error(built.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | "));
  return createHash("sha256").update(readFileSync(outPath)).digest("hex");
};

describe("a hook throws a value that is no Error", () => {
  describe.each(LANES)("the function that ran it goes on (%s)", (lane) => {
    test.each([...ranOn, ...HOOKS])("$id", (row) => check(row, lane), 60_000);
  });
  // WeakSet.add has a check of its own beside the shared one, so a `try` in the
  // same function catches its error in any module. The callers of a function
  // that adds don't know of it without the shared checks.
  const WEAK = `${IMPORT}const ws = new WeakSet<object>(); const bad: any = JSON.parse("1");
function add(): void { ws.add(bad); console.log("ran on"); }
if (process.argv.length > 9) new Readable({ read() { throw "plain"; } });
`;
  test.each(LANES)("a refused key is caught where it is added (%s)", (lane) => check({ id: "weak-set-in-place", src: `${WEAK}try { ws.add(bad); console.log("ran on"); } catch { console.log("caught"); }` }, lane), 60_000);
  test.each(LANES)("its other calls go unchecked too (%s)", (lane) => check({ id: "weak-set-unchecked", src: `${WEAK}try { add(); } catch { console.log("caught"); }`,
    gap: { issue: "SEMANTICS.md S175", stdout: "", raises: /Invalid value used in weak set/ } }, lane), 60_000);
  // Nothing would notice an error that emitWarning left pending in a listener,
  // before some later call or the end. So it raises none for a bad code.
  const WARN = `${IMPORT}if (process.argv.length > 9) new Readable({ read() { throw "plain"; } });
function bad(): void { process.emitWarning("m", { type: "T", code: 5 } as any); }
const r = new Readable({ read() {} }); r.on("data", () => {}); r.on("pause", () => { bad(); });
`;
  test.each(LANES)("a bad code is not left pending (%s)", (lane) => check({ id: "warning-pending", dynamic: true, src: `${WARN}try { r.pause(); } catch {}
try { JSON.parse("1"); } catch { console.log("too late"); }
console.log("next");
process.exit(0);` }, lane), 60_000);
  test.each(LANES)("nor said when the program exits (%s)", (lane) => check({ id: "warning-exit", dynamic: true, src: `${WARN}try { r.pause(); } catch {}
process.on("exit", (c) => { console.log("exit", c); });
process.exit(0);` }, lane), 60_000);
  // The report ends the program instead, before any listener, and also where
  // the settings ask for no report. Built as the rows above are: --dynamic, and
  // without @types/node, whose `new Readable` has no lowering.
  test.each(LANES.flatMap((lane) => [
    { lane, id: "at the end", then: "" },
    { lane, id: "before a timer", then: `setTimeout(() => { console.log("timer"); }, 1);` },
    { lane, id: "before a listener", then: `process.on("warning", () => { console.log("listener"); });` },
    { lane, id: "with warnings off", then: `process.on("warning", () => { console.log("listener"); });`, env: { NODE_NO_WARNINGS: "1" } },
  ]))("a bad code nobody catches ends the program $id ($lane)", async ({ lane, id, then, env }) => {
    const src = `${WARN}${then}\nconsole.log("start");\nr.pause();\n`;
    const { node, got } = await runCrash(dir, { id: `warning-ends-${id.replaceAll(" ", "-")}`, files: { "main.ts": src }, env, dynamic: true, nodeTypes: false, noTsconfig: true }, lane);
    for (const out of [node, got]) expect({ stdout: out.stdout, exitCode: out.exitCode }).toEqual({ stdout: "start\n", exitCode: 1 });
  }, 60_000);
  test.each([...ranOn, ...HOOKS])("no shared check in the module: $id", async (row) => {
    expect(await bytes(row, true)).toBe(await bytes(row, false));
  }, 60_000);
});

/** Throws that lowering writes itself, or beside the program's: none can
 * throw a value that is no Error, though the type doesn't show it. */
const PAUSED = `const s = new Readable({ read() {} }); s.on("data", () => {}); s.pause();`;
const LOWERED: Row[] = [
  ...["Error", "TypeError", "RangeError", "SyntaxError", "DOMException"].map((c): Row => ({ id: `new ${c}`, src: `${IMPORT}${PAUSED}
try { throw new ${c}("m"); } catch {}` })),
  { id: "a generator is drained", src: `${IMPORT}${PAUSED}
function* g(): Generator<number> { yield 1; } console.log([...g()].length);` },
  { id: "an iterator is drained", src: `${IMPORT}${PAUSED}
class Two { [Symbol.iterator](): Iterator<number> { let n = 0; return { next: () => ({ value: n++, done: n > 2 }) }; } } console.log([...new Two()].length);` },
  { id: "an emitter's event has a name of any type", dynamic: true, src: `${IMPORT}import { EventEmitter } from "node:events";
${PAUSED}
const names: string[] = ["error"]; const what: any = new Error("m");
try { new EventEmitter().emit(names[0]!, what); } catch (e) { console.log((e as Error).message); }` },
];

describe("the shared checks stay", () => {
  test.each<Row>([
    ...LOWERED,
    { id: "every throw is an Error", src: `${IMPORT}class Mine extends TypeError {}
const s = new Readable({ read() { throw new Mine("m"); } }); s.on("error", () => {}); s.on("data", () => {}); s.pause();` },
    // What is thrown on was thrown before: by a `throw` that counts, or by the
    // runtime, which throws Errors.
    { id: "a caught value is thrown on", src: `${IMPORT}const s = new Readable({ read() { try { JSON.parse("{"); } catch (e) { throw e; } } });
s.on("error", () => {}); s.on("data", () => {}); s.pause();` },
    { id: "no stream", src: `const ws = new WeakSet<object>(); const key: any = JSON.parse("{}"); ws.add(key); try { throw "plain"; } catch {}` },
  ])("$id", async (row) => {
    expect(await bytes(row, true)).not.toBe(await bytes(row, false));
  }, 60_000);
});
