/* The wasm-native runner's zone reader on its own (packages/runtime/src/
 * wasmnative/wn_tzfile.c, wn_tzrule.c), for scripts/gen-zone-dst.mjs: what
 * the runner works out from a zone file alone, before the ICU correction
 * table that script writes (wn_zone_dst.h, applied in wn_tz.c). One
 * question per stdin line:
 *
 *   F <path>   load the TZif file at path; answers "0" when the reader
 *              refuses it, else "1 <n>" then the file's transitions in
 *              [LO, HI), one POSIX second per line
 *   Q <t>      at POSIX second t: the file's offset east of UTC (seconds)
 *              and the DST flag the runner names the zone by
 *              (wn_tz_name_dst), "<off> <flag>"
 *
 * LO and HI bound the instants V8 asks a zone's name at (DateCache::
 * EquivalentTime maps every other instant into [0, kMaxInt] seconds). */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "wn_tzfile.h"

#define LO 0LL
#define HI 2147483648LL

int main(void) {
  char line[4096];
  WnTz z;
  memset(&z, 0, sizeof z);
  int loaded = 0;
  while (fgets(line, sizeof line, stdin)) {
    line[strcspn(line, "\n")] = 0;
    if (line[0] == 'F' && line[1] == ' ') {
      if (loaded) wn_tz_free(&z);
      loaded = wn_tz_load_file(line + 2, &z);
      if (!loaded) {
        printf("0\n");
      } else {
        size_t n = 0;
        for (size_t k = 0; k < z.ntrans; k++)
          if (z.trans[k] >= LO && z.trans[k] < HI) n++;
        printf("1 %zu\n", n);
        for (size_t k = 0; k < z.ntrans; k++)
          if (z.trans[k] >= LO && z.trans[k] < HI) printf("%lld\n", (long long)z.trans[k]);
      }
    } else if (line[0] == 'Q' && line[1] == ' ' && loaded) {
      int64_t t = strtoll(line + 2, NULL, 10);
      int32_t off;
      int dst;
      wn_tz_lookup(&z, t, &off, &dst);
      printf("%ld %d\n", (long)off, wn_tz_name_dst(&z, t));
    } else {
      fprintf(stderr, "zone-name-dst-probe: bad question: %s\n", line);
      return 2;
    }
  }
  if (loaded) wn_tz_free(&z);
  return 0;
}
