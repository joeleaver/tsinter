/* Regex behavior that is scriptc-only by nature — deliberately NOT in the
 * differential corpus (tests/corpus/1200.. holds everything Node-comparable):
 *
 * - The one statefulness fence left after board #301 (lastIndex is
 *   modelled — corpus 2795/2796 pin it against Node): assert.throws's
 *   shape form over a global/sticky regex VALUE refuses by name, because
 *   Node runs a shape key's regex a second time when it reports a failed
 *   comparison (SEMANTICS.md S003's regex amendment) — at build time when
 *   the value is visibly g/y (SC1090), else at the run-time fence (S122).
 * - The size pins: a regex-free program carries no regex engine, and a
 *   regex-using one stays in its size class.
 * - A match loop's memory is bounded by one exec, not the sum of all of
 *   them (review B1 of unit D).
 * - A regex literal outside the tier refuses the build by the wasm tier's
 *   own key (SEMANTICS.md S102).
 *
 * The programs build wasm-native, the native build; the fence and size
 * rows build wasm too.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, test } from "vitest";
import { compile } from "@tsinter/compiler";
import { translateForNativeRunner } from "../../packages/compiler/src/backend/wasm-native.js";
import { runWasmToTrap } from "../../packages/compiler/test/wasm-host.js";

const execFileAsync = promisify(execFile);
const repoRoot = join(import.meta.dirname, "../..");
const cacheDir = join(repoRoot, "node_modules/.cache/scriptc-tests");
const sanitize = process.env["SCRIPTC_SAN"] === "1";
const platformTest = process.env["SCRIPTC_PORTABLE_ONLY"] === "1" ? test.skip : test;

type Lane = "wasm" | "wasm-native";

/** Compiles an inline program (static by default — regex needs no flag)
 * on one lane. */
async function compileOn(
  lane: Lane,
  name: string,
  source: string,
  opts: { sanitize?: boolean } = {},
): ReturnType<typeof compile> {
  const san = lane === "wasm-native" && (opts.sanitize ?? sanitize);
  const key = createHash("sha256")
    .update(source)
    .update(lane)
    .update(san ? "san" : "plain")
    .digest("hex")
    .slice(0, 16);
  const outDir = join(cacheDir, `regex-${key}`);
  mkdirSync(outDir, { recursive: true });
  const file = join(outDir, `${name}.ts`);
  writeFileSync(file, source);
  const outPath = join(outDir, lane === "wasm" ? `${name}.wasm` : name);
  return compile(file, { outPath, outDir, sanitize: san, backend: lane });
}

/** compileOn, required to succeed. binaryPath is the executable
 * (wasm-native) or the module (wasm); cPath is wasm-native's translation. */
async function buildOn(
  lane: Lane,
  name: string,
  source: string,
  opts: { sanitize?: boolean } = {},
): Promise<{ binaryPath: string; cPath: string }> {
  const result = await compileOn(lane, name, source, opts);
  if (!result.ok) {
    throw new Error(
      "regex program failed to compile:\n" +
        result.diagnostics.map((d) => `${d.code}: ${d.message}`).join("\n"),
    );
  }
  return { binaryPath: result.binaryPath, cPath: result.cPath };
}

/** The wasm-native executable of an inline program. */
async function build(name: string, source: string, opts: { sanitize?: boolean } = {}): Promise<string> {
  return (await buildOn("wasm-native", name, source, opts)).binaryPath;
}

/** The function names of a module's name section (the emitter always
 * writes one: module.ts). */
function wasmFunctionNames(bytes: Uint8Array): string[] {
  let p = 8;
  const uleb = (): number => {
    let v = 0;
    let shift = 0;
    for (;;) {
      const b = bytes[p++]!;
      v += (b & 0x7f) * 2 ** shift;
      if ((b & 0x80) === 0) return v;
      shift += 7;
    }
  };
  const text = (): string => {
    const n = uleb();
    const s = Buffer.from(bytes.subarray(p, p + n)).toString("utf8");
    p += n;
    return s;
  };
  while (p < bytes.length) {
    const id = bytes[p++]!;
    const end = uleb() + p;
    if (id === 0 && text() === "name") {
      while (p < end) {
        const sub = bytes[p++]!;
        const subEnd = uleb() + p;
        if (sub === 1) {
          const names: string[] = [];
          for (let n = uleb(); n > 0; n--) {
            uleb();
            names.push(text());
          }
          return names;
        }
        p = subEnd;
      }
    }
    p = end;
  }
  throw new Error("the module has no function-name section");
}

/** The fence line of a value-path g/y regex in a shape key (the wasm
 * assembler's assert.shapeRe; SEMANTICS.md S003's regex amendment, S122). */
const SHAPE_RE_FENCE =
  "tsinter: unsupported: assert.throws/rejects with a shape key holding a global or sticky regex value is not supported yet (SEMANTICS.md S003) [SC1090]\n";

describe("regex (scriptc-only behavior)", () => {
  test("assert.throws's shape form refuses the build by name on a regex value it can see is global/sticky (board #301)", async () => {
    // lastIndex is modelled (SEMANTICS.md S003's regex amendment), but
    // Node runs a shape key's regex a SECOND time when it reports a failed
    // comparison — one verdict cannot reproduce that. A const bound to a
    // g/y literal is visibly such a value: the build refuses, SC1090, at
    // the value. A literal at the call is a fresh object and stays
    // Node-exact.
    const source = `import assert from "node:assert";
assert.throws(() => { throw new Error("boom"); }, { message: /boom/y });
console.log("literal ok");
const re = /boom/y;
assert.throws(() => { throw new Error("boom"); }, { message: re });
console.log("unreachable");
`;
    for (const lane of ["wasm", "wasm-native"] as const) {
      const result = await compileOn(lane, "shape-re-sticky-const", source);
      expect(result.ok, lane).toBe(false);
      if (result.ok) continue;
      expect(
        result.diagnostics.map((d) => ({ code: d.code, message: d.message, at: source.slice(d.loc.start, d.loc.end) })),
        lane,
      ).toEqual([
        {
          code: "SC1090",
          message: "assert.throws with a shape key holding a global or sticky regex value is not supported yet",
          at: "re",
        },
      ]);
    }
  });

  test("the build-time g/y check sees through satisfies and a non-null ! as well as parentheses and as (GH #585)", async () => {
    // Each wrapper leaves the same const-bound g/y regex underneath, so each
    // refuses the build at its value — none waits for the run-time fence.
    const source = `import assert from "node:assert";
const g = /boom/g;
const y = /boom/y satisfies RegExp;
assert.throws(() => { throw new Error("boom"); }, { message: g satisfies RegExp });
assert.throws(() => { throw new Error("boom"); }, { message: g! });
assert.throws(() => { throw new Error("boom"); }, { message: (g as RegExp)! });
assert.throws(() => { throw new Error("boom"); }, { message: y });
`;
    const message = "assert.throws with a shape key holding a global or sticky regex value is not supported yet";
    for (const lane of ["wasm", "wasm-native"] as const) {
      const result = await compileOn(lane, "shape-re-wrapped-const", source);
      expect(result.ok, lane).toBe(false);
      if (result.ok) continue;
      expect(
        result.diagnostics.map((d) => ({ code: d.code, message: d.message, at: source.slice(d.loc.start, d.loc.end) })),
        lane,
      ).toEqual(
        ["g satisfies RegExp", "g!", "(g as RegExp)!", "y"].map((at) => ({ code: "SC1090", message, at })),
      );
    }
  });

  test("assert.throws's shape form ends the program at a named fence on a run-time global/sticky regex value (board #301)", async () => {
    // A parameter's flags are known only at run time: the shape key's
    // helper stops the program there with the named S122 fence (stdout
    // settled, no catch or finally runs) — never a bare trap. A non-g/y
    // value through the same helper compares as Node does.
    const source = `import assert from "node:assert";
assert.throws(() => { throw new Error("boom"); }, { message: /boom/y });
console.log("literal ok");
function check(re: RegExp): void {
  assert.throws(() => { throw new Error("boom"); }, { message: re });
}
check(/boom/);
console.log("plain value ok");
try {
  check(/boom/g);
  console.log("unreachable");
} catch {
  console.log("caught");
} finally {
  console.log("finally");
}
`;
    const wasm = await buildOn("wasm", "shape-re-global-param", source);
    const run = await runWasmToTrap(wasm.binaryPath);
    expect({ stdout: run.stdout, stderr: run.stderr }).toEqual({
      stdout: "literal ok\nplain value ok\n",
      stderr: SHAPE_RE_FENCE,
    });
    const bin = await build("shape-re-global-param", source);
    const err = await execFileAsync(bin, []).then(
      () => {
        throw new Error("expected the run-time global shape regex to end the program");
      },
      (e: Error & { code?: number; stdout?: string; stderr?: string }) => e,
    );
    // The fence's line is the whole report: the wasm-native runner prints
    // no trap text after it (SEMANTICS.md S122, GH #585).
    expect({ code: err.code, stdout: err.stdout, stderr: err.stderr }).toEqual({
      code: 1,
      stdout: "literal ok\nplain value ok\n",
      stderr: SHAPE_RE_FENCE,
    });
  });

  test("a fence that is built but never reached leaves other traps' text alone on wasm-native (GH #585)", async () => {
    // The fence helper is in the module (check's shape key), but the
    // program ends on an uncaught error instead: `_fenced` still answers 0,
    // so the runner prints its trap text after the uncaught report as for
    // any other trap (SEMANTICS.md S117 (d)).
    const source = `import assert from "node:assert";
function check(re: RegExp): void {
  assert.throws(() => { throw new Error("boom"); }, { message: re });
}
if (process.argv.length > 99) check(/boom/g);
console.log("before");
throw new TypeError("m");
`;
    const bin = await build("shape-re-unreached-fence", source);
    // the fence helper really is in the module: it exports `_fenced`
    const exports = WebAssembly.Module.exports(new WebAssembly.Module(readFileSync(`${bin}.wasm`)));
    expect(exports.map((e) => e.name)).toContain("_fenced");
    const err = await execFileAsync(bin, []).then(
      () => {
        throw new Error("expected the uncaught TypeError to end the program");
      },
      (e: Error & { code?: number; stdout?: string; stderr?: string }) => e,
    );
    expect(err.code).toBe(1);
    expect(err.stdout).toBe("before\n");
    expect(err.stderr).toContain("TypeError: m");
    expect(err.stderr).not.toContain("tsinter: unsupported");
    expect(err.stderr!.endsWith("\nRuntimeError: unreachable\n")).toBe(true);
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

  platformTest("regex-free programs never reference the regex runtime; regex use stays in its size class", async () => {
    // The regex engine (the bytecode interpreter, %w.re.*) is emitted only
    // for a program that uses a regex. A regex-free program's module names
    // none of it, and its wasm-native translation is that module's
    // (re-translated here and compared byte for byte), so neither carries
    // the engine. A regex-USING program pays the interpreter and stays in
    // its size class. Plain (non-sanitized) builds, measured on nico-top
    // 2026-12-14 (clang 21.1.8): the wasm modules 847 bytes regex-free and
    // 52,100 regex-using; the wasm-native executables 119,344 and 191,832
    // (since the zone units link only into programs that import tzCall,
    // wasmnative-link-units.test.ts; 165,120 and 237,552 before).
    // The regex-using bounds sit at about 1.5x the measured sizes; the
    // regex-free ones, below the regex-using sizes, catch an engine that
    // leaks in under a name the filter does not know.
    const plainSrc = `console.log("hello", "world");\n`;
    const regexSrc = `console.log("a-b c".replace(/[-\\s]/g, "_"), /\\p{L}+/u.test("héllo"));\n`;
    // The engine is the matcher (%w.re.*) and the run-time compiler
    // (%w.rec.*, regex-compiler.ts); %w.rec.ovfPart:* is the record
    // key walk's, not the engine's.
    const isEngine = (n: string): boolean =>
      n.startsWith("%w.re.") || (n.startsWith("%w.rec.") && !n.startsWith("%w.rec.ovfPart:"));
    const engineNames = (bytes: Uint8Array): string[] => wasmFunctionNames(bytes).filter(isEngine);

    const [plainWasm, regexWasm, plainNative, regexNative] = await Promise.all([
      buildOn("wasm", "size-plain", plainSrc),
      buildOn("wasm", "size-regex", regexSrc),
      buildOn("wasm-native", "size-plain", plainSrc, { sanitize: false }),
      buildOn("wasm-native", "size-regex", regexSrc, { sanitize: false }),
    ]);
    // The check can see an engine: the regex-using module names one.
    expect(engineNames(readFileSync(regexWasm.binaryPath))).toContain("%w.re.exec");
    expect(engineNames(readFileSync(plainWasm.binaryPath))).toEqual([]);
    // wasm-native: the module beside the translation is what it translated.
    const nativeModule = (b: { cPath: string }): Buffer => readFileSync(b.cPath.replace(/\.c$/, ".wasm"));
    expect(engineNames(nativeModule(regexNative))).toContain("%w.re.exec");
    expect(engineNames(nativeModule(plainNative))).toEqual([]);
    expect(readFileSync(plainNative.cPath, "utf8")).toBe(translateForNativeRunner(nativeModule(plainNative)));

    const size = (p: string): number => statSync(p).size;
    expect(size(regexWasm.binaryPath)).toBeLessThan(80_000);
    expect(size(regexNative.binaryPath)).toBeLessThan(290_000);
    expect(size(plainWasm.binaryPath)).toBeLessThan(4_000);
    expect(size(plainNative.binaryPath)).toBeLessThan(180_000);
    expect(size(plainWasm.binaryPath)).toBeLessThan(size(regexWasm.binaryPath));
    expect(size(plainNative.binaryPath)).toBeLessThan(size(regexNative.binaryPath));
  });
});
