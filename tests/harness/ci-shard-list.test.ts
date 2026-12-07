/* The CI workflows' CASE_SHARDED lists must name exactly the test files that
 * split their cases by SCRIPTC_TEST_SHARD (shard.ts).
 *
 * The sharded workflows run the suite twice per shard: once file-sharded
 * (vitest --shard, with every CASE_SHARDED file excluded) and once
 * case-sharded (SCRIPTC_TEST_SHARD over the CASE_SHARDED files). A
 * case-sharded file missing from the list goes through BOTH splits: it lands
 * in one --shard slice and there runs only that slice's third of its cases,
 * so two thirds of it never run anywhere and nothing reports it. Until
 * 2026-12 the macOS lanes did exactly that to wasm-differential and
 * wasmnative-differential. A listed file that no longer case-shards would
 * instead run whole in all three slices. */
import { globSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

const root = join(import.meta.dirname, "../..");

/** The same globs as vitest.config.ts's `include`. */
const TEST_GLOBS = [
  "tests/harness/**/*.test.ts",
  "packages/*/src/**/*.test.ts",
  "packages/*/test/**/*.test.ts",
];

/** Files that import the case partition (shard.ts) to split their own case
 * list. shard.test.ts imports it only to test it. */
function caseShardedFiles(): string[] {
  const files = new Set<string>();
  for (const glob of TEST_GLOBS) {
    for (const file of globSync(glob, { cwd: root })) {
      if (file === "tests/harness/shard.test.ts") continue;
      const text = readFileSync(join(root, file), "utf8");
      if (/from\s+["'][^"']*\/shard(\.[jt]s)?["']/.test(text)) files.add(file);
    }
  }
  return [...files].sort();
}

function listIn(workflow: string): string[] {
  const text = readFileSync(join(root, ".github/workflows", workflow), "utf8");
  const m = /^\s*CASE_SHARDED:\s*"([^"]*)"\s*$/m.exec(text);
  expect(m, `${workflow} defines CASE_SHARDED on one line`).not.toBeNull();
  return m![1]!.split(/\s+/).filter((f) => f !== "").sort();
}

describe("CI case-sharded file lists", () => {
  const expected = caseShardedFiles();

  test("the scan finds the known case-sharded harnesses", () => {
    expect(expected).toContain("tests/harness/wasm-differential.test.ts");
    expect(expected).toContain("tests/harness/wasmnative-differential.test.ts");
  });

  /** Every workflow that case-shards. The landing tier always does; the
   * release tier will again when its macOS shards return (GH #83). */
  const sharded = readdirSync(join(root, ".github/workflows"))
    .filter((f) => /\.ya?ml$/.test(f) && /^\s*CASE_SHARDED:/m.test(readFileSync(join(root, ".github/workflows", f), "utf8")))
    .sort();

  test("the landing tier case-shards", () => {
    expect(sharded).toContain("ci-landing.yml");
  });

  for (const workflow of sharded) {
    test(`${workflow} lists exactly the files that split their cases`, () => {
      expect(listIn(workflow)).toEqual(expected);
    });
  }
});
