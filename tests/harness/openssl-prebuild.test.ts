/* Which vitest runs build the vendored OpenSSL before any test starts
 * (openssl-prebuild.ts): the full suite and CI's file-sharded step, runs
 * whose file filters select a test that links TLS on the wasm-native lane,
 * and SCRIPTC_OSSL_PREBUILD's override; never watch mode, a -t run or a run
 * of other files. */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { TLS_TEST_FILES, wantsPrebuild } from "./openssl-prebuild.js";
import { cliSelection } from "./suite-lock.mjs";

const repo = join(import.meta.dirname, "..", "..");
const sel = (args: string[]) => cliSelection(args);
const none = {} as NodeJS.ProcessEnv;

describe("openssl prebuild selection", () => {
  test("OP-01: full and file-sharded runs prebuild; watch and -t runs do not", () => {
    expect(wantsPrebuild(sel(["run"]), none)).toBe(true);
    expect(wantsPrebuild(sel(["run", "--shard=1/3", "--exclude=tests/harness/server.test.ts"]), none)).toBe(true);
    expect(wantsPrebuild(sel(["run", "--shard", "2/3"]), none)).toBe(true);
    expect(wantsPrebuild(sel([]), none)).toBe(false);
    expect(wantsPrebuild(sel(["watch"]), none)).toBe(false);
    expect(wantsPrebuild(sel(["run", "-t", "tls-echo"]), none)).toBe(false);
  });

  test("OP-02: file filters prebuild only when they select a TLS test file", () => {
    expect(wantsPrebuild(sel(["run", "tests/harness/server.test.ts"]), none)).toBe(true);
    expect(wantsPrebuild(sel(["run", "server"]), none)).toBe(true);
    expect(wantsPrebuild(sel(["run", "./tests/harness/wasmnative-differential.test.ts", "-t", "x"]), none)).toBe(true);
    expect(wantsPrebuild(sel(["run", join(repo, "packages/compiler/test/openssl-vendor.test.ts")]), none)).toBe(true);
    expect(wantsPrebuild(sel(["run", "tests/harness/coverage.test.ts", "tests/harness/server.test.ts"]), none)).toBe(true);
    expect(wantsPrebuild(sel(["run", "packages/compiler/test/build-once.test.ts"]), none)).toBe(false);
    expect(wantsPrebuild(sel(["run", "tests/harness/wasm-differential.test.ts"]), none)).toBe(false);
  });

  test("OP-03: SCRIPTC_OSSL_PREBUILD overrides the selection", () => {
    expect(wantsPrebuild(sel(["run", "packages/compiler/test/build-once.test.ts"]), { SCRIPTC_OSSL_PREBUILD: "1" })).toBe(true);
    expect(wantsPrebuild(sel(["run"]), { SCRIPTC_OSSL_PREBUILD: "0" })).toBe(false);
  });

  test("OP-04: every listed TLS test file exists", () => {
    for (const f of TLS_TEST_FILES) expect(existsSync(join(repo, f)), f).toBe(true);
  });
});
