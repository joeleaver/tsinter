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
#include <limits.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>

#include "wn_host.h"
#include "wn_tzfile.h"
#include "../shared/scr_zone_names.h"

enum { TZ_SYSTEM = 0, TZ_ZONE = 1, TZ_FIXED = 2 };
static int tz_ready, tz_mode;
/* tz_id: the zone picked (its name, for the name table); tz_zone: its
 * rules, from that zone's file for TZ_ZONE, from the C library's reading of
 * TZ for TZ_SYSTEM */
static char tz_id[256];
static WnTz tz_zone;
static long tz_raw_s;
/* the program's own TZ once it has assigned (tz_prog_set 1, tz_prog its
 * value) or deleted (tz_prog_set 1, tz_prog NULL) process.env.TZ */
static int tz_prog_set;
static char *tz_prog;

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
 * /etc/localtime's path alike (measured under Node v24.18.1). */
static const char *tz_strip_prefix(const char *id) {
  return strncmp(id, "posix/", 6) == 0 || strncmp(id, "right/", 6) == 0 ? id + 6 : id;
}
/* The names ICU's zone data (tz 2024b on) makes links, read as their
 * targets when `dir` has the target. A C library whose tzdata keeps them as
 * their own zones (Debian and Ubuntu do) would otherwise give their old
 * rules: no local mean time before 1883 for EST5EDT, no history at all for
 * EST, none before 1977 for CET, MET, EET and WET. Sorted by name. */
static const char *tz_icu_link(const char *dir, const char *id) {
  static const char *const links[][2] = {
      {"CET", "Europe/Brussels"},     {"CST6CDT", "America/Chicago"},   {"EET", "Europe/Athens"},
      {"EST", "America/Panama"},      {"EST5EDT", "America/New_York"},  {"HST", "Pacific/Honolulu"},
      {"MET", "Europe/Brussels"},     {"MST", "America/Phoenix"},       {"MST7MDT", "America/Denver"},
      {"PST8PDT", "America/Los_Angeles"}, {"WET", "Europe/Lisbon"},
  };
  for (size_t i = 0; i < sizeof links / sizeof links[0]; i++)
    if (strcmp(id, links[i][0]) == 0 && tz_zone_file(dir, links[i][1], NULL)) return links[i][1];
  return id;
}
/* Picks the zone, and the file its offsets come from. A zone named by TZ is
 * looked up where the C library looks (TZDIR, else /usr/share/zoneinfo);
 * the system zone, with TZ unset or a POSIX rule string, in the zoneinfo
 * directory /etc/localtime resolves into. Either name may have lost a
 * prefix or been read as its link target, so the zone is read from the
 * file found here, by its absolute path, never looked up again by name. A
 * name with no file, or whose file is not TZif, is fixed at the standard
 * offset the C library reads from TZ; with no zone picked (a system zone
 * whose file is not TZif included), the C library's reading of TZ
 * answers. */
static void tz_resolve(void) {
  tz_ready = 1;
  tz_mode = TZ_SYSTEM;
  wn_tz_free(&tz_zone);
  const char *tz = tz_prog_set ? tz_prog : getenv("TZ");
  const char *id;
  char file[PATH_MAX];
  if (tz != NULL && tz_valid_olson(tz)) {
    const char *dir = getenv("TZDIR");
    if (dir == NULL || dir[0] == '\0') dir = "/usr/share/zoneinfo";
    const char *name = *tz == ':' ? tz + 1 : tz;
    id = tz_icu_link(dir, tz_strip_prefix(name));
    if (strlen(id) >= sizeof tz_id) goto system;
    strcpy(tz_id, id);
    /* a file that is not TZif counts as no file (S113 (c)) */
    if (!tz_zone_file(dir, id, file) || !wn_tz_load_file(file, &tz_zone)) {
      wn_tz_free(&tz_zone);
      wn_tz_load_c(tz, &tz_zone);
      tz_mode = TZ_FIXED;
      tz_raw_s = tz_zone.c_std_off;
      wn_tz_free(&tz_zone);
      return;
    }
  } else {
    char link[PATH_MAX];
    if (realpath("/etc/localtime", link) == NULL) goto system;
    char *tail = strstr(link, "/zoneinfo/");
    if (tail == NULL) goto system;
    tail[9] = '\0'; /* link is now the zoneinfo directory, tail + 10 the name */
    const char *name = tz_strip_prefix(tail + 10);
    if (!tz_valid_olson(name)) goto system;
    id = tz_icu_link(link, name);
    if (strlen(id) >= sizeof tz_id || !tz_zone_file(link, id, file) || !wn_tz_load_file(file, &tz_zone)) goto system;
    strcpy(tz_id, id);
  }
  tz_mode = TZ_ZONE;
  return;
system:
  wn_tz_load_c(tz, &tz_zone);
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
static int zone_cmp(const void *key, const void *elem) { return strcmp((const char *)key, ((const ScrZoneName *)elem)->id); }

double host_tzCall(int32_t op, double ms, int32_t ptr, int32_t len) {
  if (op == 0) return tz_offset_ms(ms);
  if (op == 1) {
    if (!tz_ready) tz_resolve();
    const ScrZoneName *row = tz_mode != TZ_ZONE ? NULL : bsearch(tz_id, scr_zone_names, sizeof scr_zone_names / sizeof scr_zone_names[0], sizeof scr_zone_names[0], zone_cmp);
    char buf[64];
    const char *name;
    if (row != NULL) {
      int32_t off;
      int dst;
      tz_local(tz_seconds(ms), &off, &dst);
      name = scr_zone_name_strs[dst ? row->dst_name : row->std_name];
    } else {
      long east = (long)(tz_offset_ms(ms) / 1000.0);
      long a = east < 0 ? -east : east;
      if (a % 60 != 0) snprintf(buf, sizeof buf, "GMT%c%02ld:%02ld:%02ld", east < 0 ? '-' : '+', a / 3600, a / 60 % 60, a % 60);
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
