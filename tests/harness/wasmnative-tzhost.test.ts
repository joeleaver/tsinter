/* The wasm-native runner's tzCall (wn_tz.c; SEMANTICS.md S113) on its own,
 * through a small driver (tests/fixtures/wn-tz-host/host.c) that stands in
 * for the module: what it answers when the zone's file cannot be read, and
 * for instants outside the contract's range. tz-matrix.test.ts is the
 * end-to-end check against Node; wasmnative-tzfile.test.ts checks the
 * reader underneath. */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const repoRoot = join(import.meta.dirname, "../..");
const runtime = join(repoRoot, "packages/runtime/src/wasmnative");
const chicago = join(repoRoot, "tests/fixtures/wn-tz-oracle/plain/America/Chicago");
/* 2020-07-01T12:00Z: Chicago is on CDT */
const JULY = 1593604800000;

let work: string;
let host: string;

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "tsinter-tzhost-"));
  host = join(work, "host");
  execFileSync("clang", [
    "-std=gnu11",
    "-O1",
    "-g",
    "-fsanitize=address,undefined",
    "-fno-sanitize-recover=undefined",
    `-I${runtime}`,
    join(repoRoot, "tests/fixtures/wn-tz-host/host.c"),
    join(runtime, "wn_tz.c"),
    join(runtime, "wn_tzfile.c"),
    join(runtime, "wn_tzrule.c"),
    join(runtime, "wn_tzglibc.c"),
    "-lm",
    "-o",
    host,
  ]);
}, 120_000);

afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

function ask(lines: string[], env: NodeJS.ProcessEnv = {}): string[] {
  const out = execFileSync(host, [], { input: lines.join("\n") + "\n", encoding: "utf8", env: { ...process.env, ...env } });
  return out.trimEnd().split("\n");
}

/** A zoneinfo directory whose America/Chicago, and Corrupt/Zone (a name
 * ICU does not know), are `bytes`. */
function zoneDir(name: string, bytes: Buffer): string {
  const dir = join(work, name);
  for (const zone of ["America/Chicago", "Corrupt/Zone"]) {
    mkdirSync(join(dir, dirname(zone)), { recursive: true });
    writeFileSync(join(dir, zone), bytes);
  }
  return dir;
}

/** Node's offset (ms east) and Date#toString zone name at JULY under tz. */
function nodeAnswers(tz: string, tzdir: string): [string, string] {
  const src = `const d = new Date(${JULY}); console.log(String(-d.getTimezoneOffset() * 60000)); console.log(/\\((.*)\\)$/.exec(String(d))[1]);`;
  const out = execFileSync(process.execPath, ["-e", src], { encoding: "utf8", env: { ...process.env, TZ: tz, TZDIR: tzdir, LC_ALL: "C" } });
  return out.trimEnd().split("\n") as [string, string];
}

describe("the runner's tzCall (S113, GH #570)", () => {
  test("a readable zone file answers its zone", () => {
    const good = Buffer.from(readFileSync(chicago));
    const dir = zoneDir("good", good);
    expect(ask(["Z America/Chicago", `O ${JULY}`, `N ${JULY}`], { TZDIR: dir })).toEqual(["0", "-18000000", "Central Daylight Time"]);
  });

  /* A link name whose file the machine lacks (Ubuntu 24.04 ships the
   * `backward` links such as US/Central only in tzdata-legacy) is still the
   * zone it names, as in Node, whose ICU carries every link: the runner
   * reads the target's file. */
  test("a link name without its own file reads the zone it names", () => {
    const dir = zoneDir("no-links", Buffer.from(readFileSync(chicago)));
    const want = nodeAnswers("US/Central", dir);
    expect(want).toEqual(["-18000000", "Central Daylight Time"]);
    expect(ask(["Z US/Central", `O ${JULY}`, `N ${JULY}`], { TZDIR: dir })).toEqual(["0", ...want]);
  });

  /* A zone file the reader refuses (where glibc refuses it) counts as no
   * file at all: the zone is fixed at the C library's standard offset for
   * the TZ value, named GMT±hh:mm, which is what Node answers for a zone
   * name it does not know over the same bytes (ICU reads its own data, so
   * for a name it knows Node still answers that zone: S113 (c)). */
  const good = readFileSync(chicago);
  const malformed: Record<string, Buffer> = {
    "header cut short": good.subarray(0, 30),
    "data cut off": good.subarray(0, 300),
    "no footer": good.subarray(0, good.lastIndexOf(0x0a, good.length - 2)),
  };
  for (const [what, bytes] of Object.entries(malformed)) {
    test(`a malformed zone file (${what}) counts as no file`, () => {
      const dir = zoneDir(what.replace(/ /g, "-"), Buffer.from(bytes));
      const [nodeOffset, nodeName] = nodeAnswers("Corrupt/Zone", dir);
      expect([nodeOffset, nodeName]).toEqual(["0", "GMT+00:00"]);
      for (const tz of ["America/Chicago", "Corrupt/Zone"]) {
        expect([tz, ...ask([`Z ${tz}`, `O ${JULY}`, `N ${JULY}`], { TZDIR: dir })]).toEqual([tz, "0", nodeOffset, nodeName]);
      }
    });
  }

  /* A file cut inside its footer still reads, as glibc reads it: a name
   * ICU knows answers its zone, Node's own; one it does not know is fixed
   * at the standard offset glibc reads from the file. */
  for (const cut of [1, 10]) {
    test(`a zone file cut ${cut} bytes into its footer still reads`, () => {
      const dir = zoneDir(`cut-${cut}`, Buffer.from(good.subarray(0, good.length - cut)));
      for (const tz of ["America/Chicago", "Corrupt/Zone"]) {
        const want = nodeAnswers(tz, dir);
        expect([tz, ...ask([`Z ${tz}`, `O ${JULY}`, `N ${JULY}`], { TZDIR: dir })]).toEqual([tz, "0", ...want]);
      }
      expect(nodeAnswers("America/Chicago", dir)).toEqual(["-18000000", "Central Daylight Time"]);
      expect(nodeAnswers("Corrupt/Zone", dir)).toEqual(["-21600000", "GMT-06:00"]);
    });
  }

  /* The module asks about integers in ±8.64e15 only (host-abi.md); an
   * instant outside that is pinned into it, NaN to the epoch, rather than
   * converted with undefined behavior (this driver runs under UBSan). */
  test("an instant outside the contract's range has a defined answer", () => {
    const env = { TZDIR: zoneDir("range", readFileSync(chicago)) };
    const [, epoch, nan, nanName, epochName] = ask(["Z America/Chicago", "O 0", "O nan", "N nan", "N 0"], env);
    expect(epoch).toBe("-21600000");
    expect(nan).toBe(epoch);
    expect(nanName).toBe(epochName);
    const [, lo, ninf, hi, inf, past] = ask(["Z America/Chicago", "O -8.64e15", "O -inf", "O 8.64e15", "O inf", "O 1e300"], env);
    expect(ninf).toBe(lo);
    expect(inf).toBe(hi);
    expect(past).toBe(hi);
  });
});
