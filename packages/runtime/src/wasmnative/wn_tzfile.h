/* A time zone's rules, read by the native runner itself (wn_tzfile.c), so
 * that local time never goes through the C library's zone state: that
 * state is chosen by the TZ environment variable, and pointing it at a
 * zone would mean writing the process environment, which a host thread
 * (fetch's getaddrinfo reads it) may be reading at the same moment
 * (GH #570). Nothing here touches the environment; it only reads TZDIR.
 *
 * A zone comes from a TZif file (RFC 8536: versions 1 to 4, its
 * transitions, the POSIX TZ footer for times past the last one, leap-second
 * records), from a POSIX TZ string ("EST5EDT,M3.2.0,M11.1.0"), or is UTC.
 * Every time here is POSIX seconds (no leap seconds counted): a file that
 * counts them (a `right/` zone) has its transitions moved back by the
 * correction in force, so it answers for the same civil instants as the
 * plain zone, as Node's ICU does (SEMANTICS.md S113). */
#ifndef WN_TZFILE_H
#define WN_TZFILE_H

#include <stddef.h>
#include <stdint.h>

/* one local time type: its offset east of UTC and its DST flag */
typedef struct {
  int32_t utoff;
  uint8_t isdst;
} WnTzType;

/* a POSIX TZ rule date: Jn (1-365, Feb 29 never counted), n (0-365, Feb
 * 29 counted) or Mm.w.d; secs is the local time of day of the change
 * (RFC 8536 lets it run from -167 to 167 hours) */
typedef struct {
  enum { WN_TZ_JULIAN1, WN_TZ_JULIAN0, WN_TZ_MONTH } kind;
  int day, month, week;
  int32_t secs;
} WnTzDate;

/* a POSIX TZ string's zone: standard time, and DST between start (in
 * standard time) and end (in DST) each year when has_dst */
typedef struct {
  int32_t std_off, dst_off;
  int has_dst;
  WnTzDate start, end;
} WnTzRule;

typedef struct {
  size_t ntrans, ntypes;
  int64_t *trans;  /* ascending, POSIX seconds */
  uint8_t *idx;    /* the type each transition starts */
  WnTzType *types; /* ntypes >= 1 for a file; 0 for a rule or UTC */
  int has_rule;    /* the rule answers past the last transition (or always) */
  WnTzRule rule;
  /* the C library's standard offset for this zone (glibc's -timezone):
   * the last standard type a transition starts, or the rule's */
  int32_t c_std_off;
} WnTz;

/* Reads the TZif file at `path` into *z. Answers 0 (and leaves *z UTC) when
 * the file is missing or is not a valid TZif file. */
int wn_tz_load_file(const char *path, WnTz *z);
/* *z as the C library would set it up for TZ value `tz` (NULL: TZ unset),
 * without its own state: glibc's tzset — "" is "Universal", a leading ':'
 * is dropped, the value names a file (absolute, else under TZDIR or
 * /usr/share/zoneinfo; unset, /etc/localtime), and failing that it is a
 * POSIX TZ string; a string that does not parse is UTC. */
void wn_tz_load_c(const char *tz, WnTz *z);
void wn_tz_free(WnTz *z);
/* The offset east of UTC and the DST flag in force at POSIX second t. */
void wn_tz_lookup(const WnTz *z, int64_t t, int32_t *utoff, int *isdst);

/* POSIX TZ strings (wn_tzrule.c). Parses `s` into *r: 1 when it is a
 * complete zone (glibc's grammar: a name of three letters or more, or
 * <quoted>; an offset whose hours, minutes and seconds glibc clamps; an
 * optional DST name, offset (standard plus an hour by default) and rule
 * pair, the US rules M3.2.0,M11.1.0 when the pair is left out). *std_ok
 * says whether the standard name and offset parsed, which is all glibc's
 * `timezone` needs. */
int wn_tz_parse_rule(const char *s, WnTzRule *r, int *std_ok);
/* The offset and DST flag of rule zone r at POSIX second t. */
void wn_tz_rule_lookup(const WnTzRule *r, int64_t t, int32_t *utoff, int *isdst);

#endif
