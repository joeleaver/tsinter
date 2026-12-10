/* compileC: one C program compiled and linked with the runtime. */
import { createHash } from "node:crypto";
import { chmod, copyFile, mkdir, readFile, rename, utimes } from "node:fs/promises";
import { join } from "node:path";
import { cacheRootDir, ccVersionOnce, runtimeFingerprint, ensureRuntimeObjects, pruneCache } from "./cache.js";
import { vendorEngineDir, ensureEngineArchive, ensureLreObjects } from "./engine.js";
import { execFileAsync } from "./exec.js";
import { RUNTIME_SOURCES } from "./lib-archive.js";
import { type CcOptions, CcCompileError } from "./options.js";
import { runtimeSrcDir, resolveCc, targetPlatform } from "./toolchain.js";
import {
  vendorZlibDir,
  ensureZlibObjects,
  ensureIeee754Object,
  ensureRegexEngineObject,
  vendorCurlDir,
  ensureCurlStub,
  vendorTlsDir,
  ensureTlsArchive,
} from "./vendor-objects.js";

/** Compiles one C program together with the runtime sources.
 * Without a cache dir (the production default), the runtime (a dozen small
 * files) is recompiled on every build in one historical clang invocation —
 * no cached-archive staleness bugs. --dynamic additionally compiles
 * scr_island.c under SCR_DYNAMIC and links the cached engine archive (built
 * lazily, see above); regex-using programs additionally compile scr_regex.c
 * and link libregexp (the cached objects, or the archive's own copy under
 * --dynamic). Without either, the command line is exactly the historical
 * one — regex-free static builds must stay byte-identical.
 *
 * With SCRIPTC_CACHE_DIR set (the test lanes; see the cache block above),
 * unchanged programs skip clang via the binary cache, and misses link the
 * program's own TU against cached per-flavor runtime objects. */
export async function compileC(opts: CcOptions): Promise<void> {
  const rtDir = runtimeSrcDir();
  const dynamic = opts.dynamic ?? false;
  const regex = opts.regex ?? false;
  // fetch's implementation switch: the default is the NATIVE bridge
  // (scr_fetch.c over scr_net + scr_tls + scr_http's client parser +
  // zlib — no libcurl anywhere), which implies the socket units into the
  // link. SCRIPTC_FETCH_CURL=1 keeps the retired curl reference
  // (scr_fetch_curl.c + system libcurl / the linux soname stub)
  // compilable for one release as the flip's reference.
  const fetchOn = opts.fetch ?? false;
  const curlFetch = fetchOn && process.env["SCRIPTC_FETCH_CURL"] === "1";
  const nativeFetch = fetchOn && !curlFetch;
  // The island's node:http/https client bridge: embedded graphs that
  // import those builtins get working clients over the same socket units
  // (native-fetch builds always carry it — scr_fetch_install registers it).
  const netIsland = dynamic && ((opts.netIsland ?? false) || nativeFetch);
  const net = (opts.net ?? false) || nativeFetch || netIsland;
  const http = (opts.http ?? false) || nativeFetch || netIsland;
  const tls = (opts.tls ?? false) || nativeFetch || netIsland;
  const driver = resolveCc();
  if (driver.target !== null) {
    // See the resolveCc block: these inputs are built on and for the HOST
    // (vendored archives, system libs). Regex, zlib, and the engine archive
    // are NOT here: their vendored sources are plain C that ensureLreObjects
    // / ensureZlibObjects / buildEngineArchiveCross compile per target with
    // the driver itself — win32 included (the Windows lane runs the
    // @dynamic corpus and the zlib program against the box's Node). The
    // NATIVE fetch rides the socket units and cross-compiles with them —
    // no gate; only the retired curl REFERENCE (SCRIPTC_FETCH_CURL=1)
    // keeps a linux-only arm (the vendored curl headers + the generated
    // soname stub, ensureCurlStub — win32 has no system libcurl contract
    // to bind at load time). The event-loop units, tls, and dgram cross-compile to Linux
    // AND Windows (scr_platform.h poller + per-target mbedTLS; the
    // loop's win32 arm is WSAPoll, scr_loop_wsapoll.c, and the socket
    // units' win32 arms respell winsock behind POSIX-errno wrappers —
    // scr_net.c/scr_dgram.c/scr_tls.c). The events unit cross-compiles
    // everywhere: its win32 arm is CRT signal() +
    // PeekNamedPipe/WaitForSingleObject probes (scr_events.c), served by
    // the loop's capped win32 idle sleep (scr_async.c).
    const unsupported = (
      [
        // The NATIVE fetch cross-compiles wherever the socket units do
        // (linux and win32 both); only the retired curl reference keeps
        // its linux-only soname-stub arm.
        ["fetch (SCRIPTC_FETCH_CURL)", curlFetch && targetPlatform(driver) !== "linux"],
      ] as const
    )
      .filter(([, on]) => on)
      .map(([name]) => name);
    if (unsupported.length > 0) {
      throw new Error(
        `SCRIPTC_TARGET=${driver.target}: ${unsupported.join(", ")} not supported under a cross target yet ` +
          `(host-built vendor archives / system libs — see docs/linux-port.md).`,
      );
    }
  }
  const engineArchive = dynamic ? await ensureEngineArchive(opts.sanitize ?? false, driver) : null;
  // V8's ieee754.cc as an object: Math's transcendentals in the program, or
  // the engine's Math under --dynamic (scr_island.c overrides it with them).
  const ieee754Object =
    (opts.ieee754 ?? false) || dynamic ? await ensureIeee754Object(opts.sanitize ?? false, driver) : null;
  const tlsArchive = tls ? await ensureTlsArchive(opts.sanitize ?? false, driver) : null;
  // --dynamic + regex shares the archive's libregexp (its host hooks and
  // ours would collide; see scr_regex.c) — the standalone objects are for
  // static builds only.
  const lreObjects = regex && !dynamic ? await ensureLreObjects(opts.sanitize ?? false, driver) : [];
  // The regex engine (static and --dynamic alike: it shares nothing with
  // the engine archive).
  const regexEngineObject = regex ? await ensureRegexEngineObject(opts.sanitize ?? false, driver) : null;
  // The vendored zlib (Node's own) on every target — host builds link it
  // too, never the system `-lz` (see CcOptions.zlib). The native fetch's
  // gzip decoder rides the same objects.
  const zlibObjects =
    (opts.zlib ?? false) || nativeFetch ? await ensureZlibObjects(opts.sanitize ?? false, driver) : [];
  // The libcurl import stub is likewise CROSS-only — host builds keep the
  // exact historical system `-lcurl` link (see CcOptions.fetch). Curl
  // reference builds only.
  const curlStubDir =
    curlFetch && driver.target !== null ? await ensureCurlStub(driver) : null;
  // rt() maps each runtime source's path on the command line: identity for
  // the historical single invocation, cached-.o substitution on cache misses.
  const buildArgs = (rt: (path: string) => string): string[] => [
    "-std=c11",
    ...driver.targetArgs,
    ...(opts.sanitize
      ? ["-O1", "-fsanitize=address", "-DSCR_RC_AUDIT"]
      : ["-O2"]),
    "-fno-math-errno",
    // No fused multiply-add: every float expression in the runtime and the
    // emitted program rounds each operation, as Node's x86-64 build does
    // (clang contracts by default on arm64 -- SEMANTICS.md S100). In
    // lockstep across buildArgs, the cache-miss cflags and the lib archive.
    "-ffp-contract=off",
    // The emitted object model is deliberately type-punned C: a hierarchy
    // upcast is a raw pointer cast, so one object's header (rc, vt) and
    // fields are read and written through BOTH the base and derived struct
    // types (sc_retain_Derived vs sc_release_Base on the same object).
    // C's effective-type rule calls that UB, and clang's TBAA at -O2
    // reorders/elides the rc updates once everything inlines — an upcast
    // identity compare frees the object while a global still owns it.
    // The LLVM backend emits no TBAA metadata, so this flag is also what
    // keeps the two backends' memory semantics identical. Mirrored in the
    // cache-miss cflags below and compileLibArchive — the three option
    // sets must stay in lockstep.
    "-fno-strict-aliasing",
    "-Wno-deprecated-declarations", // ucontext fibers (scr_async.c)
    "-I", rtDir,
    ...RUNTIME_SOURCES.map((f) => rt(join(rtDir, f))),
    // An object, not a source: scr_ieee754.cc is C++ (ensureIeee754Object).
    ...(ieee754Object !== null ? [ieee754Object] : []),
    ...(opts.copying ? [rt(join(rtDir, "scr_copying.c"))] : []),
    // win32 targets compile the libc-shim TU (stpcpy, arc4random_buf,
    // gmtime_r, strcasestr — the _WIN32 block in scr_runtime.h declares
    // them) and link advapi32 (the CSPRNG RtlGenRandom/SystemFunction036,
    // GetUserNameA), iphlpapi (GetAdaptersAddresses behind
    // os.networkInterfaces), and ws2_32 (inet_ntop there; the socket
    // units ride the same import). Never present on the default path, so
    // the historical line cannot change.
    ...(targetPlatform(driver) === "win32"
      ? [rt(join(rtDir, "scr_win.c")), "-ladvapi32", "-liphlpapi", "-lws2_32"]
      : []),
    ...(regex
      ? ["-I", vendorEngineDir(), rt(join(rtDir, "scr_regex.c")), regexEngineObject!, ...lreObjects]
      : []),
    ...(opts.assert || regex || opts.symbol ? [rt(join(rtDir, "scr_assert.c"))] : []),
    ...(opts.inspect ? [rt(join(rtDir, "scr_inspect.c"))] : []),
    ...(opts.dynInvoke ? [rt(join(rtDir, "scr_dyn_invoke.c"))] : []),
    ...(opts.dc ? [rt(join(rtDir, "scr_dc.c"))] : []),
    ...(opts.dynAsync || opts.dynInvoke || opts.dc ? [rt(join(rtDir, "scr_async_dyn.c"))] : []),
    // The zlib UNIT (scr_zlib.c) gates on zlib.* IR use; the vendored
    // objects also serve the native fetch's gzip decoder — spread exactly
    // once.
    ...(zlibObjects.length > 0
      ? ["-I", vendorZlibDir(), ...(opts.zlib ? [rt(join(rtDir, "scr_zlib.c"))] : []), ...zlibObjects]
      : []),
    // The zlib ↔ island bridge: only when BOTH halves are in the build
    // (the scr_inspect_island.c pattern) — the emitted main calls its
    // installer exactly then.
    ...(opts.zlib && opts.dynamic ? [rt(join(rtDir, "scr_zlib_island.c"))] : []),
    ...(opts.events ? [rt(join(rtDir, "scr_events.c")), rt(join(rtDir, "scr_readline.c"))] : []),
    ...(opts.emitter ? [rt(join(rtDir, "scr_events_emitter.c"))] : []),
    // The checked-dynamic HANDLE support unit (listener gate + runtime
    // adapter closures): every referencing unit is one of the emitter or
    // net families (http implies net), so handle-free binaries keep
    // their exact size class.
    ...(opts.emitter || net ? [rt(join(rtDir, "scr_dyn_handle.c"))] : []),
    ...(opts.symbol ? [rt(join(rtDir, "scr_symbol.c"))] : []),
    ...(opts.searchParams ? [rt(join(rtDir, "scr_url_params.c"))] : []),
    ...(opts.qs ? [rt(join(rtDir, "scr_qs.c"))] : []),
    ...(opts.stream ? [rt(join(rtDir, "scr_stream.c"))] : []),
    // The readiness-poller backends (scr_platform.h): kqueue on macOS/BSD,
    // epoll on Linux, WSAPoll on Windows — each TU is empty off its
    // platform, so all three link whenever a poller-using unit does and
    // the others cost nothing (ws2_32 rides the unconditional win32 libs
    // above).
    ...(net || opts.dgram
      ? [
          rt(join(rtDir, "scr_loop_kqueue.c")),
          rt(join(rtDir, "scr_loop_epoll.c")),
          rt(join(rtDir, "scr_loop_wsapoll.c")),
        ]
      : []),
    ...(net ? [rt(join(rtDir, "scr_net.c"))] : []),
    ...(http ? [rt(join(rtDir, "scr_http.c"))] : []),
    ...(opts.http2 ?? false ? [rt(join(rtDir, "scr_http2.c"))] : []),
    ...(opts.dgram ? [rt(join(rtDir, "scr_dgram.c"))] : []),
    ...(opts.watch ? [rt(join(rtDir, "scr_watch.c"))] : []),
    ...(opts.nodeTest ? [rt(join(rtDir, "scr_test.c"))] : []),
    // The CA-store unit rides its own gate OR the tls one: scr_tls.c
    // references its default-set override unconditionally.
    ...(opts.tlsCa || tls ? [rt(join(rtDir, "scr_tls_ca.c"))] : []),
    ...(tlsArchive
      ? [
          "-I", join(vendorTlsDir(), "include"),
          rt(join(rtDir, "scr_tls.c")),
          tlsArchive,
          // mbedTLS's win32 entropy poll is BCryptGenRandom (bcrypt.h) —
          // an import the unconditional win32 libs above don't carry.
          // Never present on the default path, so the historical TLS
          // link line cannot change.
          ...(targetPlatform(driver) === "win32" ? ["-lbcrypt"] : []),
        ]
      : []),
    ...(engineArchive
      ? [
          "-DSCR_DYNAMIC",
          "-I", vendorEngineDir(),
          rt(join(rtDir, "scr_island.c")),
          rt(join(rtDir, "scr_web.c")),
          // The one unit referencing BOTH the island and the inspect
          // engine (insp.jsval): linked exactly when both halves are.
          ...(opts.inspect ? [rt(join(rtDir, "scr_inspect_island.c"))] : []),
          // fetch: the NATIVE bridge by default (its socket/tls/zlib
          // dependencies joined the link above); the curl REFERENCE
          // (SCRIPTC_FETCH_CURL=1) keeps the historical system -lcurl /
          // linux soname-stub arms for one release.
          ...(nativeFetch ? [rt(join(rtDir, "scr_fetch.c"))] : []),
          // The island's node:http/https CLIENT bridge (scr_net_island.c):
          // the one TU referencing both the socket units and the engine —
          // compiled beside the native fetch (scr_fetch_install registers
          // it) and whenever the embedded graph imports node:http/https
          // (the emitted main calls scr_net_island_install exactly then).
          ...(netIsland ? [rt(join(rtDir, "scr_net_island.c"))] : []),
          ...(curlFetch
            ? curlStubDir !== null
              ? ["-I", join(vendorCurlDir(), "include"), rt(join(rtDir, "scr_fetch_curl.c")), `-L${curlStubDir}`, "-lcurl"]
              : [rt(join(rtDir, "scr_fetch_curl.c")), "-lcurl"]
            : []),
          engineArchive,
          // Linux's libm is appended after every input below for GNU ld's
          // left-to-right archive resolution. Other dynamic targets keep
          // the historical engine-adjacent spelling.
          ...(driver.linkArgs.includes("-lm") ? [] : ["-lm"]),
          // ld64 dead-stripping claws back a chunk of the engine archive;
          // harmless elsewhere but only spelled this way on macOS. Keyed on
          // the TARGET platform (= the host on the default path, where this
          // expression is byte-identical to the historical one).
          ...(targetPlatform(driver) === "darwin" ? ["-Wl,-dead_strip"] : []),
          // The PE stack reserve, pinned to the 8MB POSIX main-stack
          // geometry ISL_MAIN_STACK_BUDGET is sized against (4MB engine
          // budget + 4MB excursion margin) — quickjs-ng's own CMake makes
          // the same 8MB choice on Windows. Not left to the driver:
          // classic mingw ld defaults to 2MB (which the budget would blow
          // straight past); zig's lld happens to default to 16MB today,
          // but that is nobody's contract.
          ...(targetPlatform(driver) === "win32" ? ["-Wl,--stack,8388608"] : []),
        ]
      : []),
    // A .ll program TU (the LLVM backend) deliberately carries no target
    // triple (byte-stable output; clang supplies the host/SCRIPTC_TARGET
    // triple exactly as it does for .c) — silence the -Woverride-module
    // note about that. Never present for .c inputs, so the historical C
    // command line cannot change by a byte.
    ...(opts.cPath.endsWith(".ll") ? ["-Wno-override-module"] : []),
    opts.cPath,
    ...(opts.linkInputs ?? []),
    ...(opts.systemLibraries ?? []).map((name) => `-l${name}`),
    // glibc keeps libm separate from libc. This must trail the generated
    // program and every native FFI input because GNU ld resolves archives
    // from left to right.
    ...driver.linkArgs,
    "-o", opts.outPath,
  ];
  const ccName = driver.argv.join(" ");
  const runClang = async (args: string[]): Promise<void> => {
    try {
      await execFileAsync(driver.argv[0] ?? "clang", [...driver.argv.slice(1), ...args]);
    } catch (err) {
      const stderr = (err as { stderr?: string }).stderr ?? String(err);
      const guidance =
        (opts.linkInputs?.length ?? 0) > 0 ||
        (opts.systemLibraries?.length ?? 0) > 0
          ? "This build includes native FFI link inputs. Check that every symbol and system library exists, " +
            "that archive/object ordering is correct, and that each input matches the selected target."
          : `This is a scriptc bug (generated C should always compile) unless ` +
            `${ccName} itself is missing/broken.`;
      throw new CcCompileError(
        ccName,
        stderr,
        `${ccName} failed compiling ${opts.cPath}.\n` +
          `${guidance}\n\n${stderr}`,
      );
    }
  };

  const root = cacheRootDir();
  if (root === null) {
    // The exact historical command line, byte for byte.
    await runClang(buildArgs((p) => p));
    return;
  }

  const [cv, fingerprint, cBytes, linkBytes] = await Promise.all([
    ccVersionOnce(driver.argv),
    runtimeFingerprint(rtDir),
    readFile(opts.cPath),
    Promise.all((opts.linkInputs ?? []).map((path) => readFile(path))),
  ]);
  // The key sees the full command line with the two program-specific paths
  // normalized out (their CONTENT is what matters: the C bytes are hashed,
  // the out path is where the result lands). Runtime and vendor paths stay
  // verbatim — their contents are covered by the fingerprint and the pin.
  const identityArgs = buildArgs((p) => p).map((a) =>
    a === opts.cPath ? "<program.c>" : a === opts.outPath ? "<out>" : a,
  );
  const key = createHash("sha256")
    .update("bin-v1\0")
    // The driver spelling joins the version string: `zig cc --version`
    // reports the clang underneath and could otherwise collide with a
    // same-version host clang.
    .update(ccName).update("\0")
    .update(cv).update("\0")
    .update(fingerprint).update("\0")
    .update(identityArgs.join("\x1f")).update("\0")
    .update(cBytes);
  for (const bytes of linkBytes) key.update("\0ffi-link\0").update(bytes);
  const keyHex = key
    .digest("hex");
  const binDir = join(root, "bin");
  const cachedBin = join(binDir, keyHex);
  try {
    // NEVER copy over outPath in place: overwriting an already-executed
    // signed binary invalidates the kernel's per-vnode code-signature cache
    // on macOS and the next exec dies with SIGKILL. Copy to a fresh inode
    // and rename it into place instead.
    const tmpOut = `${opts.outPath}.hit-${process.pid}-${Math.random().toString(36).slice(2)}`;
    await copyFile(cachedBin, tmpOut);
    await chmod(tmpOut, 0o755);
    await rename(tmpOut, opts.outPath);
    const now = new Date();
    await utimes(cachedBin, now, now).catch(() => undefined); // LRU bump
    return; // hit: clang skipped entirely
  } catch {
    /* miss — build below, then publish */
  }

  // Miss: link the program's own TU against cached per-flavor runtime
  // objects. cflags reproduces exactly the option set every TU sees in the
  // single invocation (the clang driver applies all options to all inputs).
  const cflags = [
    "-std=c11",
    ...driver.targetArgs,
    ...(opts.sanitize
      ? ["-O1", "-fsanitize=address", "-DSCR_RC_AUDIT"]
      : ["-O2"]),
    "-fno-math-errno",
    // No fused multiply-add: every float expression in the runtime and the
    // emitted program rounds each operation, as Node's x86-64 build does
    // (clang contracts by default on arm64 -- SEMANTICS.md S100). In
    // lockstep across buildArgs, the cache-miss cflags and the lib archive.
    "-ffp-contract=off",
    "-fno-strict-aliasing", // the emitted object model type-puns — see buildArgs
    "-Wno-deprecated-declarations",
    "-I", rtDir,
    ...(regex || dynamic ? ["-I", vendorEngineDir()] : []),
    ...(zlibObjects.length > 0 ? ["-I", vendorZlibDir()] : []),
    ...(curlStubDir !== null ? ["-I", join(vendorCurlDir(), "include")] : []),
    ...(tlsArchive !== null ? ["-I", join(vendorTlsDir(), "include")] : []),
    ...(dynamic ? ["-DSCR_DYNAMIC"] : []),
  ];
  // Collect the runtime sources this build actually compiles (the same
  // conditionals as the command line, by construction).
  const rtInputs: string[] = [];
  buildArgs((p) => {
    rtInputs.push(p);
    return p;
  });
  let objects: Map<string, string> | null = null;
  try {
    objects = await ensureRuntimeObjects(root, driver.argv, cflags, rtInputs, `obj-v1\0${ccName}\0${cv}\0${fingerprint}\0`);
  } catch {
    objects = null; // cache trouble is never a build failure
  }
  await runClang(buildArgs((p) => objects?.get(p) ?? p));
  try {
    await mkdir(binDir, { recursive: true });
    const tmp = join(binDir, `.tmp-${keyHex.slice(0, 8)}-${process.pid}-${Math.random().toString(36).slice(2)}`);
    await copyFile(opts.outPath, tmp);
    await chmod(tmp, 0o755);
    await rename(tmp, cachedBin);
    await pruneCache(root);
  } catch {
    /* publishing is best-effort */
  }
}
