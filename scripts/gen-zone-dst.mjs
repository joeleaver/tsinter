#!/usr/bin/env node
/* Generates packages/runtime/src/wasmnative/wn_zone_dst.h — where ICU's DST
 * flag, which picks the zone name Node prints (SEMANTICS.md S113), is not
 * what the wasm-native runner can work out from a zone file alone.
 *
 * The runner names a zone by ICU's flag as the zone file shows it
 * (wn_tzfile.c `wn_tz_name_dst`): the file's flag, turned back where a
 * main-format file has negative DST. ICU's data is tzdata's rearguard
 * format; a main-format file carries the same offsets, but some of its
 * flag changes fall elsewhere, and a file cannot show where the rearguard
 * format would have put them (Windhoek's main format changes its flag on
 * 2017-09-03, rearguard on 10-24; Casablanca's main format makes
 * 2018-10-28 standard time by a change of flag alone, rearguard keeps DST
 * until 2019-05-05). This script finds every such run from the data
 * rather than by hand:
 *
 * - tzdata at the release Node's ICU carries (zoneinfo64.res says which),
 *   fetched from IANA (or the file TZDATA_TARBALL names) and checked
 *   against the digest pinned below, is compiled with the machine's zic in
 *   both data formats (main as distributed, rearguard through the
 *   tarball's own ziguard.awk), each as "fat" and "slim" files;
 * - the runner's own reader (lib/zone-name-dst-probe.c, built here against
 *   wn_tzfile.c and wn_tzrule.c) answers each file's offset and naming
 *   flag at every transition of the file and of ICU's data in [0, 2^31)
 *   seconds, the instants V8 asks a name at;
 * - Node answers ICU's flag there (its offset is not ICU's raw offset, as
 *   in gen-zone-names.mjs), for every zone of ICU's data that has a file.
 *
 * Where the offsets agree and the flags do not, the run goes in the table
 * with ICU's offset and flag; wn_tz.c answers ICU's flag there wherever
 * the zone's file has that offset, whichever format or release the file
 * is. Where the offsets differ, the data sets differ (S113 (a)), and no
 * flag is corrected.
 *
 *   node scripts/gen-zone-dst.mjs           # rewrite the header
 *   node scripts/gen-zone-dst.mjs --check   # require byte-identity
 *
 * Run it with the pinned Node (v24.18.1). It reads nothing of the
 * machine's tzdata; it needs tar, awk, zic and a C compiler (CC, else cc). */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { icuZoneinfo } from "./lib/icu-data.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outPath = join(root, "packages/runtime/src/wasmnative/wn_zone_dst.h");
const runtime = join(root, "packages/runtime/src/wasmnative");
const check = process.argv.includes("--check");

/* tzdata<version>.tar.gz of each release this table has been generated
 * from (its OpenPGP signature checked against Paul Eggert's key, 7E3792A9
 * D8ACF7D6 33BC1588 ED97E90E 62AA7E34, when pinned) */
const TZDATA_SHA256 = {
  "2026b": "114543d9f19a6bfeb5bca43686aea173d38755a3db1f2eec112647ae92c6f544",
};
/* the data files the tarball's Makefile compiles (YDATA and BACKWARD; no
 * backzone, which ICU's data leaves out too: its Oslo is Berlin) */
const DATA = ["africa", "antarctica", "asia", "australasia", "europe", "northamerica", "southamerica", "etcetera", "backward"];
/* the instants V8 asks a zone's name at: [0, kMaxInt] seconds */
const LO = 0;
const HI = 2 ** 31;

const icu = icuZoneinfo();

async function tzdataTarball(version) {
  const want = TZDATA_SHA256[version];
  if (want === undefined) throw new Error(`no pinned tzdata${version}.tar.gz digest: add one to TZDATA_SHA256 after checking the release's signature`);
  const cache = join(process.env["XDG_CACHE_HOME"] || join(homedir(), ".cache"), "tsinter", `tzdata${version}.tar.gz`);
  const path = process.env["TZDATA_TARBALL"] ?? cache;
  let bytes;
  if (existsSync(path)) bytes = readFileSync(path);
  else {
    const url = `https://data.iana.org/time-zones/releases/tzdata${version}.tar.gz`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    bytes = Buffer.from(await res.arrayBuffer());
  }
  const got = createHash("sha256").update(bytes).digest("hex");
  if (got !== want) throw new Error(`${path}: sha256 ${got}, want ${want}`);
  if (!existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
  }
  return path;
}

/* A TZif version 1 file of one local time type at `east` seconds, no DST:
 * Node's TZDIR for a 3- or 4-letter id, so that ICU keeps the zone */
function fixedZoneFile(east) {
  const head = Buffer.alloc(44);
  head.write("TZif", 0, "latin1");
  head.writeUInt32BE(1, 36); // typecnt
  head.writeUInt32BE(4, 40); // charcnt
  const type = Buffer.alloc(6);
  type.writeInt32BE(east, 0);
  return Buffer.concat([head, type, Buffer.from("FIX\0", "latin1")]);
}

const scratch = mkdtempSync(join(tmpdir(), "gen-zone-dst-"));
try {
  // ── tzdata in both formats ────────────────────────────────────────────
  const tarball = await tzdataTarball(icu.version);
  const src = join(scratch, "src");
  mkdirSync(src);
  execFileSync("tar", ["-xzf", tarball, "-C", src]);
  const rearSrc = join(scratch, "rearguard-src");
  mkdirSync(rearSrc);
  for (const f of DATA) {
    const out = execFileSync("awk", ["-v", "DATAFORM=rearguard", "-f", join(src, "ziguard.awk"), join(src, f)], { maxBuffer: 1 << 26 });
    writeFileSync(join(rearSrc, f), out);
  }
  const variants = [];
  for (const [format, dir] of [["main", src], ["rearguard", rearSrc]]) {
    for (const bloat of ["fat", "slim"]) {
      const out = join(scratch, `${format}-${bloat}`);
      execFileSync("zic", ["-b", bloat, "-d", out, ...DATA.map((f) => join(dir, f))], { stdio: ["ignore", "ignore", "inherit"] });
      variants.push({ name: `${format}-${bloat}`, dir: out });
    }
  }

  // ── the runner's reader ───────────────────────────────────────────────
  const probe = join(scratch, "probe");
  execFileSync(process.env["CC"] || "cc", ["-std=gnu11", "-O1", `-I${runtime}`, join(root, "scripts/lib/zone-name-dst-probe.c"), join(runtime, "wn_tzfile.c"), join(runtime, "wn_tzrule.c"), "-lm", "-o", probe]);

  // ── every zone of ICU's data, against Node ────────────────────────────
  const zones = [...icu.zones.entries()].filter(([, e]) => e.target === undefined).map(([id]) => id).sort();
  const savedTz = process.env.TZ;
  const savedTzdir = process.env.TZDIR;
  const runs = new Map(); // id -> [{from, to, off, dst}]
  let checked = 0;
  for (const id of zones) {
    const files = variants.filter((v) => existsSync(join(v.dir, id)));
    if (files.length === 0) continue;
    if (files.length !== variants.length) throw new Error(`${id}: compiled in some formats only`);
    checked++;
    // each variant: its transitions, then its answers at the breakpoints
    const questions = [];
    for (const v of files) questions.push(`F ${join(v.dir, id)}`);
    const loaded = execFileSync(probe, [], { input: questions.join("\n") + "\n", encoding: "utf8" }).trimEnd().split("\n");
    const points = new Set([LO]);
    for (let at = 0, k = 0; k < files.length; k++) {
      const [ok, n] = loaded[at++].split(" ").map(Number);
      if (ok !== 1) throw new Error(`${files[k].name}/${id}: the runner's reader refuses it`);
      for (let i = 0; i < n; i++) points.add(Number(loaded[at++]));
    }
    const e = icu.zones.get(id);
    for (const t of e.trans) if (t >= LO && t < HI) points.add(t);
    const sorted = [...points].sort((a, b) => a - b);
    // ICU's offset and flag at each breakpoint, from Node
    const raw = icu.rawAt(id, Date.UTC(2026, 0, 1) / 1000);
    const tzdir = join(scratch, "tzdir", String(raw));
    if (!existsSync(join(tzdir, id))) {
      mkdirSync(dirname(join(tzdir, id)), { recursive: true });
      writeFileSync(join(tzdir, id), fixedZoneFile(raw));
    }
    // glibc re-reads its zone only when TZ changes: start from another value
    process.env.TZ = "UTC0";
    process.env.TZDIR = tzdir;
    process.env.TZ = id;
    const raws = icu.rawSeries(id, sorted);
    const node = sorted.map((t, i) => {
      const off = -new Date(t * 1000).getTimezoneOffset() * 60;
      return { off, dst: off !== raws[i] ? 1 : 0 };
    });
    // the runner's offset and flag there, per variant
    const segs = [];
    for (const v of files) {
      const q = [`F ${join(v.dir, id)}`, ...sorted.map((t) => `Q ${t}`)];
      const ans = execFileSync(probe, [], { input: q.join("\n") + "\n", encoding: "utf8", maxBuffer: 1 << 26 }).trimEnd().split("\n");
      const head = Number(ans[0].split(" ")[1]);
      const rows = ans.slice(1 + head);
      if (rows.length !== sorted.length) throw new Error(`${v.name}/${id}: ${rows.length} answers for ${sorted.length} questions`);
      sorted.forEach((t, i) => {
        const [off, dst] = rows[i].split(" ").map(Number);
        const want = node[i];
        if (off === want.off && dst !== want.dst) segs.push({ from: t, to: i + 1 < sorted.length ? sorted[i + 1] : HI, off: want.off, dst: want.dst });
      });
    }
    // one run per stretch: union over the variants, adjacent pieces joined
    segs.sort((a, b) => a.from - b.from || a.to - b.to);
    const merged = [];
    for (const s of segs) {
      const last = merged[merged.length - 1];
      if (last && s.from <= last.to && s.off === last.off && s.dst === last.dst) last.to = Math.max(last.to, s.to);
      else if (last && s.from < last.to) throw new Error(`${id}: overlapping runs disagree at ${s.from}`);
      else merged.push({ ...s });
    }
    if (merged.length > 0) runs.set(id, merged);
  }
  if (savedTz === undefined) delete process.env.TZ;
  else process.env.TZ = savedTz;
  if (savedTzdir === undefined) delete process.env.TZDIR;
  else process.env.TZDIR = savedTzdir;

  // ── the header ────────────────────────────────────────────────────────
  const iso = (t) => new Date(t * 1000).toISOString().replace(".000Z", "Z");
  const entries = [...runs.entries()].sort((a, b) => Buffer.compare(Buffer.from(a[0]), Buffer.from(b[0])));
  const count = entries.reduce((n, [, r]) => n + r.length, 0);
  let h = `/* GENERATED by scripts/gen-zone-dst.mjs — do not edit.
 * Node ${process.version}'s ICU ${process.versions.icu} (tz ${icu.version}) against tzdata ${icu.version} compiled
 * in the main and rearguard formats: ${checked} zones checked, ${count} runs.
 * Where ICU's DST flag (which picks the name Node prints) is not what the
 * runner works out from a zone file (wn_tz_name_dst), ICU's offset and
 * flag (SEMANTICS.md S113 (b)); wn_tz.c answers the flag wherever the
 * zone's file has that offset there. Derived from ICU data: © Unicode,
 * Inc. and others, under the Unicode License v3
 * (https://www.unicode.org/license.txt); tzdata is in the public domain. */
#ifndef WN_ZONE_DST_H
#define WN_ZONE_DST_H

#include <stdint.h>

/* ICU zone \`zone\` has offset \`utoff\` (seconds east) and DST flag \`dst\`
 * from POSIX second \`from\` up to \`to\`. Sorted by zone (strcmp order),
 * then by from. */
typedef struct {
  const char *zone;
  int64_t from, to;
  int32_t utoff;
  uint8_t dst;
} WnZoneDst;

static const WnZoneDst wn_zone_dst[${Math.max(count, 1)}] = {
`;
  for (const [id, rs] of entries) {
    for (const r of rs) h += `    {${JSON.stringify(id)}, ${r.from}, ${r.to}, ${r.off}, ${r.dst}}, /* ${iso(r.from)} to ${iso(r.to)} */\n`;
  }
  if (count === 0) h += `    {"", 0, 0, 0, 0},\n`;
  h += `};
static const unsigned wn_zone_dst_count = ${count};

#endif /* WN_ZONE_DST_H */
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
    console.log(`wrote ${outPath}: ${checked} zones checked, ${count} runs`);
    for (const [id, rs] of entries) for (const r of rs) console.log(`  ${id} ${iso(r.from)} .. ${iso(r.to)} off ${r.off} dst ${r.dst}`);
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
