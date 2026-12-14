import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";
import { LEGACY_LANES, LEGACY_ONLY } from "./tests/harness/legacy-lanes.js";

// Compiled-binary + oracle caches for the test lanes (see cc.ts's cache block
// and tests/harness/README.md). Workers inherit SCRIPTC_CACHE_DIR from here;
// SCRIPTC_NO_CACHE=1 in the caller's environment bypasses every cache in both
// directions (no reads, no writes). Production CLI builds never see this —
// caching is opt-in via the env var, and only vitest sets it.
const cacheDir =
  process.env["SCRIPTC_CACHE_DIR"] ??
  fileURLToPath(new URL("./node_modules/.cache/scriptc-tests/cas", import.meta.url));

// Contention control for concurrent agents: SCRIPTC_TEST_WORKERS caps the vitest
// worker pool (the default — all cores — is unchanged when unset). Full-suite
// runs additionally queue behind an advisory lock; see suite-lock.mjs.
const workers = process.env["SCRIPTC_TEST_WORKERS"];

export default defineConfig({
  resolve: {
    alias: {
      // Tests run against compiler source directly — no build step needed.
      "@tsinter/compiler": fileURLToPath(
        new URL("./packages/compiler/src/index.ts", import.meta.url),
      ),
    },
  },
  test: {
    include: [
      "tests/harness/**/*.test.ts",
      "packages/*/src/**/*.test.ts",
      "packages/*/test/**/*.test.ts",
    ],
    // The legacy C/LLVM lanes are not tested by default: their legacy-only
    // files are excluded here and their cases in mixed files skip.
    // SCRIPTC_LEGACY_LANES=1 brings both back. The list, with a reason per
    // file, is tests/harness/legacy-lanes.ts.
    exclude: [...configDefaults.exclude, ...(LEGACY_LANES ? [] : Object.keys(LEGACY_ONLY))],
    // Differential tests spawn clang + binaries; give them room. 300s is a
    // hang detector, not a performance bound: under a merge gate sharing
    // the box with lane compiles, a legitimately compile-heavy corpus
    // entry can starve past 120s (1751 timed out twice on 2026-07-20 while
    // passing in 3s isolated and uncached).
    //
    // A test may also hold its worker's event loop for over a minute: the
    // frontend drives tsgo through TypeScript 7's synchronous API (blocking
    // pipe reads), and many rows run Node or clang through spawnSync. That
    // needs vitest >= 4. Vitest 3.2 gave every worker-to-main RPC a fixed 60s
    // timer, and it fired as soon as a long synchronous span ended, ahead of
    // the reply already waiting: "Timeout calling onTaskUpdate" on runs where
    // every test passed (GH #281). Vitest 4.0 removed that timer (upstream
    // PR 8297, issue 8164).
    testTimeout: 300_000,
    hookTimeout: 300_000,
    env: { SCRIPTC_CACHE_DIR: cacheDir },
    ...(workers !== undefined && workers !== "" ? { maxWorkers: Number(workers) } : {}),
    globalSetup: ["./tests/harness/suite-lock.mjs"],
  },
});
