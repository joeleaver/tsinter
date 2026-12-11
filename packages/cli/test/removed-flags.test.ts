/* N4 (native) removed the C and LLVM backends and everything only they
 * built. Each removed flag is a hard error that names it (design D5),
 * never a silent alias to wasm-native: what the build makes differs. The
 * refusals come before any compile, so these rows run no compiler. */
import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { expect, test } from "vitest";

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);
const repoRoot = join(import.meta.dirname, "../../..");
const cliEntry = join(repoRoot, "packages/cli/src/main.ts");
const tsxLoader = join(dirname(require.resolve("tsx/package.json")), "dist/loader.mjs");
const dir = join(repoRoot, "node_modules/.cache/scriptc-tests/cli-removed-flags");

async function cli(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return execFileAsync(process.execPath, ["--import", tsxLoader, cliEntry, ...args]).then(
    (r) => ({ code: 0, stdout: r.stdout, stderr: r.stderr }),
    (err: { code?: number; stdout?: string; stderr?: string }) => ({ code: err.code ?? -1, stdout: err.stdout ?? "", stderr: err.stderr ?? "" }),
  );
}

function fixture(name: string, text: string): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
}

test.each([
  [["build", "x.ts", "--backend", "c"], "scriptc: --backend c was removed at N4 (native): the C backend is gone; the native build is wasm-native (the default), and --backend takes wasm or wasm-native\n"],
  [["run", "x.ts", "--backend=llvm"], "scriptc: --backend llvm was removed at N4 (native): the LLVM backend is gone; the native build is wasm-native (the default), and --backend takes wasm or wasm-native\n"],
  [["coverage", "x.ts", "--backend", "llvm"], "scriptc: --backend llvm was removed at N4 (native): the LLVM backend is gone; the native build is wasm-native (the default), and --backend takes wasm or wasm-native\n"],
  [["build", "x.c", "--from-c"], "scriptc: --from-c was removed at N4 (native): it linked a C or .ll file against the C runtime, which is gone with the C and LLVM backends\n"],
  [["build", "x.ts", "--ffi", "m.json"], "scriptc: --ffi was removed at N4 (native): outbound native FFI belonged to the C and LLVM backends; the WasmGC lanes have none\n"],
])("%j is refused by name", async (args, message) => {
  const r = await cli(args);
  expect(r).toEqual({ code: 1, stdout: "", stderr: message });
});

test("a format-1 --lib profile is refused by name, before the entry positional is asked for", async () => {
  const profile = fixture("v1.json", JSON.stringify({ profile_format: 1, name: "k", entry: "k.ts", emission: "c", abi: {}, exports: [] }));
  const r = await cli(["build", "--lib", "--profile", profile]);
  expect(r).toEqual({
    code: 1,
    stdout: "",
    stderr:
      "scriptc: a format-1 profile (the C static-archive library mode) was removed at N4 (native); --lib builds the WasmGC library mode (--backend wasm), whose profile is format 2 (docs/design/wasm-library-mode.md)\n",
  });
});

test.each(["js", "toString", "__proto__"])("an unknown backend (%s) names the two that remain", async (b) => {
  const r = await cli(["build", "x.ts", "--backend", b]);
  expect(r.code).toBe(1);
  expect(r.stderr.split("\n")[0]).toBe(`unknown backend "${b}" (supported: wasm-native, the default, and wasm)`);
});

test("--help documents wasm-native as the default and lists what was removed", async () => {
  const r = await cli(["--help"]);
  expect(r.code).toBe(0);
  expect(r.stdout).toContain("--backend <b>  wasm-native (the default)");
  expect(r.stdout).toContain("--sanitize     link the native build with UBSan");
  expect(r.stdout).toContain("Removed at N4 (native), each an error naming it: --backend c, --backend llvm,\n--from-c, --ffi, and --lib with a format-1 profile (the C static archive).\n");
  expect(r.stdout).not.toMatch(/llvm is the default|--from-c +treat|static archive\n *\(<name>\.lib\.a\)/);
});

test("a flagless build is wasm-native: the executable runs, with the module and its C translation beside it", async () => {
  const entry = fixture("hello.ts", 'console.log("hello " + [1, 2, 3].map((n) => n * 2).join(","));\n');
  const out = join(dir, "out", "hello");
  const built = await cli(["build", entry, "-o", out]);
  expect(built).toEqual({ code: 0, stdout: `${out}\n`, stderr: "" });
  expect(existsSync(join(dir, "out", "hello.wasm"))).toBe(true);
  expect(existsSync(join(dir, "out", "hello.c"))).toBe(true);
  expect(existsSync(join(dir, "out", "hello.ll"))).toBe(false);
  const ran = await execFileAsync(out);
  expect(ran.stdout).toBe("hello 2,4,6\n");
}, 600_000);
