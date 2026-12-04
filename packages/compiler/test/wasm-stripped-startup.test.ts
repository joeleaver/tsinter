/* The startup crashes type stripping causes (program/strip-model.ts,
 * program/stripped-exports.ts), with their error text.
 *
 * The corpus rows 2994–3001, 3004 and 3005 pin these programs' stdout and
 * exit code, but the corpus harness compares stderr only when a program
 * exits 0. Here each row runs under Node (spawned at test time; with
 * --experimental-transform-types when its entry asks for it) and on the
 * wasm and wasm-native lanes, and both sides must print the same stdout,
 * exit 1, and report the same error: V8's parse-time "Export 'x' is not
 * defined in module" for a local export of an erased binding, and the
 * link-time "does not provide an export named" for an import or re-export
 * of an erased export (both before anything prints). The last two rows
 * are `export default <name>` of an erased name: the default import
 * links, and the module throws "ReferenceError: <name> is not defined" at
 * its export statement, after its first line.
 *
 * The last block is the build-time refusal for a module with an unbound
 * local export that Node loads only later (a dynamic import), where its
 * SyntaxError would reject that import mid-run, and its counterpart: a
 * module only `import type` names, which Node never loads, runs as Node. */
import { execFile, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

const run = promisify(execFile);
const scratch = mkdtempSync(join(tmpdir(), "tsinter-stripped-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
const CORPUS = resolve(import.meta.dirname, "../../../tests/corpus");

interface Out {
  stdout: string;
  stderr: string;
  exitCode: number;
}

const PROVIDE = (spec: string, name: string): string => `SyntaxError: The requested module '${spec}' does not provide an export named '${name}'`;
const UNDEFINED_EXPORT = (name: string): string => `SyntaxError: Export '${name}' is not defined in module`;
const NOT_DEFINED = (name: string): string => `ReferenceError: ${name} is not defined`;

/** Corpus entry (relative to tests/corpus) → the error both sides report,
 * and the stdout printed before it (none for a crash before any module
 * runs). */
const ROWS: [string, string, string?][] = [
  ["2994-ambient-export-import-crash/main.ts", PROVIDE("./a.ts", "ek")],
  ["2995-ambient-export-reexport-crash/main.ts", PROVIDE("./a.ts", "ek")],
  ["2996-ambient-export-type-ns-crash/main.ts", PROVIDE("./a.ts", "ek")],
  ["2997-stripped-local-export-crash/main.ts", UNDEFINED_EXPORT("ek")],
  ["2998-stripped-local-export-side-effect/main.ts", UNDEFINED_EXPORT("ek")],
  ["2999-stripped-local-export-entry.ts", UNDEFINED_EXPORT("Shape")],
  ["3000-stripped-type-export-import-crash/main.ts", PROVIDE("./a.ts", "Shape")],
  ["3001-stripped-default-interface-crash/main.ts", PROVIDE("./a.ts", "default")],
  ["3004-default-export-ambient-missing-crash/main.ts", NOT_DEFINED("missing"), "a.ts runs\n"],
  ["3005-default-export-interface-crash/main.ts", NOT_DEFINED("Point"), "a.ts runs\n"],
];

function nodeRun(file: string): Out {
  const transform = /^\/\/ @transform-types\s*$/m.test(readFileSync(file, "utf8"));
  const flags = transform ? ["--experimental-transform-types", "--disable-warning=ExperimentalWarning"] : [];
  const r = spawnSync(process.execPath, [...flags, file], { encoding: "utf8", input: "" });
  return { stdout: r.stdout, stderr: r.stderr, exitCode: r.status ?? -1 };
}

async function laneRun(lane: "wasm" | "wasm-native", file: string, outDir: string): Promise<Out> {
  const res = await compile(file, { outPath: join(outDir, lane === "wasm" ? "program.wasm" : "program"), outDir, backend: lane });
  if (!res.ok) throw new Error(`refused on ${lane}: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | ")}`);
  if (lane === "wasm") {
    const r = await runWasmToTrap(res.binaryPath);
    return { stdout: String(r.stdout), stderr: String(r.stderr), exitCode: 1 };
  }
  try {
    const p = run(res.binaryPath, [], { encoding: "utf8" });
    p.child.stdin?.end();
    const r = await p;
    return { stdout: r.stdout, stderr: r.stderr, exitCode: 0 };
  } catch (e) {
    const err = e as { stdout: string; stderr: string; code: number };
    return { stdout: err.stdout, stderr: err.stderr, exitCode: err.code };
  }
}

for (const lane of ["wasm", "wasm-native"] as const) {
  describe(`type stripping's startup crashes (${lane})`, () => {
    test.for(ROWS)("%s", async ([entry, message, stdout = ""]) => {
      const file = join(CORPUS, entry);
      const node = nodeRun(file);
      expect(node.exitCode).toBe(1);
      expect(node.stdout).toBe(stdout);
      expect(node.stderr).toContain(`\n${message}\n`);
      const outDir = join(scratch, `${entry.split("/")[0]!}-${lane}`);
      mkdirSync(outDir, { recursive: true });
      const got = await laneRun(lane, file, outDir);
      expect(got.exitCode).toBe(1);
      expect(got.stdout).toBe(stdout);
      expect(got.stderr).toContain(`Uncaught ${message}\n`);
    }, 600_000);
  });
}

describe("type stripping: a module Node parses only when a dynamic import loads it (wasm)", () => {
  test("refuses by name at build time", async () => {
    const dir = join(scratch, "dynamic-parse");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "a.ts"), "declare const ek: number;\nexport { ek };\nexport const ok = 1;\n");
    const main = join(dir, "main.ts");
    writeFileSync(main, 'console.log("main");\nconst m = await import("./a.ts");\nconsole.log(m.ok);\nexport {};\n');
    const res = await compile(main, { outPath: join(dir, "program.wasm"), outDir: dir, backend: "wasm" });
    expect(res.ok).toBe(false);
    expect(res.diagnostics.map((d) => `${d.code} ${d.message}`)).toContain(
      "SC1013 exporting 'ek', which type stripping leaves unbound in this module (Node refuses the module when it loads it: " +
        "SyntaxError: Export 'ek' is not defined in module), from a module the entry does not load through its static imports is not supported yet",
    );
  }, 120_000);

  test("a module only `import type` names is never loaded, so its unbound export is no error", async () => {
    const dir = join(scratch, "type-only-parse");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "types.ts"), "interface Shape {\n  w: number;\n}\nexport { Shape };\n");
    const main = join(dir, "main.ts");
    writeFileSync(main, 'import type { Shape } from "./types.ts";\nconst s: Shape = { w: 3 };\nconsole.log("w", s.w);\n');
    const node = nodeRun(main);
    expect(node).toEqual({ stdout: "w 3\n", stderr: "", exitCode: 0 });
    const res = await compile(main, { outPath: join(dir, "program.wasm"), outDir: dir, backend: "wasm" });
    if (!res.ok) throw new Error(res.diagnostics.map((d) => `${d.code} ${d.message}`).join(" | "));
    const got = await runWasm(res.binaryPath);
    expect({ stdout: String(got.stdout), stderr: String(got.stderr), exitCode: got.exitCode }).toEqual(node);
  }, 120_000);
});
