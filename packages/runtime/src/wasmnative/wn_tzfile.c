/* TZif files for the native runner's zones (wn_tzfile.h; RFC 8536), and
 * the C library's way of turning a TZ value into a zone, done here instead
 * of by tzset so that no zone choice ever needs the environment rewritten
 * (GH #570). */
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

#include "wn_tzfile.h"

/* a zoneinfo file is a few kilobytes; anything past this is not one */
#define TZ_FILE_MAX (16u << 20)

static void tz_utc(WnTz *z) {
  memset(z, 0, sizeof *z);
}

void wn_tz_free(WnTz *z) {
  free(z->trans);
  free(z->idx);
  free(z->types);
  tz_utc(z);
}

static uint8_t *read_file(const char *path, size_t *n) {
  int fd = open(path, O_RDONLY | O_CLOEXEC);
  if (fd < 0) return NULL;
  struct stat st;
  uint8_t *b = NULL;
  if (fstat(fd, &st) == 0 && S_ISREG(st.st_mode) && st.st_size >= 44 && (uintmax_t)st.st_size <= TZ_FILE_MAX) {
    size_t want = (size_t)st.st_size, got = 0;
    b = malloc(want + 1);
    if (!b) abort();
    while (got < want) {
      ssize_t r = read(fd, b + got, want - got);
      if (r < 0 && errno == EINTR) continue;
      if (r <= 0) break;
      got += (size_t)r;
    }
    if (got != want) {
      free(b);
      b = NULL;
    } else {
      b[want] = 0;
      *n = want;
    }
  }
  close(fd);
  return b;
}

static uint32_t be32(const uint8_t *p) { return (uint32_t)p[0] << 24 | (uint32_t)p[1] << 16 | (uint32_t)p[2] << 8 | p[3]; }
static int64_t be64(const uint8_t *p) { return (int64_t)((uint64_t)be32(p) << 32 | be32(p + 4)); }

/* one header's counts, in the file's order */
typedef struct {
  size_t isut, isstd, leap, time, type, chr;
} Counts;
/* `used`: the data block that follows is the one read (the 32-bit block of
 * a version 2+ file is only skipped, so only its length matters) */
static int read_header(const uint8_t *b, size_t n, size_t at, int used, Counts *c, int *version) {
  if (at > n || n - at < 44 || memcmp(b + at, "TZif", 4) != 0) return 0;
  *version = b[at + 4];
  const uint8_t *p = b + at + 20;
  c->isut = be32(p);
  c->isstd = be32(p + 4);
  c->leap = be32(p + 8);
  c->time = be32(p + 12);
  c->type = be32(p + 16);
  c->chr = be32(p + 20);
  if (c->time > TZ_FILE_MAX || c->type > TZ_FILE_MAX || c->leap > TZ_FILE_MAX || c->chr > TZ_FILE_MAX) return 0;
  if (c->isut > c->type || c->isstd > c->type) return 0;
  /* RFC 8536 3.1: at least one type, and a transition's type is one byte */
  return !used || (c->type >= 1 && c->type <= 256);
}
static size_t block_len(const Counts *c, size_t tw) {
  return c->time * (tw + 1) + c->type * 6 + c->chr + c->leap * (tw + 4) + c->isstd + c->isut;
}

/* the leap-second correction in force at file second t (a `right/` file
 * counts leap seconds in its times) */
static int64_t leap_corr(const uint8_t *leaps, size_t nleap, size_t tw, int64_t t) {
  int64_t corr = 0;
  for (size_t i = 0; i < nleap; i++) {
    const uint8_t *p = leaps + i * (tw + 4);
    int64_t at = tw == 8 ? be64(p) : (int64_t)(int32_t)be32(p);
    if (at > t) break;
    corr = (int32_t)be32(p + tw);
  }
  return corr;
}

int wn_tz_load_file(const char *path, WnTz *z) {
  tz_utc(z);
  size_t n;
  uint8_t *b = read_file(path, &n);
  if (!b) return 0;
  Counts c;
  int version;
  size_t at = 0, tw = 4;
  if (!read_header(b, n, 0, b[4] == 0, &c, &version)) goto bad;
  if (version != 0) {
    /* version 2 on: skip the 32-bit block for the 64-bit one */
    at = 44 + block_len(&c, 4);
    if (!read_header(b, n, at, 1, &c, &version)) goto bad;
    tw = 8;
  }
  at += 44;
  if (n - at < block_len(&c, tw)) goto bad;
  const uint8_t *times = b + at, *tidx = times + c.time * tw, *types = tidx + c.time;
  const uint8_t *leaps = types + c.type * 6 + c.chr;
  z->ntrans = c.time;
  z->ntypes = c.type;
  z->trans = malloc((c.time ? c.time : 1) * sizeof *z->trans);
  z->idx = malloc(c.time ? c.time : 1);
  z->types = malloc(c.type * sizeof *z->types);
  if (!z->trans || !z->idx || !z->types) abort();
  for (size_t i = 0; i < c.type; i++) {
    const uint8_t *p = types + i * 6;
    if (p[4] > 1 || p[5] > c.chr) goto bad_z;
    z->types[i].utoff = (int32_t)be32(p);
    z->types[i].isdst = p[4];
  }
  for (size_t i = 0; i < c.time; i++) {
    int64_t t = tw == 8 ? be64(times + i * 8) : (int64_t)(int32_t)be32(times + i * 4);
    if (tidx[i] >= c.type) goto bad_z;
    z->trans[i] = t - leap_corr(leaps, c.leap, tw, t);
    z->idx[i] = tidx[i];
    if (i > 0 && z->trans[i] < z->trans[i - 1]) goto bad_z;
  }
  /* glibc's `timezone`: the last standard type a transition starts; type 0
   * when there are none; 0 when every transition starts DST */
  if (c.time == 0) z->c_std_off = z->types[0].utoff;
  else {
    z->c_std_off = 0;
    for (size_t i = c.time; i-- > 0;)
      if (!z->types[z->idx[i]].isdst) {
        z->c_std_off = z->types[z->idx[i]].utoff;
        break;
      }
  }
  if (tw == 8) {
    /* the footer, which a version 2+ file must end with (RFC 8536 3.3):
     * "\n<POSIX TZ string>\n"; an empty one says nothing past the last
     * transition. A file cut off before it, or inside it, is refused. */
    const char *f = (const char *)b + at + block_len(&c, 8);
    const char *endp = (const char *)b + n;
    if (f >= endp || *f != '\n') goto bad_z;
    const char *nl = memchr(f + 1, '\n', (size_t)(endp - f - 1));
    if (nl == NULL) goto bad_z;
    if (nl > f + 1) {
      char *spec = strndup(f + 1, (size_t)(nl - f - 1));
      if (!spec) abort();
      int std_ok;
      z->has_rule = wn_tz_parse_rule(spec, &z->rule, &std_ok);
      free(spec);
    }
  }
  free(b);
  return 1;
bad_z:
  wn_tz_free(z);
bad:
  free(b);
  return 0;
}

void wn_tz_load_c(const char *tz, WnTz *z) {
  tz_utc(z);
  if (tz != NULL && *tz == '\0') tz = "Universal";
  if (tz != NULL && *tz == ':') tz++;
  if (tz == NULL) tz = "/etc/localtime";
  if (*tz == '\0') return;
  char *path = NULL;
  if (*tz != '/') {
    const char *dir = getenv("TZDIR");
    if (dir == NULL || *dir == '\0') dir = "/usr/share/zoneinfo";
    if (asprintf(&path, "%s/%s", dir, tz) < 0) abort();
  }
  int ok = wn_tz_load_file(path ? path : tz, z);
  free(path);
  if (ok || strcmp(tz, "/etc/localtime") == 0) return;
  /* not a file: a POSIX TZ string; a value whose standard part parses but
   * whose DST part does not is standard time all year */
  WnTzRule r;
  int std_ok;
  int full = wn_tz_parse_rule(tz, &r, &std_ok);
  if (!std_ok) return;
  if (!full) r.has_dst = 0;
  z->has_rule = 1;
  z->rule = r;
  z->c_std_off = r.std_off;
}

void wn_tz_lookup(const WnTz *z, int64_t t, int32_t *utoff, int *isdst) {
  /* RFC 8536 3.2: before the first transition, type 0; past the last, the
   * footer when there is one, else the last transition's type */
  if (z->ntrans == 0 || t >= z->trans[z->ntrans - 1]) {
    if (z->has_rule) {
      wn_tz_rule_lookup(&z->rule, t, utoff, isdst);
      return;
    }
    if (z->ntypes == 0) {
      *utoff = 0;
      *isdst = 0;
      return;
    }
  }
  size_t ty = 0;
  if (z->ntrans > 0 && t >= z->trans[0]) {
    size_t lo = 0, hi = z->ntrans; /* trans[lo] <= t < trans[hi] */
    while (hi - lo > 1) {
      size_t mid = lo + (hi - lo) / 2;
      if (t < z->trans[mid]) hi = mid;
      else lo = mid;
    }
    ty = z->idx[lo];
  }
  *utoff = z->types[ty].utoff;
  *isdst = z->types[ty].isdst;
}
