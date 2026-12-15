/* The wasm-native runner's tzCall (wn_tz.c; SEMANTICS.md S113) on its own,
 * through a small driver (tests/fixtures/wn-tz-host/host.c) that stands in
 * for the module: what it answers when the zone's file cannot be read, for
 * instants outside the contract's range, for the ids ICU keeps or fixes by
 * its own raw offset, for zone names in either tzdata format, and for TZ
 * rule strings with fields out of range. The
 * driver is built with ASan and UBSan. tz-matrix.test.ts is the
 * end-to-end check against Node; wasmnative-tzfile.test.ts checks the
 * reader underneath. */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const repoRoot = join(import.meta.dirname, "../..");
const runtime = join(repoRoot, "packages/runtime/src/wasmnative");
const chicago = join(repoRoot, "tests/fixtures/wn-tz-oracle/plain/America/Chicago");
/* 2020-07-01T12:00Z: Chicago is on CDT */
const JULY = 1593604800000;
/* 2026-01-15T12:00Z and 2026-07-15T12:00Z */
const WINTER = 1768478400000;
const SUMMER = 1784116800000;
const dublin = join(repoRoot, "tests/fixtures/wn-tz-oracle/plain/Europe/Dublin");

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

/** Node's offset (ms east) and zone name at WINTER and SUMMER under tz (null:
 * unset), with env added; through `wrap` (a command prefix) when given. */
function nodeYear(tz: string | null, env: NodeJS.ProcessEnv = {}, wrap: string[] = []): string[] {
  const src = `for (const t of [${WINTER}, ${SUMMER}]) { const d = new Date(t); console.log(String(-d.getTimezoneOffset() * 60000)); console.log(/\\((.*)\\)$/.exec(String(d))[1]); }`;
  const e: NodeJS.ProcessEnv = { ...process.env, ...env, LC_ALL: "C" };
  if (tz === null) delete e["TZ"];
  else e["TZ"] = tz;
  const cmd = [...wrap, process.execPath, "-e", src];
  return execFileSync(cmd[0]!, cmd.slice(1), { encoding: "utf8", env: e }).trimEnd().split("\n");
}
/** The runner's answers to the same, the TZ value coming from the
 * environment (null: unset), as at start-up. */
function runnerYear(tz: string | null, env: NodeJS.ProcessEnv = {}, wrap: string[] = []): string[] {
  const e: NodeJS.ProcessEnv = { ...process.env, ...env };
  if (tz === null) delete e["TZ"];
  else e["TZ"] = tz;
  const cmd = [...wrap, host];
  const lines = [`O ${WINTER}`, `N ${WINTER}`, `O ${SUMMER}`, `N ${SUMMER}`];
  return execFileSync(cmd[0]!, cmd.slice(1), { input: lines.join("\n") + "\n", encoding: "utf8", env: e }).trimEnd().split("\n");
}

/* ICU keeps a 3- or 4-letter id only where its own raw offset for it is
 * the C library's standard offset (TimeZone::detectHostTimeZone); else the
 * zone is fixed at the C library's offset, printed with the id's standard
 * name. The raw offset is ICU's, not the zone file's: Dublin's is 0 in
 * ICU's (rearguard) data, +1:00 in the main format's file, where Irish
 * Standard Time is standard and GMT a negative DST. */
describe("ICU's raw offset decides a 3- or 4-letter id (S113)", () => {
  test("TZ=Eire over a main-format Dublin file is a fixed +01:00, Greenwich Mean Time", () => {
    const dir = join(work, "eire");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "Eire"), readFileSync(dublin));
    mkdirSync(join(dir, "Europe"), { recursive: true });
    writeFileSync(join(dir, "Europe/Dublin"), readFileSync(dublin));
    const want = nodeYear("Eire", { TZDIR: dir });
    expect(want).toEqual(["3600000", "Greenwich Mean Time", "3600000", "Greenwich Mean Time"]);
    expect(runnerYear("Eire", { TZDIR: dir })).toEqual(want);
    // Europe/Dublin is not 3 or 4 letters long: ICU keeps the zone
    expect(nodeYear("Europe/Dublin", { TZDIR: dir })).toEqual(["0", "Greenwich Mean Time", "3600000", "Irish Standard Time"]);
    expect(runnerYear("Europe/Dublin", { TZDIR: dir })).toEqual(nodeYear("Europe/Dublin", { TZDIR: dir }));
  });

  /* Every 3- and 4-letter id ICU knows (the name table lists them all),
   * over this machine's zoneinfo: ICU's aliases that no tzdata ships (PST,
   * IST), links (EST, CET, Eire), zones (UTC, GMT). */
  test("every 3- and 4-letter id ICU knows answers as in Node", () => {
    const names = readFileSync(join(repoRoot, "packages/runtime/src/shared/scr_zone_names.h"), "utf8");
    const ids = [...names.matchAll(/^ {2}\{"([^"]{3,4})", /gm)].map((m) => m[1]!);
    expect(ids).toContain("Eire");
    expect(ids).toContain("PST");
    for (const id of ids) expect([id, ...runnerYear(id)]).toEqual([id, ...nodeYear(id)]);
  });
});

/* Node names a zone by ICU's DST flag, from ICU's own data, which tzdata's
 * rearguard format makes: no negative DST. A main-format file (Europe/
 * Dublin's GMT a negative DST since 1971; Windhoek's WAT 1994-2017;
 * Morocco's Ramadan months since 2018) carries the flags the other way
 * round, and the runner turns them back (wn_tz_name_dst). Every day 1970-
 * 2025 (the fixtures are tzdata 2026f, Node's ICU 2026b: their 2026 rules
 * differ), main format (plain/, Ubuntu 26.04) and rearguard (rearguard/,
 * Ubuntu 24.04), against Node. */
const formats = ["plain", "rearguard"];
describe("zone names follow ICU's DST flag in either data format (S113)", () => {
  const days: number[] = [];
  for (let t = Date.UTC(1970, 0, 1, 12); t < Date.UTC(2026, 0, 1); t += 86400000) days.push(t);
  for (const format of formats) {
    for (const zone of ["Europe/Dublin", "Africa/Windhoek", "Africa/Casablanca", "Africa/El_Aaiun", "Europe/Prague"]) {
      test(`${format} ${zone}`, () => {
        const dir = join(repoRoot, "tests/fixtures/wn-tz-oracle", format);
        const src = `for (let t = ${days[0]}; t < ${days[days.length - 1] + 1}; t += 86400000) { const d = new Date(t); console.log(String(-d.getTimezoneOffset() * 60000)); console.log(/\\((.*)\\)$/.exec(String(d))[1]); }`;
        const node = execFileSync(process.execPath, ["-e", src], { encoding: "utf8", maxBuffer: 1 << 26, env: { ...process.env, TZ: zone, TZDIR: dir, LC_ALL: "C" } }).trimEnd().split("\n");
        const runner = ask([`Z ${zone}`, ...days.flatMap((t) => [`O ${t}`, `N ${t}`])], { TZDIR: dir }).slice(1);
        expect(runner.length).toBe(node.length);
        const differ: string[] = [];
        for (let i = 0; i < days.length; i++) {
          const day = new Date(days[i]!).toISOString().slice(0, 10);
          expect([day, runner[2 * i]]).toEqual([day, node[2 * i]]);
          if (runner[2 * i + 1] !== node[2 * i + 1]) differ.push(day);
        }
        expect(differ).toEqual([]);
      });
    }
  }
});

/* Where a zone file cannot show ICU's flag at all, the runner takes it
 * from wn_zone_dst.h (scripts/gen-zone-dst.mjs, from ICU's data): main-
 * format Windhoek changes its flag on 2017-09-03 where ICU does on 10-24;
 * main-format Casablanca and El Aaiun make 2018-10-28 to 2019-05-05
 * standard time by a change of flag alone; ICU counts Vancouver's -7:00
 * from 2026-11-01 on as daylight time, where tzdata in either format has
 * it as standard time. Each run of the table, from files in both formats,
 * against Node: a second before it, its first second, a day in, noon of
 * each day inside, its last second and the second after (the last two up
 * to V8's kMaxInt seconds, past which V8 never asks a name). */
describe("ICU's DST flag where a zone file cannot show it (S113 (b))", () => {
  const table = readFileSync(join(runtime, "wn_zone_dst.h"), "utf8");
  const runs = [...table.matchAll(/^ {4}\{"([^"]+)", (\d+), (\d+), (-?\d+), ([01])\},/gm)].map((m) => ({ zone: m[1]!, from: Number(m[2]), to: Number(m[3]) }));
  test("the table names the runs this test was written for", () => {
    expect(runs.map((r) => `${r.zone} ${new Date(r.from * 1000).toISOString()} ${new Date(r.to * 1000).toISOString()}`)).toEqual([
      "Africa/Casablanca 2018-10-28T02:00:00.000Z 2019-05-05T02:00:00.000Z",
      "Africa/El_Aaiun 2018-10-28T02:00:00.000Z 2019-05-05T02:00:00.000Z",
      "Africa/Windhoek 2017-09-03T01:00:00.000Z 2017-10-23T22:00:00.000Z",
      "America/Vancouver 2026-11-01T09:00:00.000Z 2038-01-19T03:14:08.000Z",
    ]);
  });
  const KMAXINT = 2 ** 31 - 1;
  for (const format of formats) {
    for (const r of runs) {
      test(`${format} ${r.zone} ${new Date(r.from * 1000).toISOString().slice(0, 10)}`, () => {
        const dir = join(repoRoot, "tests/fixtures/wn-tz-oracle", format);
        expect(existsSync(join(dir, r.zone))).toBe(true);
        const secs = [r.from - 1, r.from, r.from + 86400];
        for (let t = Math.ceil((r.from - 43200) / 86400) * 86400 + 43200; t < r.to; t += 86400) if (t > r.from + 86400) secs.push(t);
        for (const t of [r.to - 1, r.to]) if (t <= KMAXINT) secs.push(t);
        const ms = [...new Set(secs)].sort((a, b) => a - b).map((t) => t * 1000);
        const src = `for (const t of ${JSON.stringify(ms)}) { const d = new Date(t); console.log(String(-d.getTimezoneOffset() * 60000)); console.log(/\\((.*)\\)$/.exec(String(d))[1]); }`;
        const node = execFileSync(process.execPath, ["-e", src], { encoding: "utf8", maxBuffer: 1 << 26, env: { ...process.env, TZ: r.zone, TZDIR: dir, LC_ALL: "C" } }).trimEnd().split("\n");
        const runner = ask([`Z ${r.zone}`, ...ms.flatMap((t) => [`O ${t}`, `N ${t}`])], { TZDIR: dir }).slice(1);
        const at = (i: number) => new Date(ms[i]!).toISOString();
        expect(ms.map((_, i) => [at(i), runner[2 * i], runner[2 * i + 1]])).toEqual(ms.map((_, i) => [at(i), node[2 * i], node[2 * i + 1]]));
      });
    }
  }
});

/* The system zone, in a user and mount namespace whose /etc is this one's
 * but for its localtime (a copy of `copy`, or none when null), as
 * tz-matrix.test.ts sets it up; null where the machine refuses one. */
function etcNamespace(copy: string | null): string[] | null {
  const probe = spawnSync("unshare", ["--user", "--map-root-user", "--mount", "true"], { encoding: "utf8" });
  if (probe.status !== 0) return null;
  const script = [
    "set -e",
    'w=$(mktemp -d); mkdir "$w/orig" "$w/etc"',
    'mount --bind /etc "$w/orig"',
    'for e in /etc/* /etc/.[!.]*; do [ -e "$e" ] || [ -L "$e" ] || continue; n=${e#/etc/}; [ "$n" = localtime ] && continue; ln -s "$w/orig/$n" "$w/etc/$n"; done',
    'if [ -n "$1" ]; then cp "$1" "$w/etc/localtime"; fi',
    'mount --bind "$w/etc" /etc',
    'shift; exec "$@"',
  ].join("\n");
  return ["unshare", "--user", "--map-root-user", "--mount", "sh", "-c", script, "sh", copy ?? ""];
}

/* /etc/localtime a copy of Dublin's file: ICU names it after the first
 * zoneinfo file with the same bytes, Eire on this kind of machine, and
 * then keeps or fixes it by ICU's raw offset against the C library's
 * standard offset for the TZ value (none for an unset TZ: the file's,
 * +1:00). Measured under Node v24.18.1: TZ=EST5EDT,... a fixed -05:00 and
 * TZ unset a fixed +01:00, both "Greenwich Mean Time"; TZ=GMT0BST,...
 * the Dublin zone. */
describe("a copied /etc/localtime is kept or fixed by ICU's raw offset (S113)", () => {
  const sysDublin = "/usr/share/zoneinfo/Europe/Dublin";
  for (const tz of ["EST5EDT,M3.2.0,M11.1.0", "GMT0BST,M3.5.0/1,M10.5.0", null]) {
    test(`/etc/localtime a copy of Europe/Dublin, TZ=${tz === null ? "(unset)" : JSON.stringify(tz)}`, (ctx) => {
      if (!existsSync(sysDublin)) return ctx.skip("no /usr/share/zoneinfo/Europe/Dublin");
      const ns = etcNamespace(sysDublin);
      if (ns === null) return ctx.skip("this machine refuses an unprivileged user namespace");
      const want = nodeYear(tz, {}, ns);
      expect(runnerYear(tz, {}, ns)).toEqual(want);
    });
  }
});

/* A TZ rule string whose fields are out of range: glibc refuses the date
 * (parse_rule) but keeps what it read and computes with it; the runner
 * works out the same DST flags for ICU's 2007 probes without reading past
 * a table (this driver runs under ASan and UBSan). A month glibc itself
 * reads outside its table for (M0 in a common year, M26 on) has no defined
 * answer there; the runner takes standard time (S113 (g)). With a system
 * zone to name, none of this shows; without one (no /etc/localtime), the
 * flags pick a zone from ICU's remap table. */
describe("TZ rule strings with fields out of range (S113)", () => {
  const defined = [
    "EST5EDT,M13.1.0,M3.1.0",
    "EST5EDT,M3.1.0,M13.1.0",
    "EST5EDT,M25.2.0,M3.1.0",
    "EST5EDT,M3.0.0,M11.1.0",
    "EST5EDT,M3.6.0,M11.1.0",
    "EST5EDT,M3.2.7,M11.1.0",
    "EST5EDT,M3.65537.0,M11.1.0",
    "EST5EDT,J0,J100",
    "EST5EDT,J366,J100",
    "EST5EDT,366,100",
    "EST5EDT,M3.2.0/-200,M11.1.0",
    "EST5EDT,M3.2.0,M11.1.0/65535:59:59",
    "EST99EDT,M3.2.0,M11.1.0",
    "EST5:99EDT,M3.2.0,M11.1.0",
    "EST5EDT,M3.2.-1,M11.1.0",
  ];
  const undefinedInGlibc = ["EST5EDT,M0.1.0,M3.1.0", "EST5EDT,M3.1.0,M0.1.0", "EST5EDT,M-1.1.0,M3.1.0", "EST5EDT,M3.2.0,M", "EST5EDT,M65535.1.0,M3.1.0"];
  test("with the system zone, every one answers as Node", () => {
    for (const tz of [...defined, ...undefinedInGlibc]) expect([tz, ...runnerYear(tz)]).toEqual([tz, ...nodeYear(tz)]);
  });
  test("with no /etc/localtime, ICU's remap table reads glibc's flags", (ctx) => {
    const ns = etcNamespace(null);
    if (ns === null) return ctx.skip("this machine refuses an unprivileged user namespace");
    for (const tz of defined) expect([tz, ...runnerYear(tz, {}, ns)]).toEqual([tz, ...nodeYear(tz, {}, ns)]);
    // M3.1.0,M13.1.0: DST from March to past the year's end, so December
    // 2007 keeps it, and EST/EDT -5:00 with December DST is in no remap row:
    // the zone is ICU's EST (America/Panama)
    expect(nodeYear("EST5EDT,M3.1.0,M13.1.0", {}, ns)).toEqual(["-18000000", "Eastern Standard Time", "-18000000", "Eastern Standard Time"]);
  });
});
