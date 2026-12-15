/* tzCall: local time in the zone Node would pick (ICU's choice; SEMANTICS.md
 * S113), for the native runner (abi.ts's `tsinter.tzCall`).
 *
 * The zone's rules are read by the runner itself (wn_tzfile.c), never
 * through the C library's zone state: that state follows the TZ variable,
 * and a host that pointed it at a zone would be writing the process
 * environment while a host thread (fetch's getaddrinfo, which calls
 * getenv) may read it (GH #570). This unit never writes the environment:
 * TZ is read from it until the program assigns or deletes process.env.TZ,
 * and from the program's value after that. */
#define _GNU_SOURCE
#include <dirent.h>
#include <limits.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

#include "wn_host.h"
#include "wn_tzfile.h"
#include "wn_zone_dst.h"
#include "wn_zone_links.h"
#include "../shared/scr_zone_names.h"

#define ZONEINFO "/usr/share/zoneinfo"

enum { TZ_ZONE = 1, TZ_FIXED = 2 };
static int tz_ready, tz_mode;
/* tz_row: the name table's row for the id ICU took (TZ_ZONE: the zone's
 * names, by its DST flag); tz_zone: the zone's rules (TZ_ZONE); tz_raw_s:
 * the fixed zone's offset east (TZ_FIXED); tz_fixed_name: the fixed zone's
 * name, NULL for ICU's GMT format (TZ_FIXED) */
static const ScrZoneName *tz_row;
static WnTz tz_zone;
static long tz_raw_s;
static const char *tz_fixed_name;
/* the program's own TZ once it has assigned (tz_prog_set 1, tz_prog its
 * value) or deleted (tz_prog_set 1, tz_prog NULL) process.env.TZ */
static int tz_prog_set;
static char *tz_prog;

/* ICU's isValidOlsonID (putil.cpp): no digit or comma before the end but
 * at most two trailing digits, or one of four POSIX-looking zone names */
static int tz_valid_olson(const char *id) {
  size_t i = 0;
  while (id[i] != '\0' && !(id[i] >= '0' && id[i] <= '9') && id[i] != ',') i++;
  size_t max = i + 2;
  while (i < max && id[i] >= '0' && id[i] <= '9') i++;
  return id[i] == '\0' || strcmp(id, "PST8PDT") == 0 || strcmp(id, "MST7MDT") == 0 || strcmp(id, "CST6CDT") == 0 || strcmp(id, "EST5EDT") == 0;
}
/* Whether zone `id` has a file in zoneinfo directory `dir`; with `out`
 * (PATH_MAX bytes), also that file's absolute path. */
static int tz_zone_file(const char *dir, const char *id, char *out) {
  if (id[0] == '\0' || id[0] == '/' || strstr(id, "..") != NULL) return 0;
  char path[PATH_MAX];
  if ((size_t)snprintf(path, sizeof path, "%s/%s", dir, id) >= sizeof path) return 0;
  struct stat st;
  if (stat(path, &st) != 0 || !S_ISREG(st.st_mode)) return 0;
  return out == NULL || realpath(path, out) != NULL;
}
/* ICU drops these prefixes from a zone name, from TZ and from
 * /etc/localtime's path alike (skipZoneIDPrefix). */
static const char *tz_strip_prefix(const char *id) {
  return strncmp(id, "posix/", 6) == 0 || strncmp(id, "right/", 6) == 0 ? id + 6 : id;
}
/* A zone id ICU links to another zone (wn_zone_links.h, from Node's ICU:
 * the IANA links and ICU's own aliases such as JST and IST) is read as the
 * zone it names, from the target's file, when `dir` has it. ICU carries
 * every link in its own data, so the link is that zone in Node whatever
 * the machine's zoneinfo holds: a C library's tzdata may lack the link's
 * file (Ubuntu 24.04 ships US/Eastern and the other `backward` links only
 * in tzdata-legacy; no tzdata ships ICU's aliases), or keep another zone
 * under the name (Debian and Ubuntu kept EST5EDT, EST, CET, MET, EET and
 * WET as zones after tz 2024b made them links; a tzdata built with
 * backzone keeps Europe/Oslo's history, where ICU's Oslo is Berlin). */
static int link_cmp(const void *key, const void *elem) { return strcmp((const char *)key, ((const WnZoneLink *)elem)->link); }
static const char *tz_icu_link(const char *dir, const char *id) {
  const WnZoneLink *l = bsearch(id, wn_zone_links, sizeof wn_zone_links / sizeof wn_zone_links[0], sizeof wn_zone_links[0], link_cmp);
  return l != NULL && tz_zone_file(dir, l->zone, NULL) ? l->zone : id;
}
/* ICU's DST flag for the zone of name-table row `row` at POSIX second s,
 * where the zone's file says `file_dst` (wn_tz_name_dst) and has offset
 * `utoff`: the file's answer, except in a run of wn_zone_dst.h (from ICU's
 * data, scripts/gen-zone-dst.mjs) where the file has ICU's offset but
 * cannot show ICU's flag (SEMANTICS.md S113 (b)): main-format Windhoek's
 * flag changes on 2017-09-03 where ICU's does on 10-24, for one. A link is
 * looked up as the zone ICU links it to. */
static int tz_icu_dst(const ScrZoneName *row, int64_t s, int32_t utoff, int file_dst) {
  const WnZoneLink *l = bsearch(row->id, wn_zone_links, sizeof wn_zone_links / sizeof wn_zone_links[0], sizeof wn_zone_links[0], link_cmp);
  const char *zone = l != NULL ? l->zone : row->id;
  for (unsigned i = 0; i < wn_zone_dst_count; i++) {
    const WnZoneDst *r = &wn_zone_dst[i];
    if (s >= r->from && s < r->to && r->utoff == utoff && strcmp(r->zone, zone) == 0) return r->dst;
  }
  return file_dst;
}
static int zone_cmp(const void *key, const void *elem) { return strcmp((const char *)key, ((const ScrZoneName *)elem)->id); }
static const ScrZoneName *tz_name_row(const char *id) {
  return bsearch(id, scr_zone_names, sizeof scr_zone_names / sizeof scr_zone_names[0], sizeof scr_zone_names[0], zone_cmp);
}

/* ICU's searchForTZFile: the first file under /usr/share/zoneinfo/, in
 * directory order, whose bytes are /etc/localtime's (`want`), skipping
 * posixrules and localtime; its name less that directory and a posix/ or
 * right/ prefix, into `out` (PATH_MAX bytes). */
static int tz_search(const char *dir, const uint8_t *want, size_t n, char *out) {
  DIR *d = opendir(dir);
  if (d == NULL) return 0;
  int found = 0;
  struct dirent *e;
  while (!found && (e = readdir(d)) != NULL) {
    const char *name = e->d_name;
    if (strcmp(name, ".") == 0 || strcmp(name, "..") == 0 || strcmp(name, "posixrules") == 0 || strcmp(name, "localtime") == 0) continue;
    char path[PATH_MAX];
    if ((size_t)snprintf(path, sizeof path, "%s%s", dir, name) >= sizeof path - 1) continue;
    DIR *sub = opendir(path);
    if (sub != NULL) {
      closedir(sub);
      strcat(path, "/");
      found = tz_search(path, want, n, out);
      continue;
    }
    FILE *f = fopen(path, "rb");
    if (f == NULL) continue;
    int same = fseek(f, 0, SEEK_END) == 0 && ftell(f) == (long)n && fseek(f, 0, SEEK_SET) == 0;
    uint8_t buf[512];
    for (size_t at = 0; same && at < n;) {
      size_t k = fread(buf, 1, n - at < sizeof buf ? n - at : sizeof buf, f);
      if (k == 0 || memcmp(buf, want + at, k) != 0) same = 0;
      at += k;
    }
    fclose(f);
    if (same) {
      strcpy(out, tz_strip_prefix(path + strlen(ZONEINFO "/")));
      found = 1;
    }
  }
  closedir(d);
  return found;
}

/* ICU's choice of the system zone (uprv_tzname past its TZ check), for a TZ
 * that is not a zone name or is unset. 1: `id` and the zoneinfo directory
 * `dir` to read it from (PATH_MAX bytes each); 0: no name, so ICU maps the
 * C library's abbreviations instead. */
static int tz_system_name(char *dir, char *id) {
  char rp[PATH_MAX];
  if (realpath("/etc/localtime", rp) != NULL && strcmp(rp, "/etc/localtime") != 0) {
    /* a link: its path names the zone, below /zoneinfo/; where the
     * resolved path has none, or ends in posixrules, the link's own text */
    char *base = rp, *tail = strstr(rp, "/zoneinfo/");
    char lk[PATH_MAX];
    if (tail == NULL || strcmp(tail + 10, "posixrules") == 0) {
      ssize_t k = readlink("/etc/localtime", lk, sizeof lk - 1);
      if (k > 0) {
        lk[k] = '\0';
        base = lk;
        tail = strstr(lk, "/zoneinfo/");
      }
    }
    if (tail == NULL) return 0;
    const char *name = tz_strip_prefix(tail + 10);
    if (!tz_valid_olson(name)) return 0;
    tail[9] = '\0'; /* base is now the zoneinfo directory */
    if ((size_t)snprintf(dir, PATH_MAX, "%s%s", base[0] == '/' ? "" : "/etc/", base) >= PATH_MAX || strlen(name) >= PATH_MAX) return 0;
    strcpy(id, name);
    return 1;
  }
  /* not a link: the zoneinfo file with the same bytes */
  FILE *f = fopen("/etc/localtime", "rb");
  if (f == NULL) return 0;
  uint8_t *want = NULL;
  size_t n = 0, cap = 0, k;
  uint8_t buf[4096];
  while ((k = fread(buf, 1, sizeof buf, f)) > 0) {
    if (n + k > cap) {
      cap = (n + k) * 2;
      want = realloc(want, cap);
      if (!want) abort();
    }
    memcpy(want + n, buf, k);
    n += k;
  }
  fclose(f);
  int found = tz_search(ZONEINFO "/", want, n, id) && tz_valid_olson(id);
  free(want);
  if (found) strcpy(dir, ZONEINFO);
  return found;
}

/* TimeZone::detectHostTimeZone with host name `id` and the C library's
 * standard offset `raw` (seconds east). ICU knows the id when its data
 * has it, which the name table (every id of Node's ICU) says; it keeps
 * that zone unless the id is 3 or 4 letters long and ICU's own raw offset
 * for it is not `raw` (an abbreviation, ICU reckons). Otherwise the zone is
 * fixed at `raw`, under the id: printed with the id's standard name where
 * ICU knows the id, else ICU's GMT format. An empty id is ICU's unknown
 * zone: UTC, unnamed.
 *
 * A zone ICU keeps is read from its file in `dir` (TZif), the target's
 * for a link; where that file is missing or unreadable, Node still has the
 * zone from ICU's data, and here it is fixed at `raw`, in ICU's GMT format,
 * for want of rules (SEMANTICS.md S113 (c)). */
static void tz_pick(const char *dir, const char *id, long raw) {
  tz_row = NULL;
  tz_fixed_name = NULL;
  tz_mode = TZ_FIXED;
  tz_raw_s = raw;
  if (id[0] == '\0') {
    tz_raw_s = 0;
    return;
  }
  const ScrZoneName *row = tz_name_row(id);
  if (row == NULL) return;
  size_t len = strlen(id);
  if (len >= 3 && len <= 4 && row->icu_raw != raw) {
    if (row->fixed_name != SCR_ZONE_NO_NAME) tz_fixed_name = scr_zone_name_strs[row->fixed_name];
    return;
  }
  char file[PATH_MAX];
  if (tz_zone_file(dir, tz_icu_link(dir, id), file) && wn_tz_load_file(file, &tz_zone)) {
    tz_mode = TZ_ZONE;
    tz_row = row;
  }
}

/* Picks the zone as ICU does (putil.cpp uprv_tzname, timezone.cpp
 * detectHostTimeZone): a TZ that is a zone name names it, less a leading
 * ':' and a posix/ or right/ prefix, looked up where the C library looks
 * (TZDIR, else /usr/share/zoneinfo); any other TZ, and an unset one, is
 * never read as rules: the system zone is /etc/localtime's link name, or
 * the zoneinfo file with its bytes, and failing both, the zone ICU maps
 * the C library's abbreviations to. Every zone is read from the file found
 * here, by its absolute path, never looked up again by name. */
static void tz_resolve(void) {
  tz_ready = 1;
  wn_tz_free(&tz_zone);
  const char *tz = tz_prog_set ? tz_prog : getenv("TZ");
  WnTzGlibc g;
  wn_tz_glibc(tz, &g);
  const char *tzdir = getenv("TZDIR");
  if (tzdir == NULL || tzdir[0] == '\0') tzdir = ZONEINFO;
  if (tz != NULL && tz_valid_olson(tz)) {
    tz_pick(tzdir, tz_strip_prefix(*tz == ':' ? tz + 1 : tz), g.raw);
    return;
  }
  char dir[PATH_MAX], id[PATH_MAX];
  if (tz_system_name(dir, id)) {
    tz_pick(dir, id, g.raw);
    return;
  }
  /* remapShortTimeZone, else the standard abbreviation itself; ICU reads
   * the C library's offset after its DST probes */
  int daylight = g.dst_dec ? 2 : g.dst_june ? 1 : 0;
  const char *pick = g.name[0];
  for (size_t i = 0; i < sizeof wn_zone_remap / sizeof wn_zone_remap[0]; i++)
    if (wn_zone_remap[i].west == -g.raw_probed && wn_zone_remap[i].daylight == daylight && strcmp(wn_zone_remap[i].std, g.name[0]) == 0 && strcmp(wn_zone_remap[i].dst, g.name[1]) == 0) {
      pick = wn_zone_remap[i].id;
      break;
    }
  tz_pick(tzdir, pick, g.raw_probed);
}
/* the offset east of UTC (seconds) and the DST flag at UTC second s */
static void tz_local(int64_t s, int32_t *utoff, int *isdst) {
  if (!tz_ready) tz_resolve();
  if (tz_mode == TZ_FIXED) {
    *utoff = (int32_t)tz_raw_s;
    *isdst = 0;
    return;
  }
  wn_tz_lookup(&tz_zone, s, utoff, isdst);
}
/* The module asks about integers in [-8.64e15, 8.64e15] only (host-abi.md,
 * OFFSET and NAME); anything else is pinned into that range, NaN to the
 * epoch, so that the conversion below is always defined. */
static int64_t tz_seconds(double t) {
  if (isnan(t)) return 0;
  if (t < -8640000000000000.0) t = -8640000000000000.0;
  if (t > 8640000000000000.0) t = 8640000000000000.0;
  return (int64_t)floor(t / 1000.0);
}
static double tz_offset_ms(double t) {
  int32_t off;
  int dst;
  tz_local(tz_seconds(t), &off, &dst);
  return (double)off * 1000.0;
}
double host_tzCall(int32_t op, double ms, int32_t ptr, int32_t len) {
  if (op == 0) return tz_offset_ms(ms);
  if (op == 1) {
    if (!tz_ready) tz_resolve();
    /* a zone prints its name for ICU's DST flag; a fixed zone its name, or
     * ICU's GMT format, which fails (an empty name) at 24 hours or more */
    char buf[64];
    const char *name;
    if (tz_mode == TZ_ZONE) {
      int64_t s = tz_seconds(ms);
      int32_t off;
      int dst;
      wn_tz_lookup(&tz_zone, s, &off, &dst);
      dst = tz_icu_dst(tz_row, s, off, wn_tz_name_dst(&tz_zone, s));
      name = scr_zone_name_strs[dst ? tz_row->dst_name : tz_row->std_name];
    } else if (tz_fixed_name != NULL) {
      name = tz_fixed_name;
    } else {
      long east = tz_raw_s;
      long a = east < 0 ? -east : east;
      if (a >= 86400) buf[0] = '\0';
      else if (a % 60 != 0) snprintf(buf, sizeof buf, "GMT%c%02ld:%02ld:%02ld", east < 0 ? '-' : '+', a / 3600, a / 60 % 60, a % 60);
      else snprintf(buf, sizeof buf, "GMT%c%02ld:%02ld", east < 0 ? '-' : '+', a / 3600, a / 60 % 60);
      name = buf;
    }
    return wn_put_str(name, (uint32_t)ptr, (uint32_t)len);
  }
  if (op == 2) {
    free(tz_prog);
    tz_prog = len < 0 ? NULL : wn_utf16_to_8((uint32_t)ptr, (uint32_t)len, NULL);
    tz_prog_set = 1;
    tz_resolve();
    return 0;
  }
  fprintf(stderr, "native runner: tzCall op %d is not part of the host contract\n", op);
  exit(70);
}
