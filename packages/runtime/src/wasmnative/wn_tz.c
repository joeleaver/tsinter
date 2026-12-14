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
#include "../shared/scr_zone_links.h"
#include "../shared/scr_zone_names.h"

#define ZONEINFO "/usr/share/zoneinfo"

enum { TZ_ZONE = 1, TZ_FIXED = 2 };
static int tz_ready, tz_mode;
/* tz_id: the zone's name, for the name table: the zone read (TZ_ZONE), or
 * the name ICU gave a fixed zone (TZ_FIXED, with tz_named when ICU knows
 * that name, so that it prints the name's own); tz_zone: the zone's rules
 * (TZ_ZONE); tz_raw_s: the fixed zone's offset east (TZ_FIXED) */
static char tz_id[256];
static int tz_named;
static WnTz tz_zone;
static long tz_raw_s;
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
/* A link name (scr_zone_links.h, from tzdata.zi) is read as the zone it
 * names, from the target's file, when `dir` has it. Node's ICU carries
 * every link in its own data, so the link is that zone in Node whatever
 * the machine's zoneinfo holds: a C library's tzdata may lack the link's
 * file (Ubuntu 24.04 ships US/Eastern and the other `backward` links only
 * in tzdata-legacy), or keep an old zone under the name (Debian and Ubuntu
 * kept EST5EDT, EST, CET, MET, EET and WET as zones after tz 2024b made
 * them links: no local mean time before 1883 for EST5EDT, no history at
 * all for EST, none before 1977 for CET). */
static int link_cmp(const void *key, const void *elem) { return strcmp((const char *)key, ((const ScrZoneLink *)elem)->link); }
static const char *tz_icu_link(const char *dir, const char *id) {
  const ScrZoneLink *l = bsearch(id, scr_zone_links, sizeof scr_zone_links / sizeof scr_zone_links[0], sizeof scr_zone_links[0], link_cmp);
  return l != NULL && tz_zone_file(dir, l->zone, NULL) ? l->zone : id;
}
/* Names ICU knows that the IANA data does not: its Java-era 3-letter
 * aliases (measured under Node v24.18.1: every 3- and 4-letter capitals
 * name Intl accepts that tzdata.zi lacks, less case-insensitive matches of
 * tzdata names, which ICU's own lookup refuses), each read as the zone it
 * stands for. Sorted by name. */
static const char *tz_icu_alias(const char *id) {
  static const char *const aliases[][2] = {
      {"ACT", "Australia/Darwin"},    {"AET", "Australia/Sydney"},     {"AGT", "America/Argentina/Buenos_Aires"},
      {"ART", "Africa/Cairo"},        {"AST", "America/Anchorage"},    {"BET", "America/Sao_Paulo"},
      {"BST", "Asia/Dhaka"},          {"CAT", "Africa/Maputo"},        {"CNT", "America/St_Johns"},
      {"CST", "America/Chicago"},     {"CTT", "Asia/Shanghai"},        {"EAT", "Africa/Nairobi"},
      {"ECT", "Europe/Paris"},        {"IET", "America/Indiana/Indianapolis"}, {"IST", "Asia/Kolkata"},
      {"JST", "Asia/Tokyo"},          {"MIT", "Pacific/Apia"},         {"NET", "Asia/Yerevan"},
      {"NST", "Pacific/Auckland"},    {"PLT", "Asia/Karachi"},         {"PNT", "America/Phoenix"},
      {"PRT", "America/Puerto_Rico"}, {"PST", "America/Los_Angeles"},  {"SST", "Pacific/Guadalcanal"},
      {"VST", "Asia/Ho_Chi_Minh"},
  };
  for (size_t i = 0; i < sizeof aliases / sizeof aliases[0]; i++)
    if (strcmp(id, aliases[i][0]) == 0) return aliases[i][1];
  return NULL;
}
static int zone_cmp(const void *key, const void *elem) { return strcmp((const char *)key, ((const ScrZoneName *)elem)->id); }
static const ScrZoneName *tz_name_row(const char *id) {
  return bsearch(id, scr_zone_names, sizeof scr_zone_names / sizeof scr_zone_names[0], sizeof scr_zone_names[0], zone_cmp);
}

/* ICU's remapShortTimeZone table (putil.cpp, OFFSET_ZONE_MAPPINGS): the C
 * library's standard and DST abbreviations, its standard offset (seconds
 * WEST of UTC) and when it keeps DST (0 never, 1 in June, 2 in December)
 * name a zone. Kept in ICU's order: the first match wins. */
static const struct {
  int32_t west;
  int daylight;
  const char *std, *dst, *id;
} tz_remap[] = {
    {-45900, 2, "CHAST", "CHADT", "Pacific/Chatham"},   {-43200, 1, "PETT", "PETST", "Asia/Kamchatka"},
    {-43200, 2, "NZST", "NZDT", "Pacific/Auckland"},    {-43200, 1, "ANAT", "ANAST", "Asia/Anadyr"},
    {-39600, 1, "MAGT", "MAGST", "Asia/Magadan"},       {-37800, 2, "LHST", "LHST", "Australia/Lord_Howe"},
    {-36000, 2, "EST", "EST", "Australia/Sydney"},      {-36000, 1, "SAKT", "SAKST", "Asia/Sakhalin"},
    {-36000, 1, "VLAT", "VLAST", "Asia/Vladivostok"},   {-34200, 2, "CST", "CST", "Australia/South"},
    {-32400, 1, "YAKT", "YAKST", "Asia/Yakutsk"},       {-32400, 1, "CHOT", "CHOST", "Asia/Choibalsan"},
    {-31500, 2, "CWST", "CWST", "Australia/Eucla"},     {-28800, 1, "IRKT", "IRKST", "Asia/Irkutsk"},
    {-28800, 1, "ULAT", "ULAST", "Asia/Ulaanbaatar"},   {-28800, 2, "WST", "WST", "Australia/West"},
    {-25200, 1, "HOVT", "HOVST", "Asia/Hovd"},          {-25200, 1, "KRAT", "KRAST", "Asia/Krasnoyarsk"},
    {-21600, 1, "NOVT", "NOVST", "Asia/Novosibirsk"},   {-21600, 1, "OMST", "OMSST", "Asia/Omsk"},
    {-18000, 1, "YEKT", "YEKST", "Asia/Yekaterinburg"}, {-14400, 1, "SAMT", "SAMST", "Europe/Samara"},
    {-14400, 1, "AMT", "AMST", "Asia/Yerevan"},         {-14400, 1, "AZT", "AZST", "Asia/Baku"},
    {-10800, 1, "AST", "ADT", "Asia/Baghdad"},          {-10800, 1, "MSK", "MSD", "Europe/Moscow"},
    {-10800, 1, "VOLT", "VOLST", "Europe/Volgograd"},   {-7200, 0, "EET", "CEST", "Africa/Tripoli"},
    {-7200, 1, "EET", "EEST", "Europe/Athens"},         {-7200, 1, "IST", "IDT", "Asia/Jerusalem"},
    {-3600, 0, "CET", "WEST", "Africa/Algiers"},        {-3600, 2, "WAT", "WAST", "Africa/Windhoek"},
    {0, 1, "GMT", "IST", "Europe/Dublin"},              {0, 1, "GMT", "BST", "Europe/London"},
    {0, 0, "WET", "WEST", "Africa/Casablanca"},         {0, 0, "WET", "WET", "Africa/El_Aaiun"},
    {3600, 1, "AZOT", "AZOST", "Atlantic/Azores"},      {3600, 1, "EGT", "EGST", "America/Scoresbysund"},
    {10800, 1, "PMST", "PMDT", "America/Miquelon"},     {10800, 2, "UYT", "UYST", "America/Montevideo"},
    {10800, 1, "WGT", "WGST", "America/Godthab"},       {10800, 2, "BRT", "BRST", "Brazil/East"},
    {12600, 1, "NST", "NDT", "America/St_Johns"},       {14400, 1, "AST", "ADT", "Canada/Atlantic"},
    {14400, 2, "AMT", "AMST", "America/Cuiaba"},        {14400, 2, "CLT", "CLST", "Chile/Continental"},
    {14400, 2, "FKT", "FKST", "Atlantic/Stanley"},      {14400, 2, "PYT", "PYST", "America/Asuncion"},
    {18000, 1, "CST", "CDT", "America/Havana"},         {18000, 1, "EST", "EDT", "US/Eastern"},
    {21600, 2, "EAST", "EASST", "Chile/EasterIsland"},  {21600, 0, "CST", "MDT", "Canada/Saskatchewan"},
    {21600, 0, "CST", "CDT", "America/Guatemala"},      {21600, 1, "CST", "CDT", "US/Central"},
    {25200, 1, "MST", "MDT", "US/Mountain"},            {28800, 0, "PST", "PST", "Pacific/Pitcairn"},
    {28800, 1, "PST", "PDT", "US/Pacific"},             {32400, 1, "AKST", "AKDT", "US/Alaska"},
    {36000, 1, "HAST", "HADT", "US/Aleutian"},
};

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
 * standard offset `raw` (seconds east): the zone ICU knows by that name,
 * unless a 3- or 4-letter name's standard offset is not `raw` (an
 * abbreviation, ICU reckons); else a zone fixed at `raw`, under that name.
 * ICU knows a name here when the runner has its file in `dir` (TZif) and
 * Node's name table lists it, or it is one of ICU's own aliases. An empty name is ICU's unknown zone: UTC,
 * unnamed. */
static void tz_pick(const char *dir, const char *id, long raw) {
  tz_named = 0;
  if (strlen(id) >= sizeof tz_id) id = "";
  if (id[0] == '\0') {
    tz_mode = TZ_FIXED;
    tz_raw_s = 0;
    tz_id[0] = '\0';
    return;
  }
  char file[PATH_MAX];
  const char *alias = tz_icu_alias(id);
  const char *zid = alias != NULL ? alias : tz_icu_link(dir, id);
  if ((alias != NULL || tz_name_row(id) != NULL) && tz_zone_file(dir, zid, file) && wn_tz_load_file(file, &tz_zone)) {
    size_t len = strlen(id);
    if (len < 3 || len > 4 || tz_zone.c_std_off == raw) {
      tz_mode = TZ_ZONE;
      strcpy(tz_id, zid);
      return;
    }
    wn_tz_free(&tz_zone);
    tz_named = 1;
  }
  tz_mode = TZ_FIXED;
  tz_raw_s = raw;
  strcpy(tz_id, tz_named ? zid : id);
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
  for (size_t i = 0; i < sizeof tz_remap / sizeof tz_remap[0]; i++)
    if (tz_remap[i].west == -g.raw_probed && tz_remap[i].daylight == daylight && strcmp(tz_remap[i].std, g.name[0]) == 0 && strcmp(tz_remap[i].dst, g.name[1]) == 0) {
      pick = tz_remap[i].id;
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
    /* a zone, or a fixed zone under a name ICU knows, prints that name's
     * (a fixed one, its standard name); any other fixed zone ICU's GMT
     * format, which fails (an empty name) at 24 hours or more */
    const ScrZoneName *row = tz_mode == TZ_ZONE || tz_named ? tz_name_row(tz_id) : NULL;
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
