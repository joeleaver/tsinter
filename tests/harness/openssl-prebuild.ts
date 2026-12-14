/* Builds the vendored OpenSSL archive once, before any test starts, for runs
 * that will link it (vitest globalSetup, after suite-lock.mjs).
 *
 * The wasm-native lane links Node's own OpenSSL into every program that uses
 * tls, https or fetch (backend/openssl-build.ts). Cold, that archive is about
 * 1100 TUs: minutes on a 4-vCPU CI runner. Built lazily, its cost landed in
 * whichever test first compiled a TLS program, inside that test's timeout
 * (tls-echo timed out on the Landing tier that way). Here it is built with
 * no timeout, and every test then finds it cached. Concurrent builders (two
 * vitest runs, or a test that still builds lazily) share one build through
 * the lock in backend/build-once.ts.
 *
 * Which runs build it:
 * - SCRIPTC_OSSL_PREBUILD=1 always, =0 never;
 * - a `vitest run` with no file filter and no -t (the full suite, and the
 *   CI tiers' file-sharded step);
 * - a run whose file filters select a file in TLS_TEST_FILES (vitest's own
 *   rule: a filter selects every path containing it).
 * Anything else (watch mode, a -t run, other files) skips it: with a warm
 * cache the check is cheap, but a cold build would slow a run that never
 * links TLS. A filtered run of a file missing from the list still works;
 * its first TLS test builds the archive as before.
 *
 * A failed build does not stop the run: it is reported here, and the tests
 * that need the archive fail with the same error when they build it. */
import { cliSelection } from "./suite-lock.mjs";

/** The test files that compile wasm-native programs using tls, https or
 * fetch (corpus harnesses run the corpus's TLS programs on that lane). */
export const TLS_TEST_FILES: readonly string[] = [
  "tests/harness/server.test.ts",
  "tests/harness/fetch.test.ts",
  "tests/harness/npm.test.ts",
  "tests/harness/wasmnative-differential.test.ts",
  "tests/harness/wasmnative-host-rows.test.ts",
  "packages/compiler/test/openssl-vendor.test.ts",
  "packages/compiler/test/wasm-native.test.ts",
];

/** Whether a run with this CLI selection should prebuild (see the header). */
export function wantsPrebuild(sel: { run: boolean; filters: string[]; namePattern: boolean }, env: NodeJS.ProcessEnv = process.env): boolean {
  if (env["SCRIPTC_OSSL_PREBUILD"] === "1") return true;
  if (env["SCRIPTC_OSSL_PREBUILD"] === "0" || !sel.run) return false;
  if (sel.filters.length === 0) return !sel.namePattern;
  // a relative filter selects the paths containing it; an absolute path
  // or a longer relative one names the file itself
  return sel.filters.some((raw) => {
    const f = raw.replace(/\\/g, "/").replace(/^\.\//, "");
    return TLS_TEST_FILES.some((t) => t.includes(f) || f.endsWith(`/${t}`) || f === t);
  });
}

export default async function setup(): Promise<void> {
  if (!wantsPrebuild(cliSelection())) return;
  const started = Date.now();
  try {
    const { wasmNativeOpensslArchive } = await import("../../packages/compiler/src/backend/wasm-native.js");
    const archive = await wasmNativeOpensslArchive();
    const ms = Date.now() - started;
    if (ms > 2000) console.log(`[scriptc] built the vendored OpenSSL in ${(ms / 1000).toFixed(1)} s: ${archive}`);
  } catch (err) {
    console.error(`[scriptc] building the vendored OpenSSL failed; the tests that link it will report it:\n${String(err)}`);
  }
}
