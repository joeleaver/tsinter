/* The path walks behind fsCall (wn_fs.c, wn_fs.h): Node's rimraf for
 * fs.rm, mkdir -p, and fs.realpathSync's own component walk. Moved out of
 * wn_host.c unchanged. */
#define _GNU_SOURCE
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <ftw.h>
#include <limits.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <unistd.h>

#include "wn_host.h"
#include "wn_fs.h"

int wn_rm_cb(const char *p, const struct stat *sb, int fl, struct FTW *f) {
  (void)sb;
  (void)f;
  return fl == FTW_DP ? rmdir(p) : unlink(p);
}

/* fs.promises.rm's rimraf (Node v24.18.1 lib/internal/fs/rimraf.js,
 * rimrafPromises with no retries): lstat, then unlink or rmdir; a
 * directory rmdir refuses as not empty walks its children (libuv's
 * scandir order: strcmp-sorted), EVERY child attempted, the first failure
 * in that order reported, the directory's own rmdir skipped after one.
 * ENOENT anywhere is success. A failure records its syscall (0 lstat,
 * 1 unlink, 2 rmdir, 3 scandir) and path. */
static int rimraf_cmp(const void *a, const void *b) { return strcmp(*(char *const *)a, *(char *const *)b); }
void wn_rimraf_fail(WnRimrafErr *e, int err, int tag, const char *p) {
  e->count++;
  if (e->err) return;
  e->err = err;
  e->tag = tag;
  e->path = strdup(p);
  if (!e->path) abort();
}
static void rimraf_dir(const char *p, int origErr, int origTag, WnRimrafErr *e) {
  if (rmdir(p) == 0 || errno == ENOENT) return;
  int er = errno;
  if (er == ENOTDIR) {
    /* _rmdir's callback(originalErr): with none (a symlink to a directory
     * spelled with a trailing slash), the removal succeeds, deleting
     * nothing */
    if (origErr) wn_rimraf_fail(e, origErr, origTag, p);
    return;
  }
  if (er != ENOTEMPTY && er != EEXIST && er != EPERM) {
    wn_rimraf_fail(e, er, 2, p);
    return;
  }
  DIR *d = opendir(p);
  if (!d) {
    if (errno != ENOENT) wn_rimraf_fail(e, errno, 3, p);
    return;
  }
  char **names = NULL;
  size_t n = 0, cap = 0;
  struct dirent *de;
  while ((de = readdir(d)) != NULL) {
    if (strcmp(de->d_name, ".") == 0 || strcmp(de->d_name, "..") == 0) continue;
    if (n == cap) {
      cap = cap ? cap * 2 : 16;
      names = realloc(names, cap * sizeof *names);
      if (!names) abort();
    }
    names[n] = strdup(de->d_name);
    if (!names[n]) abort();
    n++;
  }
  closedir(d);
  qsort(names, n, sizeof *names, rimraf_cmp);
  int before = e->count;
  for (size_t i = 0; i < n; i++) {
    size_t lp = strlen(p), ln = strlen(names[i]);
    char *c = malloc(lp + ln + 2);
    if (!c) abort();
    memcpy(c, p, lp);
    c[lp] = '/';
    memcpy(c + lp + 1, names[i], ln + 1);
    wn_rimraf_path(c, e);
    free(c);
    free(names[i]);
  }
  free(names);
  if (e->count != before) return;
  if (rmdir(p) != 0 && errno != ENOENT) wn_rimraf_fail(e, errno, 2, p);
}
void wn_rimraf_path(const char *p, WnRimrafErr *e) {
  struct stat st;
  if (lstat(p, &st) != 0) {
    if (errno != ENOENT) wn_rimraf_fail(e, errno, 0, p);
    return;
  }
  if (S_ISDIR(st.st_mode)) {
    rimraf_dir(p, 0, 0, e);
    return;
  }
  if (unlink(p) == 0 || errno == ENOENT) return;
  int er = errno;
  if (er == EPERM || er == EISDIR) rimraf_dir(p, er, 1, e);
  else wn_rimraf_fail(e, er, 1, p);
}

int wn_mkdir_p(char *path, mode_t mode) {
  struct stat st;
  if (stat(path, &st) == 0) return S_ISDIR(st.st_mode) ? 0 : (errno = EEXIST, -1);
  for (char *q = path + 1; *q; q++) {
    if (*q != '/') continue;
    *q = 0;
    if (mkdir(path, mode) != 0 && errno != EEXIST) {
      *q = '/';
      return -1;
    }
    if (stat(path, &st) == 0 && !S_ISDIR(st.st_mode)) {
      *q = '/';
      errno = ENOTDIR;
      return -1;
    }
    *q = '/';
  }
  if (mkdir(path, mode) != 0 && errno != EEXIST) return -1;
  return 0;
}

/* path.resolve against the cwd, normalized (no "." / ".." / "//") */
static char *resolve_path(const char *p) {
  WnStr b = {0};
  if (p[0] != '/') {
    char cwd[PATH_MAX];
    if (getcwd(cwd, sizeof cwd)) wn_str_cat(&b, cwd);
    wn_str_chr(&b, '/');
  }
  wn_str_cat(&b, p);
  /* normalize in place */
  char *s = b.p, *out = malloc(b.n + 2);
  if (!out) abort();
  size_t o = 0;
  out[o++] = '/';
  for (char *q = s; *q;) {
    while (*q == '/') q++;
    char *e = q;
    while (*e && *e != '/') e++;
    size_t n = (size_t)(e - q);
    if (n == 0) break;
    if (n == 1 && q[0] == '.') {
    } else if (n == 2 && q[0] == '.' && q[1] == '.') {
      if (o > 1) {
        o--;
        while (o > 1 && out[o - 1] != '/') o--;
        if (o > 1) o--;
        if (o == 0) o = 1;
      }
    } else {
      if (o > 1) out[o++] = '/';
      memcpy(out + o, q, n);
      o += n;
    }
    q = e;
  }
  out[o] = 0;
  free(b.p);
  return out;
}

/* fs.realpathSync: Node's own JS walk (lstat each component, follow links);
 * a failure reports the component path that failed */
int wn_realpath_walk(const char *input, char **result, char **errpath) {
  char *p = resolve_path(input);
  int links = 0;
  size_t pos;
  WnStr cur = {0};
restart:
  free(cur.p);
  cur = (WnStr){0};
  wn_str_chr(&cur, '/');
  pos = 1;
  while (pos < strlen(p)) {
    char *slash = strchr(p + pos, '/');
    size_t end = slash ? (size_t)(slash - p) : strlen(p);
    char *prev = strdup(cur.p);
    WnStr base = {0};
    wn_str_cat(&base, cur.p);
    wn_str_put(&base, p + pos, end - pos);
    wn_str_put(&cur, p + pos, end - pos);
    if (slash) wn_str_chr(&cur, '/');
    pos = slash ? end + 1 : end;
    struct stat st;
    if (lstat(base.p, &st) != 0) {
      int e = errno;
      *errpath = strdup(base.p);
      free(base.p);
      free(prev);
      free(cur.p);
      free(p);
      return e;
    }
    if (S_ISLNK(st.st_mode)) {
      if (++links > 40) {
        *errpath = strdup(base.p);
        free(base.p);
        free(prev);
        free(cur.p);
        free(p);
        return ELOOP;
      }
      char target[PATH_MAX];
      ssize_t n = readlink(base.p, target, sizeof target - 1);
      if (n < 0) {
        int e = errno;
        *errpath = strdup(base.p);
        free(base.p);
        free(prev);
        free(cur.p);
        free(p);
        return e;
      }
      target[n] = 0;
      WnStr nb = {0};
      if (target[0] != '/') {
        wn_str_cat(&nb, prev);
        wn_str_chr(&nb, '/');
      }
      wn_str_cat(&nb, target);
      wn_str_chr(&nb, '/');
      wn_str_cat(&nb, p + pos);
      free(p);
      p = resolve_path(nb.p);
      free(nb.p);
      free(base.p);
      free(prev);
      goto restart;
    }
    free(base.p);
    free(prev);
  }
  free(cur.p);
  *result = p;
  return 0;
}
