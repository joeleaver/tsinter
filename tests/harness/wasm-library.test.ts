/* Library mode on the WasmGC lane (docs/design/wasm-library-mode.md §8.1):
 * each row under tests/library-wasm/ is a game-shaped program with exported
 * entry points and host imports, plus a drive script that calls them. It
 * runs three ways and every observable line must match byte for byte:
 *
 *   - node:     Node runs the TypeScript; the host module resolves to the
 *               test host (libmode/host.mjs) through a loader hook — the
 *               oracle;
 *   - v8:       the compiled module, instantiated with the same host;
 *   - wasmtime: the compiled module under wasmtime 47's C API with the host
 *               ported to C (libmode/host.c). Skipped by name when no
 *               wasmtime 47 is installed (scripts/cloud-setup.sh).
 *
 * A row's files:
 *   main.ts       the entry: its `export function`s are the module's exports
 *   *.d.ts        `declare module "<host>"` — the host modules
 *   profile.json  optional (format 2): classes, report sink, limits
 *   drive.txt     the call script (libmode/driver.mjs's header)
 *   expect.txt    optional: the expected output where Node cannot be the
 *                 oracle (a registered divergence, SEMANTICS.md S140–S144);
 *                 both engines must print exactly it
 *   refuse.txt    optional: `<code> <message substring>` — the build must
 *                 refuse with it (an out-of-tier row); nothing runs.
 *
 * A `?` token in the expected output (Node's `left ?`, or one written in an
 * expect.txt) stands for an integer the engines print there — the budget
 * left, or a budget stop's point (SEMANTICS.md S153), which depend on the
 * module's code — and V8 and wasmtime must print the same integer.
 *
 * A row whose profile turns the budget on and whose oracle is Node is also
 * built without it, and that module must print Node's output too: a budget
 * large enough changes nothing (S153). */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { compile } from "@tsinter/compiler";

const here = dirname(fileURLToPath(import.meta.url));
const rowsDir = join(here, "..", "library-wasm");
const libmode = join(here, "libmode");
const work = join(tmpdir(), `tsinter-libmode-${process.pid}`);
mkdirSync(work, { recursive: true });

/** wasmtime 47 (CLI dir with include/ and lib/ beside bin/): SCRIPTC_WASMTIME_DIR,
 * else the `wasmtime` on PATH when its tree carries the C API. */
function findWasmtime(): string | null {
  const fromEnv = process.env["SCRIPTC_WASMTIME_DIR"];
  const candidates: string[] = fromEnv !== undefined && fromEnv !== "" ? [fromEnv] : [];
  for (const p of (process.env["PATH"] ?? "").split(":")) if (p !== "") candidates.push(join(p, ".."));
  for (const dir of candidates) {
    if (!existsSync(join(dir, "lib", "libwasmtime.a")) || !existsSync(join(dir, "include", "wasmtime.h"))) continue;
    try {
      const v = execFileSync(join(dir, "bin", "wasmtime"), ["--version"], { encoding: "utf8" });
      if (v.startsWith("wasmtime 47.")) return dir;
    } catch {
      continue;
    }
  }
  return null;
}
const WASMTIME = findWasmtime();
const NO_WASMTIME = "environment: no wasmtime 47 with its C API (scripts/cloud-setup.sh installs it; SCRIPTC_WASMTIME_DIR points at one)";

/** The wasmtime column's host binary, built once per run into the run's
 * work directory (removed with it). */
let hostBin: string | null = null;
function wasmtimeHost(): string {
  if (hostBin !== null) return hostBin;
  const src = join(libmode, "host.c");
  const out = join(work, "host");
  const cc = process.env["CC"] ?? "clang";
  execFileSync(cc, ["-O1", "-Wall", "-Werror", "-o", out, src, `-I${join(WASMTIME!, "include")}`, join(WASMTIME!, "lib", "libwasmtime.a"), "-lpthread", "-ldl", "-lm"], { stdio: "inherit" });
  hostBin = out;
  return out;
}

afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

interface Contract {
  exports: { name: string; params: string[]; result: string | null; constant?: true }[];
  imports: { module: string; name: string; params: string[]; result: string | null; role?: string }[];
  alloc: string | null;
  report: { module: string; name: string } | null;
  maxDepth: number;
  budget: { set: string; left: string } | null;
}

/** `actual` with the row's own directory left out of the places it names. */
function rowRelative(actual: string, row: string): string {
  return actual.replaceAll(`${row}/`, "");
}

/** `actual` with each integer that stands where `want` has a `?` token
 * replaced by `?` (lines and tokens matched by position; anything else is
 * left as it is, so a mismatch still shows in the diff). */
function maskBudget(actual: string, want: string): string {
  const w = want.split("\n");
  return actual
    .split("\n")
    .map((line, i) => {
      const wl = w[i];
      if (wl === undefined || !wl.split(" ").includes("?")) return line;
      const wt = wl.split(" ");
      const at = line.split(" ");
      if (at.length !== wt.length) return line;
      return at.map((t, k) => (wt[k] === "?" && /^-?\d+$/.test(t) ? "?" : t)).join(" ");
    })
    .join("\n");
}

function hostModules(row: string): string[] {
  const profile = join(row, "profile.json");
  if (existsSync(profile)) return Object.keys((JSON.parse(readFileSync(profile, "utf8")) as { imports?: object }).imports ?? {});
  const out = new Set<string>();
  for (const f of readdirSync(row)) {
    if (!f.endsWith(".d.ts")) continue;
    for (const m of readFileSync(join(row, f), "utf8").matchAll(/declare\s+module\s+"([^"]+)"/g)) out.add(m[1]!);
  }
  return [...out];
}

function runNode(row: string, contractPath?: string): string {
  const r = spawnSync(
    process.execPath,
    ["--no-warnings", "--experimental-transform-types", "--import", join(libmode, "loader.mjs"), join(libmode, "driver.mjs"), "node", row, join(row, "main.ts"), join(row, "drive.txt"), ...(contractPath !== undefined ? [contractPath] : [])],
    { encoding: "utf8", env: { ...process.env, LIBMODE_HOSTS: hostModules(row).join(",") }, maxBuffer: 64 << 20 },
  );
  if (r.status !== 0) throw new Error(`node column failed (${r.status}):\n${r.stderr}`);
  return r.stdout;
}

function runV8(row: string, wasm: string, contractPath: string): string {
  const r = spawnSync(process.execPath, ["--no-warnings", join(libmode, "driver.mjs"), "v8", row, wasm, join(row, "drive.txt"), contractPath], {
    encoding: "utf8",
    maxBuffer: 64 << 20,
  });
  if (r.status !== 0) throw new Error(`v8 column failed (${r.status}):\n${r.stderr}`);
  return r.stdout;
}

function runWasmtime(row: string, wasm: string, contract: Contract, dir: string): string {
  const lines = contract.imports.map((i) => `import ${i.module} ${i.name} ${i.params.length > 0 ? i.params.join(",") : "-"} ${i.result ?? "-"}`);
  if (contract.alloc !== null) lines.push(`alloc ${contract.alloc}`);
  const txt = join(dir, "contract.txt");
  writeFileSync(txt, lines.join("\n") + "\n");
  const r = spawnSync(wasmtimeHost(), [wasm, join(row, "drive.txt"), txt], { encoding: "utf8", maxBuffer: 64 << 20 });
  if (r.status !== 0) throw new Error(`wasmtime column failed (${r.status}):\n${r.stderr}`);
  return r.stdout;
}

const rows = readdirSync(rowsDir).filter((n) => existsSync(join(rowsDir, n, "main.ts"))).sort();

describe("library mode: rows match Node on V8 and wasmtime", () => {
  for (const name of rows) {
    const row = join(rowsDir, name);
    const refuse = existsSync(join(row, "refuse.txt")) ? readFileSync(join(row, "refuse.txt"), "utf8").trim() : null;
    const expectFile = join(row, "expect.txt");
    it(name, async () => {
      const dir = join(work, name);
      mkdirSync(dir, { recursive: true });
      const profile = join(row, "profile.json");
      const res = await compile(join(row, "main.ts"), {
        backend: "wasm",
        outPath: join(dir, "m.wasm"),
        outDir: dir,
        library: existsSync(profile) ? { profilePath: profile } : {},
      });
      if (refuse !== null) {
        const sp = refuse.indexOf(" ");
        const [code, text] = [refuse.slice(0, sp), refuse.slice(sp + 1)];
        expect(res.ok, "an out-of-tier row must refuse").toBe(false);
        if (res.ok) return;
        expect(res.diagnostics.map((d) => `${d.code} ${d.message}`).join("\n")).toContain(`${code} `);
        expect(res.diagnostics.some((d) => d.code === code && d.message.includes(text)), res.diagnostics.map((d) => `${d.code} ${d.message}`).join("\n")).toBe(true);
        return;
      }
      if (!res.ok) throw new Error(res.diagnostics.map((d) => `${d.code} ${d.message}`).join("\n"));
      const contract = res.library as Contract;
      const contractPath = join(dir, "contract.json");
      writeFileSync(contractPath, JSON.stringify(contract));
      const want = existsSync(expectFile) ? readFileSync(expectFile, "utf8") : runNode(row, contractPath);
      const v8 = rowRelative(runV8(row, res.binaryPath, contractPath), row);
      expect(maskBudget(v8, want)).toBe(want);
      if (WASMTIME !== null) {
        const wt = rowRelative(runWasmtime(row, res.binaryPath, contract, dir), row);
        expect(maskBudget(wt, want)).toBe(want);
        // the masked integers too: the count is the module's, not the engine's
        expect(wt).toBe(v8);
      }
      if (!existsSync(expectFile) && existsSync(profile)) {
        const p = JSON.parse(readFileSync(profile, "utf8")) as { budget?: boolean };
        if (p.budget === true) {
          delete p.budget;
          const udir = join(dir, "unbudgeted");
          mkdirSync(udir, { recursive: true });
          const uprofile = join(udir, "profile.json");
          writeFileSync(uprofile, JSON.stringify(p));
          const ures = await compile(join(row, "main.ts"), {
            backend: "wasm",
            outPath: join(udir, "m.wasm"),
            outDir: udir,
            library: { profilePath: uprofile },
          });
          if (!ures.ok) throw new Error(ures.diagnostics.map((d) => `${d.code} ${d.message}`).join("\n"));
          const ucontract = join(udir, "contract.json");
          writeFileSync(ucontract, JSON.stringify(ures.library));
          expect(runV8(row, ures.binaryPath, ucontract), "built without the budget").toBe(want);
        }
      }
    });
  }
  // Shown as a skipped row, with its reason, exactly when the wasmtime
  // column did not run.
  if (WASMTIME === null) it.skip(`wasmtime column: ${NO_WASMTIME}`, () => {});
});

/* An inbound list's byte length is `len × esize` of two host-supplied u32s,
 * computed in i64 (assembler/library/memory.ts, libMemToBytes): in i32, a
 * list<f64> of 2^29 elements is 2^32 bytes, i32 0, and 2^29 + 1 elements
 * wrap to 8 bytes — both passed the memory check and built a typed array
 * whose length no storage backs. They must fence like any other length
 * past memory. The drive scripts marshal real lists, so this calls the
 * export with raw (ptr, len) arguments. */
describe("library mode: an inbound list length whose byte size wraps i32", () => {
  it("fences instead of wrapping", async () => {
    const row = join(rowsDir, "p2-lists-f64");
    const dir = join(work, "inbound-wrap");
    mkdirSync(dir, { recursive: true });
    const res = await compile(join(row, "main.ts"), {
      backend: "wasm",
      outPath: join(dir, "m.wasm"),
      outDir: dir,
      library: { profilePath: join(row, "profile.json") },
    });
    if (!res.ok) throw new Error(res.diagnostics.map((d) => `${d.code} ${d.message}`).join("\n"));
    const contract = res.library as Contract;
    const imports: Record<string, Record<string, () => number | undefined>> = {};
    for (const imp of contract.imports) (imports[imp.module] ??= {})[imp.name] = () => (imp.result === null ? undefined : 0);
    const wasm = readFileSync(res.binaryPath);
    type Exports = Record<string, (...a: number[]) => number> & { memory: WebAssembly.Memory };
    // Each call on a fresh instance: a fenced instance stays stopped.
    const sumOf = async (len: number): Promise<string> => {
      const ex = (await WebAssembly.instantiate(wasm, imports)).instance.exports as Exports;
      const p = ex[contract.alloc!]!(8) >>> 0;
      new Float64Array(ex.memory.buffer, p, 1)[0] = 1.5;
      try {
        return `sum -> ${ex["sum"]!(p, len)}`;
      } catch (e) {
        if (!(e instanceof WebAssembly.RuntimeError)) throw e;
        const ep = ex["tsinter_error_ptr"]!() >>> 0;
        const en = ex["tsinter_error_len"]!() >>> 0;
        return `trapped: ${new TextDecoder().decode(new Uint8Array(ex.memory.buffer, ep, en))}`;
      }
    };
    expect(await sumOf(1)).toBe("sum -> 1.5");
    expect(await sumOf(2 ** 29)).toMatch(/^trapped: tsinter: an inbound buffer is outside the module's memory: \d+$/);
    expect(await sumOf(2 ** 29 + 1)).toMatch(/^trapped: tsinter: an inbound buffer is outside the module's memory: \d+$/);
  });
});
