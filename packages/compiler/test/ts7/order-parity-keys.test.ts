/* Every order-parity entry has a recorded baseline (GH #593).
 *
 * order-parity.test.ts's default lane samples about 1 in 40 plain corpus
 * files, and the PR tier runs it only when a PR edits it, so a new fixture
 * with no baseline used to merge and turn the
 * landing tier red (#578, fixed by #592). This file is a key lookup only —
 * no tsgo — and ci-pr.yml's static job runs it on every PR. Reading the
 * baselines (one file per entry under baselines/order-parity/) also checks
 * every file there. To add the missing baselines, follow NEW FIXTURE in
 * order-parity.test.ts's header. */

import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test } from "vitest";
import {
  allEntries,
  baselineFileOf,
  missingBaselines,
  parseBaselineFile,
  readBaseline,
  repoRoot,
  writeBaseline,
} from "./order-parity-entries.js";

test("every order-parity entry has a recorded baseline", () => {
  const entries = allEntries();
  // A glob that silently matched nothing would make this vacuous.
  expect(entries.length).toBeGreaterThan(1000);
  const missing = missingBaselines(entries, readBaseline().entries);
  expect(
    missing,
    "entries with no baseline file in packages/compiler/test/ts7/baselines/order-parity/ — " +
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

/* The baseline directory's reader and writer (one file per entry). */
function withDir(files: Record<string, string>, body: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "order-parity-"));
  try {
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
    }
    body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const ok = '{ "order": ["<repo>/tests/corpus/a/main.ts"], "diags": [] }';

test("readBaseline keys each file by its entry path", () => {
  withDir({ "tests/corpus/a.ts.json": ok, "tests/corpus/a/main.ts.json": ok }, (dir) => {
    expect(Object.keys(readBaseline(dir).entries).sort()).toEqual([
      "<repo>/tests/corpus/a.ts",
      "<repo>/tests/corpus/a/main.ts",
    ]);
    expect(baselineFileOf("<repo>/tests/corpus/a/main.ts", dir)).toBe(join(dir, "tests/corpus/a/main.ts.json"));
  });
});

test("readBaseline refuses a stray or broken file, naming it", () => {
  withDir({ "tests/corpus/a.ts": ok }, (dir) => expect(() => readBaseline(dir)).toThrow(/a\.ts: not a baseline file/));
  withDir({ "tests/corpus/a.ts.json": "{" }, (dir) => expect(() => readBaseline(dir)).toThrow(/a\.ts\.json: not JSON/));
  for (const bad of ['{ "order": [] }', '{ "order": [1], "diags": [] }', '{ "order": [], "diags": [], "x": 1 }', "[]", "null"]) {
    expect(() => parseBaselineFile("f.json", bad)).toThrow(/f\.json: not an order-parity baseline/);
  }
});

test("writeBaseline leaves exactly the record: changed, added and removed entries", () => {
  withDir({ "tests/corpus/old.ts.json": ok, "tests/corpus/gone/main.ts.json": ok, "tests/corpus/keep.ts.json": ok }, (dir) => {
    const record = {
      "<repo>/tests/corpus/keep.ts": { order: ["<repo>/tests/corpus/keep.ts"], diags: [] },
      "<repo>/tests/corpus/new/main.ts": { order: [], diags: [] },
    };
    writeBaseline(record, dir);
    expect(readBaseline(dir).entries).toEqual(record);
    // The emptied directory of the removed entry is gone too.
    expect(readdirSync(join(dir, "tests/corpus")).sort()).toEqual(["keep.ts.json", "new"]);
  });
});
