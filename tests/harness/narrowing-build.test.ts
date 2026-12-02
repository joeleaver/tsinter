/* The narrowing sweep measures only a compiler built from the sources checked out (tests/narrowing/build.ts). These
 * tests build a one-file checkout with the compiler package's own build script (incremental tsc, then the source
 * stamp) and check that the sweep accepts every fresh build and refuses every build of other sources, whatever the
 * file times say. */
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { staleBuild } from "../narrowing/build.js";

const REPO = join(import.meta.dirname, "../..");
const BUILD = (JSON.parse(readFileSync(join(REPO, "packages/compiler/package.json"), "utf8")) as { scripts: { build: string } })
  .scripts.build;

describe("narrowing: the sweep measures only a build of these sources", () => {
  let root: string;
  const compiler = () => join(root, "packages/compiler");
  const source = () => join(compiler(), "src/index.ts");
  const dist = () => join(compiler(), "dist");
  const write = (text: string) => writeFileSync(source(), text);
  const build = () => execFileSync("sh", ["-c", BUILD], { cwd: compiler(), stdio: "pipe" });
  /** Sets a file's times `seconds` from now. */
  const age = (file: string, seconds: number) => {
    const t = new Date(Date.now() + seconds * 1000);
    utimesSync(file, t, t);
  };

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "narrowing-build-"));
    mkdirSync(join(root, "scripts"));
    cpSync(join(REPO, "scripts/source-digest.mjs"), join(root, "scripts/source-digest.mjs"));
    writeFileSync(join(root, "tsconfig.base.json"), JSON.stringify({ compilerOptions: { incremental: true, target: "ES2023", module: "NodeNext", strict: true } }));
    mkdirSync(join(compiler(), "src"), { recursive: true });
    mkdirSync(join(compiler(), "node_modules"));
    symlinkSync(join(REPO, "packages/compiler/node_modules/typescript5"), join(compiler(), "node_modules/typescript5"));
    writeFileSync(
      join(compiler(), "tsconfig.json"),
      JSON.stringify({
        extends: "../../tsconfig.base.json",
        compilerOptions: { outDir: "dist", rootDir: "src", tsBuildInfoFile: "../../cache/compiler.tsbuildinfo" },
        include: ["src"],
      }),
    );
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  test("no build is refused", () => {
    write("export const a: number = 1;\n");
    expect(staleBuild(root)).toMatch(/there is no build/);
  });

  test("a fresh build is accepted", () => {
    build();
    expect(staleBuild(root)).toBeNull();
  });

  test("a touched source, built again, is accepted though tsc rewrites nothing", () => {
    const before = statSync(join(dist(), "index.js")).mtimeMs;
    age(source(), 60);
    build();
    // Incremental tsc leaves the output alone, so the source stays newer than its build.
    expect(statSync(join(dist(), "index.js")).mtimeMs).toBe(before);
    expect(statSync(source()).mtimeMs).toBeGreaterThan(before);
    expect(staleBuild(root)).toBeNull();
  });

  test("an edited source not yet built is refused", () => {
    write("export const a: number = 2;\n");
    expect(staleBuild(root)).toMatch(/built from other sources/);
    build();
    expect(staleBuild(root)).toBeNull();
  });

  test("a build of other sources is refused, though it is newer than these", () => {
    const other = join(root, "other-dist");
    cpSync(dist(), other, { recursive: true });
    write("export const a: number = 3;\n");
    build();
    age(source(), -3600);
    rmSync(dist(), { recursive: true });
    cpSync(other, dist(), { recursive: true });
    expect(staleBuild(root)).toMatch(/built from other sources/);
    // Building again is not the cure here: incremental tsc trusts its build info over the swapped outputs. `pnpm
    // build:fresh` is (scripts/source-digest.mjs says what the stamp cannot see).
    rmSync(dist(), { recursive: true });
    rmSync(join(root, "cache"), { recursive: true });
    build();
    expect(staleBuild(root)).toBeNull();
  });

  test("a build that fails leaves a stamp that no longer matches", () => {
    write('export const a: number = "x";\n');
    expect(() => build()).toThrow();
    expect(staleBuild(root)).toMatch(/built from other sources/);
    write("export const a: number = 4;\n");
    build();
    expect(staleBuild(root)).toBeNull();
  });

  test("a build without a stamp is refused", () => {
    rmSync(join(dist(), "source-digest"));
    expect(staleBuild(root)).toMatch(/does not say which sources/);
  });
});
