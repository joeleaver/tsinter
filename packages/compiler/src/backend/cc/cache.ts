/* The opt-in build cache (SCRIPTC_CACHE_DIR): the cache root, the
 * compiler-version and runtime fingerprints in its keys, the per-flavor
 * runtime objects and the size-capped LRU sweep. */
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { QJS_COMMIT, qjsPatchDigest } from "./engine.js";
import { execFileAsync, fileExists } from "./exec.js";
import { MBEDTLS_VERSION, ZLIB_VERSION } from "./vendor-objects.js";

/* ------------------- build cache (opt-in via SCRIPTC_CACHE_DIR) ----------------
 * Content-addressed caches that let repeat builds of unchanged programs skip
 * clang entirely — the test lanes' dominant cost. Two keyspaces under the
 * cache root:
 *
 *   bin/<key>       — whole program binaries. key = sha256(clang version,
 *                     runtime fingerprint (every .c/.h in the runtime src dir
 *                     plus the vendor pin QJS_COMMIT), the FULL normalized
 *                     command line, the emitted C bytes). Emitted C is
 *                     byte-stable by project invariant, so unchanged programs
 *                     hit; any flag difference — e.g. the sanitized lane's
 *                     -O1/-fsanitize=address/-DSCR_RC_AUDIT — lands in a
 *                     naturally distinct key. On a hit the cached binary is
 *                     copied and atomically renamed onto outPath (never an
 *                     in-place overwrite — see the hit path) and clang never
 *                     runs; the binary is still EXECUTED live by whoever
 *                     asked for it, so no comparison or sanitizer coverage
 *                     is ever skipped.
 *
 *   obj/<set>/<f>.o — per-flavor runtime objects for cache-miss builds. The
 *                     historical single invocation recompiles every runtime
 *                     TU per program (~1.3s at -O2); with cached objects a
 *                     miss compiles ONLY the program's C and links (~0.15s).
 *                     The clang driver hands every input the same option set,
 *                     so per-TU `-c` compiles with those options plus a final
 *                     link reproduce the single invocation exactly. Object
 *                     compiles go through ccache when it is installed (silent
 *                     fallback when not).
 *
 * Escape hatches, honored in BOTH directions (no reads, no writes): leave
 * SCRIPTC_CACHE_DIR unset (the production default — the CLI never caches unless
 * asked; vitest.config.ts sets it for the test lanes) or set SCRIPTC_NO_CACHE=1.
 * Either way compileC issues the exact historical command line.
 *
 * Eviction: size-capped LRU over the whole cache root (SCRIPTC_CACHE_MAX_MB,
 * default 4096) swept at most once per process after a write; reads bump
 * mtimes. The harness's oracle cache lives under the same root and is swept
 * by the same pass. Cache trouble is never a build failure — every cache
 * error falls back to a real compile. */

export function cacheRootDir(): string | null {
  if (process.env["SCRIPTC_NO_CACHE"] === "1") return null;
  const dir = process.env["SCRIPTC_CACHE_DIR"];
  return dir !== undefined && dir !== "" ? dir : null;
}

const ccVersionMemos = new Map<string, Promise<string>>();

export function ccVersionOnce(argv: string[]): Promise<string> {
  const key = argv.join("\x1f");
  let memo = ccVersionMemos.get(key);
  if (memo === undefined) {
    // cwd: the version probe must not touch the caller's directory —
    // `zig cc --version` (zig 0.16) drops an empty a.o wherever it runs.
    memo = execFileAsync(argv[0] ?? "clang", [...argv.slice(1), "--version"], { cwd: tmpdir() }).then(
      (r) => r.stdout.split("\n", 1)[0] ?? "",
    );
    ccVersionMemos.set(key, memo);
  }
  return memo;
}

let ccacheMemo: Promise<boolean> | null = null;

function ccacheAvailable(): Promise<boolean> {
  ccacheMemo ??= execFileAsync("ccache", ["--version"]).then(
    () => true,
    () => false,
  );
  return ccacheMemo;
}

/** Content hash of every .c/.h in the runtime src dir and its shared/
 * subdir (the headers the C runtime shares with the WasmGC side) plus the
 * vendor pin —
 * everything a binary links that the emitted C bytes don't already cover
 * (npm-embedded C rides inside the emitted C; the engine archive and lre
 * objects are pinned by QJS_COMMIT, the same trust their own caches use).
 * Memoized behind a stat signature so watch-mode edits re-hash. */
let rtFingerprintMemo: { sig: string; hash: string } | null = null;

export async function runtimeFingerprint(rtDir: string): Promise<string> {
  const cOrH = (n: string): boolean => n.endsWith(".c") || n.endsWith(".h");
  const names = [
    ...(await readdir(rtDir)).filter(cOrH),
    ...(await readdir(join(rtDir, "shared"))).filter(cOrH).map((n) => `shared/${n}`),
  ].sort();
  const stats = await Promise.all(names.map((n) => stat(join(rtDir, n))));
  const sig = stats.map((s, i) => `${names[i] ?? ""}:${s.size}:${s.mtimeMs}`).join("|");
  if (rtFingerprintMemo !== null && rtFingerprintMemo.sig === sig) return rtFingerprintMemo.hash;
  const h = createHash("sha256").update(QJS_COMMIT).update(await qjsPatchDigest()).update(MBEDTLS_VERSION).update(ZLIB_VERSION);
  for (const n of names) h.update(n).update("\0").update(await readFile(join(rtDir, n))).update("\0");
  const hash = h.digest("hex");
  rtFingerprintMemo = { sig, hash };
  return hash;
}

/** The cached .o set for one flag flavor, compiled on first need. Concurrent
 * first builds (parallel test workers on a cold cache) may duplicate work;
 * per-file atomic renames make every winner equivalent. */
export async function ensureRuntimeObjects(
  root: string,
  ccArgv: string[],
  cflags: string[],
  sources: string[],
  keyPrefix: string,
): Promise<Map<string, string>> {
  const setKey = createHash("sha256")
    .update(keyPrefix)
    .update(cflags.join("\x1f"))
    .digest("hex")
    .slice(0, 24);
  const objDir = join(root, "obj", setKey);
  const objOf = (src: string): string => join(objDir, `${basename(src, ".c")}.o`);
  const present = await Promise.all(sources.map((s) => fileExists(objOf(s))));
  const missing = sources.filter((_, i) => !present[i]);
  if (missing.length > 0) {
    // ccache wraps only the default clang driver — multi-word drivers
    // (`zig cc`) run bare; their object sets are keyed apart anyway.
    const useCcache = ccArgv.length === 1 && ccArgv[0] === "clang" && (await ccacheAvailable());
    await mkdir(objDir, { recursive: true });
    const tmpDir = await mkdtemp(join(root, "obj", "build-"));
    try {
      // Modest parallelism: a flavor's objects build once, but several cold
      // workers can race here — keep each build's CPU footprint small.
      const width = 4;
      for (let i = 0; i < missing.length; i += width) {
        await Promise.all(
          missing.slice(i, i + width).map(async (src) => {
            const tmpObj = join(tmpDir, `${basename(src, ".c")}.o`);
            const argv = [...(useCcache ? ["ccache"] : []), ...ccArgv, ...cflags, "-c", src, "-o", tmpObj];
            await execFileAsync(argv[0] ?? "clang", argv.slice(1));
            await rename(tmpObj, objOf(src));
          }),
        );
      }
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  }
  return new Map(sources.map((s) => [s, objOf(s)]));
}

/** Size-capped LRU sweep of the whole cache root, at most once per process
 * and only after a write. Oldest-mtime files go first until the tree is back
 * under 75% of the cap; read hits bump mtimes so hot entries survive. */
let pruneDone = false;

export async function pruneCache(root: string): Promise<void> {
  if (pruneDone) return;
  pruneDone = true;
  const capBytes = Number(process.env["SCRIPTC_CACHE_MAX_MB"] ?? "4096") * 1024 * 1024;
  if (!Number.isFinite(capBytes) || capBytes <= 0) return;
  const files: { path: string; size: number; mtimeMs: number }[] = [];
  const walk = async (dir: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const ent of entries) {
      const p = join(dir, ent.name);
      if (ent.isDirectory()) await walk(p);
      else if (ent.isFile()) {
        const s = await stat(p).catch(() => null);
        if (s !== null) files.push({ path: p, size: s.size, mtimeMs: s.mtimeMs });
      }
    }
  };
  await walk(root);
  let total = files.reduce((n, f) => n + f.size, 0);
  if (total <= capBytes) return;
  files.sort((a, b) => a.mtimeMs - b.mtimeMs);
  const recent = Date.now() - 60 * 60 * 1000; // never evict anything a live run may be using
  for (const f of files) {
    if (total <= capBytes * 0.75 || f.mtimeMs > recent) break;
    await unlink(f.path).catch(() => undefined);
    total -= f.size;
  }
}
