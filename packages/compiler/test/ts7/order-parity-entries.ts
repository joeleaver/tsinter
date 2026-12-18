/* The order-parity entry set and its recorded baselines, shared by
 * order-parity.test.ts (which runs each entry through tsgo) and
 * order-parity-keys.test.ts (which only checks that every entry has a
 * recorded baseline). Nothing here starts tsgo, so importing this module is
 * cheap. */

import { globSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import type { ScrDiagnostic } from "../../src/diagnostics/registry/diagnostic.js";

export const repoRoot = join(import.meta.dirname, "../../../..");

/** One baseline file per entry: the entry's repo-relative path plus `.json`
 * under this directory (tests/corpus/001-hello.ts's baseline is
 * baselines/order-parity/tests/corpus/001-hello.ts.json). One file per
 * entry, not one file for all, so two PRs adding different entries never
 * edit the same file. */
export const baselineDir = join(import.meta.dirname, "baselines/order-parity");

export interface BaselineEntry {
  order: string[];
  diags: ScrDiagnostic[];
}

const SUFFIX = ".json";

/** The baseline key ("<repo>/…") a baseline file under `dir` records. */
function keyOf(dir: string, path: string): string {
  return `<repo>/${relative(dir, path).split(sep).join("/").slice(0, -SUFFIX.length)}`;
}

/** The baseline file under `dir` that records `key` ("<repo>/…"). */
export function baselineFileOf(key: string, dir: string = baselineDir): string {
  if (!key.startsWith("<repo>/")) throw new Error(`baseline key ${JSON.stringify(key)} is not spelled "<repo>/…"`);
  return join(dir, `${key.slice("<repo>/".length)}${SUFFIX}`);
}

/** One baseline file's entry. Throws, naming the file, unless it is
 * exactly `{ order: string[], diags: [...] }`. */
export function parseBaselineFile(file: string, text: string): BaselineEntry {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch (err) {
    throw new Error(`${file}: not JSON: ${(err as Error).message}`);
  }
  const keys = typeof v === "object" && v !== null && !Array.isArray(v) ? Object.keys(v).sort() : [];
  const e = v as Partial<BaselineEntry>;
  if (
    keys.join() !== "diags,order" ||
    !Array.isArray(e.order) ||
    !e.order.every((o) => typeof o === "string") ||
    !Array.isArray(e.diags)
  ) {
    throw new Error(`${file}: not an order-parity baseline (exactly { "order": [strings], "diags": [...] })`);
  }
  return e as BaselineEntry;
}

/** Every recorded baseline under `dir`, keyed as the entries are spelled
 * ("<repo>/…"). Throws on any file that is not `<entry>.json` holding a
 * baseline, so a stray or broken file fails every reader. */
export function readBaseline(dir: string = baselineDir): { entries: Record<string, BaselineEntry> } {
  const entries: Record<string, BaselineEntry> = {};
  for (const ent of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (ent.isDirectory()) continue;
    const path = join(ent.parentPath, ent.name);
    if (!ent.isFile() || !ent.name.endsWith(SUFFIX) || ent.name === SUFFIX) {
      throw new Error(`${path}: not a baseline file; every file under ${dir} is <entry>${SUFFIX}`);
    }
    entries[keyOf(dir, path)] = parseBaselineFile(path, readFileSync(path, "utf8"));
  }
  return { entries };
}

/** Replaces every baseline under `dir` with `record`: writes each entry's
 * file and removes the files of keys `record` does not hold, so the
 * directory afterwards is exactly `record` (what rewriting the old single
 * file did). */
export function writeBaseline(record: Record<string, BaselineEntry>, dir: string = baselineDir): void {
  const keep = new Set<string>();
  for (const [key, entry] of Object.entries(record)) {
    const file = baselineFileOf(key, dir);
    keep.add(file);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(entry, null, 1) + "\n");
  }
  for (const ent of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const path = join(ent.parentPath, ent.name);
    if (!ent.isDirectory() && !keep.has(path)) rmSync(path);
  }
  // Directories left empty by a removed entry go too (deepest first).
  const dirs = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((ent) => ent.isDirectory())
    .map((ent) => join(ent.parentPath, ent.name))
    .sort((x, y) => y.length - x.length);
  for (const d of dirs) if (readdirSync(d).length === 0) rmSync(d, { recursive: true });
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
