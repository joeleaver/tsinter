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
 * instead: a leap-second (`right/`) file answers as its plain twin does, at
 * the same civil instants (Node's ICU counts no leap seconds), and a rule
 * that keeps DST all year keeps it through the first hours of each UTC
 * year, which glibc gives to standard time. tz-matrix.test.ts is the
 * end-to-end check against Node. */
import { execFileSync } from "node:child_process";
import { closeSync, existsSync, mkdtempSync, openSync, readSync, readdirSync, rmSync, statSync } from "node:fs";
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

  test("a rule that keeps DST all year keeps it at each year's turn; a broken one has none", () => {
    const out = ask(READER_ONLY.map((l) => `X ${l}`));
    expect(out).toBe(`checked ${READER_ONLY.length} zones, 0 disagreements\n`);
  });

  /* The fixture's three pairs always; this machine's whole right/ tree
   * when its tzdata has one. */
  const fixture = join(repoRoot, "tests/fixtures/wn-tz-oracle");
  const pairs = [
    ...["America/Chicago", "Europe/London", "Australia/Lord_Howe"].map((z) => `R ${fixture}/plain/${z} ${fixture}/right/${z}`),
    ...zones.filter((z) => existsSync(join(zoneinfo, "right", z))).map((z) => `R ${zoneinfo}/${z} ${zoneinfo}/right/${z}`),
  ];
  test("a leap-second file answers as its plain twin", () => {
    const out = ask(pairs);
    expect(out).toBe(`checked ${pairs.length} zones, 0 disagreements\n`);
  }, 120_000);
});
