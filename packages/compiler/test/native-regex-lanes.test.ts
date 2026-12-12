/* ONE shared regex table against Node (follow-up unit D, "native regex
 * = wasm = Node"; SEMANTICS.md S065, S102).
 *
 * The regex gate's whole pattern pool (regex-pattern-pool.ts: claims, the
 * generated grammar, every corpus literal, the retired unit tests'
 * fixtures and 30,000 seeded mutations — 31,114 rows) goes through ONE
 * program (regex-lanes-program.ts), compiled for wasm and run by Node.
 * Per row the program prints what `new RegExp(p, f)` does — the value's
 * .source and .flags, or V8's SyntaxError text — and for a deterministic
 * sample of the accepted rows (every 5th, and every /u row) what search,
 * test, match, replace (every GetSubstitution form), replaceAll and
 * matchAll return over a set of subjects, the #269 surrogate-pair
 * positions included.
 *
 * Required: wasm prints Node's output byte for byte on every row the tier
 * builds or rejects with V8's SyntaxError. The FENCED rows (S102: a
 * pattern Node builds and this tier does not — classified up front by the
 * same compiler run at build time) run apart: since GH #86 (SEMANTICS.md
 * S122) the fence ENDS a WasmGC program, so the wasm lane runs one program
 * per fence key and pins its stderr line.
 *
 * Rows holding a lone surrogate are left out, and subjects that hold
 * astral pairs print slices as lengths (regex-lanes-program.ts): both
 * date from the retired C and LLVM lanes, whose UTF-8 strings could not
 * carry a lone surrogate. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { compileRegex } from "../src/backend/wasm/regex-buildtime.js";
import { patternPool } from "./regex-pattern-pool.js";
import { regexLanesProgram, renderRow } from "./regex-lanes-program.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

const SUBJECTS = [
  "",
  "a",
  "abcabc",
  "aaa",
  "Hello World 123",
  "ab\nc\r\nd",
  "AbC aBc",
  "a\u{1F600}b",
  "\u{1F600}\u{1F600}",
  "ßİſK k",
  "foo.bar(baz)[0]{1}",
  "2024-01-02T03:04:05Z",
];

const hasLoneSurrogate = (s: string): boolean => {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) i++;
      else return true;
    } else if (c >= 0xdc00 && c <= 0xdfff) return true;
  }
  return false;
};

/** Output lines grouped by row id (the number before the first space or
 * dot). */
function byRow(out: string): Map<number, string[]> {
  const m = new Map<number, string[]>();
  for (const line of out.split("\n")) {
    if (line === "") continue;
    const id = Number(/^(\d+)/.exec(line)![1]);
    let a = m.get(id);
    if (a === undefined) m.set(id, (a = []));
    a.push(line);
  }
  return m;
}

describe("one regex table, wasm = Node", () => {
  test("wasm = Node byte for byte off the named fences; the fences end a WasmGC program", async () => {
    const pool = patternPool(Number(process.env["REGEX_GATE_MUTATIONS"] ?? 30000), Number(process.env["REGEX_GATE_SEED"] ?? 0x5eed1));
    const rows: string[] = [];
    // the fenced rows, apart: their rendered row and fence key
    const fencedRows: { row: string; key: string }[] = [];
    let accepted = 0;
    let swept = 0;
    let skipped = 0;
    for (const r of pool) {
      if (hasLoneSurrogate(r.pattern) || hasLoneSurrogate(r.flags)) {
        skipped++;
        continue;
      }
      let sweep = false;
      const outcome = compileRegex(r.pattern, r.flags);
      if (outcome.kind === "fence") {
        fencedRows.push({ row: renderRow(r.pattern, r.flags, false), key: outcome.key });
        continue;
      }
      if (outcome.kind === "ok") {
        sweep = accepted % 5 === 0 || r.flags.includes("u");
        accepted++;
        if (sweep) swept++;
      }
      rows.push(renderRow(r.pattern, r.flags, sweep));
    }
    // Outside node_modules: Node strips the program's types itself, and
    // refuses to under node_modules.
    const dir = mkdtempSync(join(tmpdir(), "tsinter-regex-lanes-"));
    const entry = join(dir, "regex-lanes.ts");
    writeFileSync(entry, regexLanesProgram(rows.join("\n"), SUBJECTS));

    const node = execFileSync(process.execPath, [entry], { maxBuffer: 1 << 30 }).toString();
    const res = await compile(entry, { outPath: join(dir, "regex-lanes.wasm"), outDir: join(dir, "out-wasm"), backend: "wasm" });
    if (!res.ok) throw new Error(`wasm: ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join("; ")}`);
    const wasm = (await runWasm(res.binaryPath)).stdout;

    // the fenced rows: on the wasm lane one program per key, the fence ends it
    const firstOfKey = new Map<string, string>();
    for (const f of fencedRows) if (!firstOfKey.has(f.key)) firstOfKey.set(f.key, f.row);
    const wasmFenceErr: Record<string, string> = {};
    for (const [key, row] of firstOfKey) {
      const kEntry = join(dir, `regex-fence-${key}.ts`);
      writeFileSync(kEntry, regexLanesProgram(row, SUBJECTS));
      const res = await compile(kEntry, { outPath: join(dir, `regex-fence-${key}.wasm`), outDir: join(dir, `kout-${key}`), backend: "wasm" });
      if (!res.ok) throw new Error(`wasm (fence ${key}): ${res.diagnostics.map((d) => `${d.code} ${d.message}`).join("; ")}`);
      const r = await runWasmToTrap(res.binaryPath);
      expect(String(r.stdout)).toBe("");
      wasmFenceErr[key] = String(r.stderr);
    }
    rmSync(dir, { recursive: true, force: true });

    // Node's output, on every unfenced row
    const lane = byRow(wasm);
    const want = byRow(node);
    const diffs: string[] = [];
    for (let i = 0; i < rows.length; i++) {
      const got = lane.get(i) ?? [];
      const exp = want.get(i) ?? [];
      if (got.join("\n") !== exp.join("\n")) diffs.push(`row ${i} ${rows[i]}\n  node ${exp.join("\n       ")}\n  lane ${got.join("\n       ")}`);
    }

    // the fenced rows: the wasm lane's program ends at the fence with its
    // stderr line (GH #86)
    for (const [key, err] of Object.entries(wasmFenceErr)) {
      expect(err).toBe(`tsinter: unsupported: new RegExp(): '${key}' is not supported yet [libCall:regex.new:${key}]\n`);
    }
    const lines = wasm.split("\n").length;
    console.log(
      `regex lanes: ${rows.length} rows (${skipped} with a lone surrogate left out), ${accepted} accepted, ${swept} swept over ${SUBJECTS.length} subjects; ` +
        `${lines} output lines; fenced ${fencedRows.length} over ${firstOfKey.size} keys ${JSON.stringify([...firstOfKey.keys()].sort())}; ${diffs.length} differences from Node`,
    );
    expect(diffs.slice(0, 20)).toEqual([]);
    expect(rows.length).toBeGreaterThan(10000);
  }, 3_600_000);
});
