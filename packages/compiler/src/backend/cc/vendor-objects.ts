/* The lazily built, per-flavor vendored zlib objects the wasm-native
 * runner links (backend/wasm-native.ts). */
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { execFileAsync, fileExists } from "./exec.js";
import { runtimeSrcDir, type CcDriver, targetPlatform } from "./toolchain.js";

/** The pinned zlib snapshot under packages/runtime/vendor/zlib-chromium:
 * the Chromium fork Node v24.18.1 bundles, named as Node names it
 * (`process.versions.zlib`; see vendor/README.md — update both together).
 * Keys the per-flavor object cache. EVERY native zlib build compiles it — host and cross alike, no system
 * `-lz` — so deflate's bytes are Node's on every target (SEMANTICS.md
 * S101). */
export const ZLIB_VERSION = "1.3.1-e00f703";

export function vendorZlibDir(): string {
  return join(runtimeSrcDir(), "..", "vendor", "zlib-chromium");
}

/** The vendored zlib TUs every native zlib build links: the codec core
 * scr_zlib.c and scr_fetch.c's gzip decoder reach (deflate/inflate,
 * checksums, the scalar cpu_features stub). The gzFile, infback and
 * compress/uncompress units are not vendored — nothing calls them.
 * Exported with zlibDefines for packages/runtime/test/bytes.test.ts, which
 * links the same set by hand. */
export const ZLIB_SOURCES = ["adler32.c", "cpu_features.c", "crc32.c", "deflate.c", "inffast.c", "inflate.c", "inftrees.c", "trees.c", "zutil.c"];

/** The defines Node's zlib.gyp gives its `zlib` target on a target with
 * no SIMD path: CPU_NO_SIMD (the scalar build — every SIMD path is
 * value-identical, the multiplicative insert_string hash is scalar
 * arithmetic, so the bytes are Node's on every CPU) and HAVE_HIDDEN off
 * Windows (codec internals stay out of the binary's dynamic symbols),
 * plus our own symbol prefix: scr_zlib_prefix.h renames every zlib and
 * cpu_features global scr_z_* (Chromium's chromeconf.h list, respelled),
 * so neither a system libz another library drags in nor a host that links
 * Chromium's own Cr_z_ zlib (an engine-plugin embedder of a library
 * archive) can collide with it. Symbol names only: no generated code
 * changes. scr_zlib.c / scr_fetch.c include the same header before
 * zlib.h. */
export function zlibDefines(platform: string): string[] {
  return [
    "-DCPU_NO_SIMD",
    ...(platform === "win32" ? [] : ["-DHAVE_HIDDEN"]),
    "-include", join(runtimeSrcDir(), "shared", "scr_zlib_prefix.h"),
  ];
}

/** The zlib objects for one flavor, compiled lazily on the first zlib-using
 * build (~1s) and cached like the lre objects —
 * vendor/.cache/zlib-<version>-<flavor>/*.o — with the same atomic-rename
 * publish (parallel first builds race safely; losers discard their work).
 * Plain is -Os, asan matches the final link so the sanitized lane
 * instruments the codec too. The flavor keys the driver and target exactly
 * like the lre flavor, so a zig-built object set never reaches a clang
 * link off a shared directory. */
export async function ensureZlibObjects(sanitize: boolean, driver: CcDriver): Promise<string[]> {
  const flavor =
    (sanitize ? "asan" : "plain") +
    (driver.argv.length === 1 && driver.argv[0] === "clang" ? "" : "-zigcc") +
    (driver.target !== null ? `-${driver.target}` : "");
  const vendor = vendorZlibDir();
  const cacheRoot = join(vendor, "..", ".cache");
  // The key carries the build recipe too (defines and the prefix
  // header's bytes), so a recipe change never reuses stale objects.
  const defines = zlibDefines(targetPlatform(driver));
  const recipe = createHash("sha256")
    .update(defines.join("\0"))
    .update(await readFile(join(runtimeSrcDir(), "shared", "scr_zlib_prefix.h")))
    .digest("hex")
    .slice(0, 12);
  const cacheDir = join(cacheRoot, `zlib-${ZLIB_VERSION}-${recipe}-${flavor}`);
  const objects = ZLIB_SOURCES.map((f) => join(cacheDir, f.replace(/\.c$/, ".o")));
  if ((await Promise.all(objects.map(fileExists))).every(Boolean)) return objects;

  await mkdir(cacheRoot, { recursive: true });
  const buildDir = await mkdtemp(join(cacheRoot, `build-zlib-${flavor}-`));
  try {
    // One -c per invocation, the lre recipe (zig's COFF driver rejects
    // multiple -c inputs in a single command).
    for (const f of ZLIB_SOURCES) {
      await execFileAsync(
        driver.argv[0] ?? "clang",
        [
          ...driver.argv.slice(1),
          "-std=c11",
          ...driver.targetArgs,
          ...(sanitize ? ["-O1", "-fsanitize=address"] : ["-Os"]),
          ...defines,
          "-I", vendor,
          "-c", join(vendor, f),
          "-o", join(buildDir, f.replace(/\.c$/, ".o")),
        ],
        { cwd: buildDir },
      );
    }
    // Atomic publish: rename fails if a concurrent build won the race, and
    // the winner's objects are just as good.
    await rename(buildDir, cacheDir).catch(() => undefined);
  } finally {
    await rm(buildDir, { recursive: true, force: true });
  }
  return objects;
}
