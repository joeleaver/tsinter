/* Regex behavior that is scriptc-only by nature — deliberately NOT in the
 * differential corpus (tests/corpus/1200.. holds everything Node-comparable):
 *
 * - The one statefulness fence left after board #301 (lastIndex is
 *   modelled — corpus 2795/2796 pin it against Node): assert.throws's
 *   shape form over a global/sticky regex VALUE traps, because Node runs a
 *   shape key's regex a second time when it reports a failed comparison
 *   (SEMANTICS.md S003's regex amendment).
 * - A match loop's memory is bounded by one exec, not the sum of all of
 *   them (review B1 of unit D).
 * - A regex literal outside the tier refuses the build by the wasm tier's
 *   own key (SEMANTICS.md S102).
 *
 * The programs build wasm-native, the native build.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, test } from "vitest";
import { compile } from "@tsinter/compiler";

const execFileAsync = promisify(execFile);
const repoRoot = join(import.meta.dirname, "../..");
const cacheDir = join(repoRoot, "node_modules/.cache/scriptc-tests");
const sanitize = process.env["SCRIPTC_SAN"] === "1";
const platformTest = process.env["SCRIPTC_PORTABLE_ONLY"] === "1" ? test.skip : test;

/** Compiles an inline program (static by default — regex needs no flag). */
async function build(
  name: string,
  source: string,
  opts: { sanitize?: boolean } = {},
): Promise<string> {
  const san = opts.sanitize ?? sanitize;
  const key = createHash("sha256")
    .update(source)
    .update(san ? "san" : "plain")
    .digest("hex")
    .slice(0, 16);
  const outDir = join(cacheDir, `regex-${key}`);
  mkdirSync(outDir, { recursive: true });
  const file = join(outDir, `${name}.ts`);
  writeFileSync(file, source);
  const result = await compile(file, { outPath: join(outDir, name), outDir, sanitize: san, backend: "wasm-native" });
  if (!result.ok) {
    throw new Error(
      "regex program failed to compile:\n" +
        result.diagnostics.map((d) => `${d.code}: ${d.message}`).join("\n"),
    );
  }
  return result.binaryPath;
}

describe("regex (scriptc-only behavior)", () => {
  test("assert.throws's shape form traps on a global/sticky regex VALUE (board #301)", async () => {
    // lastIndex is modelled (SEMANTICS.md S003's regex amendment), but
    // Node runs a shape key's regex a SECOND time when it reports a failed
    // comparison — one verdict cannot reproduce that, so a value-path g/y
    // regex in a shape key traps (the wasm tier's trap, exit 1). A literal
    // at the call is a fresh object and stays Node-exact.
    const bin = await build(
      "shape-re-sticky-value",
      `import assert from "node:assert";
assert.throws(() => { throw new Error("boom"); }, { message: /boom/y });
console.log("literal ok");
const re = /boom/y;
assert.throws(() => { throw new Error("boom"); }, { message: re });
console.log("unreachable");
`,
    );
    const err = await execFileAsync(bin, []).then(
      () => {
        throw new Error("expected the value-path sticky shape regex to trap");
      },
      (e: Error & { code?: number; stdout?: string; stderr?: string }) => e,
    );
    expect(err.code).toBe(1);
    expect(err.stdout).toBe("literal ok\n");
    expect(err.stderr).toBe("RuntimeError: unreachable\n");
  });

  test("a literal outside the tier refuses the build by the wasm tier's key", async () => {
    // tsc's parser (and V8) accept 300 capture groups; the one regex
    // compiler fences captures at 255 (SEMANTICS.md S102), and the native
    // lanes run it at build time over every literal, as the wasm tier does:
    // the build refuses by the same key — never a program that starts and
    // aborts at the regex's first use (the retired native behavior).
    const dir = join(cacheDir, "regex-literal-fence");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "main.ts");
    writeFileSync(file, `console.log("before");\nconsole.log(/${"(a)".repeat(300)}/.test("a"));\n`);
    for (const backend of ["wasm", "wasm-native"] as const) {
      const result = await compile(file, { outPath: join(dir, backend === "wasm" ? "p.wasm" : `p-${backend}`), outDir: dir, sanitize: backend !== "wasm" && sanitize, backend });
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.diagnostics.map((d) => d.code)).toEqual(["SC3001"]);
      expect(result.diagnostics[0]!.message).toContain("(expr:regexLit:too-many-captures)");
    }
  });

  // Linux /usr/bin/time reports the peak RSS; plain builds only (ASan's
  // quarantine holds freed memory by design).
  const memTest = !sanitize && process.platform === "linux" && existsSync("/usr/bin/time") ? platformTest : test.skip;
  memTest("a match loop's memory is bounded by one exec, not the sum of all of them", async () => {
    // Review B1 (unit D): the regex engine's collector ran only at the end
    // of an entry point, so every exec of one global replace kept its
    // allocations (subject-sized backtrack stacks included) until the loop
    // ended — 326 MB for the first program, 1.5 GB at 12,000 units for the
    // second (Node: 193 MB and 62 MB). On wasm-native the runner's
    // collector runs inside allocation; measured on nico-top 2026-12-12:
    // 61 MB and 76 MB (Node 191 MB and 63 MB). The bounds sit at about
    // twice that, far under the unbounded class.
    const peakMb = async (bin: string): Promise<number> => {
      const { stderr } = await execFileAsync("/usr/bin/time", ["-f", "%M", bin], { maxBuffer: 1 << 26 });
      return Number(stderr.trim().split("\n").pop()) / 1024;
    };
    const many = await build("mem-many-execs", `const s = "a1 ".repeat(1000000);\nconst r = s.replace(/\\d/g, "#");\nconsole.log(r.length);\n`);
    const deep = await build("mem-deep-execs", `const s = "ab".repeat(6000);\nconst r = s.replace(/(?:a|b)*?x|a/g, "#");\nconsole.log(r.length);\n`);
    expect(await peakMb(many)).toBeLessThan(128);
    expect(await peakMb(deep)).toBeLessThan(160);
  });
});
