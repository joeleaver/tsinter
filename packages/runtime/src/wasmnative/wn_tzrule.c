/* POSIX TZ strings for the native runner's zones (wn_tzfile.h): the
 * footer of a TZif file, which answers past its last transition, and a TZ
 * value the C library would have read as a rule.
 *
 * The grammar is glibc's (time/tzset.c, the parser behind its tzset), so a
 * value reads as the C library read it: names, offsets and the clamping of
 * their fields. What a rule MEANS is POSIX's (and RFC 8536's): it applies
 * to every year, proleptic Gregorian, and a change late in one year may
 * fall in the next, which is how a footer like "EST5EDT,0/0,J365/25" says
 * DST all year. */
#include <ctype.h>
#include <stdlib.h>

#include "wn_tzfile.h"

/* sscanf's %hu, which glibc's parser uses for every number: strtoul's
 * reading (leading space, a sign) cut to 16 bits; 0 when no digit */
static int scan_hu(const char **p, unsigned *out) {
  char *end;
  unsigned long v = strtoul(*p, &end, 10);
  if (end == *p) return 0;
  *out = (unsigned short)v;
  *p = end;
  return 1;
}

/* hh[:mm[:ss]], each field optional after the first, as "%hu:%hu:%hu" */
static int scan_hms(const char **p, unsigned *hh, unsigned *mm, unsigned *ss) {
  const char *q = *p;
  if (!scan_hu(&q, hh)) return 0;
  *p = q;
  if (*q == ':') {
    q++;
    if (!scan_hu(&q, mm)) return 1;
    *p = q;
    if (*q == ':') {
      q++;
      if (scan_hu(&q, ss)) *p = q;
    }
  }
  return 1;
}

/* a zone abbreviation: three letters or more, or <three or more of
 * letters, digits, + and -> */
static int parse_name(const char **p) {
  const char *s = *p;
  while ((*s >= 'a' && *s <= 'z') || (*s >= 'A' && *s <= 'Z')) s++;
  if (s - *p >= 3) {
    *p = s;
    return 1;
  }
  s = *p;
  if (*s++ != '<') return 0;
  const char *start = s;
  while ((*s >= 'a' && *s <= 'z') || (*s >= 'A' && *s <= 'Z') || (*s >= '0' && *s <= '9') || *s == '+' || *s == '-') s++;
  if (*s != '>' || s - start < 3) return 0;
  *p = s + 1;
  return 1;
}

/* [+-]hh[:mm[:ss]], west of UTC positive (POSIX); answered east of UTC.
 * glibc clamps hours to 24 and minutes and seconds to 59. */
static int parse_offset(const char **p, int32_t *east) {
  const char *s = *p;
  int sign = -1;
  if (*s == '-' || *s == '+') sign = *s++ == '-' ? 1 : -1;
  unsigned hh, mm = 0, ss = 0;
  if (!scan_hms(&s, &hh, &mm, &ss)) return 0;
  if (hh > 24) hh = 24;
  if (mm > 59) mm = 59;
  if (ss > 59) ss = 59;
  *east = sign * (int32_t)(hh * 3600 + mm * 60 + ss);
  *p = s;
  return 1;
}

/* ,date[/time]: Jn, n or Mm.w.d; the time defaults to 02:00. glibc lets
 * the comma go (early POSIX printings left it out) and reads the time's
 * fields unclamped. */
static int parse_date(const char **p, WnTzDate *d) {
  const char *s = *p;
  s += *s == ',';
  if (*s == 'J' || isdigit((unsigned char)*s)) {
    d->kind = *s == 'J' ? WN_TZ_JULIAN1 : WN_TZ_JULIAN0;
    if (d->kind == WN_TZ_JULIAN1 && !isdigit((unsigned char)*++s)) return 0;
    char *end;
    unsigned long n = strtoul(s, &end, 10);
    if (end == s || n > 365 || (d->kind == WN_TZ_JULIAN1 && n == 0)) return 0;
    d->day = (int)n;
    s = end;
  } else if (*s == 'M') {
    unsigned m, w, wd;
    s++;
    if (!scan_hu(&s, &m) || *s++ != '.' || !scan_hu(&s, &w) || *s++ != '.' || !scan_hu(&s, &wd)) return 0;
    if (m < 1 || m > 12 || w < 1 || w > 5 || wd > 6) return 0;
    d->kind = WN_TZ_MONTH;
    d->month = (int)m;
    d->week = (int)w;
    d->day = (int)wd;
  } else
    return 0;
  if (*s != '\0' && *s != '/' && *s != ',') return 0;
  d->secs = 2 * 3600;
  if (*s == '/') {
    s++;
    int neg = *s == '-';
    s += neg;
    unsigned hh = 2, mm = 0, ss = 0;
    if (!scan_hms(&s, &hh, &mm, &ss)) return 0;
    d->secs = (neg ? -1 : 1) * (int32_t)(hh * 3600 + mm * 60 + ss);
  }
  *p = s;
  return 1;
}

int wn_tz_parse_rule(const char *s, WnTzRule *r, int *std_ok) {
  r->std_off = r->dst_off = 0;
  r->has_dst = 0;
  *std_ok = 0;
  if (!parse_name(&s) || !parse_offset(&s, &r->std_off)) {
    r->std_off = 0;
    return 0;
  }
  *std_ok = 1;
  r->dst_off = r->std_off;
  if (*s == '\0') return 1;
  if (!parse_name(&s)) return 0;
  int32_t dst = r->std_off + 3600;
  if (*s != '\0' && *s != ',' && !parse_offset(&s, &dst)) return 0;
  WnTzDate start = {WN_TZ_MONTH, 0, 3, 2, 2 * 3600}, end = {WN_TZ_MONTH, 0, 11, 1, 2 * 3600};
  if (!(s[0] == '\0' || (s[0] == ',' && s[1] == '\0'))) {
    if (!parse_date(&s, &start) || !parse_date(&s, &end)) return 0;
  }
  r->dst_off = dst;
  r->has_dst = 1;
  r->start = start;
  r->end = end;
  return 1;
}

/* ── what a rule says at an instant ───────────────────────────────────── */
static int64_t floor_div(int64_t a, int64_t b) { return a / b - (a % b != 0 && (a < 0) != (b < 0)); }
static int is_leap(int64_t y) { return y % 4 == 0 && (y % 100 != 0 || y % 400 == 0); }
/* days from 1970-01-01 to y-m-d, proleptic Gregorian (Hinnant's) */
static int64_t days_from_civil(int64_t y, int m, int d) {
  y -= m <= 2;
  int64_t era = floor_div(y, 400);
  int64_t yoe = y - era * 400;
  int64_t doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;
  int64_t doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  return era * 146097 + doe - 719468;
}
static int64_t year_of_day(int64_t z) {
  z += 719468;
  int64_t era = floor_div(z, 146097);
  int64_t doe = z - era * 146097;
  int64_t yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
  int64_t doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
  int64_t mp = (5 * doy + 2) / 153;
  return yoe + era * 400 + (mp >= 10);
}
static const int month_days[12] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};

/* the UTC second of change d in year y, its local time read at offset off */
static int64_t change_at(const WnTzDate *d, int64_t y, int32_t off) {
  int64_t day;
  if (d->kind == WN_TZ_JULIAN1) day = days_from_civil(y, 1, 1) + d->day - 1 + (is_leap(y) && d->day >= 60);
  else if (d->kind == WN_TZ_JULIAN0) day = days_from_civil(y, 1, 1) + d->day;
  else {
    int64_t first = days_from_civil(y, d->month, 1);
    int wd = (int)(((first + 4) % 7 + 7) % 7); /* 1970-01-01 was a Thursday */
    int mday = 1 + (d->day - wd + 7) % 7 + (d->week - 1) * 7;
    int len = month_days[d->month - 1] + (d->month == 2 && is_leap(y));
    while (mday > len) mday -= 7;
    day = first + mday - 1;
  }
  return day * 86400 + d->secs - off;
}

void wn_tz_rule_lookup(const WnTzRule *r, int64_t t, int32_t *utoff, int *isdst) {
  *utoff = r->std_off;
  *isdst = 0;
  if (!r->has_dst) return;
  /* DST of year k runs from its start to its end, or, where the end comes
   * first in the calendar (the southern hemisphere), to the next year's
   * end. That is tzcode's reading (localtime.c lays the changes out year
   * after year, so a year whose end comes first stays in DST from its start
   * into the next year, and an n-form end past December 31 falls in the
   * next year), not glibc's, which keeps each year's DST inside that year
   * (SEMANTICS.md S113 (c)). A rule time may sit days away from midnight,
   * so the years either side of t's own are asked too. */
  int64_t y = year_of_day(floor_div(t, 86400));
  for (int64_t k = y - 2; k <= y + 1; k++) {
    int64_t s = change_at(&r->start, k, r->std_off);
    int64_t e = change_at(&r->end, k, r->dst_off);
    if (e < s) e = change_at(&r->end, k + 1, r->dst_off);
    if (s < e && s <= t && t < e) {
      *utoff = r->dst_off;
      *isdst = 1;
      return;
    }
  }
}
