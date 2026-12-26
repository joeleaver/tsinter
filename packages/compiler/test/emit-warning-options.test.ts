/* The settings outside the program that switch Node's warnings off:
 * NODE_NO_WARNINGS, and --no-warnings, --no-deprecation and --disable-warning
 * in NODE_OPTIONS, read as Node's own parser reads them (GH #1051). Each
 * program runs in Node and compiled, under the same environment. The settings
 * that are not read: SEMANTICS.md S174. */
import { spawnSync } from "node:child_process";
import { describe, expect, test } from "vitest";
import { NODE_OPTIONS_WITH_VALUE } from "../src/backend/wasm/processb/node-options.js";
import { BACKENDS, bothRuns, inTry, LISTENER, same } from "./emit-warning-rows.js";
import { scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("emit-warning-options");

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
const DASHES = `process.emitWarning("dash", "-T");\nprocess.emitWarning("backslash", "\\\\-T");\nprocess.emitWarning("short", "\\\\-");\n`;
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
  ["--no-warnings= (empty)", options("--no-warnings=")],
  ["--warnings=0 after --no-warnings", options("--no-warnings --warnings=0")],
  ["--no-deprecation=0", options("--no-deprecation=0")],
  ["--deprecation=0 after --no-deprecation", options("--no-deprecation --deprecation=0")],
  ["--no-deprecation", options("--no-deprecation")],
  ["--no-deprecation, then --deprecation", options("--no-deprecation --deprecation")],
  ["--disable-warning", options("--disable-warning=C --disable-warning DeprecationWarning")],
  ["--disable-warning of another", options("--disable-warning=Tt --disable-warning=c")],
  ["--disable-warning of -T", options("--disable-warning \\-T"), DASHES],
  ["--disable-warning=-T", options("--disable-warning=-T"), DASHES],
  ["--disable-warning=\\-T, the backslash its own", options("--disable-warning=\\-T"), DASHES],
  ["--disable-warning of \\-, a dash alone", options("--disable-warning \\-"), DASHES],
  // Node reads up to the first word that is neither an option nor a value.
  ["a word before --no-warnings", options("x --no-warnings")],
  ["a dash before --no-warnings", options("- --no-warnings")],
  ["a word before --no-deprecation and --disable-warning", options("x --no-deprecation --disable-warning T")],
  ["a word after an option without a value", options("--trace-uncaught x --no-warnings")],
  ["a word after a V8 option", options("--expose-gc x --no-warnings")],
  ["a word after an option's value", options("--disable-warning C x --disable-warning=Warning")],
  ["a word after an option with =", options("--disable-warning=C, x --no-warnings")],
  ["a word between --no-warnings and --warnings", options("--no-warnings x --warnings")],
  ["quoted words", options(`"a b" --no-warnings`)],
  // The next word is the option's value.
  ["-r before --no-warnings", options("-r node:fs --no-warnings")],
  ["--title before --no-warnings", options("--title a --no-warnings")],
  ["a number before --no-warnings", options("--secure-heap 0 --no-warnings")],
  ["an empty word and --no-warnings as a title", options(`"" --title "" \\--no-warnings`)],
  ["an escaped dash in quotes as a title", options(`--title "\\\\-x" --no-warnings`)],
  // Node has read the settings by the time the program runs.
  ["set by the program", {}, `process.env.NODE_NO_WARNINGS = "1";\nprocess.env.NODE_OPTIONS = "--no-warnings";\n`],
  ["unset by the program", { NODE_NO_WARNINGS: "1" }, `delete process.env.NODE_NO_WARNINGS;\n`],
  // Node returns before it checks the arguments.
  ["--no-deprecation with a wrong code", options("--no-deprecation"), inTry("code", `process.emitWarning("m", "DeprecationWarning", 5 as any)`)],
];

/** The options that Node allows in NODE_OPTIONS and that use up the next
 * word, other names included. */
const NODE_LIST = `
const { internalBinding } = require("internal/test/binding");
const { getCLIOptionsInfo, types, envSettings } = internalBinding("options");
const { options, aliases } = getCLIOptionsInfo();
const takes = new Set([types.kString, types.kStringList, types.kHostPort, types.kInteger, types.kUInteger]);
const names = [...options].filter(([, o]) => o.envVarSettings === envSettings.kAllowedInEnvvar && takes.has(o.type)).map(([name]) => name);
// An alias that brings its value along uses up no word.
for (const [name, to] of aliases) if (/^--?[\\w-]+$/.test(name) && to.length === 1 && names.includes(to[0])) names.push(name);
console.log(JSON.stringify(names));
`;

test("the options that take a value are Node's", () => {
  const env = { ...process.env };
  delete env["NODE_OPTIONS"];
  const r = spawnSync(process.execPath, ["--expose-internals", "-e", NODE_LIST], { encoding: "utf8", env });
  expect(r.status, r.stderr).toBe(0);
  expect([...NODE_OPTIONS_WITH_VALUE].sort()).toEqual([...new Set(JSON.parse(r.stdout) as string[])].sort());
});

describe.each(BACKENDS)("warning settings on %s", (backend) => {
  test.each(SETTINGS)("%s", async (id, env, first = "") => {
    const node = await same(scratch, id, LISTENER + first + MANY, backend, env);
    if (id === "--no-warnings") {
      expect(node.stderr).toBe("");
      expect(node.stdout).toContain("listener Warning plain");
    }
  }, 120_000);

  test("S174: a redirected report stays on stderr", async () => {
    const { node, got } = await bothRuns(scratch, "redirect", `process.emitWarning("m");\n`, backend, options(`--redirect-warnings=${scratch}/warnings-${backend}.txt`));
    expect(node).toEqual({ stdout: "", stderr: "", exitCode: 0 });
    expect(got.stdout).toBe("");
    expect(got.stderr).toContain("(node:PID) Warning: m\n");
  }, 120_000);
});
