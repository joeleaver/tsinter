/* GH #1051: process.emitWarning's own TypeError reaches the callers of the
 * function that made the call, however that function was called, and nothing
 * else does: an exception that some runtime call left pending unseen (the
 * calls not yet checked in backend/shared/runtime-throws/) stays unseen where
 * develop didn't look for it. Nor does emitWarning leave one behind itself,
 * in a listener whose caller doesn't look
 * (backend/wasm/assembler/errors/unwound.ts). */
import { describe, expect, test } from "vitest";
import { SWITCHED_ALONE } from "../src/backend/shared/runtime-throws.js";
import { BACKENDS, HELPERS, inTry, same } from "./emit-warning-rows.js";
import { runCrash, scratchDir } from "./top10-paperclip-rows.js";
import { check } from "./two-lane-rows.js";

const scratch = scratchDir("emit-warning-callers");

const CALLERS = `const bad: any = { type: "T", code: 5 };
function warn(): void { process.emitWarning("m", bad); }
function through(): number { warn(); console.log("not reached"); return 1; }
function last(): void { try { warn(); } finally { console.log("finally"); } }
function lastReturns(): number { try { return through(); } finally { try { warn(); } catch { console.log("inner"); } } }
function again(): void { try { warn(); } catch (e) { console.log("again"); throw e; } }
function caught(): number { try { warn(); } catch { return 2; } return 3; }
class A { m(): void { warn(); } get g(): number { warn(); return 1; } set s(_: number) { warn(); } static t(): void { warn(); } }
class B extends A { override m(): void { super.m(); } }
class C { x: number; constructor() { this.x = through(); } }
class F { x = through(); }
class D extends C {}
const as: A[] = [new A(), new B()];
const maker: (new () => C)[] = [C, D];
const fns: (() => void)[] = [warn, () => { warn(); }];
function* gen(): Generator<number> { yield 1; warn(); yield 2; }
async function later(): Promise<void> { await null; warn(); }
async function atOnce(): Promise<number> { return through(); }
`;
const CALLS: [string, string][] = [
  ["call", "warn()"], ["value", "through()"], ["finally", "last()"], ["finally-returns", "lastReturns()"], ["again", "again()"],
  ["method", "as[0]!.m()"], ["virtual", "as[1]!.m()"], ["getter", "as[0]!.g"], ["setter", "as[0]!.s = 1"], ["static", "A.t()"],
  ["constructor", "new C()"], ["field", "new F()"], ["derived", "new D()"], ["class-value", "new maker[1]!()"],
  ["closure", "fns[0]!()"], ["arrow", "fns[1]!()"], ["forEach", "[1].forEach(() => warn())"], ["map", "[1].map(() => through())"],
  ["generator", "[...gen()]"],
];

test("only what is switched by itself has a check of its own", () => {
  // Another call added here needs rows of its own in this file.
  expect([...SWITCHED_ALONE]).toEqual(["process.emitWarning"]);
});

describe.each(BACKENDS)("the callers of a function that calls process.emitWarning, %s", (backend) => {
  test("catch its error", async () => {
    const node = await same(scratch, "callers", CALLERS + CALLS.map(([id, call]) => inTry(id, call)).join("") + `console.log(caught());
(async () => {
  try { await later(); console.log("no"); } catch (e) { attempt("later", e); }
  try { await atOnce(); console.log("no"); } catch (e) { attempt("atOnce", e); }
  await new Promise<void>((_, no) => { warn(); }).catch((e) => attempt("executor", e));
  await Promise.resolve().then(() => warn()).catch((e) => attempt("then", e));
})();
`, backend);
    expect(node.stdout).not.toMatch(/returned|not reached|^no$/m);
    expect(node.stdout.match(/ERR_INVALID_ARG_TYPE/g)).toHaveLength(CALLS.length + 4);
  }, 120_000);

  test("from the event loop and an emitter's listener", async () => {
    const node = await same(scratch, "loop", `import { EventEmitter } from "node:events";
${CALLERS}const e = new EventEmitter();
e.on("x", () => { warn(); });
${inTry("emit", `e.emit("x")`)}
const report = (id: string): void => { try { warn(); } catch (x) { attempt(id, x); } };
setTimeout(() => { report("timer"); setImmediate(() => report("immediate")); }, 1);
queueMicrotask(() => report("microtask"));
process.nextTick(() => report("tick"));
`, backend);
    expect(node.stdout.match(/ERR_INVALID_ARG_TYPE/g)).toHaveLength(5);
    // Uncaught, it ends the program where Node ends it.
    const { node: died, got } = await runCrash(scratch, { id: "loop-dies", files: { "main.ts": HELPERS + CALLERS + `setTimeout(() => { warn(); console.log("no"); }, 1);\nsetTimeout(() => console.log("no"), 20);\nconsole.log("end");` } }, backend);
    for (const out of [died, got]) {
      expect(out.stdout).toBe("end\n");
      expect(out.stderr).toContain('The "code" argument must be of type string');
      expect(out.exitCode).toBe(1);
    }
  }, 120_000);

  // The runtime's r.pause() doesn't check for its listener's error (GH #1051):
  // raised there it would surface later, in a program that is over before the
  // warning is reported. The last two raise it in a try or in
  // another function, but it leaves the listener all the same.
  const LISTENERS: Record<string, string> = {
    "listener-direct": "bad();",
    "listener-catch": "try { bad(); } catch {}",
    "listener-throws-on": "try { bad(); } catch (e) { throw e; }",
    "listener-generator": "for (const _ of gen()) {}",
  };
  test.each(Object.entries(LISTENERS))("no error stays behind: %s", async (id, body) => {
    await check({ id, dynamic: true, src: `import { Readable } from "node:stream";
function bad(): void { process.emitWarning("m", { type: "T", code: 5 } as any); }
function* gen(): Generator<number> { yield 1; bad(); }
const r = new Readable({ read() {} });
r.on("data", () => {});
r.on("pause", () => { ${body} });
function pause(): void { try { r.pause(); } catch {} }
pause();
try { JSON.parse("1"); } catch { console.log("too late"); }
console.log("next");
process.exit(0);` }, backend);
  }, 120_000);

  // Node catches the listener's error in the empty catch, here it stays
  // pending until something looks (GH #1051). Looking after warn() would end
  // a program that runs to its end.
  const SHAPES: Record<string, string> = {
    "stale-call": "function warn(): void { try { r.pause(); } catch {} quiet(); console.log(\"warned\"); }\nwarn();",
    "stale-method": "class A { go(): void { try { r.pause(); } catch {} quiet(); console.log(\"warned\"); } }\nclass B extends A {}\nconst a: A[] = [new B()];\na[0]!.go();",
    "stale-constructor": "class A { constructor() { try { r.pause(); } catch {} quiet(); console.log(\"warned\"); } }\nnew A();",
    "stale-before": "try { r.pause(); } catch {}\nquiet();\nconsole.log(\"warned\");",
  };
  test.each(Object.entries(SHAPES))("don't see another call's: %s", async (id, body) => {
    await check({ id, dynamic: true, gap: { issue: "#1051", stdout: "warned\nnext\ntoo late\n" }, src: `import { Readable } from "node:stream";
function quiet(): void { process.emitWarning("m"); } // the program is over before the report
const r = new Readable({ read() {} });
r.on("data", () => {});
r.on("pause", () => { throw new Error("no pause"); });
${body}
console.log("next");
try { JSON.parse("1"); } catch { console.log("too late"); }
process.exit(0);` }, backend);
  }, 120_000);
});
