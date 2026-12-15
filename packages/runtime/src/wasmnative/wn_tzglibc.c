/* The C library's zone state for a TZ value, as ICU's host-zone detection
 * reads it (wn_tzfile.h, WnTzGlibc; SEMANTICS.md S113), worked out here
 * from glibc's own rules (time/tzset.c, time/tzfile.c) without its state:
 * tzset follows the TZ variable, and the runner never writes the
 * environment (GH #570).
 *
 * ICU (putil.cpp, uprv_tzname and uprv_timezone) reads three things from
 * the C library: `timezone`, its standard offset; `tzname`; and tm_isdst
 * from localtime_r at two instants of 2007, June 21 18:11Z and December 22
 * 06:09Z. glibc's localtime_r rewrites tzname for a zone file (and, past
 * the file's last transition, `timezone` too), so both are taken as they
 * stand after the December probe. */
#include <stdlib.h>
#include <string.h>

#include "wn_tzfile.h"

/* ICU's probes (putil.cpp) */
static const int64_t PROBE_JUNE = 1182478260, PROBE_DEC = 1198332540;

static void set_name(char *out, const char *s) {
  size_t n = strlen(s);
  if (n > WN_TZ_NAME_MAX - 1) n = WN_TZ_NAME_MAX - 1;
  memcpy(out, s, n);
  out[n] = '\0';
}

/* A zone file's types as __tzfile_compute sees them. Read from posixrules
 * for a TZ value with a DST name and no rules (__tzfile_default), the file
 * keeps its transitions, each now starting type 0 (the user's standard
 * time) or type 1 (the user's DST) by its DST flag. */
typedef struct {
  const WnTz *z;
  const char *names[2]; /* the user's names, for posixrules; else NULL */
} View;
static size_t v_ntypes(const View *v) { return v->names[0] ? 2 : v->z->ntypes; }
static int v_isdst(const View *v, size_t ty) { return v->names[0] ? (int)ty : v->z->types[ty].isdst; }
static const char *v_name(const View *v, size_t ty) { return v->names[0] ? v->names[ty] : v->z->abbrs + v->z->types[ty].abbr; }
static size_t v_trans_type(const View *v, size_t k) { return v->names[0] ? v->z->types[v->z->idx[k]].isdst : v->z->idx[k]; }

/* __tzfile_compute for localtime at second t: the DST flag, and tzname
 * and `timezone` as it leaves them. */
static int file_probe(const View *v, int64_t t, WnTzGlibc *g) {
  const WnTz *z = v->z;
  const char *name[2] = {NULL, NULL};
  int isdst;
  if (z->ntrans == 0 || t < z->trans[0]) {
    /* before any transition: the first standard type (or the first) */
    size_t i = 0;
    while (i < v_ntypes(v) && v_isdst(v, i)) {
      if (name[1] == NULL) name[1] = v_name(v, i);
      i++;
    }
    if (i == v_ntypes(v)) i = 0;
    name[0] = v_name(v, i);
    if (name[1] == NULL)
      for (size_t j = i; j < v_ntypes(v); j++)
        if (v_isdst(v, j)) {
          name[1] = v_name(v, j);
          break;
        }
    isdst = v_isdst(v, i);
  } else {
    size_t i = z->ntrans; /* the first transition after t */
    if (t >= z->trans[z->ntrans - 1]) {
      if (z->glibc_spec != NULL) {
        /* past the last transition: the footer's rules, its names (the
         * user's, for posixrules) and its standard offset */
        WnTzPosix p;
        wn_tz_parse_posix(z->glibc_spec, &p);
        isdst = wn_tz_posix_isdst(&p, t);
        set_name(g->name[0], v->names[0] ? v->names[0] : p.name[0]);
        set_name(g->name[1], v->names[0] ? v->names[1] : p.name[1]);
        g->raw_probed = p.off[0];
        return isdst;
      }
    } else {
      size_t lo = 0, hi = z->ntrans - 1; /* trans[lo] <= t < trans[hi] */
      while (hi - lo > 1) {
        size_t mid = lo + (hi - lo) / 2;
        if (t < z->trans[mid]) hi = mid;
        else lo = mid;
      }
      i = hi;
    }
    size_t prev = v_trans_type(v, i - 1);
    name[v_isdst(v, prev)] = v_name(v, prev);
    for (size_t j = i; j < z->ntrans; j++) {
      size_t ty = v_trans_type(v, j);
      if (name[v_isdst(v, ty)] == NULL) {
        name[v_isdst(v, ty)] = v_name(v, ty);
        if (name[1 - v_isdst(v, ty)] != NULL) break;
      }
    }
    if (name[0] == NULL) name[0] = name[1];
    isdst = v_isdst(v, prev);
  }
  if (name[0] == NULL) name[0] = v->names[0] ? v->names[0] : z->abbrs;
  if (name[1] == NULL) name[1] = name[0];
  set_name(g->name[0], name[0]);
  set_name(g->name[1], name[1]);
  return isdst;
}

static void from_file(const View *v, int32_t raw, WnTzGlibc *g) {
  g->raw = g->raw_probed = raw;
  g->dst_june = file_probe(v, PROBE_JUNE, g);
  g->dst_dec = file_probe(v, PROBE_DEC, g);
}

void wn_tz_glibc(const char *tz, WnTzGlibc *g) {
  memset(g, 0, sizeof *g);
  /* tzset_internal: "" is "Universal", a leading ':' goes, unset is the
   * system zone's file; a value names a file first */
  if (tz != NULL && *tz == '\0') tz = "Universal";
  if (tz != NULL && *tz == ':') tz++;
  if (tz == NULL) tz = "/etc/localtime";
  WnTz z;
  if (*tz != '\0' && wn_tz_load_named(tz, &z)) {
    View v = {&z, {NULL, NULL}};
    from_file(&v, z.c_std_off, g);
    wn_tz_free(&z);
    return;
  }
  if (*tz == '\0' || strcmp(tz, "/etc/localtime") == 0) {
    /* no file and nothing to parse: UTC */
    set_name(g->name[0], "UTC");
    set_name(g->name[1], "UTC");
    return;
  }
  WnTzPosix p;
  wn_tz_parse_posix(tz, &p);
  if (p.no_rule && wn_tz_load_named("posixrules", &z)) {
    /* __tzfile_default: posixrules' changes with the user's names and
     * offsets (a file of fewer than two types is not used) */
    if (z.ntypes >= 2) {
      View v = {&z, {p.name[0], p.name[1]}};
      from_file(&v, p.off[0], g);
      wn_tz_free(&z);
      return;
    }
    wn_tz_free(&z);
  }
  g->raw = g->raw_probed = p.off[0];
  set_name(g->name[0], p.name[0]);
  set_name(g->name[1], p.name[1]);
  g->dst_june = wn_tz_posix_isdst(&p, PROBE_JUNE);
  g->dst_dec = wn_tz_posix_isdst(&p, PROBE_DEC);
}
