/* The other lazily built, per-flavor vendored objects a native build
 * links: zlib, the ieee754 Math object, the native regex engine, the
 * cross-target libcurl import stub and the mbedTLS archive. */
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { basename, join } from "node:path";
import { execFileAsync, fileExists } from "./exec.js";
import { runtimeSrcDir, type CcDriver, targetPlatform } from "./toolchain.js";

/** The pinned mbedTLS snapshot under packages/runtime/vendor/mbedtls (see
 * vendor/README.md — update both together). Keys the archive cache so a
 * vendor bump can never reuse a stale TLS build, and joins the runtime
 * fingerprint so cached binaries re-key too. */
export const MBEDTLS_VERSION = "3.6.7";

/** The pinned zlib snapshot under packages/runtime/vendor/zlib-chromium:
 * the Chromium fork Node v24.18.1 bundles, named as Node names it
 * (`process.versions.zlib`; see vendor/README.md — update both together).
 * Keys the per-flavor object cache and joins the runtime fingerprint.
 * EVERY native zlib build compiles it — host and cross alike, no system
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

function vendorIeee754Dir(): string {
  return join(runtimeSrcDir(), "..", "vendor", "v8-ieee754");
}

/** Every input of the ieee754 object, relative to the runtime package root:
 * the wrapper TU, the vendored V8 files, and the header shims. Their content
 * hash keys the object cache (and, through the object's path, the binary
 * cache), so an edit to any of them rebuilds. */
const IEEE754_INPUTS = [
  "src/shared/scr_ieee754.cc",
  "vendor/v8-ieee754/src/base/ieee754.cc",
  "vendor/v8-ieee754/src/base/ieee754.h",
  "vendor/v8-ieee754/src/base/overflowing-math.h",
  "vendor/v8-ieee754/shim/cmath",
  "vendor/v8-ieee754/shim/limits",
  "vendor/v8-ieee754/shim/type_traits",
  "vendor/v8-ieee754/shim/src/base/base-export.h",
  "vendor/v8-ieee754/shim/src/base/build_config.h",
  "vendor/v8-ieee754/shim/src/base/macros.h",
];

let ieee754HashMemo: Promise<string> | null = null;

function ieee754InputsHash(): Promise<string> {
  ieee754HashMemo ??= (async () => {
    const root = join(runtimeSrcDir(), "..");
    const h = createHash("sha256");
    for (const f of IEEE754_INPUTS) h.update(f).update("\0").update(await readFile(join(root, f))).update("\0");
    return h.digest("hex").slice(0, 16);
  })();
  return ieee754HashMemo;
}

/** The object behind Math's transcendentals on the native lanes: V8's own
 * src/base/ieee754.cc (vendor/v8-ieee754, unmodified) compiled as C++ through
 * the runtime's scr_ieee754.cc wrapper, which exports the scr_ieee754_*
 * functions (SEMANTICS.md S100). Compiled lazily on the first build that
 * needs it and cached like the lre/zlib objects --
 * vendor/.cache/v8-ieee754-<input hash>-<flavor>/scr_ieee754.o -- with the
 * same atomic-rename publish. The flags are load-bearing: -ffp-contract=off
 * (no fused multiply-add may contract an expression: Node's x86-64 build of
 * this file has none, and arm64 compilers contract by default), C++17 with no
 * exceptions/RTTI, and -nostdinc++ against vendor/v8-ieee754/shim (stand-ins
 * for the four V8 headers and the three standard headers the file includes):
 * no C++ standard library is needed to build it or linked into the binary --
 * the object references only libm. Optimization follows the lane (-O2 plain,
 * -O1 + ASan sanitized); neither changes a result (IEEE binary64, no
 * contraction, no fast-math). A zig driver compiles it with `zig c++`. */
export async function ensureIeee754Object(sanitize: boolean, driver: CcDriver): Promise<string> {
  const flavor =
    (sanitize ? "asan" : "plain") +
    (driver.argv.length === 1 && driver.argv[0] === "clang" ? "" : "-zigcc") +
    (driver.target !== null ? `-${driver.target}` : "");
  const vendor = vendorIeee754Dir();
  const cacheRoot = join(vendor, "..", ".cache");
  const cacheDir = join(cacheRoot, `v8-ieee754-${await ieee754InputsHash()}-${flavor}`);
  const object = join(cacheDir, "scr_ieee754.o");
  if (await fileExists(object)) return object;

  await mkdir(cacheRoot, { recursive: true });
  const buildDir = await mkdtemp(join(cacheRoot, `build-v8-ieee754-${flavor}-`));
  // `zig cc` → `zig c++`; a plain clang driver compiles C++ with -x c++.
  const argv = driver.argv[0] === "zig" ? ["zig", "c++"] : [...driver.argv, "-x", "c++"];
  try {
    await execFileAsync(
      argv[0] ?? "clang",
      [
        ...argv.slice(1),
        "-std=c++17",
        "-nostdinc++",
        ...driver.targetArgs,
        ...(sanitize ? ["-O1", "-fsanitize=address"] : ["-O2"]),
        "-ffp-contract=off",
        "-fno-exceptions",
        "-fno-rtti",
        "-fno-math-errno",
        "-I", join(vendor, "shim"),
        "-I", vendor,
        "-c", join(runtimeSrcDir(), "shared", "scr_ieee754.cc"),
        "-o", join(buildDir, "scr_ieee754.o"),
      ],
      { cwd: buildDir },
    );
    // Atomic publish: rename fails if a concurrent build won the race, and
    // the winner's object is just as good.
    await rename(buildDir, cacheDir).catch(() => undefined);
  } finally {
    await rm(buildDir, { recursive: true, force: true });
  }
  return object;
}

/** The inputs of the regex engine object (relative to the runtime package
 * root): the unit and the generated engine it includes. */
const REGEX_ENGINE_INPUTS = ["src/scr_regex_engine.c", "src/scr_regex_engine.h"];

let regexEngineHashMemo: Promise<string> | null = null;

function regexEngineInputsHash(): Promise<string> {
  regexEngineHashMemo ??= (async () => {
    const root = join(runtimeSrcDir(), "..");
    const h = createHash("sha256");
    for (const f of REGEX_ENGINE_INPUTS) h.update(f).update("\0").update(await readFile(join(root, f))).update("\0");
    return h.digest("hex").slice(0, 16);
  })();
  return regexEngineHashMemo;
}

/** The native regex engine as an object: scr_regex_engine.c over the
 * generated scr_regex_engine.h (the wasm tier's regex engine translated to
 * C — SEMANTICS.md S065/S102, follow-up unit D). ~10k lines of generated C
 * that depend on nothing else in the runtime, so they compile ONCE per
 * flavor and target, on the first regex-using build, and are cached like
 * the lre/zlib/ieee754 objects (vendor/.cache/regex-engine-<input
 * hash>-<flavor>/scr_regex_engine.o, atomic-rename publish) — never
 * recompiled per build. Flags follow the lane (-O2 plain, -O1 + ASan
 * sanitized) with the runtime's -ffp-contract=off / -fno-strict-aliasing. */
export async function ensureRegexEngineObject(sanitize: boolean, driver: CcDriver): Promise<string> {
  const flavor =
    (sanitize ? "asan" : "plain") +
    (driver.argv.length === 1 && driver.argv[0] === "clang" ? "" : "-zigcc") +
    (driver.target !== null ? `-${driver.target}` : "");
  const cacheRoot = join(runtimeSrcDir(), "..", "vendor", ".cache");
  const cacheDir = join(cacheRoot, `regex-engine-${await regexEngineInputsHash()}-${flavor}`);
  const object = join(cacheDir, "scr_regex_engine.o");
  if (await fileExists(object)) return object;

  await mkdir(cacheRoot, { recursive: true });
  const buildDir = await mkdtemp(join(cacheRoot, `build-regex-engine-${flavor}-`));
  try {
    await execFileAsync(
      driver.argv[0] ?? "clang",
      [
        ...driver.argv.slice(1),
        "-std=c11",
        ...driver.targetArgs,
        ...(sanitize ? ["-O1", "-fsanitize=address"] : ["-O2"]),
        "-fno-math-errno",
        "-ffp-contract=off",
        "-fno-strict-aliasing",
        "-c", join(runtimeSrcDir(), "scr_regex_engine.c"),
        "-o", join(buildDir, "scr_regex_engine.o"),
      ],
      { cwd: buildDir },
    );
    // Atomic publish: rename fails if a concurrent build won the race, and
    // the winner's object is just as good.
    await rename(buildDir, cacheDir).catch(() => undefined);
  } finally {
    await rm(buildDir, { recursive: true, force: true });
  }
  return object;
}

export function vendorCurlDir(): string {
  return join(runtimeSrcDir(), "..", "vendor", "curl");
}

/** Every libcurl function scr_fetch_curl.c references — the generated import
 * stub defines exactly these. A new curl call in scr_fetch_curl.c that is
 * missing here fails the CROSS link immediately with the symbol's name
 * (host builds resolve it from the real system libcurl and never look). */
const CURL_STUB_SYMBOLS = [
  "curl_easy_cleanup", "curl_easy_getinfo", "curl_easy_init", "curl_easy_setopt", "curl_easy_strerror",
  "curl_free", "curl_global_cleanup", "curl_global_init",
  "curl_multi_add_handle", "curl_multi_cleanup", "curl_multi_info_read", "curl_multi_init",
  "curl_multi_perform", "curl_multi_poll", "curl_multi_remove_handle",
  "curl_slist_append", "curl_slist_free_all",
  "curl_url", "curl_url_cleanup", "curl_url_get", "curl_url_set",
];

/** The libcurl import stub for one CROSS target, generated lazily on the
 * first fetch-using cross build and cached like the zlib objects —
 * vendor/.cache/curl-stub-<target>/libcurl.so, atomic-rename publish. The
 * stub is empty definitions of CURL_STUB_SYMBOLS compiled `-shared` with
 * `-soname libcurl.so.4`: linking against it satisfies scr_fetch_curl.c's
 * references and records a plain `DT_NEEDED libcurl.so.4`, which the
 * TARGET system's real libcurl satisfies at load time (curl's unversioned
 * exports make the classic import-stub technique sound here — nothing
 * from the stub's bodies ever ships in the binary). One stub per target,
 * no sanitize flavor: the stub's code is never executed or instrumented,
 * and asan links against plain shared libraries freely. */
export async function ensureCurlStub(driver: CcDriver): Promise<string> {
  const cacheRoot = join(vendorCurlDir(), "..", ".cache");
  const cacheDir = join(cacheRoot, `curl-stub-${driver.target}`);
  const lib = join(cacheDir, "libcurl.so");
  if (await fileExists(lib)) return cacheDir;

  await mkdir(cacheRoot, { recursive: true });
  const buildDir = await mkdtemp(join(cacheRoot, `build-curl-stub-`));
  try {
    const src = join(buildDir, "stub.c");
    await writeFile(src, CURL_STUB_SYMBOLS.map((s) => `void ${s}(void) {}\n`).join(""));
    await execFileAsync(driver.argv[0] ?? "clang", [
      ...driver.argv.slice(1),
      ...driver.targetArgs,
      "-shared", "-fPIC",
      "-Wl,-soname,libcurl.so.4",
      src,
      "-o", join(buildDir, "libcurl.so"),
    ]);
    // Atomic publish: rename fails if a concurrent build won the race, and
    // the winner's stub is just as good.
    const stageDir = `${buildDir}.stage`;
    await mkdir(stageDir);
    await copyFile(join(buildDir, "libcurl.so"), join(stageDir, "libcurl.so"));
    await rename(stageDir, cacheDir).catch(async () => {
      await rm(stageDir, { recursive: true, force: true });
    });
  } finally {
    await rm(buildDir, { recursive: true, force: true });
  }
  return cacheDir;
}

export function vendorTlsDir(): string {
  return join(runtimeSrcDir(), "..", "vendor", "mbedtls");
}

/** The mbedTLS archive for one flavor, compiled lazily on the first
 * TLS-using build (~15s over ~110 TUs, parallelized) and cached like the
 * engine archive — vendor/.cache/mbedtls-<version>-<flavor>/libmbedtls.a —
 * with the same atomic-rename publish (parallel first builds race safely;
 * losers discard their work). Plain is -Os (the TLS stack is link-gated
 * but still wants its size class small); asan matches the final link so
 * the sanitized lane instruments every TLS path too. No CMake: the stock
 * config builds every library/*.c standalone with clang, so the recipe is
 * per-TU `-c` compiles plus one `ar rcs` — vendored-build machinery the
 * lre-objects cache already established.
 *
 * SCRIPTC_TARGET adds a per-target cache flavor (the lre-objects story):
 * TUs compile with `zig cc -target <triple>` and the archive is packed
 * with `zig ar` (llvm-ar — the host BSD ar has no business indexing ELF
 * objects). Host builds keep the exact historical clang + ar recipe. */
export async function ensureTlsArchive(sanitize: boolean, driver: CcDriver): Promise<string> {
  const flavor = `${sanitize ? "asan" : "plain"}${driver.target !== null ? `-${driver.target}` : ""}`;
  const compileArgv = driver.target !== null ? driver.argv : ["clang"];
  const arArgv = driver.target !== null ? [...driver.argv.slice(0, 1), "ar"] : ["ar"];
  const vendor = vendorTlsDir();
  const cacheRoot = join(vendor, "..", ".cache");
  const cacheDir = join(cacheRoot, `mbedtls-${MBEDTLS_VERSION}-${flavor}`);
  const archive = join(cacheDir, "libmbedtls.a");
  if (await fileExists(archive)) return archive;

  await mkdir(cacheRoot, { recursive: true });
  const buildDir = await mkdtemp(join(cacheRoot, `build-mbedtls-${flavor}-`));
  try {
    const sources = (await readdir(join(vendor, "library"))).filter((n) => n.endsWith(".c")).sort();
    const cflags = [
      "-std=c11",
      ...driver.targetArgs,
      ...(sanitize ? ["-O1", "-fsanitize=address"] : ["-Os"]),
      "-I", join(vendor, "include"),
      "-I", join(vendor, "library"),
    ];
    const width = availableParallelism();
    for (let i = 0; i < sources.length; i += width) {
      await Promise.all(
        sources.slice(i, i + width).map((src) =>
          execFileAsync(
            compileArgv[0] ?? "clang",
            [...compileArgv.slice(1), ...cflags, "-c", join(vendor, "library", src), "-o", join(buildDir, `${basename(src, ".c")}.o`)],
          ),
        ),
      );
    }
    await execFileAsync(arArgv[0] ?? "ar", [...arArgv.slice(1), "rcs", join(buildDir, "libmbedtls.a"), ...sources.map((s) => join(buildDir, `${basename(s, ".c")}.o`))]);
    // Atomic publish: rename fails if a concurrent build won the race, and
    // the winner's archive is just as good.
    const stageDir = `${buildDir}.stage`;
    await mkdir(stageDir);
    await copyFile(join(buildDir, "libmbedtls.a"), join(stageDir, "libmbedtls.a"));
    await rename(stageDir, cacheDir).catch(async () => {
      await rm(stageDir, { recursive: true, force: true });
    });
  } finally {
    await rm(buildDir, { recursive: true, force: true });
  }
  return archive;
}
