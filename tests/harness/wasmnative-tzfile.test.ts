/* The wasm-native runner reads zone rules itself (wn_tzfile.c, wn_tzrule.c;
 * SEMANTICS.md S113), so that local time never needs the process
 * environment rewritten while a host thread reads it (GH #570). Until then
 * it asked the C library, so the C library is the oracle here: a small
 * driver (tests/fixtures/wn-tz-oracle/oracle.c) links the reader and asks
 * both, for every zone file this machine has, sampled weekly from 1800 to
 * 2150 with every change either side sees bisected to its second (the
 * footer's rule past each file's last transition included).
 *
 * Node never reads a TZ value as rules; ICU's host-zone detection reads the
 * C library's state for it instead (its standard offset, tzname, and the
 * DST flag at two instants of 2007), which wn_tzglibc.c works out without
 * tzset. Those rows check it against glibc itself, for every zone name and
 * for TZ values glibc reads as rules, half-parsed ones included.
 *
 * Where glibc is not the oracle, the rows say what the reader must answer
 * instead: a leap-second (`right/`) file with a footer rule answers as its
 * plain twin does, at the same civil instants (Node's ICU counts no leap
 * seconds; one with an empty footer is checked against glibc, below); a
 * footer rule that keeps DST all year keeps it through the first hours of
 * each UTC year, which glibc gives to standard time. A malformed file is
 * refused where glibc refuses it. tz-matrix.test.ts is the end-to-end check
 * against Node. */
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
    join(runtime, "wn_tzglibc.c"),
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

/* TZ values the C library reads as rules, whole or in part. */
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
  "EST5EDT,M2.5.4,M2.5.5",
  "EST5EDT,0,365",
  "WART4WARST,J1/0,J365/25",
  "XXX3EDT4,0/0,J365/25",
  // a DST part that does not parse: glibc keeps the half-parsed rule
  "EST5EDTM3.2.0M11.1.0",
  "EST5EDT,M3.2.0,M11.1.",
  "EST5ab",
  "EST5EDT4,M3.2.0/,J0",
  // a DST name and no rules: posixrules' changes
  "EST5EDT4",
  // dates glibc refuses but computes with (parse_rule keeps the fields it
  // read): a month, week, weekday or Julian day out of range, a rule time
  // past a day; a month glibc reads beside its table for (M0 in 2007) has
  // no defined answer and is left out (S113 (g))
  "EST5EDT,M13.1.0,M3.1.0",
  "EST5EDT,M3.1.0,M13.1.0",
  "EST5EDT,M25.2.0,M3.1.0",
  "EST5EDT,M3.1.0,M25.5.6",
  "EST5EDT,M65549.1.0,M3.1.0",
  "EST5EDT,M3.0.0,M11.1.0",
  "EST5EDT,M3.6.0,M11.1.0",
  "EST5EDT,M3.65537.0,M11.1.0",
  "EST5EDT,M3.-1.0,M11.1.0",
  "EST5EDT,M3.2.7,M11.1.0",
  "EST5EDT,M3.2.-1,M11.1.0",
  "EST5EDT,J0,J100",
  "EST5EDT,J366,J100",
  "EST5EDT,366,100",
  "EST5EDT,M3.2.0/-200,M11.1.0",
  "EST5EDT,M3.2.0,M11.1.0/65535:59:59",
  "AAA3BBB,",
  "garbage,",
  ",,,",
  "GMT+111",
];
/* TZ values that are zone names, or files, or nothing glibc can read. */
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
  "posix/Foo",
  "<A1B>5",
];
/* A footer rule that keeps DST all year (RFC 8536 3.3.1's form), at the
 * first second of a UTC year, a second before it, and mid-year: DST each
 * time, where glibc gives each UTC year's first hours to standard time. */
const FOOTER_ONLY = [
  "31536000 -10800 1 WART4WARST,J1/0,J365/25",
  "31535999 -10800 1 WART4WARST,J1/0,J365/25",
  "1593000000 -10800 1 WART4WARST,J1/0,J365/25",
  "4102444800 -14400 1 XXX3EDT4,0/0,J365/25",
];

describe("the runner's zone reader answers as the C library did (S113, GH #570)", () => {
  test.skipIf(zones.length === 0)(`every zone file in ${zoneinfo}`, () => {
    expect(zones.length).toBeGreaterThan(300);
    const out = ask(zones.map((z) => `F ${zoneinfo}/${z}`));
    expect(out).toBe(`checked ${zones.length} zones, 0 disagreements\n`);
  }, 120_000);

  test.skipIf(zones.length === 0)("every zone NAME as a TZ value: the C library's state as ICU reads it", () => {
    const out = ask(zones.map((z) => `G ${z}`));
    expect(out).toBe(`checked ${zones.length} zones, 0 disagreements\n`);
  }, 120_000);

  test("TZ values read as rules, names and files: the C library's state as ICU reads it", () => {
    const lines = [...RULES.map((r) => `G ${r}`), ...FIXED.map((r) => `G ${r}`), "U"];
    const out = ask(lines);
    expect(out).toBe(`checked ${lines.length} zones, 0 disagreements\n`);
  });

  test("a footer rule that keeps DST all year keeps it at each year's turn", () => {
    const out = ask(FOOTER_ONLY.map((l) => `X ${l}`));
    expect(out).toBe(`checked ${FOOTER_ONLY.length} zones, 0 disagreements\n`);
  });

  /* Malformed files, made from the fixture's plain Chicago (version 2: a
   * 32-bit block, a 64-bit block, the footer "\nCST6CDT,M3.2.0,M11.1.0\n"):
   * the reader refuses each and leaves the zone UTC, as glibc refuses each
   * (a footer needs two bytes, its opening newline and one more). What the
   * runner does then — the zone counts as having no file — is checked end
   * to end in wasmnative-tzhost's rows, and the files cut inside their
   * footer, which glibc and the reader both read, there too. */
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
    // a file cut inside its footer, or whose footer lacks its opening
    // newline, still reads, and the C library's state for it is glibc's
    const cut: Record<string, Buffer> = {
      "footer cut 1": good.subarray(0, good.length - 1),
      "footer cut 10": good.subarray(0, good.length - 10),
      "footer cut to its name": good.subarray(0, footer + 3),
      "footer without its newline": Buffer.concat([good.subarray(0, footer), Buffer.from("XCST6CDT,M3.2.0,M11.1.0\n")]),
    };
    const gLines = Object.entries(cut).map(([name, bytes]) => {
      const path = join(work, `cut-${name.replace(/[^a-z0-9]+/gi, "-")}`);
      writeFileSync(path, bytes);
      return `G ${path}`;
    });
    expect(ask(gLines)).toBe(`checked ${gLines.length} zones, 0 disagreements\n`);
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
