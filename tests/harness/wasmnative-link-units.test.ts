/* The wasm-native runner's optional units link only into a program that
 * imports what they serve (backend/wasm-native.ts OPTIONAL_UNITS). The zone
 * units (wn_tz.c, wn_tzfile.c, wn_tzrule.c, wn_tzglibc.c and ICU's zone
 * tables) serve tzCall alone: a program with no local-time use must not
 * carry them. When they linked into every program (#574), a hello-world
 * executable grew from 165,192 to 211,664 bytes (clang 21, plain), most of
 * it the zone tables' pointer rows and their PIE relocations.
 *
 * This reads the executables' symbol tables (the runner links unstripped):
 * the zone units' own symbols are absent from a program that never imports
 * tzCall and present in one that does, so the check can see them. */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { compile } from "@tsinter/compiler";

const repoRoot = join(import.meta.dirname, "../..");
const cacheDir = join(repoRoot, "node_modules/.cache/scriptc-tests");
const platformTest = process.env["SCRIPTC_PORTABLE_ONLY"] === "1" ? test.skip : test;

/** One symbol each zone unit defines, and the zone tables. */
const ZONE_SYMBOLS = ["host_tzCall", "wn_tz_load_file", "wn_tz_parse_posix", "wn_tz_glibc", "scr_zone_names", "wn_zone_links", "wn_zone_remap"];

/** Builds an inline program wasm-native (plain) and answers its executable
 * and translation. */
async function build(name: string, source: string): Promise<{ exe: Buffer; c: string }> {
  const key = createHash("sha256").update(source).digest("hex").slice(0, 16);
  const outDir = join(cacheDir, `link-units-${key}`);
  mkdirSync(outDir, { recursive: true });
  const file = join(outDir, `${name}.ts`);
  writeFileSync(file, source);
  const r = await compile(file, { outPath: join(outDir, name), outDir, sanitize: false, backend: "wasm-native" });
  if (!r.ok) throw new Error(`${name} refused: ${r.diagnostics.map((d) => `${d.code}: ${d.message}`).join("; ")}`);
  return { exe: readFileSync(r.binaryPath), c: readFileSync(r.cPath, "utf8") };
}

/** The zone symbols an executable's symbol table names. */
function zoneSymbols(exe: Buffer): string[] {
  return ZONE_SYMBOLS.filter((s) => exe.includes(Buffer.from(`\0${s}\0`)));
}

describe("wasm-native optional units link only when imported", () => {
  platformTest("the zone units link only into a program that imports tzCall", async () => {
    const [plain, zoned] = await Promise.all([
      build("plain", `console.log("hello", "world");\n`),
      build("zoned", `console.log(new Date("1900-07-01T12:00").getTime());\n`),
    ]);
    // the premise: one imports tzCall, the other does not
    expect(/\bhost_tzCall\(/.test(zoned.c)).toBe(true);
    expect(/\bhost_tzCall\(/.test(plain.c)).toBe(false);
    expect(zoneSymbols(zoned.exe)).toEqual(ZONE_SYMBOLS);
    expect(zoneSymbols(plain.exe)).toEqual([]);
  });
});
