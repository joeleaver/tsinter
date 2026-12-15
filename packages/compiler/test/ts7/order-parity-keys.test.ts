/* Every order-parity entry has a recorded baseline (GH #593).
 *
 * order-parity.test.ts's default lane samples about 1 in 40 plain corpus
 * files, and the PR tier runs it only when a PR edits it, so a new fixture
 * with no key in baselines/order-parity.json used to merge and turn the
 * landing tier red (#578, fixed by #592). This file is a key lookup only —
 * no tsgo — and ci-pr.yml's static job runs it on every PR. To add the
 * missing keys, follow NEW FIXTURE in order-parity.test.ts's header. */

import { expect, test } from "vitest";
import { allEntries, missingBaselines, readBaseline, repoRoot } from "./order-parity-entries.js";

test("every order-parity entry has a recorded baseline", () => {
  const entries = allEntries();
  // A glob that silently matched nothing would make this vacuous.
  expect(entries.length).toBeGreaterThan(1000);
  const missing = missingBaselines(entries, readBaseline().entries);
  expect(
    missing,
    "entries with no key in packages/compiler/test/ts7/baselines/order-parity.json — " +
      "record them as NEW FIXTURE in order-parity.test.ts's header says",
  ).toEqual([]);
});

test("missingBaselines names an entry whose key is absent", () => {
  const a = `${repoRoot}/tests/corpus/a.ts`;
  const b = `${repoRoot}/tests/diagnostics/b.ts`;
  expect(missingBaselines([a, b], { "<repo>/tests/corpus/a.ts": {} })).toEqual(["tests/diagnostics/b.ts"]);
  // Only the record's own keys count.
  const inherited = Object.create({ "<repo>/tests/corpus/a.ts": {} }) as Record<string, unknown>;
  expect(missingBaselines([a], inherited)).toEqual(["tests/corpus/a.ts"]);
});
