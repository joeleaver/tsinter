/* The order-parity entry set and its recorded baselines, shared by
 * order-parity.test.ts (which runs each entry through tsgo) and
 * order-parity-keys.test.ts (which only checks that every entry has a
 * recorded baseline). Nothing here starts tsgo, so importing this module is
 * cheap. */

import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ScrDiagnostic } from "../../src/diagnostics/registry/diagnostic.js";

export const repoRoot = join(import.meta.dirname, "../../../..");
export const baselinePath = join(import.meta.dirname, "baselines/order-parity.json");

export interface BaselineEntry {
  order: string[];
  diags: ScrDiagnostic[];
}

export function readBaseline(): { entries: Record<string, BaselineEntry> } {
  return JSON.parse(readFileSync(baselinePath, "utf8")) as { entries: Record<string, BaselineEntry> };
}

/** Machine-independent spelling: absolute repo paths become "<repo>/…" in
 * file fields AND message text (cycle messages embed paths). Baseline keys
 * are entries spelled this way. */
export const rel = (s: string): string => s.split(repoRoot + "/").join("<repo>/");

export function entriesUnder(dir: string): string[] {
  const exts = ["ts", "js", "mjs", "cjs"];
  return exts
    .flatMap((ext) => [
      ...globSync(join(repoRoot, dir, `*.${ext}`)),
      ...globSync(join(repoRoot, dir, `*/main.${ext}`)),
    ])
    .sort();
}

/** Every entry the suite knows (absolute paths). Each one must have a
 * recorded baseline; order-parity-keys.test.ts checks that per PR. */
export function allEntries(): string[] {
  return [
    ...entriesUnder("tests/corpus"),
    ...entriesUnder("tests/diagnostics"),
    ...entriesUnder("tests/fixtures/npm/cases"),
    ...globSync(join(repoRoot, "tests/fixtures/strictness/*/main.ts")).sort(),
    ...globSync(join(repoRoot, "tests/fixtures/node-types/*.ts")).sort(),
  ];
}

/** The entries (repo-relative) that have no key in `recorded`. */
export function missingBaselines(entries: string[], recorded: Record<string, unknown>): string[] {
  return entries.filter((e) => !Object.hasOwn(recorded, rel(e))).map((e) => e.slice(repoRoot.length + 1));
}
