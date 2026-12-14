#!/usr/bin/env node
/* Generates packages/runtime/src/shared/scr_zone_names.h — the native lanes' table
 * of the zone names Node prints in Date#toString ("(Central Standard
 * Time)"), SEMANTICS.md S113. Node's name is ICU's long display name of the
 * zone for standard or daylight time (V8's ICUTimezoneCache::LocalTimezone,
 * en-US under a C/POSIX/English locale), chosen by ICU's DST flag; a native
 * binary has no ICU, so it reads the C library's DST flag (tm_isdst) and
 * this table maps (zone, flag) to the name Node prints.
 *
 * The table is MEASURED, not transcribed: for every zone id Node's ICU
 * knows (its zoneinfo64.res, read out of the Node binary by
 * lib/icu-data.mjs; links and ICU's own aliases included), this script sets
 * process.env.TZ (Node re-reads its zone) and reads String(new Date(t)) at
 * noon UTC of every day from 1970 to 2037 — every instant V8 decides a name
 * at (it maps the others to an "equivalent" instant in that range first) —
 * and pairs each name with the C library's tm_isdst for the same instant
 * in the zone file the wasm-native runner reads for that id (a link's
 * target where this machine has it, as wn_tz.c does; a small C helper this
 * script compiles with `cc`). Each flag maps to the name Node printed most
 * often with it; the minority samples (a zone whose C library flag and ICU
 * flag disagree for some period — the tzdata versions differ, or the zone
 * has negative DST in one data format and not the other) are counted and
 * printed, and the header records them per zone.
 *
 * ICU keeps a 3- or 4-letter id only when its own raw offset is the C
 * library's standard offset (TimeZone::detectHostTimeZone); otherwise the
 * zone is fixed at the C library's offset under that id, and prints the
 * id's standard name. So each row also carries ICU's raw offset for the id
 * (zoneinfo64.res, at the instant RAW_AT below: ICU reads it at the current
 * time, and no zone's raw offset changes in ICU's data from 2026 to 2040)
 * and, for a 3- or 4-letter id, the name Node prints for that fixed zone.
 * Node is measured with TZDIR at a scratch directory whose file for the id
 * is a one-type zone at ICU's raw offset (so ICU keeps the zone) or an hour
 * off it (so ICU fixes it): what the C library reads never decides which.
 *
 * The C library's flags are this machine's (its tzdata, header line 3), so
 * the table depends on it; the ids, raw offsets and fixed names do not.
 *
 *   node scripts/gen-zone-names.mjs           # rewrite the header
 *   node scripts/gen-zone-names.mjs --check   # require byte-identity
 *
 * Run it with the pinned Node (v24.18.1) under LC_ALL=C. */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { icuZoneinfo } from "./lib/icu-data.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outPath = join(root, "packages/runtime/src/shared/scr_zone_names.h");
const check = process.argv.includes("--check");

for (const v of ["LC_ALL", "LC_MESSAGES", "LANG"]) {
  const val = process.env[v];
  if (val !== undefined && val !== "" && !/^(C|POSIX|en_US)([._@].*)?$/.test(val)) {
    throw new Error(`run under an English or C locale (${v}=${val}): Node's zone names follow the locale`);
  }
}

const zi = readFileSync("/usr/share/zoneinfo/tzdata.zi", "utf8");
const tzVersion = /^# version (\S+)/m.exec(zi)?.[1] ?? "?";
const icu = icuZoneinfo();
const zones = [...icu.ids].sort();
/* the file the runner reads for an id: a link's target where this machine
 * has it (wn_tz.c tz_icu_link), else the id's own */
const fileFor = (id) => {
  const target = icu.zones.get(id).target;
  return target !== undefined && existsSync(join("/usr/share/zoneinfo", target)) ? target : id;
};
/* ICU reads a zone's raw offset at the current time; no zone's changes in
 * its data from 2026 to 2040 (checked below), so any instant there will do */
const RAW_AT = Date.UTC(2026, 0, 1) / 1000;
const short = (id) => id.length >= 3 && id.length <= 4;
for (const id of zones) {
  for (let y = 2026; y <= 2040; y++) {
    if (icu.rawAt(id, Date.UTC(y, 6, 1) / 1000) !== icu.rawAt(id, RAW_AT)) throw new Error(`${id}: ICU's raw offset changes in ${y}; RAW_AT no longer stands for the current time`);
  }
}

/* A TZif version 1 file of one local time type at `east` seconds, no DST */
function fixedZoneFile(east) {
  const head = Buffer.alloc(44);
  head.write("TZif", 0, "latin1");
  head.writeUInt32BE(1, 36); // typecnt
  head.writeUInt32BE(4, 40); // charcnt
  const type = Buffer.alloc(6);
  type.writeInt32BE(east, 0);
  return Buffer.concat([head, type, Buffer.from("FIX\0", "latin1")]);
}

// Noon UTC of every day, 1970-01-01 .. 2037-12-31.
const samples = [];
for (let t = Date.UTC(1970, 0, 1, 12); t < Date.UTC(2038, 0, 1); t += 86400000) samples.push(t);

const work = mkdtempSync(join(tmpdir(), "gen-zone-names-"));
let flags;
try {
  writeFileSync(
    join(work, "isdst.c"),
    `#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <time.h>
int main(int argc, char **argv) {
  long long first = atoll(argv[1]), step = atoll(argv[2]), count = atoll(argv[3]);
  for (int a = 4; a < argc; a++) {
    setenv("TZ", argv[a], 1);
    tzset();
    for (long long i = 0; i < count; i++) {
      time_t t = (time_t)((first + i * step) / 1000);
      struct tm tm;
      putchar(localtime_r(&t, &tm) != NULL && tm.tm_isdst > 0 ? '1' : '0');
    }
    putchar('\\n');
  }
  return 0;
}
`,
  );
  execFileSync("cc", ["-O1", "-o", join(work, "isdst"), join(work, "isdst.c")]);
  const out = execFileSync(join(work, "isdst"), [String(samples[0]), "86400000", String(samples.length), ...zones.map(fileFor)], {
    encoding: "utf8",
    maxBuffer: 1 << 30,
  });
  flags = out.split("\n");
} finally {
  rmSync(work, { recursive: true, force: true });
}

const savedTz = process.env.TZ;
const savedTzdir = process.env.TZDIR;
const scratch = mkdtempSync(join(tmpdir(), "gen-zone-names-tzdir-"));
/* A scratch TZDIR whose file for `id` is a fixed zone at `east`. */
const tzdirWith = (id, east) => {
  const dir = join(scratch, String(east));
  if (!existsSync(join(dir, id))) {
    mkdirSync(dirname(join(dir, id)), { recursive: true });
    writeFileSync(join(dir, id), fixedZoneFile(east));
  }
  return dir;
};
const nameNow = () => {
  const s = String(new Date(samples[0]));
  return s.slice(s.indexOf("(") + 1, -1);
};
const names = new Map(); // name -> index
const nameIndex = (n) => {
  if (!names.has(n)) names.set(n, names.size);
  return names.get(n);
};
const rows = [];
const residue = [];
for (let zi2 = 0; zi2 < zones.length; zi2++) {
  const id = zones[zi2];
  const raw = icu.rawAt(id, RAW_AT);
  // glibc re-reads its zone only when TZ changes (tzset_internal), so
  // each measurement below starts from another value
  process.env.TZ = "UTC0";
  process.env.TZDIR = tzdirWith(id, raw);
  process.env.TZ = id;
  const counts = [new Map(), new Map()];
  const zf = flags[zi2];
  for (let i = 0; i < samples.length; i++) {
    const s = String(new Date(samples[i]));
    const name = s.slice(s.indexOf("(") + 1, -1);
    const m = counts[zf[i] === "1" ? 1 : 0];
    m.set(name, (m.get(name) ?? 0) + 1);
  }
  const pick = (m) => [...m.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
  const std = pick(counts[0]);
  const dst = pick(counts[1]);
  // A flag the C library never raised in range keeps the other flag's name.
  const stdName = std ? std[0] : dst[0];
  const dstName = dst ? dst[0] : stdName;
  let minority = 0;
  for (const [m, chosen] of [[counts[0], stdName], [counts[1], dstName]]) {
    for (const [n, c] of m) if (n !== chosen) minority += c;
  }
  if (minority > 0) residue.push(`${id}: ${minority}`);
  // the name of the fixed zone ICU makes of a 3- or 4-letter id whose raw
  // offset is not the C library's (none when it prints its GMT format)
  let fixedName = null;
  if (short(id)) {
    process.env.TZ = "UTC0";
    process.env.TZDIR = tzdirWith(id, raw + 3600);
    process.env.TZ = id;
    const n = nameNow();
    const off = raw + 3600, a = Math.abs(off);
    if (-new Date(samples[0]).getTimezoneOffset() * 60 !== off) throw new Error(`${id}: ICU did not fix the zone at the C library's offset`);
    const gmt = `GMT${off < 0 ? "-" : "+"}${String(Math.floor(a / 3600)).padStart(2, "0")}:${String(Math.floor(a / 60) % 60).padStart(2, "0")}`;
    if (n !== gmt) fixedName = n;
  }
  rows.push({ id, std: nameIndex(stdName), dst: nameIndex(dstName), minority, raw, fixed: fixedName === null ? null : nameIndex(fixedName) });
}
if (savedTz === undefined) delete process.env.TZ;
else process.env.TZ = savedTz;
if (savedTzdir === undefined) delete process.env.TZDIR;
else process.env.TZDIR = savedTzdir;
rmSync(scratch, { recursive: true, force: true });

const cstr = (s) => JSON.stringify(s).replace(/[\u0080-￿]/g, (ch) => [...Buffer.from(ch, "utf8")].map((b) => `\\x${b.toString(16)}`).join("") + '""');
let h = `/* GENERATED by scripts/gen-zone-names.mjs — do not edit.
 * Node ${process.version} (ICU ${process.versions.icu}, CLDR ${process.versions.cldr}, tz ${process.versions.tz}),
 * C library DST flags from tzdata ${tzVersion}; ${zones.length} zones, ${names.size} names.
 * Each zone id ICU knows, with its name for tm_isdst 0 and 1 (SEMANTICS.md
 * S113); a zone whose C library flag disagreed with ICU's for some sampled
 * days carries that day count in \`minority\` (the days whose name the
 * table cannot match). Names and raw offsets derived from ICU and CLDR
 * data: © Unicode, Inc. and others, under the Unicode License v3
 * (https://www.unicode.org/license.txt).
 * Minority zones: ${residue.length === 0 ? "none" : residue.length}. */
#ifndef SCR_ZONE_NAMES_H
#define SCR_ZONE_NAMES_H

static const char *const scr_zone_name_strs[${names.size}] = {
`;
for (const n of names.keys()) h += `  ${cstr(n)},\n`;
h += `};

/* icu_raw: ICU's raw offset for the id, seconds east (TimeZone::
 * getRawOffset); fixed_name: for a 3- or 4-letter id, the name of the zone
 * ICU fixes at the C library's offset when that is not icu_raw
 * (SCR_ZONE_NO_NAME: its GMT format) */
#define SCR_ZONE_NO_NAME 0xffff
typedef struct {
  const char *id;
  unsigned short std_name, dst_name;
  unsigned short minority;
  int icu_raw;
  unsigned short fixed_name;
} ScrZoneName;

/* Sorted by id (strcmp order) for bsearch. */
static const ScrZoneName scr_zone_names[${rows.length}] = {
`;
rows.sort((a, b) => (Buffer.compare(Buffer.from(a.id), Buffer.from(b.id))));
for (const r of rows) h += `  {${cstr(r.id)}, ${r.std}, ${r.dst}, ${Math.min(r.minority, 65535)}, ${r.raw}, ${r.fixed === null ? "SCR_ZONE_NO_NAME" : r.fixed}},\n`;
h += `};

#endif /* SCR_ZONE_NAMES_H */
`;

if (check) {
  const have = readFileSync(outPath, "utf8");
  if (have !== h) {
    console.error(`${outPath} does not reproduce`);
    process.exit(1);
  }
  console.log(`${outPath} reproduces byte-identically`);
} else {
  writeFileSync(outPath, h);
  console.log(`wrote ${outPath}: ${rows.length} zones, ${names.size} names; minority zones: ${residue.join(", ") || "none"}`);
}
