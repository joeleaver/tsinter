/* GH #1051, after process.emitWarning's arguments (emit-warning-args.test.ts):
 * the report of an Error whose own fields are no strings or are getters, or
 * that inherits them or is warned about twice, and the options object's wrong kinds. Each program runs
 * in Node and compiled; stdout holds what a 'warning' listener sees, stderr
 * the report. The settings outside the program: emit-warning-options.test.ts. */
import { describe, expect, test } from "vitest";
import { BACKENDS, bothRuns, HELPERS, inTry, LISTENER, same } from "./emit-warning-rows.js";
import { runCrash, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("emit-warning-report");

/** Each value alone, then beside an argument. The Error has a code and a
 * detail of its own there: an argument for one it lacks is TAKEN's. */
const own = (key: "code" | "detail", value: string): string => {
  const both = key === "code" ? `{ code: ${value}, detail: "own" }` : `{ code: "OWN", detail: ${value} }`;
  return `process.emitWarning(err({ ${key}: ${value} }));
process.emitWarning(err(${both}), "T", "C");
process.emitWarning(err(${both}), { type: "T", code: "C", detail: "d" });
// These two raised an error before the grammar was Node's.
process.emitWarning(err({ ${key}: ${value} }), undefined, "C");
process.emitWarning(err({ ${key}: ${value} }), { type: undefined, code: "C", detail: "d" });
`;
};

const NO_LISTENER = "code: object beside an argument";
const FIELDS: Record<string, string> = {
  "code: number": own("code", "404") + own("code", "0") + own("code", "NaN"),
  "code: boolean": own("code", "true") + own("code", "false"),
  "code: null and undefined": own("code", "null") + own("code", "undefined"),
  "code: string": own("code", `"OWN"`) + own("code", `""`),
  "code: bigint": own("code", "7n"),
  "code: object": `process.emitWarning(err({ code: { a: 1 } }));
process.emitWarning(err({ code: { toString() { return "text"; } } }));
process.emitWarning(err({ code: [1, [2, null]] }));`,
  // The argument is what the value converts to, so Node prints the same text;
  // a listener would see the argument here.
  [NO_LISTENER]: `process.emitWarning(err({ code: { toString() { return "C"; } } }), "T", "C");
process.emitWarning(err({ code: ["C"] }), "T", "C");`,
  "code: the given text": `const e = err({ code: 404 });
process.emitWarning(e, "T", String(e.code));
const reason: any = AbortSignal.abort().reason;
process.emitWarning(reason, "T", "20");
process.emitWarning(reason);`,
  "code: getter": `let reads = 0;
process.emitWarning(getter("code", () => "C"));
process.emitWarning(getter("code", () => 5));
process.emitWarning(getter("code", () => undefined));
process.emitWarning(getter("code", () => "read " + ++reads));`,
  "code: getter beside an argument": `process.emitWarning(getter("code", () => "C"), "T", "C");
process.emitWarning(getter("code", () => "C"), { type: "T", code: "C" });`,
  "detail: other kinds": own("detail", "5") + own("detail", "true") + own("detail", "null") + own("detail", "{ a: 1 }"),
  "detail: string": own("detail", `"own"`) + own("detail", `""`),
  "detail: getter": `process.emitWarning(getter("detail", () => "d"));
process.emitWarning(getter("detail", () => 5));
process.emitWarning(getter("detail", () => "d"), { detail: "d" });`,
  "code and detail deleted": `const e = err({ code: 5, detail: "d" });
delete e.code;
delete e.detail;
process.emitWarning(e);`,
  "a frozen Error": `process.emitWarning(Object.freeze(err({ code: 5, detail: "d" })), { code: "C", detail: "x" });
process.emitWarning(Object.freeze(err({})));`,
  "name and message": `const e = err({});
e.name = "Renamed";
process.emitWarning(e);
const empty = err({});
empty.message = "";
process.emitWarning(empty);
const nameless = err({});
nameless.name = "";
process.emitWarning(nameless);
process.emitWarning("");`,
  "an own toString and stack": `process.emitWarning(err({ toString() { return "Error: m"; } }));
process.emitWarning(err({ toString: 5 }));
process.emitWarning(err({ stack: 5 }));`,
  "a class with a code": `class Declared extends Error { code = 5; }
const d: any = new Declared("m");
process.emitWarning(d, "T", "C");`,
  "the hint of a deprecation": `process.emitWarning("m", "DeprecationWarning", "D");
process.emitWarning("m");`,
};

/** An Error that inherits the code or detail that is also given: Node shows
 * the inherited one, which isn't found here, so the argument stands in. */
const PROTO = `const base: any = new Error("base");
const e: any = new Error("m");
const proto: any = Object.prototype;
`;
const INHERITED: Record<string, string> = {
  "a code from __proto__": `base.code = "C";
e.__proto__ = base;
process.emitWarning(e, "T", "C");
process.emitWarning(e, { type: "T", code: "C" });`,
  "a detail from __proto__": `base.detail = "d";
e.__proto__ = base;
process.emitWarning(e, { detail: "d" });`,
  "a code from Object.prototype": `proto.code = "C";
process.emitWarning(e, "T", "C");`,
  "a detail from Object.prototype": `proto.detail = "d";
process.emitWarning(e, { detail: "d" });`,
  "a code defined on Object.prototype": `Object.defineProperty(Object.prototype, "code", { value: "C", configurable: true, writable: true });
process.emitWarning(e, "T", "C");`,
  "a getter on Object.prototype": `Object.defineProperty(Object.prototype, "code", { get() { return "C"; }, configurable: true });
process.emitWarning(e, "T", "C");`,
  "an accessor on Object.prototype that took the assignment": `Object.defineProperty(Object.prototype, "code", { get() { return "C"; }, set(v) {}, configurable: true });
e.code = "X";
process.emitWarning(e, "T", "C");`,
  "a code set on Object.prototype after the call": `process.emitWarning(e, "T", "C");
proto.code = "C";
console.log(e.code);`,
};
/** One Error warned about more than once, or one that takes over what another
 * shows. An argument written onto it earlier is not its own value. */
const GETTER = `class D extends Error { get code(): string { return "B"; } }
class Sub extends D {}
class Detailed extends Error { get detail(): string { return "B"; } }
const d: any = new D("m");
`;
const AGAIN: Record<string, string> = {
  "a getter of its class": `process.emitWarning(d, "T", "A");
process.emitWarning(d, "T", "B");`,
  "an inherited getter": `const s: any = new Sub("m");
process.emitWarning(s, "T", "A");
process.emitWarning(s, "T", "B");`,
  "a getter for the detail": `const s: any = new Detailed("m");
process.emitWarning(s, { detail: "A" });
process.emitWarning(s, { detail: "B" });`,
  "options, other types": `for (const code of ["A", "B"]) process.emitWarning(d, { type: "Type" + code, code });`,
  "another tick": `process.emitWarning(d, "T", "B");
setTimeout(() => { process.emitWarning(d, "T", "A"); process.emitWarning(d, { code: "B" }); }, 1);`,
  "a code from __proto__": `const e: any = new Error("m"), base: any = new Error("base");
base.code = "B";
e.__proto__ = base;
process.emitWarning(e, "T", "A");
process.emitWarning(e, "T", "B");`,
  "the field deleted": `const e: any = new Error("m"), base: any = new Error("base");
base.code = "B";
e.__proto__ = base;
process.emitWarning(e, "T", "A");
delete e.code;
process.emitWarning(e, "T", "B");`,
  "the field set by the program": `const e: any = new Error("m");
process.emitWarning(e, "T", "A");
e.code = "B";
process.emitWarning(e, "T", "B");`,
  "the field set by a listener": `const e: any = err({ code: "B" });
process.on("warning", (w: any) => { w.code = "C"; });
process.emitWarning(e, "T", "B");
setTimeout(() => process.emitWarning(e, "T", "C"), 1);`,
  "frozen in between": `const e: any = new Error("m"), base: any = new Error("base");
base.code = "B";
e.__proto__ = base;
process.emitWarning(e, "T", "A");
Object.freeze(e);
process.emitWarning(e, "T", "B");`,
  "each code once": `const seen = new Set<string>();
const once = (code: string): void => { if (seen.has(code)) return; seen.add(code); process.emitWarning(d, "DeprecationWarning", code); };
for (const code of ["A", "A", "B", "A", "B"]) once(code);`,
  // What the program reads there is the argument, on another Error too.
  "its code copied to another Error": `const f: any = new Error("f");
process.emitWarning(d, "T", "A");
const text: string = d.code;
f.code = text;
process.emitWarning(f, "T", "B");
process.emitWarning(d, "T", "B");`,
  "a detail of its own beside an inherited code": `const e: any = err({ detail: "own" }), proto: any = Object.prototype;
proto.code = "C";
process.emitWarning(e, { code: "C", detail: "d" });`,
};
/** The same where the inherited code is no string: the listener would see the
 * argument, so there is none. */
const INHERITED_NUMBER: Record<string, string> = {
  "a number from __proto__": `base.code = 404;
e.__proto__ = base;
process.emitWarning(e, "T", "404");`,
  "a number from Object.prototype": `proto.code = 404;
process.emitWarning(e, "T", "404");`,
};

/** An Error with no code or detail to show takes the argument, as it always
 * did; Node ignores it (GH #1082). */
const TAKEN = `const e: any = new TypeError("m"), f: any = new TypeError("m");
process.emitWarning(e, "T", "C");
process.emitWarning(f, { type: "T", code: "C", detail: "d" });
process.emitWarning(Object.freeze(err({ code: "OWN" })), { detail: "d" });
`;

const KINDS = ["null", "0", "5", "false", "true", "{}", "[]", "NaN", "5n"];
const OPTIONS: Record<string, string> = {
  "a wrong code": KINDS.map((k) => inTry(k, `process.emitWarning("m", { type: "T", code: ${k} } as any)`)).join(""),
  "a wrong code beside an Error": KINDS.map((k) => inTry(k, `process.emitWarning(err({}), { type: "T", code: ${k} } as any)`)).join(""),
  // One that is falsy counts as no type.
  "a wrong type": KINDS.map((k) => inTry(k, `process.emitWarning("m", { type: ${k} } as any)`)).join(""),
  "a wrong type beside an Error": KINDS.map((k) => inTry(k, `process.emitWarning(err({}), { type: ${k} } as any)`)).join(""),
  "the first wrong one": inTry("all", `process.emitWarning(5 as any, { type: 5, code: 5 } as any)`)
    + inTry("code", `process.emitWarning(5 as any, { type: 0, code: 0 } as any)`)
    + inTry("warning", `process.emitWarning(5 as any, { type: 0, code: undefined } as any)`),
};

describe.each(BACKENDS)("the report of a warning on %s", (backend) => {
  test.each(Object.entries(FIELDS))("an Error's own fields: %s", async (id, body) => {
    await same(scratch, `fields-${id}`, (id === NO_LISTENER ? "" : LISTENER) + body, backend);
  }, 120_000);

  test.each(Object.entries(OPTIONS))("options with %s", async (id, body) => {
    await same(scratch, `options-${id}`, LISTENER + body, backend);
  }, 120_000);

  test.each(Object.entries(INHERITED))("an Error that inherits %s", async (id, body) => {
    await same(scratch, `inherited-${id}`, LISTENER + PROTO + body, backend);
  }, 120_000);

  test.each(Object.entries(AGAIN))("an Error warned about again: %s", async (id, body) => {
    await same(scratch, `again-${id}`, GETTER + body, backend);
  }, 120_000);

  test.each(Object.entries(INHERITED_NUMBER))("an Error that inherits %s", async (id, body) => {
    await same(scratch, `inherited-${id}`, PROTO + body, backend);
  }, 120_000);

  test("known gap (GH #1082): an Error without a code or detail of its own takes the argument", async () => {
    const { node, got } = await bothRuns(scratch, "taken", TAKEN, backend);
    const hint = "(Use `node --trace-warnings ...` to show where the warning was created)\n";
    expect(node).toEqual({ stdout: "", stderr: `(node:PID) TypeError: m\n${hint}(node:PID) TypeError: m\n(node:PID) [OWN] Error: m\n`, exitCode: 0 });
    expect(got).toEqual({ stdout: "", stderr: `(node:PID) [C] TypeError: m\n${hint}(node:PID) [C] TypeError: m\nd\n(node:PID) [OWN] Error: m\nd\n`, exitCode: 0 });
  }, 120_000);

  test("a wrong code in a function's options, also in a program that exits first", async () => {
    const warn = `function warn(o: any): void { process.emitWarning("m", o); }
function last(o: any): void { try { process.emitWarning("m", o); } finally { console.log("finally"); } }
try { warn({ type: "T", code: null }); console.log("no"); } catch {}
try { last({ type: "T", code: 5 }); console.log("no"); } catch {}
console.log("end");
`;
    await same(scratch, "function-exit", LISTENER + warn + "process.exit(0);", backend);
    const { stdout } = await same(scratch, "function", LISTENER + warn, backend);
    expect(stdout).toBe("finally\nend\n");
  }, 120_000);

  test("a getter that throws ends the report, and the listeners don't run", async () => {
    const body = `process.emitWarning(getter("code", () => { throw new Error("from the getter"); }));
process.emitWarning("next");
console.log("end");`;
    const { node, got } = await runCrash(scratch, { id: "getter-throws", files: { "main.ts": HELPERS + LISTENER + body } }, backend);
    for (const out of [node, got]) {
      expect(out.stdout).toBe("end\n");
      expect(out.stderr).toContain("Error: from the getter");
      // Node's stack trace names `(node:internal/…)`, the report `(node:<pid>)`.
      expect(out.stderr).not.toMatch(/\(node:\d+\)/);
      expect(out.exitCode).toBe(1);
    }
  }, 120_000);
});
