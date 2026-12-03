/* The native runner's fs.watch (native-runner phase N1): abi.ts's
 * `watchCall` over inotify — libuv's inotify backend, transcribed
 * (uv_fs_event_start / uv_fs_event_stop: its watch mask and its mapping
 * of inotify's events to UV_CHANGE / UV_RENAME). One inotify descriptor
 * serves every watch; it is the host's own (wn_io_internal), opened at the
 * first watch and kept to the end. Its events go through wn_ev.c's queue
 * (source WN_SRC_WATCH, handle = the watch's 1-based slot). */
#define _GNU_SOURCE
#include <errno.h>
#include <stdlib.h>
#include <string.h>
#include <sys/epoll.h>
#include <sys/inotify.h>
#include <unistd.h>

#include "wn_host.h"

static int ino_fd = -1;
static WnIo ino_io;
typedef struct {
  int wd;
  int live;
  char *path; /* as the program gave it (libuv's w->path) */
} Watch;
static Watch *watches;
static int n_watches;

static const char *base_r(const char *p) {
  const char *s = strrchr(p, '/');
  return s ? s + 1 : p;
}
static void ino_ready(WnIo *io, uint32_t evs) {
  (void)evs;
  char buf[4096] __attribute__((aligned(__alignof__(struct inotify_event))));
  for (;;) {
    ssize_t size = read(io->fd, buf, sizeof buf);
    if (size < 0) {
      if (errno == EINTR) continue;
      break;
    }
    if (size == 0) break;
    for (char *p = buf; p < buf + size;) {
      const struct inotify_event *e = (const struct inotify_event *)(void *)p;
      p += sizeof *e + e->len;
      int32_t events = 0;
      if (e->mask & (IN_ATTRIB | IN_MODIFY)) events |= 2; /* UV_CHANGE */
      if (e->mask & ~(uint32_t)(IN_ATTRIB | IN_MODIFY)) events |= 1; /* UV_RENAME */
      for (int h = 0; h < n_watches; h++) {
        if (!watches[h].live || watches[h].wd != e->wd) continue;
        const char *name = e->len ? e->name : base_r(watches[h].path);
        size_t nl = strlen(name);
        size_t units = wn_utf8_to_16((const uint8_t *)name, nl, NULL);
        uint16_t *u = malloc(units * 2 + 2);
        if (!u) abort();
        wn_utf8_to_16((const uint8_t *)name, nl, u);
        wn_ev_push(wn_ev_new(WN_SRC_WATCH, (uint32_t)h + 1, 1, events, 0, u, (uint32_t)units * 2));
        free(u);
      }
    }
  }
}
static int is_watch_rec(const WnEv *e, void *ctx) { return e->source == WN_SRC_WATCH && e->handle == (uint32_t)(uintptr_t)ctx; }

int32_t host_watchCall(int32_t op, int32_t ptr, int32_t len, int32_t h) {
  if (op == 1) {
    size_t n;
    char *path = wn_utf16_to_8((uint32_t)ptr, (uint32_t)len, &n);
    if (strlen(path) != n) wn_host_fail("a watch path holding U+0000 reached the host (the module must reject it, as Node does)");
    if (ino_fd < 0) {
      ino_fd = inotify_init1(IN_NONBLOCK | IN_CLOEXEC);
      if (ino_fd < 0) {
        int e = errno;
        free(path);
        return wn_fs_err(e);
      }
      wn_io_init(&ino_io, ino_fd, ino_ready, NULL);
      wn_io_internal(&ino_io);
      wn_io_want(&ino_io, EPOLLIN);
    }
    uint32_t mask = IN_ATTRIB | IN_CREATE | IN_MODIFY | IN_DELETE | IN_DELETE_SELF | IN_MOVE_SELF | IN_MOVED_FROM | IN_MOVED_TO;
    int wd = inotify_add_watch(ino_fd, path, mask);
    if (wd < 0) {
      int e = errno;
      free(path);
      return wn_fs_err(e);
    }
    watches = realloc(watches, sizeof *watches * (size_t)(n_watches + 1));
    if (!watches) abort();
    watches[n_watches].wd = wd;
    watches[n_watches].live = 1;
    watches[n_watches].path = path;
    n_watches++;
    wn_ev_hold(1);
    return n_watches;
  }
  if (op == 2) {
    if (h < 1 || h > n_watches || !watches[h - 1].live) wn_host_fail("watchCall: STOP of a handle that is not a watch");
    Watch *w = &watches[h - 1];
    w->live = 0;
    int others = 0;
    for (int i = 0; i < n_watches; i++)
      if (watches[i].live && watches[i].wd == w->wd) others = 1;
    if (!others) inotify_rm_watch(ino_fd, w->wd);
    free(w->path);
    w->path = NULL;
    wn_ev_purge(is_watch_rec, (void *)(uintptr_t)h);
    wn_ev_hold(-1);
    return 0;
  }
  wn_host_fail("watchCall: an op outside the contract");
}
