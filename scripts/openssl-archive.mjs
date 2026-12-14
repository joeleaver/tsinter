#!/usr/bin/env node
/* The wasm-native lane's vendored OpenSSL archive, for CI's cache
 * (.github/actions/linux-toolchain, input `openssl`).
 *
 *   node scripts/openssl-archive.mjs --dir-name   # print the cache dir's name
 *   node scripts/openssl-archive.mjs --build      # build it unless cached
 *
 * The name is the one backend/openssl-build.ts caches the archive under,
 * `openssl-<version>-<key>-<flavor>`, computed by the same code: the key
 * covers the build recipe (flags, defines, include dirs, the prefix header),
 * the compiler's and archiver's identity and the vendored tree's digest, so
 * a cache entry restored under it is exactly what the tests would build.
 * The driver is the lane's own (resolveCc: clang, or SCRIPTC_CC /
 * SCRIPTC_TARGET's). Runs from packages/compiler/dist (`pnpm build` first). */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { resolveCc } = await import(join(root, "packages/compiler/dist/backend/cc/toolchain.js"));
const { ensureOpensslArchive, opensslCacheDirName } = await import(join(root, "packages/compiler/dist/backend/openssl-build.js"));

const mode = process.argv[2];
const driver = resolveCc();
if (mode === "--dir-name") {
  console.log(await opensslCacheDirName(driver));
} else if (mode === "--build") {
  const started = Date.now();
  const archive = await ensureOpensslArchive(driver);
  console.log(`${archive} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
} else {
  console.error("usage: node scripts/openssl-archive.mjs --dir-name | --build");
  process.exit(2);
}
