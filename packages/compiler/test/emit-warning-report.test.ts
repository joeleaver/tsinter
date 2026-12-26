/* GH #1051, after process.emitWarning's arguments (emit-warning-args.test.ts):
 * the report of an Error whose own fields are no strings or are getters, the
 * options object's wrong kinds, and the settings outside the program that
 * switch warnings off. Each program runs in Node and compiled; stdout holds
 * what a 'warning' listener sees, stderr the report, and both are compared
 * with the process id left out. */
import { describe, expect, test } from "vitest";
import { runBoth, runCrash, scratchDir, type Out, type Row } from "./top10-paperclip-rows.js";

const scratch = scratchDir("emit-warning-report");

const LISTENER = `process.on("warning", (w: any) => { console.log("listener", w.name, w.message, typeof w.code, String(w.code), typeof w.detail, String(w.detail)); });
`;
const HELPERS = `export {};
function err(fields: any): any { const e: any = new Error("m"); for (const k of Object.keys(fields)) e[k] = fields[k]; return e; }
function getter(key: string, get: () => any): any { const e: any = new Error("m"); Object.defineProperty(e, key, { get }); return e; }
function attempt(id: string, e: any): void { console.log(id, e.name, e.code, e.message); }
`;

/** Each value alone, then beside an argument. */
const own = (key: "code" | "detail", value: string): string =>
  `process.emitWarning(err({ ${key}: ${value} }));
process.emitWarning(err({ ${key}: ${value} }), "T", "C");
process.emitWarning(err({ ${key}: ${value} }), { type: "T", code: "C", detail: "d" });
`;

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
process.emitWarning(e);
process.emitWarning(e, { code: "C", detail: "x" });`,
  "a frozen Error": `process.emitWarning(Object.freeze(err({ code: 5, detail: "d" })), { code: "C", detail: "x" });
process.emitWarning(Object.freeze(err({})), { code: "C", detail: "x" });`,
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

/** `call` where the TypeError reaches the enclosing `catch`. */
const inTry = (id: string, call: string): string =>
  `try { ${call}; console.log("${id}", "returned"); } catch (e) { attempt("${id}", e); }\n`;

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

/** Warnings of every kind the settings tell apart. */
const MANY = `process.emitWarning("plain");
process.emitWarning("typed", "T", "C");
process.emitWarning("old", "DeprecationWarning", "DEP1");
process.emitWarning("old", { type: "DeprecationWarning", code: "DEP2" });
const dep = err({});
dep.name = "DeprecationWarning";
process.emitWarning(dep);
console.log("end");
`;

type Env = Record<string, string>;
const options = (value: string): Env => ({ NODE_OPTIONS: value });
const SETTINGS: [string, Env, string?][] = [
  ["NODE_NO_WARNINGS=1", { NODE_NO_WARNINGS: "1" }],
  ["NODE_NO_WARNINGS=0", { NODE_NO_WARNINGS: "0" }],
  ["NODE_NO_WARNINGS=1 over --warnings", { NODE_NO_WARNINGS: "1", NODE_OPTIONS: "--warnings" }],
  ["--no-warnings", options("--no-warnings")],
  ["--no_warnings among others", options(" --max-old-space-size=2048  --no_warnings --stack-trace-limit=5")],
  ["--no-warnings in quotes", options(`"--no-\\warnings"`)],
  ["--no-warnings, then --warnings", options("--no-warnings --warnings")],
  // A value is taken and ignored.
  ["--no-warnings=false", options("--no-warnings=false")],
  ["--warnings=false after --no-warnings", options("--no-warnings --warnings=false")],
  ["--no-deprecation=0", options("--no-deprecation=0")],
  ["--no-deprecation", options("--no-deprecation")],
  ["--no-deprecation, then --deprecation", options("--no-deprecation --deprecation")],
  ["--disable-warning", options("--disable-warning=C --disable-warning DeprecationWarning")],
  ["--disable-warning of another", options("--disable-warning=Tt --disable-warning=c")],
  ["--disable-warning of a name with a dash", options("--disable-warning \\-T"), `process.emitWarning("dash", "-T");\nprocess.emitWarning("backslash", "\\\\-T");\n`],
  // Node has read the settings by the time the program runs.
  ["set by the program", {}, `process.env.NODE_NO_WARNINGS = "1";\nprocess.env.NODE_OPTIONS = "--no-warnings";\n`],
  ["unset by the program", { NODE_NO_WARNINGS: "1" }, `delete process.env.NODE_NO_WARNINGS;\n`],
  // Node returns before it checks the arguments.
  ["--no-deprecation with a wrong code", options("--no-deprecation"), inTry("code", `process.emitWarning("m", "DeprecationWarning", 5 as any)`)],
];

const noPid = (o: Out): Out => ({ ...o, stderr: o.stderr.replace(/\(node:\d+\)/g, "(node:PID)") });

async function same(id: string, body: string, backend: "wasm" | "wasm-native", env: Row["env"] = {}): Promise<Out> {
  const row: Row = { id, files: { "main.ts": HELPERS + body }, env: { NODE_NO_WARNINGS: undefined, NODE_OPTIONS: undefined, ...env } };
  const { node, got } = await runBoth(scratch, row, backend);
  expect(node.exitCode, id).toBe(0);
  expect(noPid(got), id).toEqual(noPid(node));
  return node;
}

describe.each(["wasm", "wasm-native"] as const)("the report of a warning on %s", (backend) => {
  test.each(Object.entries(FIELDS))("an Error's own fields: %s", async (id, body) => {
    await same(`fields-${id.replace(/\W+/g, "-")}`, (id === NO_LISTENER ? "" : LISTENER) + body, backend);
  }, 120_000);

  test.each(Object.entries(OPTIONS))("options with %s", async (id, body) => {
    await same(`options-${id.replace(/\W+/g, "-")}`, LISTENER + body, backend);
  }, 120_000);

  test.each(SETTINGS)("settings: %s", async (id, env, first = "") => {
    const node = await same(`settings-${id.replace(/\W+/g, "-")}`, LISTENER + first + MANY, backend, env);
    if (id === "--no-warnings") {
      expect(node.stderr).toBe("");
      expect(node.stdout).toContain("listener Warning plain");
    }
  }, 120_000);

  // The function's caller doesn't look for an error, so it can't be caught
  // yet (GH #1051): it ends the program when the warning is reported, and
  // not in a program that is over before.
  test("a wrong code in a function's options, in a program that exits first", async () => {
    const warn = `function warn(o: any): void { process.emitWarning("m", o); }
function last(o: any): void { try { process.emitWarning("m", o); } finally { console.log("finally"); } }
try { warn({ type: "T", code: null }); } catch {}
try { last({ type: "T", code: 5 }); } catch {}
console.log("end");
`;
    await same("lost-exit", LISTENER + warn + "process.exit(0);", backend);
    const { got } = await runCrash(scratch, { id: "lost", files: { "main.ts": HELPERS + LISTENER + warn } }, backend);
    expect(got.stdout).toBe("finally\nend\n");
    expect(got.stderr).toContain('The "code" argument must be of type string. Received null');
    expect(got.exitCode).toBe(1);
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
