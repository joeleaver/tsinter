/* The MODULE-ORDER (and preflight-verdict) canary: every entry runs the
 * REAL lifecycle through the native (tsgo) frontend and must produce
 * exactly the RECORDED baseline's preflight diagnostics (code, message
 * text, span — the full structured diagnostic) and module evaluation
 * order (baselines/order-parity/<entry>.json, one file per entry).
 *
 * The original baselines were recorded from the typescript@5.9.3
 * program.ts lane at the phase-4 flip commit — the last commit where both
 * frontends shipped — after the phase-2/3 parity sweeps held the two lanes
 * byte-identical over this same entry set. Entries added since (#592 on)
 * were recorded from the native lane and checked as the NEW FIXTURE steps
 * below say, so "matches the baseline" still means "matches 5.9.3" (or
 * what the fixture intends) without keeping the deleted 5.9.3 pipeline
 * alive to ask.
 *
 * ── NEW FIXTURE ──────────────────────────────────────────────────────────
 * Every entry allEntries() lists (order-parity-entries.ts: the corpus,
 * tests/diagnostics, the npm, strictness and node-types fixtures) needs a
 * recorded baseline. order-parity-keys.test.ts checks that in the PR tier
 * (a key lookup, no tsgo); this file's default lane only samples the plain
 * corpus, so it would not notice. A PR that adds an entry:
 *  1. Records it from the native lane: SCRIPTC_UPDATE_BASELINES=1 pnpm exec
 *     vitest run packages/compiler/test/ts7/order-parity.test.ts (on nico;
 *     it re-records every entry, so the diff must ADD the new entry's file
 *     under baselines/order-parity/ and change no existing one — anything else is a behavior move to triage as in the
 *     upgrade playbook's step 3).
 *  2. Checks the new entry's recorded diagnostics and order against
 *     TypeScript 5.9.3 (the typescript5 island that parity.test.ts uses) or,
 *     for a diagnostics fixture, against what the fixture intends. The
 *     native lane is the thing under test, so its answer is not proof.
 *
 * ── tsgo UPGRADE PLAYBOOK ────────────────────────────────────────────────
 * This suite (order-parity here; parity.test.ts / resolver-parity.test.ts /
 * facade.test.ts against the live typescript5 island) is the canary lane
 * for bumping the "typescript" (tsgo) dependency:
 *  1. Bump the pin in packages/compiler/package.json, pnpm install,
 *     pnpm build (world-check.ts must still refuse cross-world objects).
 *  2. Run this directory's suites with the full sweep:
 *     SCRIPTC_TS7_ALL=1 pnpm exec vitest run packages/compiler/test/ts7.
 *  3. Every failure is a BEHAVIOR MOVE in the new tsgo. Triage each one:
 *     an intended upstream change (diagnostic wording, constituent order)
 *     gets reviewed and re-recorded; anything else is a regression to
 *     report upstream before shipping the bump.
 *  4. Re-record intentionally: SCRIPTC_UPDATE_BASELINES=1 pnpm exec vitest
 *     run packages/compiler/test/ts7/order-parity.test.ts rewrites
 *     baselines/order-parity/ from the CURRENT native lane; commit it
 *     with the behavior delta stated in the message, one bump per commit.
 *  5. Then the real gates: pnpm build + lint, both vitest lanes uncached,
 *     and the diagnostics snapshots (tests/harness/__snapshots__) — those
 *     re-pin the same way, one snapshot per commit with the delta named.
 *
 * Frontend-only (no lowering, no clang), so an entry costs one tsgo
 * program. The default lane runs a deterministic subset weighted toward
 * the risky shapes (every JS/CJS/MJS entry, every multi-file directory
 * case, every diagnostics fixture, the npm and strictness fixtures), plus
 * a hash-keyed slice of the plain-TS corpus (picked by a stable hash of
 * each file's own repo-relative path, so membership is a property of the
 * file, not of its neighbors — adding or removing other corpus files
 * elsewhere never rotates who's sampled); SCRIPTC_TS7_ALL=1 widens to the
 * ENTIRE recorded set — the acceptance sweep and the upgrade playbook's
 * step 2. */

import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { checkPreflightTs7 as checkPreflightTs7Raw } from "../../src/frontend/program.js";
import { inSourceWorld } from "../source-world.js";
import { Ts7Host } from "../../src/frontend/ts7/program.js";
import {
  allEntries,
  type BaselineEntry,
  entriesUnder,
  readBaseline,
  rel,
  repoRoot,
  writeBaseline,
} from "./order-parity-entries.js";

const checkPreflightTs7 = inSourceWorld(checkPreflightTs7Raw);

const UPDATE = process.env["SCRIPTC_UPDATE_BASELINES"] === "1";

const baseline = readBaseline();

function nativeAnswer(host: Ts7Host, entry: string): BaselineEntry {
  const t7 = checkPreflightTs7(entry, host);
  return {
    order: t7.moduleOrder.map(rel),
    diags: t7.diags.map((d) => ({
      ...d,
      message: rel(d.message),
      loc: { ...d.loc, file: rel(d.loc.file) },
    })),
  };
}

const FULL = process.env["SCRIPTC_TS7_ALL"] === "1" || UPDATE;

/** Selects a stable ~1/40 slice of a list of REPO-RELATIVE paths, keyed by
 * each path's own hash — membership is a property of the path itself, not
 * of its neighbors, so it is invariant under inserting or removing OTHER
 * paths in the list (unlike `i % 40 === 0`, which shifts every downstream
 * index whenever the list changes and so rotates ~1-4 members on every
 * corpus add). Input and output are both repo-relative paths; callers that
 * hold absolute paths (e.g. `pickEntries` below) must map to relative
 * before calling and back to absolute after. */
function pickHashSlice(relpaths: string[]): string[] {
  return relpaths.filter(
    (relpath) => createHash("sha256").update(relpath).digest().readUInt32BE(0) % 40 === 0,
  );
}

function pickEntries(): string[] {
  const all = allEntries();
  if (FULL) return all;
  // The default subset: everything whose SHAPE is order/preflight-sensitive,
  // plus a hash-keyed slice of the plain-TS corpus — selection keys off each
  // file's own path (not its position in the sorted list), so it can't
  // rotate when corpus files are added or removed elsewhere.
  const corpus = entriesUnder("tests/corpus");
  const rest = all.filter((f) => !corpus.includes(f));
  const risky = corpus.filter((f) => !f.endsWith(".ts") || f.endsWith("/main.ts"));
  const plainCandidates = corpus.filter((f) => !risky.includes(f));
  const picked = new Set(pickHashSlice(plainCandidates.map((f) => f.slice(repoRoot.length + 1))));
  const plain = plainCandidates.filter((f) => picked.has(f.slice(repoRoot.length + 1)));
  return [...risky, ...plain, ...rest];
}

const entries = pickEntries();
const host = new Ts7Host();
afterAll(() => host.close());

/* Entries run in CHUNKS of one test each, so the report stays a readable
 * size and no single test carries the whole sweep against testTimeout. Each
 * entry is a synchronous blocking tsgo round-trip; a chunk holding the worker
 * for minutes is fine under vitest >= 4 (GH #281). Every assertion still
 * names its entry. */
const CHUNK = 20;
const chunks: string[][] = [];
for (let i = 0; i < entries.length; i += CHUNK) chunks.push(entries.slice(i, i + CHUNK));

if (UPDATE) {
  test("re-record baselines from the current native frontend", () => {
    const record: Record<string, BaselineEntry> = {};
    for (const entry of allEntries()) {
      record[rel(entry)] = nativeAnswer(host, entry);
    }
    writeBaseline(record);
  });
} else {
  describe(`preflight/order canary vs recorded baselines (${entries.length} entries${FULL ? ", full sweep" : ""})`, () => {
    test.for(chunks.map((c) => [`${c[0]!.slice(repoRoot.length + 1)} … +${c.length - 1}`, c] as const))(
      "%s",
      ([, chunk]) => {
        for (const entry of chunk) {
          const name = entry.slice(repoRoot.length + 1);
          const recorded = baseline.entries[rel(entry)];
          expect(
            recorded,
            `${name}: no recorded baseline — new fixture? see NEW FIXTURE in this file's header`,
          ).toBeDefined();
          const native = nativeAnswer(host, entry);
          expect(native.order, `${name}: module evaluation order`).toEqual(recorded!.order);
          expect(native.diags, `${name}: preflight diagnostics`).toEqual(recorded!.diags);
        }
      },
    );
  });
}

test("a malformed tsconfig fails preflight (JSON.parse wording — the pinned 5.9.3 delta)", () => {
  const dir = mkdtempSync(join(tmpdir(), "scriptc-ts7-badcfg-"));
  writeFileSync(join(dir, "tsconfig.json"), '{ "compilerOptions": { "strict": true, }\n'); // missing brace
  writeFileSync(join(dir, "main.ts"), "console.log(1);\n");
  const entry = join(dir, "main.ts");
  const t7 = checkPreflightTs7(entry, host);
  rmSync(dir, { recursive: true, force: true });
  // Exactly one SC0001 anchored at the tsconfig. The TEXT is JSON.parse's
  // (program.ts's jsoncSyntaxError comment) — 5.9.3 said "'}' expected.";
  // no snapshot pins the wording.
  expect(t7.diags.map((d) => [d.code, d.loc.file])).toEqual([["SC0001", join(dir, "tsconfig.json")]]);
});

test("harness sanity: the subset always covers the order-sensitive shapes", () => {
  expect(entries.some((f) => f.endsWith(".cjs"))).toBe(true);
  expect(entries.some((f) => f.endsWith(".mjs"))).toBe(true);
  expect(entries.some((f) => f.endsWith(".js"))).toBe(true);
  expect(entries.some((f) => f.includes("/main."))).toBe(true);
  expect(entries.some((f) => readFileSync(f, "utf8").includes("require("))).toBe(true);
});

test("plain-corpus hash slice is per-path stable (inserting a corpus file must not rotate existing picks)", () => {
  const corpus = entriesUnder("tests/corpus");
  const risky = corpus.filter((f) => !f.endsWith(".ts") || f.endsWith("/main.ts"));
  const plainRel = corpus.filter((f) => !risky.includes(f)).map((f) => f.slice(repoRoot.length + 1));
  const picks = new Set(pickHashSlice(plainRel));

  // The real corpus is numerically prefixed end to end (001-…998-, then
  // 1000-…), so an ALPHABETIC synthetic name would sort to the very end,
  // shift no index, and let an index-keyed mutation through undetected.
  // Use a numerically low name and assert it actually lands at the front —
  // so a later rename of this constant can't silently defang the pin.
  const synthetic = "tests/corpus/0000-synthetic-probe.ts";
  const withInsertion = [...plainRel, synthetic].sort();
  expect(withInsertion.indexOf(synthetic)).toBe(0);

  const picksAfterInsertion = new Set(pickHashSlice(withInsertion));
  for (const p of picks) {
    expect(picksAfterInsertion.has(p), `${p}: dropped after inserting a new corpus file`).toBe(true);
  }
});

test("plain-corpus hash slice density stays in a sane band (guards against a degenerate hash)", () => {
  const corpus = entriesUnder("tests/corpus");
  const risky = corpus.filter((f) => !f.endsWith(".ts") || f.endsWith("/main.ts"));
  const plainRel = corpus.filter((f) => !risky.includes(f)).map((f) => f.slice(repoRoot.length + 1));
  const picks = pickHashSlice(plainRel);
  // ~1/40 of ~858 plain files lands ~21-25; this is a guard against an
  // all-in/all-out degenerate hash, not a precise-count oracle.
  expect(picks.length).toBeGreaterThanOrEqual(15);
  expect(picks.length).toBeLessThanOrEqual(45);
});
