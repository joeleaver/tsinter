/* GH #1051: a value that is no Error, thrown by the program's `_read`,
 * `_final` or `_destroy`. Node gives it to the stream's 'error' listeners.
 * tsinter doesn't do so yet: it is raised at the end of the function that
 * called the hook (SEMANTICS.md S175, GH #1094). A row equals Node where the
 * value ends the program there too, or where nothing shows the difference;
 * the others hold what is printed instead. */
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

const S175 = "GH #1094, SEMANTICS.md S175";
/** With these the program ends with exit 1 in Node as well. */
const ENDING = new Set(["none", "rethrows", "throws-its-own"]);
/** The others end with the value where Node goes on: each listener once, then
 * each hook and each kind of value. */
const RAISED = new Set([
  "read-string-silent", "read-string-unused", "read-string-exits", "read-string-sets-the-code",
  "flowing-string-unused", "final-string-unused", "destroy-string-unused",
  "read-number-unused", "read-object-unused", "read-false-value-unused",
]);
const listened: Row[] = [];
for (const [value, v] of Object.entries(VALUES)) {
  for (const [hook, [make, go]] of Object.entries(HOOKS(v))) {
    if (value !== "string" && hook !== "read") continue;
    for (const [how, fn] of Object.entries(LISTENERS)) {
      const id = `${hook}-${value}-${how}`;
      // Node tells nobody of a false value.
      const told = value !== "false-value";
      const raised = RAISED.has(id);
      if (!raised && !(told && ENDING.has(how))) continue;
      const gap = raised ? { issue: S175, stdout: "start\nend\n", raises: /^Uncaught / } : undefined;
      listened.push({ id, exit: told ? EXITS[how] : undefined, gap, src: `${IMPORT}const s = ${make};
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

/** Who can be handed the value where it is typed as an Error. What a listener
 * does with it makes no difference: it isn't called. */
const R = `const s = new Readable({ read() { throw "plain"; } });\n`;
const USES: Record<string, string> = {
  "message": `s.on("error", (e) => { console.log(e.message); });`,
  "instanceof": `s.on("error", (e) => { console.log(e instanceof Error); });`,
  "kept-by-a-closure": `s.on("error", (e) => { setTimeout(() => { console.log(e.message); }, 1); });`,
  "finished": `finished(s, (e) => { console.log(e?.message); });`,
  "destroy-hook": `const w = new Writable({ destroy(e, cb) { console.log(e?.message); cb(e); } }); w.on("error", () => {}); s.on("error", () => { console.log("failed"); });`,
};
describe("a program whose listener reads the value is ended by it", () => {
  rows(Object.entries(USES).map(([id, use]) => ({
    id, src: `${IMPORT}${R}${use}\nconsole.log("start");\ns.read();\nconsole.log("end");`,
    gap: { issue: S175, stdout: "start\nend\n", raises: /^Uncaught plain/ },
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
  const gap = (stdout: string, raises?: RegExp): Row["gap"] => ({ issue: S175, stdout, raises });
  rows([
    { id: "nobody-listens", src: `${IMPORT}${STAYS}try { go(); } catch (x) { console.log("caught"); }\nconsole.log("end");`, gap: gap("on\ncaught\nend\n") },
    { id: "told-in-the-call", src: `${IMPORT}${STAYS}r.on("error", () => { console.log("error"); });\ngo();\nconsole.log("end");`, gap: gap("on\n", /^Uncaught plain/) },
    { id: "rethrown-in-the-call", src: `${IMPORT}${STAYS}r.on("error", (e) => { throw e; });\ntry { go(); } catch (x) { console.log(x instanceof Error, x); }\nconsole.log("end");`, gap: gap("on\nfalse plain\nend\n") },
  ]);
  rows([{ id: "stays", src: `${IMPORT}const r = new Readable({ autoDestroy: false, read() { throw "plain"; } });
r.on("error", () => { console.log("error", r.destroyed); }); r.on("close", () => { console.log("close"); }); r.read();`, gap: gap("", /^Uncaught plain/) }]);
});
