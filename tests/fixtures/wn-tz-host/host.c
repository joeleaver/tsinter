/* The native runner's tzCall (packages/runtime/src/wasmnative/wn_tz.c) on
 * its own, for tests/harness/wasmnative-tzhost.test.ts: this driver stands
 * in for the module and for the two host helpers wn_tz.c calls. One
 * question per stdin line, one answer line each:
 *
 *   Z <tz>   ZONE: the program set TZ to <tz> (answers 0)
 *   Z-       ZONE: the program deleted TZ (answers 0)
 *   O <ms>   OFFSET at instant ms (strtod's reading: nan, inf, -inf too)
 *   N <ms>   NAME at instant ms */
#define _GNU_SOURCE
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "wn_host.h"

double host_tzCall(int32_t op, double ms, int32_t ptr, int32_t len);

/* the module's memory: the ZONE string at 0, NAME's buffer at NAME_AT */
static uint8_t mem[1 << 16];
uint8_t *w_hostmem = mem;
enum { NAME_AT = 1 << 15, NAME_CAP = 128 };

/* ASCII only: the rows' TZ values and zone names are ASCII */
char *wn_utf16_to_8(uint32_t ptr, uint32_t n, size_t *outlen) {
  char *s = malloc(n + 1);
  if (!s) abort();
  for (uint32_t i = 0; i < n; i++) s[i] = (char)mem[ptr + 2 * i];
  s[n] = 0;
  if (outlen) *outlen = n;
  return s;
}
int32_t wn_put_str(const char *s, uint32_t ptr, uint32_t cap) {
  size_t n = strlen(s);
  if (n <= cap)
    for (size_t i = 0; i < n; i++) {
      mem[ptr + 2 * i] = (uint8_t)s[i];
      mem[ptr + 2 * i + 1] = 0;
    }
  return (int32_t)n;
}

int main(void) {
  char line[4096];
  while (fgets(line, sizeof line, stdin)) {
    line[strcspn(line, "\n")] = 0;
    if (line[0] == 'Z') {
      if (line[1] == '-') {
        printf("%.17g\n", host_tzCall(2, 0, 0, -1));
        continue;
      }
      const char *v = line + 2;
      size_t n = strlen(v);
      for (size_t i = 0; i < n; i++) {
        mem[2 * i] = (uint8_t)v[i];
        mem[2 * i + 1] = 0;
      }
      printf("%.17g\n", host_tzCall(2, 0, 0, (int32_t)n));
    } else if (line[0] == 'O') {
      printf("%.17g\n", host_tzCall(0, strtod(line + 2, NULL), 0, 0));
    } else if (line[0] == 'N') {
      int32_t n = (int32_t)host_tzCall(1, strtod(line + 2, NULL), NAME_AT, NAME_CAP);
      if (n > NAME_CAP) n = NAME_CAP;
      for (int32_t i = 0; i < n; i++) putchar(mem[NAME_AT + 2 * i]);
      putchar('\n');
    }
  }
  return 0;
}
