/* The narrowing sweep measures only a finished, successful build of the sources checked out (tests/narrowing/build.ts,
 * scripts/compiler-build.mjs). Each test makes a one-file checkout and builds it with the compiler package's own build
 * script (the real script and the real incremental tsc), then checks that the sweep accepts every right build and
 * refuses everything else, whatever the file times say and whatever the builds before it left behind. */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { staleBuild } from "../narrowing/build.js";

const REPO = join(import.meta.dirname, "../..");
const BUILD = (JSON.parse(readFileSync(join(REPO, "packages/compiler/package.json"), "utf8")) as { scripts: { build: string } })
  .scripts.build;

/** Loaded into tsc (and nothing else) by NODE_OPTIONS: once tsc has written its first .js output, it calls `act`. */
const hook = (act: string) => `
if (process.argv[1] && process.argv[1].endsWith("bin/tsc")) {
  const fs = require("node:fs");
  const open = fs.openSync, close = fs.closeSync, paths = new Map();
  let done = false;
  fs.openSync = function (path, ...rest) { const fd = open.call(this, path, ...rest); paths.set(fd, String(path)); return fd; };
  fs.closeSync = function (fd) {
    close.call(this, fd);
    const path = paths.get(fd);
    if (!done && path && /[\\\\/]dist[\\\\/].*\\.js$/.test(path)) { done = true; ${act} }
  };
}
`;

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
    execFileSync("sh", ["-c", BUILD], { cwd: compiler(), stdio: "pipe", env: { ...process.env, ...env } });
  /** Builds with `act` run inside tsc once it has written an output. */
  const buildHooked = (act: string) => {
    const file = join(root, "hook.cjs");
    writeFileSync(file, hook(act));
    return build({ NODE_OPTIONS: `--require ${file}` });
  };
  const packageJson = (type: string) =>
    writeFileSync(join(compiler(), "package.json"), JSON.stringify({ name: "c", type, scripts: { build: BUILD } }));

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "narrowing-build-"));
    mkdirSync(join(root, "scripts"));
    cpSync(join(REPO, "scripts/compiler-build.mjs"), join(root, "scripts/compiler-build.mjs"));
    writeFileSync(
      join(root, "tsconfig.base.json"),
      JSON.stringify({ compilerOptions: { incremental: true, target: "ES2023", module: "NodeNext", strict: true, isolatedModules: true } }),
    );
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

  test("no build is refused", () => {
    expect(staleBuild(root)).toMatch(/there is no build/);
  });

  test("a fresh build is accepted", () => {
    build();
    expect(staleBuild(root)).toBeNull();
  });

  test("a touched source, built again, is accepted though tsc rewrites nothing", () => {
    build();
    const before = statSync(join(dist(), "index.js")).mtimeMs;
    const later = new Date(Date.now() + 60_000);
    utimesSync(source(), later, later);
    build();
    // Incremental tsc leaves the output alone, so the source stays newer than its build.
    expect(statSync(join(dist(), "index.js")).mtimeMs).toBe(before);
    expect(staleBuild(root)).toBeNull();
  });

  test("an edited source not yet built is refused, and accepted once built", () => {
    build();
    write(B);
    expect(staleBuild(root)).toMatch(/built from other sources/);
    build();
    expect(staleBuild(root)).toBeNull();
  });

  test("an edit reverted before any build (a stash and its pop) leaves the build accepted", () => {
    build();
    write(B);
    write(A);
    expect(staleBuild(root)).toBeNull();
  });

  test("a failed build is refused", () => {
    build();
    write(BROKEN);
    expect(() => build()).toThrow();
    expect(staleBuild(root)).toMatch(/last build .* failed/);
  });

  test("a failed build is refused after its source is reverted, and a build after that is right", () => {
    build();
    write(BROKEN);
    expect(() => build()).toThrow();
    // tsc emitted the broken source's output beside the old build's.
    expect(output()).toContain('"x"');
    write(A);
    expect(staleBuild(root)).toMatch(/last build .* failed/);
    build();
    expect(staleBuild(root)).toBeNull();
    expect(output()).toContain("= 1");
  });

  test("a build fixed after failing is accepted", () => {
    build();
    write(BROKEN);
    expect(() => build()).toThrow();
    write(B);
    build();
    expect(staleBuild(root)).toBeNull();
    expect(output()).toContain("= 2");
  });

  test("a build whose tsc is killed part-way is refused, also after a revert, and the next build is whole", () => {
    build();
    write(B);
    expect(() => buildHooked('process.kill(process.pid, "SIGKILL");')).toThrow();
    // tsc wrote B's output and died before its build info said so.
    expect(output()).toContain("= 2");
    write(A);
    expect(staleBuild(root)).toMatch(/no build .* ran to its end/);
    // Incremental tsc would see A as current by its old build info and leave B's output; the build starts over.
    build();
    expect(staleBuild(root)).toBeNull();
    expect(output()).toContain("= 1");
  });

  test("a source edited while tsc runs leaves a build that is refused", () => {
    build();
    write(B);
    buildHooked(`require("node:fs").writeFileSync(${JSON.stringify(source())}, ${JSON.stringify("export const a: number = 3;\n")});`);
    expect(staleBuild(root)).toMatch(/changed while it was being built/);
    build();
    expect(staleBuild(root)).toBeNull();
    expect(output()).toContain("= 3");
  });

  test("outputs of other sources copied in are refused, and the next build replaces them", () => {
    build();
    const other = join(root, "other-dist");
    cpSync(dist(), other, { recursive: true });
    write(B);
    build();
    rmSync(dist(), { recursive: true });
    cpSync(other, dist(), { recursive: true });
    expect(staleBuild(root)).toMatch(/changed after it was built/);
    // tsc's build info says B's outputs are current; the build sees dist is not what it left and starts over.
    build();
    expect(staleBuild(root)).toBeNull();
    expect(output()).toContain("= 2");
  });

  test("a removed dist is rebuilt by the next build", () => {
    build();
    rmSync(dist(), { recursive: true });
    expect(staleBuild(root)).toMatch(/there is no build/);
    build();
    expect(staleBuild(root)).toBeNull();
    expect(output()).toContain("= 1");
  });

  test("a missing record is refused", () => {
    build();
    rmSync(record());
    expect(staleBuild(root)).toMatch(/no build .* ran to its end/);
  });

  test("a corrupt record is refused, and the next build is whole", () => {
    build();
    writeFileSync(record(), readFileSync(record(), "utf8").slice(0, 20));
    expect(staleBuild(root)).toMatch(/unreadable/);
    writeFileSync(record(), JSON.stringify({ ended: "ok", inputs: 1, dist: "x" }));
    expect(staleBuild(root)).toMatch(/unreadable/);
    build();
    expect(staleBuild(root)).toBeNull();
  });

  test("a change of the package's module format is refused until built", () => {
    build();
    packageJson("commonjs");
    expect(staleBuild(root)).toMatch(/built from other sources/);
    build();
    expect(staleBuild(root)).toBeNull();
    expect(output()).toContain("exports.a");
  });

  test("a file tsc does not read (an editor's swap file) does not refuse the build", () => {
    build();
    writeFileSync(join(compiler(), "src/.index.ts.swp"), "junk");
    expect(staleBuild(root)).toBeNull();
  });

  test("the record is kept beside tsc's build info, not in dist, so the package does not publish it", () => {
    build();
    expect(existsSync(record())).toBe(true);
    expect(readdirSync(dist())).toEqual(["index.js"]);
  });
});
