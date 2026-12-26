/* GH #1051: a value that is no Error, thrown by the program's `_read`,
 * `_final` or `_destroy`, goes to the stream's 'error' listeners like Node's
 * if they do nothing with it or throw it on. In a program that could read it
 * where an Error is expected, it is raised at the end of the function that
 * called the hook (SEMANTICS.md S175). */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const LANES = ["wasm", "wasm-native"] as const;
const rows = (list: Row[]): void => describe.each(LANES)("%s", (lane) => test.each(list)("$id", (row) => check(row, lane), 60_000));

const IMPORT = `import { Readable, Writable, finished } from "node:stream";\n`;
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
  "unused": `(e) => { console.log("failed"); }`,
  "rethrows": "(e) => { throw e; }",
  "throws-its-own": `(e) => { throw new Error("own"); }`,
  "exits": `() => { console.log("failed"); process.exit(3); }`,
  "sets-the-code": "() => { process.exitCode = 4; }",
};
const EXITS: Record<string, number> = { "none": 1, "rethrows": 1, "throws-its-own": 1, "exits": 3, "sets-the-code": 4 };
const VALUES: Record<string, string> = { string: `"plain"`, number: "42", object: "{ a: 1 }", "false-value": "null" };

const listened: Row[] = [];
for (const [value, v] of Object.entries(VALUES)) {
  for (const [hook, [make, go]] of Object.entries(HOOKS(v))) {
    if (value !== "string" && hook !== "read") continue;
    for (const [how, fn] of Object.entries(LISTENERS)) {
      // Nobody is told of a false value.
      const exit = value === "false-value" ? undefined : EXITS[how];
      listened.push({ id: `${hook}-${value}-${how}`, exit, src: `${IMPORT}const s = ${make};
${fn === "" ? "" : `s.on("error", ${fn});`}
s.on("close", () => { console.log("close"); });
console.log("start");
${go}
console.log("end");` });
    }
  }
}

describe("a thrown value and an 'error' listener", () => {
  rows(listened);
});

/** What a program can do with the value where it is typed as an Error, or
 * whom it can have it handed to. */
const R = `const s = new Readable({ read() { throw "plain"; } });\n`;
const USES: Record<string, string> = {
  "message": `s.on("error", (e) => { console.log(e.message); });`,
  "code": `s.on("error", (e) => { console.log((e as any).code); });`,
  "name": `s.on("error", (e) => { console.log(e.name); });`,
  "typeof": `s.on("error", (e) => { console.log(typeof e); });`,
  "typeof-a-property": `s.on("error", (e) => { console.log(typeof e.message); });`,
  "typeof-in-a-destroy-hook": `const w = new Writable({ destroy(e, cb) { console.log(typeof e); cb(null); } }); w.on("close", () => {}); s.on("error", () => { console.log("failed"); });`,
  "instanceof": `s.on("error", (e) => { console.log(e instanceof Error); });`,
  "shown": `s.on("error", (e) => { console.log(e); });`,
  "as-text": "s.on(\"error\", (e) => { console.log(`got ${e}`, String(e)); });",
  "an-any": `s.on("error", (e) => { const x: any = e; console.log(x === "plain"); });`,
  "passed-on": `const show = (e: Error): void => { console.log(e.message); }; s.on("error", (e) => { show(e); });`,
  "a-function-by-name": `const show = (e: Error): void => { console.log(e.message); }; s.on("error", show);`,
  "caught-again": `s.on("error", (e) => { try { throw e; } catch (x) { console.log(x instanceof Error); } });`,
  "kept-by-a-closure": `s.on("error", (e) => { setTimeout(() => { console.log(e.message); }, 1); });`,
  "once": `s.once("error", (e) => { console.log(e.message); });`,
  "finished": `finished(s, (e) => { console.log(e?.message); });`,
  "destroy-hook": `const w = new Writable({ destroy(e, cb) { console.log(e?.message); cb(e); } }); w.on("error", () => {}); s.on("error", () => { console.log("failed"); });`,
};
describe("a program that could read the value as an Error is ended by it", () => {
  rows(Object.entries(USES).map(([id, use]) => ({
    id, src: `${IMPORT}${R}${use}\nconsole.log("start");\ns.read();\nconsole.log("end");`,
    gap: { issue: "SEMANTICS.md S175", stdout: "start\nend\n", raises: /^Uncaught plain/ },
  })));
});

/** Programs whose caller catches the value, and in which nothing shows that
 * Node hands it on instead: they end as Node's do. */
const QUIET: Record<string, [before: string, after?: string]> = {
  "kept": [`s.on("error", (e) => { last = e; });`],
  "kept-as-any": [`s.on("error", (e: any) => { any = e; });`],
  "listened-late": ["", `s.on("error", (e) => { last = e; });`],
  "read-quietly": [`s.on("error", (e) => { if (e.message === "never") console.log("never"); });`],
  "finished-keeps": [`finished(s, (e) => { last = e ?? null; }); s.on("error", () => {});`],
  "errored-read": [`s.on("error", () => {}); s.on("close", () => { last = s.errored; });`],
};
describe("a caller that catches the value", () => {
  const quiet: Row[] = [];
  for (const [hook, [make, go]] of Object.entries(HOOKS(`"plain"`))) {
    if (hook === "flowing") continue;
    for (const [how, [before, after]] of Object.entries(QUIET)) {
      quiet.push({ id: `${hook}-${how}`, src: `${IMPORT}let last: Error | null = null, any: any = null;\nconst s = ${make};\n${before}
function go(): void { ${go} }
try { go(); } catch (x) { last = String(x) === "" ? new Error("never") : null; }\n${after ?? ""}\nconsole.log("end");` });
    }
  }
  rows(quiet);
});

/** Programs that Node ends with exit 1 later on: what the function that made
 * the call still prints comes out first. */
const ENDS: Record<string, string> = {
  "nobody-listens": `s.on("close", () => { last = s.errored; });`,
  "a-listener-that-fails": `s.on("error", (e) => { throw new Error("own " + e.message); });`,
  "a-rethrow-beside-a-reader": `s.on("error", (e) => { throw e; }); if (process.argv.length > 9) s.on("error", (e) => { last = e; });`,
  "a-listener-asking-in": `s.on("error", (e) => { console.log("message" in e ? "in" : "not in"); });`,
  "an-async-rethrow": `s.on("error", async (e) => { throw e; });`,
};
describe("a program that the value ends in Node too", () => {
  const ends: Row[] = [];
  for (const [how, listen] of Object.entries(ENDS)) {
    for (const [where, go] of Object.entries({ bare: "s.read();", "in-a-try": `try { s.read(); } catch { console.log("caught"); }` })) {
      ends.push({ id: `${how}-${where}`, exit: 1, src: `${IMPORT}let last: Error | null = null;\n${R}${listen}\nconsole.log("start");\n${go}\nconsole.log("end");\nconsole.log("last");` });
    }
  }
  rows(ends);
});

describe("a stream that does not destroy itself", () => {
  const STAYS = `const r = new Readable({ autoDestroy: false, read() { throw "plain"; } });\nfunction go(): void { r.read(); console.log("on"); }\n`;
  rows([
    { id: "nobody-listens", src: `${IMPORT}${STAYS}try { go(); } catch (x) { console.log("caught"); }\nconsole.log("end");` },
    { id: "told-in-the-call", src: `${IMPORT}${STAYS}r.on("error", () => { console.log("error"); });\ngo();\nconsole.log("end");` },
    { id: "rethrown-in-the-call", src: `${IMPORT}${STAYS}r.on("error", (e) => { throw e; });\ntry { go(); } catch (x) { console.log(x instanceof Error, x); }\nconsole.log("end");` },
  ]);
  rows([{ id: "stays", src: `${IMPORT}const r = new Readable({ autoDestroy: false, read() { throw "plain"; } });
r.on("error", () => { console.log("error", r.destroyed); }); r.on("close", () => { console.log("close"); }); r.read();` }]);
});
