/* The native runner's host: abi.ts's `tsinter` imports over the OS
 * (native-runner phase N0). One C function per import, named host_<import>
 * with exactly the C types backend/wasm2c.ts declares from the wasm
 * signature (i32 → int32_t, i64 → int64_t, f64 → double); the import list
 * and signatures this file provides are backend/wasm-native.ts's
 * NATIVE_HOST_IMPORTS, and a module importing anything else is refused at
 * build time, by name, never linked against a stub.
 *
 * Module memory: every pointer argument is an offset into the module's
 * exported memory (wn_main.c sets w_hostmem once; the base never moves).
 * Strings cross as UTF-16LE code units (abi.ts), so this file carries the
 * UTF-8 <-> UTF-16 transcoders: decoding replaces each maximal ill-formed
 * subpart with U+FFFD (V8's and WHATWG's rule), encoding replaces a lone
 * surrogate with U+FFFD (what Node does to a path or a string it writes).
 *
 * This unit provides the process, clock, randomness and sleep imports (the
 * file-system import is wn_fs.c's, the zone import wn_tz.c's); what a native process answers differently from Node (argv,
 * execPath, versions, a real clock) is SEMANTICS.md S117 (a). The event
 * sources (phase N1) are the other units' — wn_ev.c (evPoll, sigCall,
 * watchCall, stdinCall), wn_cp.c (cpCall), wn_net.c (netCall), wn_tls.c
 * (tlsCall), wn_fetch.c (fetch), wn_fs.c (fsCall), wn_tz.c (tzCall) — over the shared
 * declarations in wn_host.h. */
#define _GNU_SOURCE
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <ftw.h>
#include <ifaddrs.h>
#include <limits.h>
#include <math.h>
#include <net/if.h>
#include <netinet/in.h>
#include <arpa/inet.h>
#include <netpacket/packet.h>
#include <pwd.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/random.h>
#include <sys/resource.h>
#include <sys/stat.h>
#include <sys/sysinfo.h>
#include <sys/types.h>
#include <sys/utsname.h>
#include <time.h>
#include <unistd.h>

#include "wn_rt.h"
#include "wn_host.h"
#include "wn_os_names.h"

extern char **environ;

uint8_t *w_hostmem;
static int g_argc;
static char **g_argv;
static struct timespec t_start;

void host_setup(int argc, char **argv) {
  g_argc = argc;
  g_argv = argv;
  clock_gettime(CLOCK_MONOTONIC, &t_start);
}
/* the invocation's argv[0], as a native process names itself in a
 * start-up error (wn_trust.c) */
const char *wn_host_argv0(void) { return g_argc > 0 && g_argv[0] ? g_argv[0] : "scriptc"; }

/* ── a growable NUL-terminated string (wn_host.h) ─────────────────────── */
void wn_str_put(WnStr *b, const void *s, size_t n) {
  if (b->n + n + 1 > b->cap) {
    size_t c = b->cap ? b->cap : 256;
    while (c < b->n + n + 1) c *= 2;
    b->p = realloc(b->p, c);
    if (!b->p) abort();
    b->cap = c;
  }
  memcpy(b->p + b->n, s, n);
  b->n += n;
  b->p[b->n] = 0;
}
void wn_str_cat(WnStr *b, const char *s) { wn_str_put(b, s, strlen(s)); }
void wn_str_chr(WnStr *b, char c) { wn_str_put(b, &c, 1); }

/* ── UTF-8 → UTF-16 (maximal-subpart replacement) ─────────────────────── */
size_t wn_utf8_to_16(const uint8_t *s, size_t n, uint16_t *out) {
  size_t len = 0, i = 0;
  while (i < n) {
    uint32_t c = s[i];
    if (c < 0x80) {
      if (out) out[len] = (uint16_t)c;
      len++;
      i++;
      continue;
    }
    size_t need;
    uint32_t lo = 0x80, hi = 0xbf;
    if (c >= 0xc2 && c <= 0xdf) need = 1, c &= 0x1f;
    else if (c >= 0xe0 && c <= 0xef) {
      need = 2;
      if (c == 0xe0) lo = 0xa0;
      if (c == 0xed) hi = 0x9f;
      c &= 0x0f;
    } else if (c >= 0xf0 && c <= 0xf4) {
      need = 3;
      if (c == 0xf0) lo = 0x90;
      if (c == 0xf4) hi = 0x8f;
      c &= 0x07;
    } else {
      if (out) out[len] = 0xfffd;
      len++;
      i++;
      continue;
    }
    size_t j = 1;
    for (; j <= need; j++) {
      if (i + j >= n) break;
      uint32_t b = s[i + j];
      if (b < lo || b > hi) break;
      lo = 0x80;
      hi = 0xbf;
      c = (c << 6) | (b & 0x3f);
    }
    if (j <= need) {
      if (out) out[len] = 0xfffd;
      len++;
      i += j;
      continue;
    }
    i += need + 1;
    if (c >= 0x10000) {
      if (out) {
        out[len] = (uint16_t)(0xd800 + ((c - 0x10000) >> 10));
        out[len + 1] = (uint16_t)(0xdc00 + ((c - 0x10000) & 0x3ff));
      }
      len += 2;
    } else {
      if (out) out[len] = (uint16_t)c;
      len++;
    }
  }
  return len;
}

/* ── UTF-16 (module memory) → UTF-8, NUL-terminated, malloc'd ────────── */
char *wn_utf16_to_8(uint32_t ptr, uint32_t n, size_t *outlen) {
  const uint8_t *p = w_hostmem + ptr;
  char *o = malloc((size_t)n * 3 + 1);
  if (!o) abort();
  size_t k = 0;
  for (uint32_t i = 0; i < n; i++) {
    uint32_t c = (uint32_t)p[2 * i] | ((uint32_t)p[2 * i + 1] << 8);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < n) {
      uint32_t d = (uint32_t)p[2 * i + 2] | ((uint32_t)p[2 * i + 3] << 8);
      if (d >= 0xdc00 && d <= 0xdfff) {
        c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
        i++;
      } else
        c = 0xfffd;
    } else if (c >= 0xd800 && c <= 0xdfff)
      c = 0xfffd;
    if (c < 0x80) o[k++] = (char)c;
    else if (c < 0x800) {
      o[k++] = (char)(0xc0 | (c >> 6));
      o[k++] = (char)(0x80 | (c & 0x3f));
    } else if (c < 0x10000) {
      o[k++] = (char)(0xe0 | (c >> 12));
      o[k++] = (char)(0x80 | ((c >> 6) & 0x3f));
      o[k++] = (char)(0x80 | (c & 0x3f));
    } else {
      o[k++] = (char)(0xf0 | (c >> 18));
      o[k++] = (char)(0x80 | ((c >> 12) & 0x3f));
      o[k++] = (char)(0x80 | ((c >> 6) & 0x3f));
      o[k++] = (char)(0x80 | (c & 0x3f));
    }
  }
  o[k] = 0;
  if (outlen) *outlen = k;
  return o;
}

/* hostStr's retry contract: write the UTF-16 of `s` (n bytes of UTF-8) at
 * ptr when it fits in cap code units; answer its length either way */
static int32_t put_utf8(const char *s, size_t n, uint32_t ptr, uint32_t cap) {
  size_t len = wn_utf8_to_16((const uint8_t *)s, n, NULL);
  if (len > cap) return (int32_t)len;
  uint16_t *tmp = malloc(len * 2 + 2);
  if (!tmp) abort();
  wn_utf8_to_16((const uint8_t *)s, n, tmp);
  memcpy(w_hostmem + ptr, tmp, len * 2);
  free(tmp);
  return (int32_t)len;
}
static int32_t put_str(const char *s, uint32_t ptr, uint32_t cap) { return put_utf8(s, strlen(s), ptr, cap); }
int32_t wn_put_str(const char *s, uint32_t ptr, uint32_t cap) { return put_str(s, ptr, cap); }

/* ── write / clocks / randomness / exit / sleep ───────────────────────── */
void host_write(int32_t fd, int32_t ptr, int32_t len) {
  const uint8_t *p = w_hostmem + (uint32_t)ptr;
  size_t left = (uint32_t)len;
  while (left) {
    ssize_t w = write(fd, p, left);
    if (w < 0) {
      if (errno == EINTR) continue;
      if (errno == EAGAIN) {
        /* a non-blocking descriptor we inherited: wait until writable */
        fd_set s;
        FD_ZERO(&s);
        FD_SET(fd, &s);
        select(fd + 1, NULL, &s, NULL, NULL);
        continue;
      }
      return; /* EPIPE and friends: Node drops the write too */
    }
    p += w;
    left -= (size_t)w;
  }
}

double host_now(void) {
  struct timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return (double)(t.tv_sec - t_start.tv_sec) * 1e3 + (double)(t.tv_nsec - t_start.tv_nsec) / 1e6;
}

int64_t host_seed(void) {
  uint64_t s;
  if (getrandom(&s, sizeof s, 0) != (ssize_t)sizeof s) s = (uint64_t)time(NULL) ^ ((uint64_t)getpid() << 32);
  return (int64_t)s;
}

double host_wallClock(void) {
  struct timespec t;
  clock_gettime(CLOCK_REALTIME, &t);
  return (double)t.tv_sec * 1e3 + (double)t.tv_nsec / 1e6;
}

void host_random(int32_t ptr, int32_t len) {
  size_t got = 0, n = (uint32_t)len;
  while (got < n) {
    ssize_t r = getrandom(w_hostmem + (uint32_t)ptr + got, n - got, 0);
    if (r > 0) got += (size_t)r;
    else if (errno != EINTR) abort();
  }
}

void host_exit(int32_t code) { exit(code); }

/* abi.ts sleep: block for ms (a real nanosleep, resumed across EINTR —
 * never a spin on the clock); +Infinity blocks forever, as Node does */
void host_sleep(double ms) {
  if (!(ms > 0)) return;
  if (!isfinite(ms)) {
    for (;;) pause();
  }
  struct timespec t = {(time_t)(ms / 1000), (long)(fmod(ms, 1000) * 1e6)};
  while (nanosleep(&t, &t) != 0 && errno == EINTR) {
  }
}

/* ── process facts: hostStr / hostNum ─────────────────────────────────── */
static int env_count(void) {
  int n = 0;
  while (environ[n]) n++;
  return n;
}

static void json_str(WnStr *b, const char *s) {
  /* JSON.stringify of a UTF-8 string (ASCII escapes; other text as is) */
  wn_str_chr(b, '"');
  for (const unsigned char *p = (const unsigned char *)s; *p; p++) {
    unsigned c = *p;
    if (c == '"') wn_str_cat(b, "\\\"");
    else if (c == '\\') wn_str_cat(b, "\\\\");
    else if (c == '\b') wn_str_cat(b, "\\b");
    else if (c == '\f') wn_str_cat(b, "\\f");
    else if (c == '\n') wn_str_cat(b, "\\n");
    else if (c == '\r') wn_str_cat(b, "\\r");
    else if (c == '\t') wn_str_cat(b, "\\t");
    else if (c < 0x20) {
      char e[8];
      snprintf(e, sizeof e, "\\u%04x", c);
      wn_str_cat(b, e);
    } else
      wn_str_chr(b, (char)c);
  }
  wn_str_chr(b, '"');
}

/* os.networkInterfaces() as JSON, Node's shape and order (libuv's
 * uv_interface_addresses: getifaddrs order, up-and-running interfaces'
 * IPv4/IPv6 addresses, the MAC from the interface's AF_PACKET entry) */
static char *net_ifaces_json(void) {
  struct ifaddrs *ifs = NULL;
  WnStr b = {0};
  wn_str_chr(&b, '{');
  if (getifaddrs(&ifs) != 0) {
    wn_str_chr(&b, '}');
    return b.p;
  }
  /* names in first-appearance order */
  const char *names[256];
  int nn = 0;
  for (struct ifaddrs *a = ifs; a; a = a->ifa_next) {
    if (!a->ifa_addr || !(a->ifa_flags & IFF_UP) || !(a->ifa_flags & IFF_RUNNING)) continue;
    int fam = a->ifa_addr->sa_family;
    if (fam != AF_INET && fam != AF_INET6) continue;
    int seen = 0;
    for (int k = 0; k < nn; k++)
      if (strcmp(names[k], a->ifa_name) == 0) seen = 1;
    if (!seen && nn < 256) names[nn++] = a->ifa_name;
  }
  for (int k = 0; k < nn; k++) {
    if (k) wn_str_chr(&b, ',');
    json_str(&b, names[k]);
    wn_str_cat(&b, ":[");
    char mac[18] = "00:00:00:00:00:00";
    for (struct ifaddrs *a = ifs; a; a = a->ifa_next) {
      if (a->ifa_addr && a->ifa_addr->sa_family == AF_PACKET && strcmp(a->ifa_name, names[k]) == 0) {
        struct sockaddr_ll *s = (struct sockaddr_ll *)(void *)a->ifa_addr;
        snprintf(mac, sizeof mac, "%02x:%02x:%02x:%02x:%02x:%02x", s->sll_addr[0], s->sll_addr[1], s->sll_addr[2], s->sll_addr[3], s->sll_addr[4], s->sll_addr[5]);
      }
    }
    int first = 1;
    for (struct ifaddrs *a = ifs; a; a = a->ifa_next) {
      if (!a->ifa_addr || !(a->ifa_flags & IFF_UP) || !(a->ifa_flags & IFF_RUNNING) || strcmp(a->ifa_name, names[k]) != 0) continue;
      int fam = a->ifa_addr->sa_family;
      if (fam != AF_INET && fam != AF_INET6) continue;
      char addr[INET6_ADDRSTRLEN] = "", mask[INET6_ADDRSTRLEN] = "";
      int bits = 0;
      unsigned scope = 0;
      if (fam == AF_INET) {
        struct sockaddr_in *s = (struct sockaddr_in *)(void *)a->ifa_addr, *m = (struct sockaddr_in *)(void *)a->ifa_netmask;
        inet_ntop(AF_INET, &s->sin_addr, addr, sizeof addr);
        if (m) {
          inet_ntop(AF_INET, &m->sin_addr, mask, sizeof mask);
          bits = __builtin_popcount(m->sin_addr.s_addr);
        }
      } else {
        struct sockaddr_in6 *s = (struct sockaddr_in6 *)(void *)a->ifa_addr, *m = (struct sockaddr_in6 *)(void *)a->ifa_netmask;
        inet_ntop(AF_INET6, &s->sin6_addr, addr, sizeof addr);
        scope = s->sin6_scope_id;
        if (m) {
          inet_ntop(AF_INET6, &m->sin6_addr, mask, sizeof mask);
          for (int q = 0; q < 16; q++) bits += __builtin_popcount(m->sin6_addr.s6_addr[q]);
        }
      }
      if (!first) wn_str_chr(&b, ',');
      first = 0;
      char tail[64];
      wn_str_cat(&b, "{\"address\":");
      json_str(&b, addr);
      wn_str_cat(&b, ",\"netmask\":");
      json_str(&b, mask);
      wn_str_cat(&b, fam == AF_INET ? ",\"family\":\"IPv4\",\"mac\":" : ",\"family\":\"IPv6\",\"mac\":");
      json_str(&b, mac);
      wn_str_cat(&b, (a->ifa_flags & IFF_LOOPBACK) ? ",\"internal\":true,\"cidr\":" : ",\"internal\":false,\"cidr\":");
      snprintf(tail, sizeof tail, "/%d", bits);
      char cidr[INET6_ADDRSTRLEN + 8];
      snprintf(cidr, sizeof cidr, "%s%s", addr, tail);
      json_str(&b, cidr);
      if (fam == AF_INET6) {
        snprintf(tail, sizeof tail, ",\"scopeid\":%u", scope);
        wn_str_cat(&b, tail);
      }
      wn_str_chr(&b, '}');
    }
    wn_str_chr(&b, ']');
  }
  wn_str_chr(&b, '}');
  freeifaddrs(ifs);
  return b.p;
}

static char *exec_path(void) {
  static char p[PATH_MAX];
  if (!p[0]) {
    ssize_t n = readlink("/proc/self/exe", p, sizeof p - 1);
    if (n < 0) n = 0;
    p[n] = 0;
  }
  return p;
}

int32_t host_hostStr(int32_t kind, int32_t index, int32_t ptr, int32_t cap) {
  uint32_t P = (uint32_t)ptr, CAP = (uint32_t)cap;
  switch (kind) {
    case 0: /* argv = ["scriptc", <the invocation>, ...args] (SEMANTICS.md S070) */
      if (index < 0 || index >= g_argc + 1) return -1;
      return put_str(index == 0 ? "scriptc" : g_argv[index - 1], P, CAP);
    case 1:
    case 2: {
      if (index < 0 || index >= env_count()) return -1;
      const char *e = environ[index];
      const char *eq = strchr(e, '=');
      if (kind == 2) return put_str(eq ? eq + 1 : "", P, CAP);
      return put_utf8(e, eq ? (size_t)(eq - e) : strlen(e), P, CAP);
    }
    case 3: {
      char b[PATH_MAX];
      return put_str(getcwd(b, sizeof b) ? b : "", P, CAP);
    }
    case 4: /* process.platform: the OS this host runs on (S118) */
#if defined(__linux__)
      return put_str("linux", P, CAP);
#elif defined(__APPLE__)
      return put_str("darwin", P, CAP);
#elif defined(_WIN32)
      return put_str("win32", P, CAP);
#else
#error "the native runner's host knows linux, darwin and win32"
#endif
    case 5:
#if defined(__x86_64__)
      return put_str("x64", P, CAP);
#elif defined(__aarch64__)
      return put_str("arm64", P, CAP);
#else
      return put_str("unknown", P, CAP);
#endif
    case 6: /* SEMANTICS.md S072: the compatibility target, not a live version */
      return put_str("24.0.0", P, CAP);
    case 7:
      return put_str("3.5.5", P, CAP);
    case 8: { /* os.tmpdir(): TMPDIR, TMP, TEMP, /tmp; one trailing slash dropped */
      const char *t = getenv("TMPDIR");
      if (!t || !*t) t = getenv("TMP");
      if (!t || !*t) t = getenv("TEMP");
      if (!t || !*t) t = "/tmp";
      char b[PATH_MAX];
      snprintf(b, sizeof b, "%s", t);
      size_t n = strlen(b);
      if (n > 1 && b[n - 1] == '/') b[n - 1] = 0;
      return put_str(b, P, CAP);
    }
    case 9: { /* os.homedir(): HOME, else the password database */
      const char *h = getenv("HOME");
      if (!h || !*h) {
        struct passwd *pw = getpwuid(getuid());
        h = pw ? pw->pw_dir : "";
      }
      return put_str(h, P, CAP);
    }
    case 10:
    case 11: {
      struct utsname u;
      if (uname(&u) != 0) return put_str("", P, CAP);
      return put_str(kind == 10 ? u.sysname : u.release, P, CAP);
    }
    case 12: /* SEMANTICS.md S071: the binary's own resolved path */
      return put_str(exec_path(), P, CAP);
    case 13:
    case 14:
    case 15: {
      struct passwd *pw = getpwuid(getuid());
      if (!pw) return put_str("", P, CAP);
      return put_str(kind == 13 ? pw->pw_name : kind == 14 ? pw->pw_dir : (pw->pw_shell ? pw->pw_shell : ""), P, CAP);
    }
    case 16: {
      static char *snap; /* one snapshot per run, as the harness host */
      if (!snap) snap = net_ifaces_json();
      return put_str(snap, P, CAP);
    }
    case 17:
      return put_str(strerror(index), P, CAP);
    default:
      fprintf(stderr, "native runner: hostStr kind %d is not part of the host contract\n", kind);
      exit(70);
  }
}

static double read_meminfo(const char *key) {
  FILE *f = fopen("/proc/meminfo", "r");
  if (!f) return 0;
  char line[256];
  double v = 0;
  size_t kl = strlen(key);
  while (fgets(line, sizeof line, f)) {
    if (strncmp(line, key, kl) == 0 && line[kl] == ':') {
      v = strtod(line + kl + 1, NULL) * 1024;
      break;
    }
  }
  fclose(f);
  return v;
}

/* cgroup v2 memory limit (bytes), or UINT64_MAX when unconstrained */
static double cgroup_limit(void) {
  FILE *f = fopen("/proc/self/cgroup", "r");
  char line[PATH_MAX], path[PATH_MAX + 64];
  double lim = 18446744073709551615.0;
  if (!f) return lim;
  while (fgets(line, sizeof line, f)) {
    if (strncmp(line, "0::", 3) != 0) continue;
    line[strcspn(line, "\n")] = 0;
    snprintf(path, sizeof path, "/sys/fs/cgroup%s/memory.max", line + 3);
    FILE *g = fopen(path, "r");
    if (g) {
      char v[64] = "";
      if (fgets(v, sizeof v, g) && strncmp(v, "max", 3) != 0) lim = strtod(v, NULL);
      fclose(g);
    }
  }
  fclose(f);
  return lim;
}

static double tv_us(struct timeval t) { return (double)t.tv_sec * 1e6 + (double)t.tv_usec; }

double host_hostNum(int32_t kind, int32_t arg) {
  struct rusage ru;
  switch (kind) {
    case 0:
      return g_argc + 1;
    case 1:
      return env_count();
    case 2:
      return getpid();
    case 3:
      return getuid();
    case 4:
      return getgid();
    case 5:
      return isatty(arg) ? 1 : 0;
    case 6: {
      struct winsize w;
      if (isatty(arg) && ioctl(arg, TIOCGWINSZ, &w) == 0 && w.ws_col > 0) return w.ws_col;
      return -1;
    }
    case 7:
      return host_now() / 1000;
    case 8:
    case 9:
      getrusage(RUSAGE_SELF, &ru);
      return tv_us(kind == 8 ? ru.ru_utime : ru.ru_stime);
    case 10:
    case 11:
      getrusage(RUSAGE_THREAD, &ru);
      return tv_us(kind == 10 ? ru.ru_utime : ru.ru_stime);
    case 12: {
      double avail = read_meminfo("MemAvailable");
      double lim = cgroup_limit();
      return lim < avail ? lim : avail;
    }
    case 13:
      return cgroup_limit();
    case 14: {
      getrusage(RUSAGE_SELF, &ru);
      const double f[16] = {tv_us(ru.ru_utime), tv_us(ru.ru_stime), (double)ru.ru_maxrss, (double)ru.ru_ixrss, (double)ru.ru_idrss, (double)ru.ru_isrss,
                            (double)ru.ru_minflt, (double)ru.ru_majflt, (double)ru.ru_nswap, (double)ru.ru_inblock, (double)ru.ru_oublock, (double)ru.ru_msgsnd,
                            (double)ru.ru_msgrcv, (double)ru.ru_nsignals, (double)ru.ru_nvcsw, (double)ru.ru_nivcsw};
      return arg >= 0 && arg < 16 ? f[arg] : 0;
    }
    case 15: {
      struct sysinfo si;
      if (sysinfo(&si) != 0) return 0;
      return (double)si.totalram * si.mem_unit;
    }
    /* SEMANTICS.md S118: the module keeps names, the host answers its OS's
     * numbers (wn_os_names.h, generated with the module's os-names.ts) */
    case 16:
      return arg >= 0 && arg < WN_NSIGNALS ? wn_signal_numbers[arg] : 0;
    case 17:
      return arg >= 0 && arg < WN_NERRNOS ? wn_errno_numbers[arg] : 0;
    case 18: /* the host's OS: 0 linux, 1 darwin, 2 win32, 3 other */
#if defined(__linux__)
      return 0;
#elif defined(__APPLE__)
      return 1;
#elif defined(_WIN32)
      return 2;
#else
      return 3;
#endif
    default:
      fprintf(stderr, "native runner: hostNum kind %d is not part of the host contract\n", kind);
      exit(70);
  }
}

/* ── kill / chdir / umask ─────────────────────────────────────────────── */
int32_t host_kill(int32_t pid, int32_t sig) {
  if (kill(pid, sig) == 0) return 0;
  if (errno == ESRCH) return -1;
  if (errno == EPERM) return -2;
  if (errno == EINVAL) return -3;
  return -(256 + errno);
}

int32_t host_chdir(int32_t ptr, int32_t len) {
  char *p = wn_utf16_to_8((uint32_t)ptr, (uint32_t)len, NULL);
  int rc = chdir(p);
  int e = errno;
  free(p);
  if (rc == 0) return 0;
  switch (e) {
    case ENOENT: return -1;
    case ENOTDIR: return -2;
    case EACCES: return -3;
    case ENAMETOOLONG: return -4;
    case ELOOP: return -5;
    case EIO: return -6;
    case ENOMEM: return -7;
    case EPERM: return -8;
    default: return -(256 + e);
  }
}

int32_t host_umask(int32_t isRead, int32_t mask) {
  mode_t old;
  if (isRead) {
    old = umask(0);
    umask(old);
  } else
    old = umask((mode_t)(uint32_t)mask);
  return (int32_t)old;
}
