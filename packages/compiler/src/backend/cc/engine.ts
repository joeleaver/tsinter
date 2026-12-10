/* The vendored quickjs-ng builds: its pin and patch digest, the engine
 * archive behind --dynamic (host and cross), and the libregexp objects
 * behind static-build regex support. */
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rename, rm } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { basename, join } from "node:path";
import { execFileAsync, fileExists } from "./exec.js";
import { runtimeSrcDir, type CcDriver, targetPlatform } from "./toolchain.js";

/** The pinned quickjs-ng snapshot under packages/runtime/vendor/quickjs-ng
 * (see vendor/README.md — update both together). Keys the archive cache so
 * a vendor bump can never reuse a stale engine build. */
export const QJS_COMMIT = "3c8f3d68953955950074c41c6e4d999562ae82a7";

/** The vendored engine carries local patches (vendor/README.md), so the
 * commit alone does not name what a native build compiles: the engine
 * archive cache and the binary cache are keyed by the patched source's own
 * digest too, so an edit to quickjs.c can never reuse a stale engine. */
let qjsPatchMemo: string | null = null;

export async function qjsPatchDigest(): Promise<string> {
  qjsPatchMemo ??= createHash("sha256")
    .update(await readFile(join(vendorEngineDir(), "quickjs.c")))
    .update(await readFile(join(vendorEngineDir(), "tsinter_timsort.h")))
    .digest("hex")
    .slice(0, 12);
  return qjsPatchMemo;
}

export function vendorEngineDir(): string {
  return join(runtimeSrcDir(), "..", "vendor", "quickjs-ng");
}

/** The engine archive for one flavor, built lazily on the first --dynamic
 * compile (~10s) and cached under vendor/.cache/<commit>-<flavor>/ — unlike
 * the runtime's own sources (recompiled every build, ~100ms), the engine is
 * far too big to rebuild per compile. The plain flavor is ALWAYS MinSizeRel
 * regardless of the program's optimization level: measured binary delta is
 * ~620KB vs ~900KB at -O2, and eval-in-an-island workloads don't earn the
 * difference. The asan flavor (Debug + QJS_ENABLE_ASAN) exists so the
 * sanitized test lane checks engine interop under instrumentation.
 *
 * Concurrency: parallel first builds (e.g. test workers) each build in a
 * private temp dir and publish with an atomic rename — first one wins,
 * losers discard their work and use the winner's archive.
 *
 * SCRIPTC_TARGET adds a per-target cache flavor built WITHOUT CMake (the
 * mbedTLS recipe): the qjs library target is just four TUs
 * (QJS_ENGINE_SOURCES) compiled with `zig cc -target <triple>` under the
 * same flags CMake's MinSizeRel/Debug+ASan configurations apply, packed
 * with `zig ar`. Host builds keep the exact historical CMake recipe. */
export async function ensureEngineArchive(sanitize: boolean, driver: CcDriver): Promise<string> {
  const flavor = `${sanitize ? "asan" : "plain"}${driver.target !== null ? `-${driver.target}` : ""}`;
  const vendor = vendorEngineDir();
  const cacheRoot = join(vendor, "..", ".cache");
  const cacheDir = join(cacheRoot, `${QJS_COMMIT.slice(0, 12)}-${await qjsPatchDigest()}-${flavor}`);
  const archive = join(cacheDir, "libqjs.a");
  if (await fileExists(archive)) return archive;
  if (driver.target !== null) return buildEngineArchiveCross(sanitize, driver, cacheRoot, cacheDir);

  await mkdir(cacheRoot, { recursive: true });
  const buildDir = await mkdtemp(join(cacheRoot, `build-${flavor}-`));
  const stageDir = `${buildDir}.stage`;
  try {
    const configureArgs = [
      "-S", vendor,
      "-B", buildDir,
      ...(sanitize
        ? ["-DCMAKE_BUILD_TYPE=Debug", "-DQJS_ENABLE_ASAN=ON"]
        : ["-DCMAKE_BUILD_TYPE=MinSizeRel"]),
      "-DQJS_BUILD_EXAMPLES=OFF",
      "-DQJS_ENABLE_INSTALL=OFF",
    ];
    try {
      await execFileAsync("cmake", configureArgs);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        throw new Error(
          "--dynamic builds the embedded engine once with CMake, which was not found on PATH.\n" +
            "Install cmake (e.g. `brew install cmake`) and retry. Static builds do not need it.",
        );
      }
      throw new Error(
        `cmake failed configuring the embedded engine (${vendor}).\n\n` +
          `${(err as { stderr?: string }).stderr ?? String(err)}`,
      );
    }
    await execFileAsync("cmake", [
      "--build", buildDir,
      "--target", "qjs",
      `-j${availableParallelism()}`,
    ]);
    // Publish only the archive, atomically: rename fails if a concurrent
    // build won the race, and the winner's archive is just as good.
    await mkdir(stageDir);
    await copyFile(join(buildDir, "libqjs.a"), join(stageDir, "libqjs.a"));
    await rename(stageDir, cacheDir).catch(() => undefined);
  } finally {
    await rm(buildDir, { recursive: true, force: true });
    await rm(stageDir, { recursive: true, force: true });
  }
  return archive;
}

/** The qjs library target's source list (CMakeLists.txt `qjs_sources` with
 * QJS_BUILD_LIBC off — cutils is header-only): the cross-build recipe
 * compiles exactly these. */
const QJS_ENGINE_SOURCES = ["dtoa.c", "libregexp.c", "libunicode.c", "quickjs.c"];

/** The engine archive for a CROSS target, per-TU `zig cc` compiles + `zig
 * ar` (no CMake — the mbedTLS recipe). The flags mirror what the CMake
 * configurations apply to the qjs library target: gnu11 (CMAKE_C_EXTENSIONS
 * ON), hidden visibility, -funsigned-char, -DQUICKJS_NG_BUILD and
 * -D_GNU_SOURCE (qjs_defines; linux targetArgs already carry the latter),
 * then MinSizeRel (-Os -DNDEBUG) for plain or Debug+QJS_ENABLE_ASAN
 * (-O0 -ggdb -fno-omit-frame-pointer -fsanitize=address
 * -fno-sanitize-recover=all) for asan. Same atomic-rename publish as every
 * vendor cache. */
async function buildEngineArchiveCross(sanitize: boolean, driver: CcDriver, cacheRoot: string, cacheDir: string): Promise<string> {
  const vendor = vendorEngineDir();
  const archive = join(cacheDir, "libqjs.a");
  const arArgv = [...driver.argv.slice(0, 1), "ar"];
  const cflags = [
    "-std=gnu11",
    ...driver.targetArgs,
    "-fvisibility=hidden",
    "-funsigned-char",
    "-DQUICKJS_NG_BUILD",
    "-D_GNU_SOURCE",
    // CMake's qjs_defines on WIN32 (quickjs.c's own _WIN32 arms cover the
    // rest — timezoneapi, intrin, cutils.h's _msize usable-size probe).
    ...(targetPlatform(driver) === "win32" ? ["-DWIN32_LEAN_AND_MEAN", "-D_WIN32_WINNT=0x0601"] : []),
    ...(sanitize
      ? ["-O0", "-ggdb", "-fno-omit-frame-pointer", "-fsanitize=address", "-fno-sanitize-recover=all", "-DQJS_ENABLE_ASAN"]
      : ["-Os", "-DNDEBUG"]),
    "-I", vendor,
  ];
  await mkdir(cacheRoot, { recursive: true });
  const buildDir = await mkdtemp(join(cacheRoot, `build-qjs-${driver.target ?? "host"}-`));
  try {
    const width = Math.min(QJS_ENGINE_SOURCES.length, availableParallelism());
    for (let i = 0; i < QJS_ENGINE_SOURCES.length; i += width) {
      await Promise.all(
        QJS_ENGINE_SOURCES.slice(i, i + width).map((src) =>
          execFileAsync(
            driver.argv[0] ?? "clang",
            [...driver.argv.slice(1), ...cflags, "-c", join(vendor, src), "-o", join(buildDir, `${basename(src, ".c")}.o`)],
            { cwd: buildDir },
          ),
        ),
      );
    }
    await execFileAsync(arArgv[0] ?? "ar", [...arArgv.slice(1), "rcs", join(buildDir, "libqjs.a"), ...QJS_ENGINE_SOURCES.map((s) => join(buildDir, `${basename(s, ".c")}.o`))]);
    // Atomic publish: rename fails if a concurrent build won the race, and
    // the winner's archive is just as good.
    const stageDir = `${buildDir}.stage`;
    await mkdir(stageDir);
    await copyFile(join(buildDir, "libqjs.a"), join(stageDir, "libqjs.a"));
    await rename(stageDir, cacheDir).catch(async () => {
      await rm(stageDir, { recursive: true, force: true });
    });
  } finally {
    await rm(buildDir, { recursive: true, force: true });
  }
  return archive;
}

/** The vendor sources behind static-build regex support: quickjs-ng's
 * libregexp and its unicode tables (cutils is header-only). Deliberately
 * NOT the engine — a regex-using static binary links ~110KB of matcher,
 * never the ~620KB island. */
const LRE_SOURCES = ["libregexp.c", "libunicode.c"];

/** The libregexp objects for one flavor, compiled lazily on the first
 * regex-using static build (~1s) and cached like the engine archive —
 * vendor/.cache/<commit>-lre-<flavor>/*.o — with the same atomic-rename
 * publish (parallel first builds race safely; losers discard their work).
 * Plain is -Os (size class matters: the regex fence pins regex-using
 * binaries well under the engine class); asan matches the final link so
 * the sanitized lane instruments the matcher too. Cross targets get their
 * own flavor directory, compiled with the SCRIPTC_CC driver and its target
 * args — libregexp/libunicode are plain C11, so the cross story is exactly
 * the runtime sources' (no host-built inputs); vendored SOURCES are
 * untouched, only the build wiring knows about targets. */
export async function ensureLreObjects(sanitize: boolean, driver: CcDriver): Promise<string[]> {
  // The flavor keys the DRIVER as well as the target: a zig-cc-built object
  // set must never be handed to a clang link (or vice versa) off a shared
  // cache directory — the historical `lre-plain`/`lre-asan` names stay
  // clang's alone.
  const flavor =
    (sanitize ? "asan" : "plain") +
    (driver.argv.length === 1 && driver.argv[0] === "clang" ? "" : "-zigcc") +
    (driver.target !== null ? `-${driver.target}` : "");
  const vendor = vendorEngineDir();
  const cacheRoot = join(vendor, "..", ".cache");
  const cacheDir = join(cacheRoot, `${QJS_COMMIT.slice(0, 12)}-lre-${flavor}`);
  const objects = LRE_SOURCES.map((f) => join(cacheDir, f.replace(/\.c$/, ".o")));
  if ((await Promise.all(objects.map(fileExists))).every(Boolean)) return objects;

  await mkdir(cacheRoot, { recursive: true });
  const buildDir = await mkdtemp(join(cacheRoot, `build-lre-${flavor}-`));
  try {
    // One -c per invocation: zig's COFF driver rejects multiple -c inputs
    // in a single command ("coff does not support linking multiple
    // objects"); per-file compiles produce the identical objects on every
    // target.
    for (const f of LRE_SOURCES) {
      await execFileAsync(
        driver.argv[0] ?? "clang",
        [
          ...driver.argv.slice(1),
          "-std=c11",
          ...driver.targetArgs,
          ...(sanitize ? ["-O1", "-fsanitize=address"] : ["-Os"]),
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
