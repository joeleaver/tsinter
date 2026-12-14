/* The wasm-native runner reads zone rules itself (wn_tzfile.c, wn_tzrule.c;
 * SEMANTICS.md S113), so that local time never needs the process
 * environment rewritten while a host thread reads it (GH #570). Until then
 * it asked the C library, so the C library is the oracle here: a small
 * driver (tests/fixtures/wn-tz-oracle/oracle.c) links the reader and asks
 * both, for every zone file this machine has, sampled weekly from 1800 to
 * 2150 with every change either side sees bisected to its second (the
 * footer's rule past each file's last transition included), and for the TZ
 * values the C library reads as rules or as a fixed offset (glibc's
 * `timezone`, which a zone name with no file is fixed at).
 *
 * Where glibc is not the oracle, the rows say what the reader must answer
 * instead: a leap-second (`right/`) file with a footer rule answers as its
 * plain twin does, at the same civil instants (Node's ICU counts no leap
 * seconds; one with an empty footer is checked against glibc, below); a
 * rule that keeps DST all year keeps it through the first hours of each
 * UTC year, which glibc gives to standard time; a rule's changes run on
 * across the year's turn as tzcode lays them out, where glibc keeps each
 * year's DST inside that year. A malformed file is refused.
 * tz-matrix.test.ts is the end-to-end check against Node. */
import { execFileSync } from "node:child_process";
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const repoRoot = join(import.meta.dirname, "../..");
const runtime = join(repoRoot, "packages/runtime/src/wasmnative");
const zoneinfo = "/usr/share/zoneinfo";

let work: string;
let oracle: string;

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "tsinter-tzfile-"));
  oracle = join(work, "oracle");
  execFileSync("clang", [
    "-std=gnu11",
    "-O1",
    "-g",
    "-fsanitize=address,undefined",
    "-fno-sanitize-recover=undefined",
    `-I${runtime}`,
    join(repoRoot, "tests/fixtures/wn-tz-oracle/oracle.c"),
    join(runtime, "wn_tzfile.c"),
    join(runtime, "wn_tzrule.c"),
    "-o",
    oracle,
  ]);
}, 120_000);

afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

function ask(lines: string[]): string {
  try {
    return execFileSync(oracle, [], { input: lines.join("\n") + "\n", encoding: "utf8", env: { ...process.env, TZDIR: zoneinfo } });
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string };
    return `${e.stdout ?? ""}${e.stderr ?? ""}`;
  }
}

/** The length of the data block after the header at `at` (RFC 8536 3.1),
 * with tw-byte times. */
function blockLen(b: Buffer, at: number, tw: number): number {
  const [isut, isstd, leap, time, type, chr] = [0, 1, 2, 3, 4, 5].map((i) => b.readUInt32BE(at + 20 + i * 4)) as [number, number, number, number, number, number];
  return time * (tw + 1) + type * 6 + chr + leap * (tw + 4) + isstd + isut;
}

/** A version 2+ file whose footer is empty: it ends "\n\n". */
function emptyFooter(path: string): boolean {
  const b = readFileSync(path);
  return b.length > 2 && b[4] !== 0 && b[b.length - 1] === 0x0a && b[b.length - 2] === 0x0a;
}

function isTzif(path: string): boolean {
  const fd = openSync(path, "r");
  try {
    const b = Buffer.alloc(4);
    return readSync(fd, b, 0, 4, 0) === 4 && b.toString("latin1") === "TZif";
  } finally {
    closeSync(fd);
  }
}

/** Every zone file under dir (relative names), less the leap-second and
 * POSIX copies, which have their own rows. */
function zoneFiles(dir: string, rel = ""): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(dir, rel)).sort()) {
    const r = rel === "" ? name : `${rel}/${name}`;
    if (rel === "" && (name === "right" || name === "posix")) continue;
    const st = statSync(join(dir, r));
    if (st.isDirectory()) out.push(...zoneFiles(dir, r));
    else if (st.isFile() && isTzif(join(dir, r))) out.push(r);
  }
  return out;
}

const zones = existsSync(zoneinfo) ? zoneFiles(zoneinfo) : [];

/* TZ values the C library reads as rules (S113's system-zone fallback),
 * from 1971: glibc computes every rule change before 1971 in 1970. */
const RULES = [
  "EST5EDT,M3.2.0,M11.1.0",
  "<+0330>-3:30",
  "UTC-05:30",
  "AEST-10AEDT,M10.1.0,M4.1.0/3",
  "NZST-12NZDT,M9.5.0,M4.1.0/3",
  "IST-2IDT,M3.4.4/26,M10.5.0",
  "<-03>3<-02>,M3.5.0/-2,M10.5.0/-1",
  "CET-1CEST,M3.5.0,M10.5.0/3",
  "EST5EDT,60,300",
  "EST5EDT,J60/1:30,J300/-1",
  "EST5EDT4M3.2.0,M11.1.0",
  "<+1030>-10:30<+11>-11,M10.1.0,M4.1.0",
];
/* TZ values whose C-library standard offset a fixed zone takes (S113:
 * names ICU takes as zones that have no file). */
const FIXED = [
  "UTC+3",
  "GMT-2",
  "JST-9",
  "Invalid/Zone",
  "foo",
  "Asia/Tokyo/",
  "",
  ":",
  ":/etc/localtime",
  "/usr/share/zoneinfo/Asia/Tokyo",
  ":Asia/Tokyo",
  "EST5",
  "ABC+-3",
  "XYZ25",
  "AB5",
  "EST5:30:99",
  "EST5EDT4",
  "posix/Foo",
  "<A1B>5",
];
/* A rule that keeps DST all year (RFC 8536 3.3.1's form), at the first
 * second of a UTC year, a second before it, and mid-year: DST each time.
 * And a DST part that does not parse (the DST name swallows the M, then
 * ".2.0" is no offset or rule): standard time all year, where glibc keeps
 * a half-parsed rule with both changes on January 1. */
const READER_ONLY = [
  "1593000000 -18000 0 EST5EDTM3.2.0M11.1.0",
  "31536000 -10800 1 WART4WARST,J1/0,J365/25",
  "31535999 -10800 1 WART4WARST,J1/0,J365/25",
  "1593000000 -10800 1 WART4WARST,J1/0,J365/25",
  "4102444800 -14400 1 XXX3EDT4,0/0,J365/25",
  /* A rule whose start and end swap order from year to year: DST runs from
   * one year's start to the next end, as tzcode's localtime.c lays a
   * rule's changes out year after year; glibc keeps each year's DST inside
   * that year (EDT on 1974-01-01, EST on 1975-01-15). 1973: Feb 22-23;
   * 1974: from Feb 28 (its last Friday, Feb 22, came first); 1975: to Feb
   * 28. */
  "99230400 -14400 1 EST5EDT,M2.5.4,M2.5.5",
  "126273600 -18000 0 EST5EDT,M2.5.4,M2.5.5",
  "131371200 -14400 1 EST5EDT,M2.5.4,M2.5.5",
  "159019200 -14400 1 EST5EDT,M2.5.4,M2.5.5",
  "162820800 -18000 0 EST5EDT,M2.5.4,M2.5.5",
  /* An n-form end past December 31 (day 365 of a common year) falls in the
   * next year: 1971's DST runs to 1972-01-01 06:00Z, an hour of EST, then
   * 1972's from 07:00Z; glibc starts each UTC year in EST. 1972 is a leap
   * year, so its DST ends on December 31. */
  "63091800 -14400 1 EST5EDT,0,365",
  "63095400 -18000 0 EST5EDT,0,365",
  "63099000 -14400 1 EST5EDT,0,365",
  "94651200 -18000 0 EST5EDT,0,365",
  "94714200 -18000 0 EST5EDT,0,365",
];

describe("the runner's zone reader answers as the C library did (S113, GH #570)", () => {
  test.skipIf(zones.length === 0)(`every zone file in ${zoneinfo}`, () => {
    expect(zones.length).toBeGreaterThan(300);
    const out = ask(zones.map((z) => `F ${zoneinfo}/${z}`));
    expect(out).toBe(`checked ${zones.length} zones, 0 disagreements\n`);
  }, 120_000);

  test.skipIf(zones.length === 0)("every zone NAME as a TZ value: glibc's `timezone`", () => {
    const out = ask(zones.map((z) => `T ${z}`));
    expect(out).toBe(`checked ${zones.length} zones, 0 disagreements\n`);
  }, 120_000);

  test("TZ values read as rules, and fixed offsets", () => {
    const lines = [...RULES.map((r) => `S ${r}`), ...FIXED.map((r) => `T ${r}`)];
    const out = ask(lines);
    expect(out).toBe(`checked ${lines.length} zones, 0 disagreements\n`);
  });

  test("a rule that keeps DST all year keeps it at each year's turn; a broken one has none; a rule's changes run on across the year's turn", () => {
    const out = ask(READER_ONLY.map((l) => `X ${l}`));
    expect(out).toBe(`checked ${READER_ONLY.length} zones, 0 disagreements\n`);
  });

  /* Malformed files, made from the fixture's plain Chicago (version 2: a
   * 32-bit block, a 64-bit block, the footer "\nCST6CDT,M3.2.0,M11.1.0\n"):
   * the reader refuses each and leaves the zone UTC. What the runner does
   * then — the zone counts as having no file — is checked end to end in
   * wasmnative-tzhost's rows. */
  test("a malformed zone file is refused", () => {
    const good = readFileSync(join(repoRoot, "tests/fixtures/wn-tz-oracle/plain/America/Chicago"));
    const v2at = 44 + blockLen(good, 0, 4);
    const footer = good.lastIndexOf(0x0a, good.length - 2);
    expect(good.subarray(footer).toString("latin1")).toBe("\nCST6CDT,M3.2.0,M11.1.0\n");
    const withCount = (at: number, field: number, value: number): Buffer => {
      const b = Buffer.from(good);
      b.writeUInt32BE(value, at + 20 + field * 4);
      return b;
    };
    const bad: Record<string, Buffer> = {
      "header cut short": good.subarray(0, 30),
      "header only": good.subarray(0, 44),
      "32-bit block cut mid-way": good.subarray(0, 100),
      "64-bit header cut short": good.subarray(0, v2at + 20),
      "64-bit block cut mid-way": good.subarray(0, footer - 100),
      "no footer": good.subarray(0, footer),
      "footer not ended": good.subarray(0, good.length - 1),
      "footer newline only": good.subarray(0, footer + 1),
      "32-bit transition count past any file": withCount(0, 3, 0x7fffffff),
      "64-bit transition count past the data": withCount(v2at, 3, good.readUInt32BE(v2at + 32) + 1000),
      "64-bit type count past the data": withCount(v2at, 4, 200),
      "64-bit type count zero": withCount(v2at, 4, 0),
      "64-bit leap count past the data": withCount(v2at, 2, 5000),
      "not TZif": Buffer.concat([Buffer.from("TZjf"), good.subarray(4)]),
    };
    const lines = Object.entries(bad).map(([name, bytes]) => {
      const path = join(work, `bad-${name.replace(/[^a-z0-9]+/gi, "-")}`);
      writeFileSync(path, bytes);
      return `B ${path}`;
    });
    expect(ask(lines)).toBe(`checked ${lines.length} zones, 0 disagreements\n`);
    // and the good file still reads, through the same row machinery
    expect(ask([`F ${join(repoRoot, "tests/fixtures/wn-tz-oracle/plain/America/Chicago")}`])).toBe("checked 1 zones, 0 disagreements\n");
  });

  /* A leap-second file whose footer has a rule answers as its plain twin
   * (glibc applies the rule to times that still count leap seconds, so it
   * is no oracle past the last transition). One whose footer is empty —
   * zic writes that when the leap-second table expires, ending the file at
   * the expiry: Ubuntu 24.04's right/ tree — says nothing past its last
   * transition, where the reader keeps that transition's type as glibc
   * does, so glibc is the oracle there, with its leap-counting time_t
   * mapped to the civil second it names. The fixture's files always (three
   * with rules, one expiring, from Ubuntu 24.04's tzdata-legacy 2026f);
   * this machine's whole right/ tree when its tzdata has one. */
  const fixture = join(repoRoot, "tests/fixtures/wn-tz-oracle");
  const leapRow = (plain: string, right: string): string => (emptyFooter(right) ? `L ${right}` : `R ${plain} ${right}`);
  const leapRows = [
    ...["America/Chicago", "Europe/London", "Australia/Lord_Howe"].map((z) => leapRow(`${fixture}/plain/${z}`, `${fixture}/right/${z}`)),
    `L ${fixture}/right-expiring/America/Chicago`,
    ...zones.filter((z) => existsSync(join(zoneinfo, "right", z))).map((z) => leapRow(`${zoneinfo}/${z}`, `${zoneinfo}/right/${z}`)),
  ];
  test("a leap-second file answers as its plain twin where its footer has a rule, as the C library where it has none", () => {
    expect(leapRows.slice(0, 4)).toEqual([
      expect.stringMatching(/^R /),
      expect.stringMatching(/^R /),
      expect.stringMatching(/^R /),
      expect.stringMatching(/^L /),
    ]);
    const out = ask(leapRows);
    expect(out).toBe(`checked ${leapRows.length} zones, 0 disagreements\n`);
  }, 120_000);

  /* The expiring file against its plain twin, to show the two rows above
   * are needed: it keeps Chicago's last DST past the expiry (2027-06-28),
   * where the twin's rule ends it on 2027-11-07. */
  test("an expiring leap-second file says nothing past its last transition", () => {
    const out = ask([`R ${fixture}/plain/America/Chicago ${fixture}/right-expiring/America/Chicago`]);
    expect(out).toMatch(/right-expiring\/America\/Chicago at 1825570800: reader -18000\/1, oracle -21600\/0\n/);
  });
});
