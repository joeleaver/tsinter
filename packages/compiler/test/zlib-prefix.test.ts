/* The vendored zlib's symbol prefix (packages/runtime/src/shared/scr_zlib_prefix.h):
 * every zlib and cpu_features global the C runtime links is scr_z_*, never
 * a plain zlib name (a system libz another library loads) and never
 * Chromium's Cr_z_* (a host that links Chromium's own zlib). One check: the
 * header is exactly chromeconf.h's rename list respelled (drift). */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { runtimeSrcDir } from "../src/backend/cc/toolchain.js";

const vendorDir = join(runtimeSrcDir(), "..", "vendor", "zlib-chromium");
const EXTRA = ["riscv_cpu_enable_rvv", "riscv_cpu_enable_vclmul", "x86_cpu_enable_avx512"];

async function chromeconfNames(): Promise<string[]> {
  const src = await readFile(join(vendorDir, "chromeconf.h"), "utf8");
  return [...src.matchAll(/^#define (\S+) Cr_z_(\S+)$/gm)].map((m) => {
    expect(m[2]).toBe(m[1]);
    return m[1]!;
  });
}

describe("the vendored zlib's own symbol prefix", () => {
  test("ZP-01 scr_zlib_prefix.h is chromeconf.h's rename list respelled scr_z_ (gzgetc aside) plus the three cpu_features globals", async () => {
    const hdr = await readFile(join(runtimeSrcDir(), "shared", "scr_zlib_prefix.h"), "utf8");
    const ours = [...hdr.matchAll(/^#define (\S+) scr_z_(\S+)$/gm)].map((m) => {
      expect(m[2]).toBe(m[1]);
      return m[1]!;
    });
    const want = [...(await chromeconfNames()).filter((n) => n !== "gzgetc"), ...EXTRA];
    expect(ours).toEqual(want);
  });
});
