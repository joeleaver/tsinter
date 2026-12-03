/* WN_FD_AUDIT, the wasm-native lane's leak measurement (native-runner
 * phase N1; the suite's "the host keeps nothing the program released"
 * rows read it): with the variable set, the runner writes one line on
 * stderr at the program's normal end —
 *
 *   wn-audit: fds <n> live <n> queued <0|1>
 *
 * — the descriptors the host still holds that it opened itself, the
 * registrations that could still hold a wait open, and whether an event is
 * still queued; then one `wn-audit: fd <n> -> <target>` line for each
 * descriptor it counted, so a failing row names what was kept.
 *
 * WHAT COUNTS. Everything in /proc/self/fd except stdio (0-2), the host's
 * own descriptors (wn_ev_own_fd: the poller, the internal ones, the net
 * unit's EMFILE reserve) and the descriptors the process already had when
 * it started. The last is a baseline taken first thing in main, before
 * the host opens anything: a parent may hand the program descriptors it
 * did not mark close-on-exec (GitHub's Actions runner does — GH #325, two
 * of them through Node's uv_disable_stdio_inheritance, which stops at the
 * first gap above fd 15), and those are the environment's, not a leak of
 * ours. A baseline entry is the descriptor's number AND the file it names
 * (st_dev, st_ino): a descriptor the program closed whose number the host
 * then reused for something else of its own still counts. (What it cannot
 * tell apart is the host reopening the very same file on that very number,
 * an inherited /dev/null on 3 closed and the host's own /dev/null leaked
 * on 3; pipes and sockets are new inodes, so they never collide.)
 *
 * The variable is read once, at the start: the program's own environment
 * changes do not turn the audit on or off. The per-descriptor lines stop
 * at 1 KiB; the count is always whole. */
#define _GNU_SOURCE
#include <dirent.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/stat.h>
#include <unistd.h>

#include "wn_host.h"

typedef struct {
  int fd;
  dev_t dev;
  ino_t ino;
} Held;

static int auditing;
static Held *base;
static int n_base;

/* call f(fd, ctx) for each open descriptor above stdio, the listing's own
 * descriptor left out */
static void each_fd(void (*f)(int fd, void *ctx), void *ctx) {
  DIR *d = opendir("/proc/self/fd");
  if (!d) wn_host_fail("WN_FD_AUDIT: cannot list /proc/self/fd");
  int dfd = dirfd(d);
  struct dirent *e;
  while ((e = readdir(d)) != NULL) {
    if (e->d_name[0] == '.') continue;
    int fd = atoi(e->d_name);
    if (fd <= 2 || fd == dfd) continue;
    f(fd, ctx);
  }
  closedir(d);
}

static void remember(int fd, void *ctx) {
  (void)ctx;
  struct stat st;
  if (fstat(fd, &st) != 0) return;
  Held *grown = realloc(base, sizeof *base * (size_t)(n_base + 1));
  if (!grown) abort();
  base = grown;
  base[n_base++] = (Held){fd, st.st_dev, st.st_ino};
}

void wn_audit_begin(void) {
  if (getenv("WN_FD_AUDIT") == NULL) return;
  auditing = 1;
  each_fd(remember, NULL);
}

static int inherited(int fd) {
  struct stat st;
  if (fstat(fd, &st) != 0) return 0;
  for (int i = 0; i < n_base; i++)
    if (base[i].fd == fd && base[i].dev == st.st_dev && base[i].ino == st.st_ino) return 1;
  return 0;
}

typedef struct {
  int extra;
  char names[1024];
  size_t at;
} Tally;

static void count(int fd, void *ctx) {
  Tally *t = ctx;
  if (wn_ev_own_fd(fd) || inherited(fd)) return;
  t->extra++;
  char link[64], target[256];
  snprintf(link, sizeof link, "/proc/self/fd/%d", fd);
  ssize_t n = readlink(link, target, sizeof target - 1);
  target[n < 0 ? 0 : n] = '\0';
  int w = snprintf(t->names + t->at, sizeof t->names - t->at, "wn-audit: fd %d -> %s\n", fd, n < 0 ? "?" : target);
  if (w > 0) t->at = t->at + (size_t)w < sizeof t->names ? t->at + (size_t)w : sizeof t->names - 1;
}

void wn_audit_report(void) {
  if (!auditing) return;
  Tally t = {0};
  each_fd(count, &t);
  int live, queued;
  wn_ev_audit_counts(&live, &queued);
  char line[160];
  int n = snprintf(line, sizeof line, "wn-audit: fds %d live %d queued %d\n", t.extra, live, queued);
  (void)!write(2, line, (size_t)n);
  (void)!write(2, t.names, t.at);
}
