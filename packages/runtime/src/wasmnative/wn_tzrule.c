/* POSIX TZ strings for the native runner's zones (wn_tzfile.h).
 *
 * The grammar is glibc's (time/tzset.c, __tzset_parse_tz), state for
 * state: wn_tz_parse_posix leaves what glibc leaves, half-parsed rules
 * included, because ICU's host-zone detection reads the C library's
 * abbreviations, standard offset and DST flags for a TZ value (wn_tzglibc.c;
 * SEMANTICS.md S113), and wn_tz_posix_isdst is glibc's DST flag.
 *
 * A footer of a TZif file, which answers past its last transition, is read
 * with the same grammar, but what its rule MEANS is POSIX's (and RFC
 * 8536's): it applies to every year, proleptic Gregorian, and a change late
 * in one year may fall in the next, which is how a footer like
 * "EST5EDT,0/0,J365/25" says DST all year. */
#include <ctype.h>
#include <stdlib.h>
#include <string.h>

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

/* "%hu%n:%hu%n:%hu%n": hh[:mm[:ss]], each field optional after the first;
 * *p moves past the last field read */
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

/* parse_tzname: three letters or more, or <three or more of letters,
 * digits, + and -> */
static int parse_name(const char **p, char *out) {
  const char *start = *p, *s = start;
  while ((*s >= 'a' && *s <= 'z') || (*s >= 'A' && *s <= 'Z')) s++;
  size_t len = (size_t)(s - start);
  if (len < 3) {
    s = *p;
    if (*s++ != '<') return 0;
    start = s;
    while ((*s >= 'a' && *s <= 'z') || (*s >= 'A' && *s <= 'Z') || (*s >= '0' && *s <= '9') || *s == '+' || *s == '-') s++;
    len = (size_t)(s - start);
    if (*s++ != '>' || len < 3) return 0;
  }
  size_t keep = len < WN_TZ_NAME_MAX - 1 ? len : WN_TZ_NAME_MAX - 1;
  memcpy(out, start, keep);
  out[keep] = '\0';
  *p = s;
  return 1;
}

/* parse_offset: [+-]hh[:mm[:ss]], west of UTC positive (POSIX), kept east
 * of UTC; hours clamped to 24, minutes and seconds to 59. Standard time
 * needs a sign or a digit; a DST offset that does not parse is standard
 * plus an hour. */
static int parse_offset(const char **p, WnTzPosix *t, int which) {
  const char *s = *p;
  if (which == 0 && *s != '+' && *s != '-' && !isdigit((unsigned char)*s)) return 0;
  int sign = -1;
  if (*s == '-' || *s == '+') sign = *s++ == '-' ? 1 : -1;
  *p = s;
  unsigned hh, mm = 0, ss = 0;
  if (scan_hms(p, &hh, &mm, &ss)) {
    if (hh > 24) hh = 24;
    if (mm > 59) mm = 59;
    if (ss > 59) ss = 59;
    t->off[which] = sign * (int32_t)(hh * 3600 + mm * 60 + ss);
  } else if (which == 0) {
    t->off[0] = 0;
    return 0;
  } else
    t->off[1] = t->off[0] + 3600;
  return 1;
}

/* parse_rule: ,date[/time] — Jn, n or Mm.w.d, the US rules for an empty
 * one; the comma may go (early POSIX printings left it out); the time
 * defaults to 02:00, and its fields are not clamped. Fields are stored as
 * glibc stores them, so a date that fails keeps what it read. */
static int parse_date(const char **p, WnTzDate *d, int which) {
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
    unsigned v;
    d->kind = WN_TZ_MONTH;
    s++;
    if (!scan_hu(&s, &v)) return 0;
    d->month = (int)v;
    if (*s++ != '.' || !scan_hu(&s, &v)) return 0;
    d->week = (int)v;
    if (*s++ != '.' || !scan_hu(&s, &v)) return 0;
    d->day = (int)v;
    if (d->month < 1 || d->month > 12 || d->week < 1 || d->week > 5 || d->day > 6) return 0;
  } else if (*s == '\0') {
    d->kind = WN_TZ_MONTH;
    d->month = which == 0 ? 3 : 11;
    d->week = which == 0 ? 2 : 1;
    d->day = 0;
  } else
    return 0;
  if (*s != '\0' && *s != '/' && *s != ',') return 0;
  if (*s == '/') {
    s++;
    if (*s == '\0') return 0;
    int neg = *s == '-';
    s += neg;
    unsigned hh = 2, mm = 0, ss = 0;
    scan_hms(&s, &hh, &mm, &ss);
    d->secs = (neg ? -1 : 1) * (int32_t)(hh * 3600 + mm * 60 + ss);
  } else
    d->secs = 2 * 3600;
  *p = s;
  return 1;
}

void wn_tz_parse_posix(const char *s, WnTzPosix *p) {
  memset(p, 0, sizeof *p);
  if (!parse_name(&s, p->name[0]) || !parse_offset(&s, p, 0)) return;
  p->std_ok = 1;
  if (*s == '\0') {
    strcpy(p->name[1], p->name[0]);
    p->off[1] = p->off[0];
    return;
  }
  p->dst_part = 1;
  if (parse_name(&s, p->name[1])) {
    p->has_dst = 1;
    parse_offset(&s, p, 1);
    p->no_rule = s[0] == '\0' || (s[0] == ',' && s[1] == '\0');
  }
  p->rules_ok = parse_date(&s, &p->date[0], 0) && parse_date(&s, &p->date[1], 1);
}

int wn_tz_parse_rule(const char *s, WnTzRule *r) {
  WnTzPosix p;
  wn_tz_parse_posix(s, &p);
  memset(r, 0, sizeof *r);
  if (!p.std_ok) return 0;
  r->std_off = r->dst_off = p.off[0];
  if (!p.dst_part) return 1;
  if (!p.has_dst || !p.rules_ok) return 0;
  r->dst_off = p.off[1];
  r->has_dst = 1;
  r->start = p.date[0];
  r->end = p.date[1];
  return 1;
}

/* ── glibc's DST flag (compute_change, __tz_compute) ──────────────────── */
static int is_leap(int64_t y) { return y % 4 == 0 && (y % 100 != 0 || y % 400 == 0); }
static const int month_days[12] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
/* glibc's __mon_yday[2][13] (days before each month, then a leap year's),
 * laid out as glibc's compiler lays it out: one run of 26 */
static const int mon_yday[26] = {0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334, 365,
                                 0, 31, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335, 366};

/* The second change d makes in year y (its local time read at offset off),
 * as compute_change works it out; 0 where glibc's answer is undefined.
 *
 * A date glibc refuses still leaves the fields it read (parse_rule stores
 * them before it checks their range), and __tz_compute uses them: a Julian
 * day keeps 0, which is defined, as are a week or weekday out of range; a
 * month out of range is not. glibc reads days-before-month at
 * __mon_yday[leap] + month and one before, unchecked: inside the array
 * still for months 13 to 25 of a common year and month 0 or 13 of a leap
 * year (the other row's numbers), outside it otherwise. That last case
 * has no defined answer (SEMANTICS.md S113 (e)). */
static int glibc_change(const WnTzDate *d, int32_t off, int64_t year, int64_t *out) {
  int64_t t = 0;
  if (year > 1970) t = ((year - 1970) * 365 + ((year - 1) / 4 - 1970 / 4) - ((year - 1) / 100 - 1970 / 100) + ((year - 1) / 400 - 1970 / 400)) * 86400;
  if (d->kind == WN_TZ_JULIAN1) {
    t += (int64_t)(d->day - 1) * 86400;
    if (d->day >= 60 && is_leap(year)) t += 86400;
  } else if (d->kind == WN_TZ_JULIAN0)
    t += (int64_t)d->day * 86400;
  else {
    int at = (is_leap(year) ? 13 : 0) + d->month;
    if (at < 1 || at > 25) return 0;
    int before = mon_yday[at - 1], len = mon_yday[at] - mon_yday[at - 1];
    t += (int64_t)before * 86400;
    /* Zeller's congruence: the weekday of the month's first day */
    int m1 = (d->month + 9) % 12 + 1;
    int64_t yy0 = d->month <= 2 ? year - 1 : year;
    int64_t yy1 = yy0 / 100, yy2 = yy0 % 100;
    int dow = (int)(((26 * m1 - 2) / 10 + 1 + yy2 + yy2 / 4 + yy1 / 4 - 2 * yy1) % 7);
    if (dow < 0) dow += 7;
    int day = d->day - dow;
    if (day < 0) day += 7;
    for (int i = 1; i < d->week; i++) {
      if (day + 7 >= len) break;
      day += 7;
    }
    t += (int64_t)day * 86400;
  }
  *out = t - off + d->secs;
  return 1;
}

static int64_t floor_div(int64_t a, int64_t b) { return a / b - (a % b != 0 && (a < 0) != (b < 0)); }
static int64_t year_of_day(int64_t z);

int wn_tz_posix_isdst(const WnTzPosix *p, int64_t t) {
  int64_t year = year_of_day(floor_div(t, 86400));
  int64_t c0, c1;
  /* where glibc's answer is undefined (a month off its table), standard
   * time (SEMANTICS.md S113 (e)) */
  if (!glibc_change(&p->date[0], p->off[0], year, &c0) || !glibc_change(&p->date[1], p->off[1], year, &c1)) return 0;
  /* the southern hemisphere: DST ends in the next year */
  return c0 > c1 ? (t < c1 || t >= c0) : (t >= c0 && t < c1);
}

/* ── what a rule says at an instant ───────────────────────────────────── */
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
   * next year), which RFC 8536 gives a footer; glibc's (wn_tz_posix_isdst)
   * keeps each year's DST inside that year. A rule time may sit days away
   * from midnight, so the years either side of t's own are asked too. */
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
