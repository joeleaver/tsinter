/* The runtime source lists (the executable lane's RUNTIME_SOURCES and
 * the library base drawn from it) and library mode's static archive
 * (compileLibArchive). */
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { availableParallelism, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { vendorEngineDir, ensureLreObjects } from "./engine.js";
import { execFileAsync } from "./exec.js";
import { runtimeSrcDir, resolveCc, targetPlatform } from "./toolchain.js";
import { vendorZlibDir, ensureZlibObjects, ensureIeee754Object, ensureRegexEngineObject } from "./vendor-objects.js";

export const RUNTIME_SOURCES = ["scr_number.c", "scr_string.c", "scr_array.c", "scr_bytes.c", "scr_bytes_io.c", "scr_map.c", "scr_closure.c", "scr_object.c", "scr_union.c", "scr_exception.c", "scr_error.c", "scr_console.c", "scr_lib.c", "scr_path.c", "scr_url.c", "scr_json.c", "scr_async.c", "scr_child.c", "scr_cycle.c"];

/* ── library mode: the static-archive artifact ────────────────────────────
 * One `scriptc build --lib` invocation produces <name>.lib.a: the program TU
 * object plus exactly the runtime objects the program's IR gates in, every
 * TU compiled with -DSCR_LIB (the per-flavor discipline that keeps library
 * objects apart from executable-lane objects — here trivially, because library
 * builds compile fresh into the archive and never touch the object cache).
 * The base set narrows from the executable lane's unconditional sources:
 * scr_async.c (fibers, timers, the loop) and scr_child.c drop — the
 * async_free refusal already guarantees nothing references them — and
 * scr_library.c (sink, arena, reset registry, library funnel) joins. The gated
 * units a library may reach are the pure-data ones (regex + the vendored matcher, assert,
 * inspect, symbol, searchParams, emitter+dyn_handle, zlib); every
 * loop-hooked or ambient unit was refused at SC4005 before emission.
 * External-symbol contract: undefined references only to libc/libm — zlib
 * rides the VENDORED per-flavor objects into the archive, the same objects
 * every executable links. */

/** The library base: the executable lane's unconditional sources minus the
 * fiber/loop and child-process units, plus the library-mode TU. */
const LIB_RUNTIME_SOURCES = [
  ...RUNTIME_SOURCES.filter((f) => f !== "scr_async.c" && f !== "scr_child.c"),
  "scr_library.c",
];

export interface LibArchiveOptions {
  /** The program TU (.c or .ll — clang compiles either with -c). */
  cPath: string;
  /** The archive to produce (<name>.lib.a). */
  outPath: string;
  sanitize?: boolean;
  /** IR-detected link gates (the compileC precedent, refusal-narrowed). */
  regex?: boolean;
  assert?: boolean;
  inspect?: boolean;
  symbol?: boolean;
  searchParams?: boolean;
  emitter?: boolean;
  zlib?: boolean;
  copying?: boolean;
  ieee754?: boolean;
}

export async function compileLibArchive(opts: LibArchiveOptions): Promise<void> {
  const rtDir = runtimeSrcDir();
  const driver = resolveCc();
  const sanitize = opts.sanitize ?? false;
  const regex = opts.regex ?? false;
  const lreObjects = regex ? await ensureLreObjects(sanitize, driver) : [];
  const zlibObjects = opts.zlib ? await ensureZlibObjects(sanitize, driver) : [];
  const ieee754Objects = opts.ieee754 ? [await ensureIeee754Object(sanitize, driver)] : [];
  const regexEngineObjects = regex ? [await ensureRegexEngineObject(sanitize, driver)] : [];
  const sources = [
    ...LIB_RUNTIME_SOURCES,
    // win32 targets compile the libc-shim TU into the archive (stpcpy,
    // arc4random_buf — scr_number.c/scr_lib.c/scr_bytes_io.c call them and
    // mingw's CRT has neither), exactly like compileC's unconditional win32
    // arm. The system-DLL imports the shim and scr_lib.c reference
    // (advapi32's CSPRNG/GetUserNameA, iphlpapi's GetAdaptersAddresses,
    // ws2_32's inet_ntop/htonl) stay the EMBEDDER's link line — an archive
    // carries no -l flags. Never present off win32, so host archives
    // cannot change by a byte.
    ...(targetPlatform(driver) === "win32" ? ["scr_win.c"] : []),
    ...(regex ? ["scr_regex.c"] : []),
    ...(opts.assert || regex || opts.symbol ? ["scr_assert.c"] : []),
    ...(opts.inspect ? ["scr_inspect.c"] : []),
    ...(opts.symbol ? ["scr_symbol.c"] : []),
    ...(opts.searchParams ? ["scr_url_params.c"] : []),
    ...(opts.emitter ? ["scr_events_emitter.c", "scr_dyn_handle.c"] : []),
    ...(opts.zlib ? ["scr_zlib.c"] : []),
    ...(opts.copying ? ["scr_copying.c"] : []),
  ];
  const cflags = [
    "-std=c11",
    ...driver.targetArgs,
    ...(sanitize ? ["-O1", "-fsanitize=address", "-DSCR_RC_AUDIT"] : ["-O2"]),
    "-fno-math-errno",
    // No fused multiply-add: every float expression in the runtime and the
    // emitted program rounds each operation, as Node's x86-64 build does
    // (clang contracts by default on arm64 -- SEMANTICS.md S100). In
    // lockstep across buildArgs, the cache-miss cflags and the lib archive.
    "-ffp-contract=off",
    "-fno-strict-aliasing", // the emitted object model type-puns — see compileC's buildArgs
    "-Wno-deprecated-declarations",
    "-DSCR_LIB",
    "-I", rtDir,
    ...(regex ? ["-I", vendorEngineDir()] : []),
    ...(opts.zlib ? ["-I", vendorZlibDir()] : []),
  ];
  const arArgv = driver.argv[0] === "zig" ? [driver.argv[0]!, "ar"] : ["ar"];
  const buildDir = await mkdtemp(join(tmpdir(), "scriptc-lib-"));
  try {
    const objects: string[] = [];
    const compileOne = async (src: string, objName: string): Promise<void> => {
      const obj = join(buildDir, objName);
      const args = [
        ...driver.argv.slice(1),
        ...cflags,
        ...(src.endsWith(".ll") ? ["-Wno-override-module"] : []),
        "-c", src,
        "-o", obj,
      ];
      try {
        await execFileAsync(driver.argv[0] ?? "clang", args);
      } catch (err) {
        const stderr = (err as { stderr?: string }).stderr ?? String(err);
        throw new Error(
          `${driver.argv.join(" ")} failed compiling ${src} for the library archive.\n` +
            `This is a scriptc bug (generated/runtime C should always compile) unless the compiler itself is missing/broken.\n\n${stderr}`,
        );
      }
      objects.push(obj);
    };
    const stem = basename(opts.cPath).replace(/\.(c|ll)$/, "");
    await compileOne(opts.cPath, `${stem}.program.o`);
    const width = Math.min(4, availableParallelism());
    for (let i = 0; i < sources.length; i += width) {
      await Promise.all(sources.slice(i, i + width).map((f) => compileOne(join(rtDir, f), f.replace(/\.c$/, ".o"))));
    }
    objects.push(...lreObjects, ...zlibObjects, ...ieee754Objects, ...regexEngineObjects);
    await rm(opts.outPath, { force: true }); // `ar r` would append into a stale archive
    await mkdir(dirname(opts.outPath), { recursive: true });
    await execFileAsync(arArgv[0] ?? "ar", [...arArgv.slice(1), "rcs", opts.outPath, ...objects]);
  } finally {
    await rm(buildDir, { recursive: true, force: true });
  }
}
