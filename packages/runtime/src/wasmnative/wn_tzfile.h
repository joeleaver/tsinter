/* A time zone's rules, read by the native runner itself (wn_tzfile.c), so
 * that local time never goes through the C library's zone state: that
 * state is chosen by the TZ environment variable, and pointing it at a
 * zone would mean writing the process environment, which a host thread
 * (fetch's getaddrinfo reads it) may be reading at the same moment
 * (GH #570). Nothing here touches the environment; it only reads TZDIR.
 *
 * A zone comes from a TZif file (RFC 8536: versions 1 to 4, its
 * transitions, the POSIX TZ footer for times past the last one, leap-second
 * records), or is UTC. Every time here is POSIX seconds (no leap seconds
 * counted): a file that counts them (a `right/` zone) has its transitions
 * moved back by the correction in force, so it answers for the same civil
 * instants as the plain zone, as Node's ICU does (SEMANTICS.md S113).
 *
 * A TZ value is never a zone here: Node does not read one as rules. What
 * it does read from one, through ICU's host-zone detection, is the C
 * library's state for it (wn_tzglibc.c): the standard offset, the two
 * abbreviations, and whether two instants of 2007 are in DST. */
#ifndef WN_TZFILE_H
#define WN_TZFILE_H

#include <stddef.h>
#include <stdint.h>

/* one local time type: its offset east of UTC, its DST flag, and where its
 * abbreviation starts in the file's abbreviation characters */
typedef struct {
  int32_t utoff;
  uint8_t isdst;
  uint8_t abbr;
} WnTzType;

/* a POSIX TZ rule date: n (0-365, Feb 29 counted), Jn (1-365, Feb 29
 * never counted) or Mm.w.d; secs is the local time of day of the change
 * (RFC 8536 lets it run from -167 to 167 hours). All zero is glibc's
 * cleared rule: day 0 at midnight. */
typedef struct {
  enum { WN_TZ_JULIAN0, WN_TZ_JULIAN1, WN_TZ_MONTH } kind;
  int day, month, week;
  int32_t secs;
} WnTzDate;

/* A POSIX TZ string as glibc's __tzset_parse_tz leaves its state, partial
 * parses included (time/tzset.c): names "" and the rest zero until parsed. */
#define WN_TZ_NAME_MAX 256
typedef struct {
  char name[2][WN_TZ_NAME_MAX]; /* standard, DST (cut at WN_TZ_NAME_MAX - 1) */
  int32_t off[2];               /* east of UTC */
  WnTzDate date[2];             /* the change to DST, the change back */
  int std_ok;                   /* the standard name and offset parsed */
  int dst_part;                 /* something follows the standard offset */
  int has_dst;                  /* ...and it starts with a DST name */
  int no_rule;                  /* ...which ends the string, or a lone comma does
                                   (glibc then takes the rules from posixrules) */
  int rules_ok;                 /* both dates parsed */
} WnTzPosix;

/* a footer's zone: standard time, and DST between start (in standard
 * time) and end (in DST) each year when has_dst */
typedef struct {
  int32_t std_off, dst_off;
  int has_dst;
  WnTzDate start, end;
} WnTzRule;

typedef struct {
  size_t ntrans, ntypes;
  int64_t *trans;  /* ascending, POSIX seconds */
  uint8_t *idx;    /* the type each transition starts */
  WnTzType *types; /* ntypes >= 1 for a file; 0 for UTC */
  char *abbrs;     /* the abbreviation characters, NUL-terminated */
  size_t nabbrs;
  int has_rule;    /* the footer's rule answers past the last transition */
  WnTzRule rule;
  /* the footer as glibc reads it (NULL when glibc has none): the bytes
   * after its opening newline, less the file's last byte */
  char *glibc_spec;
  /* the C library's standard offset for this zone (glibc's -timezone):
   * the last standard type a transition starts */
  int32_t c_std_off;
  /* ICU's DST flag for each transition's period (wn_tz_name_dst) */
  uint8_t *name_dst;
} WnTz;

/* Reads the TZif file at `path` into *z. Answers 0 (and leaves *z UTC) when
 * the file is missing or is not a TZif file glibc would read. */
int wn_tz_load_file(const char *path, WnTz *z);
/* The file a TZ value names for the C library: absolute, else under TZDIR
 * (else /usr/share/zoneinfo). */
int wn_tz_load_named(const char *name, WnTz *z);
void wn_tz_free(WnTz *z);
/* The offset east of UTC and the DST flag in force at POSIX second t. */
void wn_tz_lookup(const WnTz *z, int64_t t, int32_t *utoff, int *isdst);
/* The DST flag ICU's data gives zone z at POSIX second t, which picks the
 * name Node prints (SEMANTICS.md S113). ICU's zones come from tzdata's
 * rearguard format, which has no negative DST: where a main-format file
 * says standard time is the summer offset and the winter one is DST
 * (Europe/Dublin since 1971, Africa/Windhoek 1994-2017, Morocco's Ramadan
 * months), this answers the flags the other way round, as ICU has them. A
 * rearguard file's flags are answered as they are. Where no file can show
 * ICU's flag, wn_tz.c corrects this answer from ICU's data (wn_zone_dst.h). */
int wn_tz_name_dst(const WnTz *z, int64_t t);

/* POSIX TZ strings (wn_tzrule.c). */
void wn_tz_parse_posix(const char *s, WnTzPosix *p);
/* glibc's DST flag for parsed string p at POSIX second t (__tz_compute:
 * both changes computed in t's UTC year). */
int wn_tz_posix_isdst(const WnTzPosix *p, int64_t t);
/* A footer as a zone: 1 when it is complete (a standard name and offset,
 * then nothing, or a DST name, offset (standard plus an hour by default)
 * and rule pair, the US rules M3.2.0,M11.1.0 when the pair is left out). */
int wn_tz_parse_rule(const char *s, WnTzRule *r);
/* The offset and DST flag of footer zone r at POSIX second t. */
void wn_tz_rule_lookup(const WnTzRule *r, int64_t t, int32_t *utoff, int *isdst);

/* The C library's zone state for TZ value `tz` (NULL: unset), as ICU's
 * host-zone detection reads it (wn_tzglibc.c): after tzset, glibc's
 * standard offset; after localtime_r at ICU's two 2007 probes (June 21
 * 18:11Z, then December 22 06:09Z), the DST flag at each, tzname, and the
 * standard offset again (a probe past a file's last transition reads its
 * footer, which resets it). Offsets east of UTC. */
typedef struct {
  int32_t raw;
  int32_t raw_probed;
  char name[2][WN_TZ_NAME_MAX];
  int dst_june, dst_dec;
} WnTzGlibc;
void wn_tz_glibc(const char *tz, WnTzGlibc *g);

#endif
