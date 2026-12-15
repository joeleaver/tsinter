/* The native runner's zone reader (packages/runtime/src/wasmnative/
 * wn_tzfile.c, wn_tzrule.c, wn_tzglibc.c) against the C library's own (glibc), for
 * tests/harness/wasmnative-tzfile.test.ts. One question per stdin line:
 *
 *   F <path>           the TZif file at path, 1800-2150
 *   G <tz>             the C library's state for TZ value tz as ICU reads
 *                      it (wn_tzglibc.c): `timezone` after tzset; then,
 *                      after localtime_r at ICU's two 2007 probes, the DST
 *                      flag at each, tzname and `timezone`
 *   U                  the same with TZ unset
 *   R <plain> <right>  a leap-second file against its plain twin (the
 *                      reader alone: both must answer alike everywhere;
 *                      for a file with a footer rule, which the C library
 *                      applies to times that still count leap seconds)
 *   L <right>          a leap-second file against the C library, which
 *                      counts leap seconds in time_t: its answer for file
 *                      second T is compared at the POSIX second that T's
 *                      civil time names (for a file with an empty footer,
 *                      which zic writes when the leap-second table
 *                      expires: past the last transition both keep its
 *                      type, where the plain twin goes on with the rules)
 *   B <path>           a malformed file: the reader must refuse it and
 *                      leave the zone UTC
 *   X <t> <off> <dst> <rule>  the reader alone: a footer's rule at second t
 *                      must be offset off with DST flag dst (where glibc is
 *                      not the oracle, as for a rule that keeps DST all
 *                      year, which glibc ends for the first hours of each
 *                      UTC year; RFC 8536 3.3.1)
 *
 * Each zone is sampled weekly; wherever either side changes between two
 * samples, the change is bisected to its second and both sides are compared
 * there and a second before. Prints one line per disagreement (at most 5
 * per zone) and a closing "checked <n> zones, <m> disagreements". */
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#include "wn_tzfile.h"

typedef struct {
  int32_t off;
  int dst;
} State;
typedef State (*Ask)(void *ctx, int64_t t);

static State ask_mine(void *ctx, int64_t t) {
  State s;
  wn_tz_lookup((const WnTz *)ctx, t, &s.off, &s.dst);
  return s;
}
static State ask_glibc(void *ctx, int64_t t) {
  (void)ctx;
  time_t tt = (time_t)t;
  struct tm tm;
  State s = {0, 0};
  if (localtime_r(&tt, &tm) != NULL) {
    s.off = (int32_t)tm.tm_gmtoff;
    s.dst = tm.tm_isdst > 0;
  }
  return s;
}
/* POSIX seconds of a broken-down civil time, by arithmetic: glibc's own
 * timegm counts the leap seconds of the zone in force too (Hinnant's
 * days_from_civil; an inserted second's :60 lands on the next second) */
static int64_t civil_seconds(const struct tm *tm) {
  int64_t y = (int64_t)tm->tm_year + 1900 - (tm->tm_mon < 2);
  int64_t era = (y >= 0 ? y : y - 399) / 400;
  int64_t yoe = y - era * 400;
  int64_t m = tm->tm_mon + 1;
  int64_t doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + tm->tm_mday - 1;
  int64_t doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  int64_t days = era * 146097 + doe - 719468;
  return days * 86400 + tm->tm_hour * 3600 + tm->tm_min * 60 + tm->tm_sec;
}
/* glibc on a leap-second file: the T whose civil time, less the offset,
 * is POSIX second p (leap_guess carries the correction found last time;
 * at an inserted second two file seconds name the same p, both in the
 * same state unless a transition falls on it) */
static int64_t leap_guess;
static int leap_lost;
static State ask_glibc_leap(void *ctx, int64_t p) {
  (void)ctx;
  State s = {0, 0};
  for (int i = 0; i < 8; i++) {
    time_t tt = (time_t)(p + leap_guess);
    struct tm tm;
    if (localtime_r(&tt, &tm) == NULL) break;
    s.off = (int32_t)tm.tm_gmtoff;
    s.dst = tm.tm_isdst > 0;
    int64_t q = civil_seconds(&tm) - s.off;
    if (q == p) return s;
    leap_guess += p - q;
  }
  leap_lost = 1;
  return s;
}
static int same(State a, State b) { return a.off == b.off && a.dst == b.dst; }

static long disagreements;
static int zone_bad;
static void report(const char *zone, int64_t t, State a, State b) {
  disagreements++;
  if (zone_bad++ < 5) printf("%s at %lld: reader %d/%d, oracle %d/%d\n", zone, (long long)t, a.off, a.dst, b.off, b.dst);
}

/* the first second in (lo, hi] where ask's answer differs from at lo */
static int64_t change_in(Ask ask, void *ctx, int64_t lo, int64_t hi) {
  State s = ask(ctx, lo);
  while (hi - lo > 1) {
    int64_t mid = lo + (hi - lo) / 2;
    if (same(ask(ctx, mid), s)) lo = mid;
    else hi = mid;
  }
  return hi;
}
static void compare_at(const char *zone, Ask a, void *ca, Ask b, void *cb, int64_t t) {
  State x = a(ca, t), y = b(cb, t);
  if (!same(x, y)) report(zone, t, x, y);
}
static void compare(const char *zone, Ask a, void *ca, Ask b, void *cb, int64_t from, int64_t to) {
  zone_bad = 0;
  const int64_t week = 7 * 86400;
  for (int64_t t = from; t < to; t += week) {
    State a0 = a(ca, t), b0 = b(cb, t), a1 = a(ca, t + week), b1 = b(cb, t + week);
    if (!same(a0, b0)) report(zone, t, a0, b0);
    if (!same(a0, a1)) {
      int64_t c = change_in(a, ca, t, t + week);
      compare_at(zone, a, ca, b, cb, c - 1);
      compare_at(zone, a, ca, b, cb, c);
    }
    if (!same(b0, b1)) {
      int64_t c = change_in(b, cb, t, t + week);
      compare_at(zone, a, ca, b, cb, c - 1);
      compare_at(zone, a, ca, b, cb, c);
    }
  }
}

static void glibc_tz(const char *v) {
  if (v == NULL) unsetenv("TZ");
  else setenv("TZ", v, 1);
  tzset();
}

/* G and U: wn_tz_glibc against glibc itself, probed as ICU probes it */
static void check_glibc_state(const char *v) {
  WnTzGlibc mine;
  wn_tz_glibc(v, &mine);
  glibc_tz(v);
  long raw = -timezone;
  const time_t june = 1182478260, dec = 1198332540;
  struct tm a, b;
  localtime_r(&june, &a);
  localtime_r(&dec, &b);
  long raw_probed = -timezone;
  int dj = a.tm_isdst > 0, dd = b.tm_isdst > 0;
  if (mine.raw != raw || mine.raw_probed != raw_probed || mine.dst_june != dj || mine.dst_dec != dd || strcmp(mine.name[0], tzname[0]) != 0 || strcmp(mine.name[1], tzname[1]) != 0) {
    printf("TZ=%s%s%s: reader %d %d %d %d [%s] [%s], glibc %ld %ld %d %d [%s] [%s]\n", v ? "\"" : "", v ? v : "(unset)", v ? "\"" : "", mine.raw, mine.raw_probed, mine.dst_june, mine.dst_dec, mine.name[0], mine.name[1], raw, raw_probed, dj, dd, tzname[0], tzname[1]);
    disagreements++;
  }
}

int main(void) {
  /* 1800-01-01, 2150-01-01 */
  const int64_t y1800 = -5364662400, y2150 = 5680281600;
  char line[8192];
  long zones = 0;
  while (fgets(line, sizeof line, stdin)) {
    line[strcspn(line, "\n")] = 0;
    if (line[0] == 'U' && line[1] == 0) {
      zones++;
      check_glibc_state(NULL);
      continue;
    }
    if (line[0] == 0 || line[1] != ' ') continue;
    const char *arg = line + 2;
    WnTz z;
    zones++;
    if (line[0] == 'F') {
      if (!wn_tz_load_file(arg, &z)) {
        printf("%s: the reader refused it\n", arg);
        disagreements++;
        continue;
      }
      glibc_tz(arg);
      compare(arg, ask_mine, &z, ask_glibc, NULL, y1800, y2150);
      wn_tz_free(&z);
    } else if (line[0] == 'G') {
      check_glibc_state(arg);
    } else if (line[0] == 'X') {
      long long t;
      int off, dst, at;
      if (sscanf(arg, "%lld %d %d %n", &t, &off, &dst, &at) != 3) continue;
      WnTzRule r;
      State want = {off, dst}, got = {0, 0};
      if (wn_tz_parse_rule(arg + at, &r)) wn_tz_rule_lookup(&r, t, &got.off, &got.dst);
      zone_bad = 0;
      if (!same(got, want)) report(arg + at, t, got, want);
    } else if (line[0] == 'L') {
      if (!wn_tz_load_file(arg, &z)) {
        printf("%s: the reader refused it\n", arg);
        disagreements++;
        continue;
      }
      glibc_tz(arg);
      leap_guess = 0;
      leap_lost = 0;
      compare(arg, ask_mine, &z, ask_glibc_leap, NULL, y1800, y2150);
      if (leap_lost) {
        printf("%s: a POSIX second glibc's civil times never name\n", arg);
        disagreements++;
      }
      wn_tz_free(&z);
    } else if (line[0] == 'B') {
      z.ntrans = 1;
      if (wn_tz_load_file(arg, &z)) {
        printf("%s: the reader took a malformed file\n", arg);
        disagreements++;
        wn_tz_free(&z);
      } else if (z.ntrans != 0 || z.ntypes != 0 || z.has_rule || z.trans != NULL) {
        printf("%s: refused, but the zone is not left UTC\n", arg);
        disagreements++;
      }
    } else if (line[0] == 'R') {
      char plain[4096];
      const char *sp = strchr(arg, ' ');
      if (!sp || (size_t)(sp - arg) >= sizeof plain) continue;
      memcpy(plain, arg, (size_t)(sp - arg));
      plain[sp - arg] = 0;
      WnTz r;
      if (!wn_tz_load_file(plain, &z) || !wn_tz_load_file(sp + 1, &r)) {
        printf("%s: the reader refused it\n", arg);
        disagreements++;
        continue;
      }
      compare(sp + 1, ask_mine, &r, ask_mine, &z, y1800, y2150);
      wn_tz_free(&z);
      wn_tz_free(&r);
    }
  }
  printf("checked %ld zones, %ld disagreements\n", zones, disagreements);
  return disagreements != 0;
}
