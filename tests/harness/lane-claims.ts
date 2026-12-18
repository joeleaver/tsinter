/* The lanes' claimed sets, one small file per corpus program.
 *
 * tests/harness/claims/<program>.claims, where <program> is the program's
 * path under tests/corpus (`001-hello.ts`, `1054-comptime-modules/main.ts`),
 * names the lanes that claim the program, one per line:
 *   wasm          the wasm lane builds it and matches Node
 *                 (wasm-differential.test.ts "tier floor");
 *   wasm-native   the wasm-native lane builds it too: wasm2c translates the
 *                 wasm lane's module (wasm-differential.test.ts "wasm-native
 *                 claim floor", the PR tier; wasmnative-differential.test.ts
 *                 "claim floor", the landing tier).
 * Lines starting with `#` are notes, and blank lines are ignored.
 *
 * Each check compares its lane's set with the programs the lane really
 * claims, EXACTLY, both directions, so a program falling out of a lane and a
 * program newly claimed without its file both fail. These were one list per
 * lane (TIER_FLOOR, CLAIM_FLOOR) until every PR that claimed a program
 * conflicted with every other in them; one file per program means two PRs
 * claiming different programs touch different files.
 *
 * Reading is strict: a file that is not `<program>.claims`, an unknown or
 * repeated lane, or a file naming no lane throws, failing every check that
 * reads the sets. */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

export const LANES = ["wasm", "wasm-native"] as const;
export type Lane = (typeof LANES)[number];

export const claimsDir = join(import.meta.dirname, "claims");

const SUFFIX = ".claims";

/** The lanes one claims file names. Throws, naming the file, on anything
 * but known lanes, each at most once, at least one. */
export function parseClaims(file: string, text: string): Lane[] {
  const lanes: Lane[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    if (!(LANES as readonly string[]).includes(line)) {
      throw new Error(`${file}: unknown lane ${JSON.stringify(line)} (the lanes are ${LANES.join(", ")})`);
    }
    if (lanes.includes(line as Lane)) throw new Error(`${file}: lane ${line} is named twice`);
    lanes.push(line as Lane);
  }
  if (lanes.length === 0) throw new Error(`${file}: names no lane; a program no lane claims has no claims file`);
  return lanes;
}

/** Every claims file under `dir`: program path -> its lanes. Throws on a
 * file that is not `<program>.claims`. */
export function readClaims(dir: string = claimsDir): Map<string, Lane[]> {
  const out = new Map<string, Lane[]>();
  const entries = readdirSync(dir, { recursive: true, withFileTypes: true });
  for (const ent of entries) {
    if (ent.isDirectory()) continue;
    const path = join(ent.parentPath, ent.name);
    const rel = relative(dir, path).split(sep).join("/");
    if (!ent.isFile() || !ent.name.endsWith(SUFFIX) || ent.name === SUFFIX) {
      throw new Error(`${path}: not a claims file; every file under ${dir} is <program>${SUFFIX}`);
    }
    out.set(rel.slice(0, -SUFFIX.length), parseClaims(path, readFileSync(path, "utf8")));
  }
  return out;
}

/** The programs `lane` claims, sorted. */
export function claimedBy(lane: Lane, claims: Map<string, Lane[]> = readClaims()): string[] {
  return [...claims].filter(([, lanes]) => lanes.includes(lane)).map(([program]) => program).sort();
}

/** The failure message of a lane's exact check: every program on the wrong
 * side, and what to change for each. */
export function claimsMismatch(lane: Lane, missingFromClaimed: string[], missingFromPinned: string[]): string {
  return (
    `the ${lane} lane's claims files (tests/harness/claims/<program>.claims) and the programs it claims disagree — ` +
    `pinned but not claimed (regressions; or remove the line \`${lane}\` from the program's claims file): ${JSON.stringify(missingFromClaimed)}; ` +
    `claimed but not pinned (add the line \`${lane}\` to the program's claims file): ${JSON.stringify(missingFromPinned)}`
  );
}
