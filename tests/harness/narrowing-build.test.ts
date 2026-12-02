/* The narrowing sweep measures only a finished, successful build of the sources checked out (tests/narrowing/build.ts,
 * scripts/compiler-build.mjs). Each test makes a one-file checkout and builds it with the compiler package's own build
 * script (the real script and the real incremental TypeScript), then checks that the sweep accepts every right build and
 * refuses everything else, whatever the file times say and whatever the builds before it left behind. */
import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { staleBuild } from "../narrowing/build.js";

/** Runs a command without holding the test worker's event loop (a run of synchronous builds can hold it past
 * vitest's 60 s worker RPC timeout on a loaded machine). Rejects, with its stderr in the message, if it fails. */
const run = promisify(execFile);

const REPO = join(import.meta.dirname, "../..");
const BUILD = (JSON.parse(readFileSync(join(REPO, "packages/compiler/package.json"), "utf8")) as { scripts: { build: string } })
  .scripts.build;

/** Loaded into the build by NODE_OPTIONS (into every node process it runs, so also into a tsc it might spawn): once
 * the build has written its first .js output (opened it for writing and closed it), it runs `act`. When `beforeRead`
 * is given, the first time TypeScript's own code reads `path` (a read whose stack runs through TypeScript's lib, not
 * one the build script makes itself), `beforeRead` runs first: an edit landing just before tsc reads the file. */
const hook = (act: string, beforeRead?: { path: string; run: string }) => `
const fs = require("node:fs");
const open = fs.openSync, close = fs.closeSync, read = fs.readFileSync, paths = new Map();
let done = false, readDone = false;
fs.openSync = function (path, flags, ...rest) {
  const fd = open.call(this, path, flags, ...rest);
  if (typeof flags === "string" && flags.includes("w")) paths.set(fd, String(path));
  return fd;
};
fs.closeSync = function (fd) {
  close.call(this, fd);
  const path = paths.get(fd);
  if (!done && path && /[\\\\/]dist[\\\\/].*\\.js$/.test(path)) { done = true; ${act} }
};
${
  beforeRead === undefined
    ? ""
    : `fs.readFileSync = function (path, ...rest) {
  if (!readDone && String(path) === ${JSON.stringify(beforeRead.path)} && /[\\\\/]typescript[\\\\/]lib[\\\\/]/.test(new Error().stack)) {
    readDone = true;
    ${beforeRead.run}
  }
  return read.call(this, path, ...rest);
};`
}
`;

const BASE = { incremental: true, target: "ES2023", module: "NodeNext", strict: true, isolatedModules: true };

const A = "export const a: number = 1;\n";
const B = "export const a: number = 2;\n";
const BROKEN = 'export const a: number = "x";\n';

describe("narrowing: the sweep measures only a finished, successful build of these sources", () => {
  let root: string;
  const compiler = () => join(root, "packages/compiler");
  const source = () => join(compiler(), "src/index.ts");
  const dist = () => join(compiler(), "dist");
  const output = () => readFileSync(join(dist(), "index.js"), "utf8");
  const record = () => join(root, "cache/compiler.tsbuildinfo.record.json");
  const write = (text: string) => writeFileSync(source(), text);
  const build = (env: NodeJS.ProcessEnv = {}) =>
    run("sh", ["-c", BUILD], { cwd: compiler(), env: { ...process.env, ...env } });
  /** Builds with `act` run inside tsc once it has written an output. */
  const buildHooked = (act: string, beforeRead?: { path: string; run: string }) => {
    const file = join(root, "hook.cjs");
    writeFileSync(file, hook(act, beforeRead));
    return build({ NODE_OPTIONS: `--require ${file}` });
  };
  const packageJson = (type: string) =>
    writeFileSync(join(compiler(), "package.json"), JSON.stringify({ name: "c", type, scripts: { build: BUILD } }));

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "narrowing-build-"));
    mkdirSync(join(root, "scripts"));
    cpSync(join(REPO, "scripts/compiler-build.mjs"), join(root, "scripts/compiler-build.mjs"));
    writeFileSync(join(root, "tsconfig.base.json"), JSON.stringify({ compilerOptions: BASE }));
    mkdirSync(join(compiler(), "src"), { recursive: true });
    mkdirSync(join(compiler(), "node_modules"));
    symlinkSync(join(REPO, "packages/compiler/node_modules/typescript5"), join(compiler(), "node_modules/typescript5"));
    packageJson("module");
    writeFileSync(
      join(compiler(), "tsconfig.json"),
      JSON.stringify({
        extends: "../../tsconfig.base.json",
        compilerOptions: { outDir: "dist", rootDir: "src", tsBuildInfoFile: "../../cache/compiler.tsbuildinfo" },
        include: ["src"],
      }),
    );
    write(A);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  test("no build is refused", async () => {
    expect(staleBuild(root)).toMatch(/there is no build/);
  });

  test("a fresh build is accepted", async () => {
    await build();
    expect(staleBuild(root)).toBeNull();
  });

  test("a touched source, built again, is accepted though tsc rewrites nothing", async () => {
    await build();
    const before = statSync(join(dist(), "index.js")).mtimeMs;
    const later = new Date(Date.now() + 60_000);
    utimesSync(source(), later, later);
    await build();
    // Incremental tsc leaves the output alone, so the source stays newer than its build.
    expect(statSync(join(dist(), "index.js")).mtimeMs).toBe(before);
    expect(staleBuild(root)).toBeNull();
  });

  test("an edited source not yet built is refused, and accepted once built", async () => {
    await build();
    write(B);
    expect(staleBuild(root)).toMatch(/built from other sources/);
    await build();
    expect(staleBuild(root)).toBeNull();
  });

  test("an edit reverted before any build (a stash and its pop) leaves the build accepted", async () => {
    await build();
    write(B);
    write(A);
    expect(staleBuild(root)).toBeNull();
  });

  test("a failed build is refused", async () => {
    await build();
    write(BROKEN);
    await expect(build()).rejects.toThrow();
    expect(staleBuild(root)).toMatch(/last build .* failed/);
  });

  test("a failed build is refused after its source is reverted, and a build after that is right", async () => {
    await build();
    write(BROKEN);
    await expect(build()).rejects.toThrow();
    // tsc emitted the broken source's output beside the old build's.
    expect(output()).toContain('"x"');
    write(A);
    expect(staleBuild(root)).toMatch(/last build .* failed/);
    await build();
    expect(staleBuild(root)).toBeNull();
    expect(output()).toContain("= 1");
  });

  test("a build fixed after failing is accepted", async () => {
    await build();
    write(BROKEN);
    await expect(build()).rejects.toThrow();
    write(B);
    await build();
    expect(staleBuild(root)).toBeNull();
    expect(output()).toContain("= 2");
  });

  test("a build whose tsc is killed part-way is refused, also after a revert, and the next build is whole", async () => {
    await build();
    write(B);
    await expect(buildHooked('process.kill(process.pid, "SIGKILL");')).rejects.toThrow();
    // tsc wrote B's output and died before its build info said so.
    expect(output()).toContain("= 2");
    write(A);
    expect(staleBuild(root)).toMatch(/no build .* ran to its end/);
    // Incremental tsc would see A as current by its old build info and leave B's output; the build starts over.
    await build();
    expect(staleBuild(root)).toBeNull();
    expect(output()).toContain("= 1");
  });

  test("a source edited while tsc runs leaves a build that is refused, and the build exits non-zero", async () => {
    await build();
    write(B);
    await expect(
      buildHooked(`require("node:fs").writeFileSync(${JSON.stringify(source())}, ${JSON.stringify("export const a: number = 3;\n")});`),
    ).rejects.toThrow(/sources changed during the build/);
    expect(staleBuild(root)).toMatch(/changed while it was being built/);
    await build();
    expect(staleBuild(root)).toBeNull();
    expect(output()).toContain("= 3");
  });

  test("an edit that lands before tsc reads the source and is reverted before the build ends is refused", async () => {
    await build();
    // A stash or a checkout lands after the build has started and just before tsc reads the source, and its pop (or
    // the checkout back) once tsc has written its output: tsc compiled B, and the source reads A again before the build
    // ends. On a build that digested the sources before and after tsc ran, both digests are A's and the build would be
    // accepted; here tsc's read is the one the record names.
    const put = (text: string) => `require("node:fs").writeFileSync(${JSON.stringify(source())}, ${JSON.stringify(text)});`;
    let failure: unknown;
    try {
      await buildHooked(put(A), { path: source(), run: put(B) });
    } catch (e) {
      failure = e;
    }
    expect(readFileSync(source(), "utf8")).toBe(A);
    expect(output()).toContain("= 2");
    expect(staleBuild(root) ?? "accepted").toMatch(/changed while it was being built/);
    expect(String(failure)).toMatch(/sources changed during the build/);
    await build();
    expect(staleBuild(root)).toBeNull();
    expect(output()).toContain("= 1");
  });

  test("a JSON file the sources import is part of the build: editing it is refused until built", async () => {
    writeFileSync(join(root, "tsconfig.base.json"), JSON.stringify({ compilerOptions: { ...BASE, resolveJsonModule: true } }));
    writeFileSync(join(compiler(), "src/data.json"), JSON.stringify({ v: 1 }));
    write('import data from "./data.json" with { type: "json" };\nexport const a: number = data.v;\n');
    await build();
    expect(staleBuild(root)).toBeNull();
    expect(JSON.parse(readFileSync(join(dist(), "data.json"), "utf8"))).toEqual({ v: 1 });
    writeFileSync(join(compiler(), "src/data.json"), JSON.stringify({ v: 2 }));
    expect(staleBuild(root)).toMatch(/built from other sources/);
    await build();
    expect(staleBuild(root)).toBeNull();
    expect(JSON.parse(readFileSync(join(dist(), "data.json"), "utf8"))).toEqual({ v: 2 });
  });

  test("a deleted source's output leaves dist, as a build from nothing would", async () => {
    writeFileSync(join(compiler(), "src/other.ts"), "export const b = 1;\n");
    await build();
    expect(readdirSync(dist()).sort()).toEqual(["index.js", "other.js"]);
    rmSync(join(compiler(), "src/other.ts"));
    expect(staleBuild(root)).toMatch(/built from other sources/);
    await build();
    expect(readdirSync(dist())).toEqual(["index.js"]);
    expect(staleBuild(root)).toBeNull();
  });

  test("a new source not yet built is refused", async () => {
    await build();
    writeFileSync(join(compiler(), "src/other.ts"), "export const b = 1;\n");
    expect(staleBuild(root)).toMatch(/did not read .*other\.ts/);
    await build();
    expect(staleBuild(root)).toBeNull();
  });

  test("a source TypeScript reads other than through the build fails the build loudly, with no record", async () => {
    await build();
    write(B);
    // Makes the compiler host read index.ts straight from disk, around the build's reader.
    const file = join(root, "bypass.cjs");
    writeFileSync(
      file,
      `
const Module = require("node:module");
const load = Module._load;
Module._load = function (request, ...rest) {
  const ts = load.call(this, request, ...rest);
  if (request !== "typescript5") return ts;
  // TypeScript's exports cannot be reassigned, so the build is handed a view of them with one function changed.
  const createIncrementalCompilerHost = (...args) => {
    const host = ts.createIncrementalCompilerHost(...args);
    const read = host.readFile;
    host.readFile = (f) => (f.endsWith("/src/index.ts") ? require("node:fs").readFileSync(f, "utf8") : read(f));
    return host;
  };
  return new Proxy(ts, { get: (target, key) => (key === "createIncrementalCompilerHost" ? createIncrementalCompilerHost : Reflect.get(target, key)) });
};
`,
    );
    await expect(build({ NODE_OPTIONS: `--require ${file}` })).rejects.toThrow(/read .*index\.ts other than through the build/);
    expect(staleBuild(root)).toMatch(/no build .* ran to its end/);
  });

  test("the build runs when its script is named through a symlink", async () => {
    const link = join(root, "linked-scripts");
    symlinkSync(join(root, "scripts"), link);
    await run(process.execPath, [join(link, "compiler-build.mjs")], { cwd: compiler() });
    expect(staleBuild(root)).toBeNull();
    expect(output()).toContain("= 1");
  });

  test("outputs of other sources copied in are refused, and the next build replaces them", async () => {
    await build();
    const other = join(root, "other-dist");
    cpSync(dist(), other, { recursive: true });
    write(B);
    await build();
    rmSync(dist(), { recursive: true });
    cpSync(other, dist(), { recursive: true });
    expect(staleBuild(root)).toMatch(/changed after it was built/);
    // tsc's build info says B's outputs are current; the build sees dist is not what it left and starts over.
    await build();
    expect(staleBuild(root)).toBeNull();
    expect(output()).toContain("= 2");
  });

  test("a removed dist is rebuilt by the next build", async () => {
    await build();
    rmSync(dist(), { recursive: true });
    expect(staleBuild(root)).toMatch(/there is no build/);
    await build();
    expect(staleBuild(root)).toBeNull();
    expect(output()).toContain("= 1");
  });

  test("a missing record is refused", async () => {
    await build();
    rmSync(record());
    expect(staleBuild(root)).toMatch(/no build .* ran to its end/);
  });

  test("a corrupt record is refused, and the next build is whole", async () => {
    await build();
    writeFileSync(record(), readFileSync(record(), "utf8").slice(0, 20));
    expect(staleBuild(root)).toMatch(/unreadable/);
    writeFileSync(record(), JSON.stringify({ ended: "ok", inputs: 1, dist: "x" }));
    expect(staleBuild(root)).toMatch(/unreadable/);
    await build();
    expect(staleBuild(root)).toBeNull();
  });

  test("a change of the package's module format is refused until built", async () => {
    await build();
    packageJson("commonjs");
    expect(staleBuild(root)).toMatch(/built from other sources/);
    await build();
    expect(staleBuild(root)).toBeNull();
    expect(output()).toContain("exports.a");
  });

  test("a file tsc does not read (an editor's swap file) does not refuse the build", async () => {
    await build();
    writeFileSync(join(compiler(), "src/.index.ts.swp"), "junk");
    expect(staleBuild(root)).toBeNull();
  });

  test("the record is kept beside tsc's build info, not in dist, so the package does not publish it", async () => {
    await build();
    expect(existsSync(record())).toBe(true);
    expect(readdirSync(dist())).toEqual(["index.js"]);
  });
});
