/* GH #1051: process.emitWarning's own TypeError reaches the callers of the
 * function that made the call, however that function was called. The second
 * part holds only with every runtime call checked (SHARED_CHECKS): an error
 * raised in a listener reaches the runtime call that ran it, and none is left
 * pending to come out somewhere else. */
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { SHARED_CHECKS } from "../src/backend/shared/runtime-throws.js";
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
});

const STREAM = `import { Readable } from "node:stream";
import { EventEmitter } from "node:events";
function bad(): void { process.emitWarning("m", { type: "T", code: 5 } as any); }
function quiet(): void { process.emitWarning("m"); } // the program is over before the report
function* gen(): Generator<number> { yield 1; bad(); }
function* throwing(): Generator<number> { throw new Error("g"); }
const u: any = undefined;
const five: any = 5;
const minus: number = -1;
const thrower: any = { toString() { throw new Error("text"); } };
const r = new Readable({ read() {} });
r.on("data", () => {});
`;
/** Nothing is pending any more: a call that checks finds nothing. */
const END = `
try { JSON.parse("1"); } catch { console.log("too late"); }
console.log("next");
process.exit(0);`;
const pauses = (body: string): string => `r.on("pause", () => { ${body} });\n`;
const PAUSE = `try { r.pause(); console.log("ran on"); } catch (x: any) { console.log("caught", x.name); }`;

/** What the listener does with emitWarning's error, or raises in its place. */
const LISTENERS: Record<string, string> = {
  "raises it": "bad();",
  "catches it": "try { bad(); } catch {}",
  "throws it on": "try { bad(); } catch (e) { throw e; }",
  "raises it in a generator": "for (const _ of gen()) {}",
  "reads a member of undefined": "try { bad(); } catch { console.log(u.x); }",
  "makes bytes of a negative length": "try { bad(); } catch { new Uint8Array(minus); }",
  "calls a number": "try { bad(); } catch { five(); }",
  "calls a missing method": "try { bad(); } catch { thrower.nope(); }",
  "converts to text": "try { bad(); } catch { console.log(String(thrower)); }",
  "fills a template": "try { bad(); } catch { console.log(`${thrower}`); }",
  "resumes a generator": "try { bad(); } catch { throwing().next(); }",
  "replaces all without the flag": `try { bad(); } catch { console.log("abc".replaceAll(/b/, "")); }`,
  "stringifies a cycle": "try { bad(); } catch { const c: any = {}; c.c = c; console.log(JSON.stringify(c)); }",
  "repeats a negative number of times": `try { bad(); } catch { console.log("x".repeat(minus)); }`,
  "raises it through a finally": "try { bad(); } catch { try { five(); } finally { console.log(\"finally\"); } }",
};

/** A runtime call that threw before the listener runs. */
const EARLIER: Record<string, string> = {
  "JSON.parse": `try { JSON.parse("{"); } catch { console.log("bad json"); }\n${PAUSE}`,
  "JSON.parse, in its catch": `try { JSON.parse("{"); } catch { ${PAUSE} }`,
  "an emitter's error": `try { new EventEmitter().emit("error", new Error("x")); } catch { console.log("emitted"); }\n${PAUSE}`,
  "decodeURIComponent": `try { decodeURIComponent("%"); } catch { console.log("bad uri"); }\n${PAUSE}`,
  "a function's own": `function f(): void { try { JSON.parse("{"); } catch {} ${PAUSE} }\nf();`,
};

/** A caught listener's error, then a function that warns. */
const AFTER: Record<string, string> = {
  "a call": "function warn(): void { try { r.pause(); } catch {} quiet(); console.log(\"warned\"); }\nwarn();",
  "a method": "class A { go(): void { try { r.pause(); } catch {} quiet(); console.log(\"warned\"); } }\nclass B extends A {}\nconst a: A[] = [new B()];\na[0]!.go();",
  "a constructor": "class A { constructor() { try { r.pause(); } catch {} quiet(); console.log(\"warned\"); } }\nnew A();",
  "the top level": "try { r.pause(); } catch {}\nquiet();\nconsole.log(\"warned\");",
};

describe.each(BACKENDS)("with every runtime call checked, %s", (backend) => {
  const before = SHARED_CHECKS.on;
  beforeEach(() => { SHARED_CHECKS.on = true; });
  afterEach(() => { SHARED_CHECKS.on = before; });

  const row = async (id: string, body: string): Promise<void> => {
    await check({ id: id.replace(/\W+/g, "-"), dynamic: true, src: STREAM + body + END }, backend);
  };
  test.each(Object.entries(LISTENERS))("a listener that %s", async (id, body) => {
    await row(`listener-${id}`, pauses(body) + PAUSE);
  }, 120_000);

  test.each(Object.entries(EARLIER))("a listener's error after one of %s", async (id, body) => {
    await row(`earlier-${id}`, pauses("bad();") + body);
  }, 120_000);

  test.each(Object.entries(AFTER))("no older error comes out after %s", async (id, body) => {
    await row(`after-${id}`, pauses("throw new Error(\"no pause\");") + body);
  }, 120_000);
});
