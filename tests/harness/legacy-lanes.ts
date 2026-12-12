/* The legacy C and LLVM lanes are not tested by default.
 *
 * The C and LLVM backends, the legacy library mode and FFI were deleted
 * from the compiler at milestone N4 (PR 3); their C runtime
 * (packages/runtime/src/scr_*) and the files below go in a later N4 PR.
 * Until then they may break without blocking anything (Joe, 2026-11-02). The suite tests the
 * WasmGC lanes (wasm, wasm-native) and the frontend.
 *
 * This file is the ONE place that says what that means:
 *   - LEGACY_ONLY: files whose job is building or running C/LLVM binaries,
 *     or the C runtime. vitest.config.ts excludes them.
 *   - LEGACY_MIXED: files that keep running but skip their C/LLVM cases
 *     (each file gates those cases on LEGACY_LANES, or filters its lane
 *     list through `modernLanes`).
 * `SCRIPTC_LEGACY_LANES=1` brings every file and case back. Paths are
 * relative to the repo root. */

export const LEGACY_LANES = process.env["SCRIPTC_LEGACY_LANES"] === "1";

/** Excluded unless SCRIPTC_LEGACY_LANES=1 — one line of reason each. */
export const LEGACY_ONLY: Readonly<Record<string, string>> = {
  // ── tests/harness ──────────────────────────────────────────────────────
  "tests/harness/differential.test.ts": "the corpus on the C-reference lane (--backend c)",
  "tests/harness/llvm-differential.test.ts": "the corpus on the LLVM lane",
  "tests/harness/server.test.ts": "net/http server fixtures as default-lane (llvm/c) binaries",
  "tests/harness/fetch.test.ts": "fetch fixtures as default-lane (llvm/c) binaries; the wasm lanes run them in wasm-differential and wasmnative-host-rows",
  "tests/harness/node-test.test.ts": "node:test fixtures on the C lane (spec-reporter pins written against it)",
  "tests/harness/npm.test.ts": "npm fixtures as default-lane --dynamic binaries (the C island)",
  "tests/harness/vercel-e2e.test.ts": "the real vercel CLI as a default-lane --dynamic binary (also needs a local install)",
  "tests/harness/prettier-e2e.test.ts": "the real prettier CLI as a default-lane --dynamic binary (also needs a local install)",
  "tests/harness/island.test.ts": "the C runtime's island bridge, fibers and emitted-C size classes",
  "tests/harness/inheritance.test.ts": "greps the emitted C for vtable machinery",
  // ── packages/runtime/test: the C runtime's own unit tests ──────────────
  "packages/runtime/test/array.test.ts": "C runtime unit test (scr_array.c)",
  "packages/runtime/test/bytes.test.ts": "C runtime unit test (scr_bytes.c, scr_zlib.c)",
  "packages/runtime/test/closure.test.ts": "C runtime unit test (scr_closure.c)",
  "packages/runtime/test/inspect.test.ts": "C runtime unit test (scr_inspect.c)",
  "packages/runtime/test/json.test.ts": "C runtime unit test (scr_json.c)",
  "packages/runtime/test/lib.test.ts": "C runtime unit test (scr_lib.c)",
  "packages/runtime/test/map.test.ts": "C runtime unit test (scr_map.c)",
  "packages/runtime/test/number.test.ts": "C runtime unit test (scr_number.c)",
  "packages/runtime/test/path.test.ts": "C runtime unit test (scr_path.c)",
  "packages/runtime/test/process-tail.test.ts": "C runtime unit test (scr_lib.c process surface)",
  "packages/runtime/test/regex.test.ts": "C runtime unit test (scr_regex.c)",
  "packages/runtime/test/runtime.test.ts": "C runtime smoke (smoke.c)",
  "packages/runtime/test/string.test.ts": "C runtime unit test (scr_string.c)",
  "packages/runtime/test/tonumber.test.ts": "C runtime unit test (scr_number.c ToNumber)",
  "packages/runtime/test/url.test.ts": "C runtime unit test (scr_url.c)",
};

/** Kept, with their C/LLVM cases skipped unless SCRIPTC_LEGACY_LANES=1 — what each skips. */
export const LEGACY_MIXED: Readonly<Record<string, string>> = {
  // ── tests/harness ──────────────────────────────────────────────────────
  "tests/harness/console-io.test.ts": "the c lane; the wasm-native lane runs",
  "tests/harness/dgram.test.ts": "the c lane; the wasm-native lane runs",
  "tests/harness/event-loop.test.ts": "the c lane; the wasm-native lane runs",
  "tests/harness/tz-matrix.test.ts": "the c and llvm binaries; the wasm lane runs",
  "tests/harness/island-inspect.test.ts": "the c and llvm islands; the wasm lane runs (nothing under SCRIPTC_SAN=1)",
  "tests/harness/web-globals.test.ts": "the default-lane (native) island; the wasm lane runs (nothing under SCRIPTC_SAN=1)",
  "tests/harness/deadstrip.test.ts": "the emitted-C grep; the same dead-strip check runs on the IR, and the reached-construct refusals run",
  "tests/harness/regex.test.ts": "the c-lane abort, size and memory pins; the too-many-captures refusal runs on wasm",
  "tests/harness/errors.test.ts": "nothing: every row builds wasm-native instead of --backend c (S117's trap line set aside)",
  "tests/harness/dyncheck.test.ts": "nothing: every row builds wasm-native; the 10 rows where the lanes part (GH #113) pin each lane's own outcome, compared with Node where wasm-native matches it",
  "tests/harness/project-config.test.ts": "the procStream row (refused by the wasm tier); the other compile-and-run rows build wasm-native, not the flagless default",
  "tests/harness/npm-static.test.ts": "nothing: the pilots build wasm-native instead of --backend c / the flagless default",
  "tests/harness/provenance.test.ts": "the island builds (the wasm tier embeds no npm package yet); the source-static build runs on wasm-native",
  "tests/harness/surface-manifest.test.ts": "nothing: listed-static probes build --backend wasm, a backend tier refusal (SC3xxx) counting as lowered",
};

/** A lane list with the legacy lanes ("c", "llvm") dropped unless SCRIPTC_LEGACY_LANES=1. */
export function modernLanes<T extends string>(lanes: readonly T[]): T[] {
  return LEGACY_LANES ? [...lanes] : lanes.filter((l) => l !== "c" && l !== "llvm");
}
