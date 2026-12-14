/* fsCall: the native runner's file-system import (abi.ts `tsinter.fsCall`),
 * one op per Node fs surface the module lowers; the path walks it shares
 * (rimraf, mkdir -p, realpath) are wn_fspath.c's. Moved out of wn_host.c
 * unchanged. */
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

/* ── fsCall ───────────────────────────────────────────────────────────── */
/* the module's own errno enumeration (fs.ts), else the 256-based carrier */
int32_t wn_fs_err(int e) {
  static const int order[] = {ENOENT, EEXIST, EACCES, ENOTDIR, EISDIR, ENOTEMPTY, EPERM, EBADF, EMFILE, ENOSPC, EINVAL, EROFS, ELOOP, ENAMETOOLONG, EXDEV};
  for (int i = 0; i < 15; i++)
    if (order[i] == e) return -(i + 1);
  return -(256 + e);
}

/* reads a whole descriptor from its current position */
static int read_all(int fd, uint8_t **out, size_t *n) {
  size_t cap = 65536, len = 0;
  uint8_t *b = malloc(cap);
  if (!b) abort();
  for (;;) {
    if (len == cap) {
      cap *= 2;
      b = realloc(b, cap);
      if (!b) abort();
    }
    ssize_t r = read(fd, b + len, cap - len);
    if (r == 0) break;
    if (r < 0) {
      if (errno == EINTR) continue;
      int e = errno;
      free(b);
      return e;
    }
    len += (size_t)r;
  }
  *out = b;
  *n = len;
  return 0;
}

/* text or bytes into slot B, read-shaped (the retry contract) */
static int32_t put_content(const uint8_t *b, size_t n, int bytes, uint32_t bPtr, uint32_t bLen) {
  if (bytes) {
    if (n <= bLen) memcpy(w_hostmem + bPtr, b, n);
    return (int32_t)n;
  }
  size_t len = wn_utf8_to_16(b, n, NULL);
  if (len <= bLen) {
    uint16_t *tmp = malloc(len * 2 + 2);
    if (!tmp) abort();
    wn_utf8_to_16(b, n, tmp);
    memcpy(w_hostmem + bPtr, tmp, len * 2);
    free(tmp);
  }
  return (int32_t)len;
}

static int str_cmp(const void *a, const void *b) { return strcmp(*(char *const *)a, *(char *const *)b); }

/* JSON of a UTF-8 file name, as JSON.stringify writes the string Node
 * decoded from it */
static void json_name(WnStr *b, const char *name) {
  size_t n = strlen(name);
  size_t len = wn_utf8_to_16((const uint8_t *)name, n, NULL);
  uint16_t *u = malloc(len * 2 + 2);
  if (!u) abort();
  wn_utf8_to_16((const uint8_t *)name, n, u);
  wn_str_chr(b, '"');
  for (size_t i = 0; i < len; i++) {
    uint32_t c = u[i];
    char e[16];
    if (c == '"') wn_str_cat(b, "\\\"");
    else if (c == '\\') wn_str_cat(b, "\\\\");
    else if (c == '\b') wn_str_cat(b, "\\b");
    else if (c == '\f') wn_str_cat(b, "\\f");
    else if (c == '\n') wn_str_cat(b, "\\n");
    else if (c == '\r') wn_str_cat(b, "\\r");
    else if (c == '\t') wn_str_cat(b, "\\t");
    else if (c < 0x20) {
      snprintf(e, sizeof e, "\\u%04x", c);
      wn_str_cat(b, e);
    } else if (c >= 0xd800 && c <= 0xdfff) {
      /* a pair re-encodes as UTF-8; a lone surrogate is \u-escaped */
      if (c <= 0xdbff && i + 1 < len && u[i + 1] >= 0xdc00 && u[i + 1] <= 0xdfff) {
        uint32_t cp = 0x10000 + ((c - 0xd800) << 10) + (u[i + 1] - 0xdc00u);
        char o[4] = {(char)(0xf0 | (cp >> 18)), (char)(0x80 | ((cp >> 12) & 0x3f)), (char)(0x80 | ((cp >> 6) & 0x3f)), (char)(0x80 | (cp & 0x3f))};
        wn_str_put(b, o, 4);
        i++;
      } else {
        snprintf(e, sizeof e, "\\u%04x", c);
        wn_str_cat(b, e);
      }
    } else if (c < 0x80)
      wn_str_chr(b, (char)c);
    else if (c < 0x800) {
      char o[2] = {(char)(0xc0 | (c >> 6)), (char)(0x80 | (c & 0x3f))};
      wn_str_put(b, o, 2);
    } else {
      char o[3] = {(char)(0xe0 | (c >> 12)), (char)(0x80 | ((c >> 6) & 0x3f)), (char)(0x80 | (c & 0x3f))};
      wn_str_put(b, o, 3);
    }
  }
  wn_str_chr(b, '"');
  free(u);
}

/* libuv's dirent type (1 file, 2 dir, 3 link, 4 fifo, 5 socket, 6 char,
 * 7 block, 0 unknown), with lstat for DT_UNKNOWN */
static int dirent_type(const char *dir, struct dirent *d) {
  unsigned t = d->d_type;
  if (t == DT_UNKNOWN) {
    char p[PATH_MAX];
    struct stat st;
    snprintf(p, sizeof p, "%s/%s", dir, d->d_name);
    if (lstat(p, &st) != 0) return 0;
    if (S_ISREG(st.st_mode)) return 1;
    if (S_ISDIR(st.st_mode)) return 2;
    if (S_ISLNK(st.st_mode)) return 3;
    if (S_ISFIFO(st.st_mode)) return 4;
    if (S_ISSOCK(st.st_mode)) return 5;
    if (S_ISCHR(st.st_mode)) return 6;
    if (S_ISBLK(st.st_mode)) return 7;
    return 0;
  }
  switch (t) {
    case DT_REG: return 1;
    case DT_DIR: return 2;
    case DT_LNK: return 3;
    case DT_FIFO: return 4;
    case DT_SOCK: return 5;
    case DT_CHR: return 6;
    case DT_BLK: return 7;
    default: return 0;
  }
}

static int open_flags(int code) {
  switch (code) {
    case 0: return O_RDONLY;
    case 1: return O_RDWR;
    case 2: return O_TRUNC | O_CREAT | O_WRONLY;
    case 3: return O_TRUNC | O_CREAT | O_WRONLY | O_EXCL;
    case 4: return O_TRUNC | O_CREAT | O_RDWR;
    case 5: return O_TRUNC | O_CREAT | O_RDWR | O_EXCL;
    case 6: return O_APPEND | O_CREAT | O_WRONLY;
    case 7: return O_APPEND | O_CREAT | O_WRONLY | O_EXCL;
    case 8: return O_APPEND | O_CREAT | O_RDWR;
    case 9: return O_APPEND | O_CREAT | O_RDWR | O_EXCL;
    /* Node's synchronous spellings (rs/sr, rs+/sr+, as/sa, as+/sa+) */
    case 10: return O_RDONLY | O_SYNC;
    case 11: return O_RDWR | O_SYNC;
    case 12: return O_APPEND | O_CREAT | O_WRONLY | O_SYNC;
    case 13: return O_APPEND | O_CREAT | O_RDWR | O_SYNC;
    default: return -1;
  }
}

static int write_all(int fd, const char *d, size_t n) {
  size_t off = 0;
  while (off < n) {
    ssize_t w = write(fd, d + off, n - off);
    if (w < 0) {
      if (errno == EINTR) continue;
      return errno;
    }
    off += (size_t)w;
  }
  return 0;
}

/* op 5's text read: a read that overshot the module's buffer is held for
 * the retry (the descriptor is already at EOF) */
static int held_fd = -1;
static uint8_t *held_buf;
static size_t held_n;

/* A path is a C string: one holding U+0000 would name a DIFFERENT, shorter
 * path (rmSync("d\0x") removing "d"). The module rejects such a path the
 * way Node does (ERR_INVALID_ARG_VALUE, before any syscall); this is the
 * host's own line behind it — refuse loudly, never act on a cut path. */
static char *path_arg(uint32_t ptr, uint32_t len, const char *what) {
  size_t n;
  char *p = wn_utf16_to_8(ptr, len, &n);
  if (strlen(p) != n) {
    fprintf(stderr, "native runner: %s holding U+0000 reached the host (the module must reject it, as Node does)\n", what);
    exit(70);
  }
  return p;
}

int32_t host_fsCall(int32_t op, int32_t aPtr, int32_t aLen, int32_t bPtr, int32_t bLen, int32_t x, int32_t y) {
  uint32_t B = (uint32_t)bPtr, BL = (uint32_t)bLen;
  char *path = (op == 5 || op == 6 || op == 18 || op == 22 || op == 23 || (op == 24 && x == 2) || (op >= 26 && op <= 30)) ? NULL : path_arg((uint32_t)aPtr, (uint32_t)aLen, "an fs path");
  int32_t rc = 0;
  switch (op) {
    case 1: {
      int fd = open(path, O_RDONLY | O_CLOEXEC);
      if (fd < 0) {
        rc = wn_fs_err(errno);
        break;
      }
      struct stat st;
      if (fstat(fd, &st) == 0 && S_ISDIR(st.st_mode)) {
        close(fd);
        rc = wn_fs_err(EISDIR);
        break;
      }
      uint8_t *b;
      size_t n;
      int e = read_all(fd, &b, &n);
      close(fd);
      if (e) {
        rc = wn_fs_err(e);
        break;
      }
      rc = put_content(b, n, x == 1, B, BL);
      free(b);
      break;
    }
    case 2: {
      DIR *d = opendir(path);
      if (!d) {
        rc = wn_fs_err(errno);
        break;
      }
      char **names = NULL;
      int *types = NULL;
      size_t n = 0, cap = 0;
      struct dirent *de;
      while ((de = readdir(d)) != NULL) {
        if (strcmp(de->d_name, ".") == 0 || strcmp(de->d_name, "..") == 0) continue;
        if (n == cap) {
          cap = cap ? cap * 2 : 32;
          names = realloc(names, cap * sizeof *names);
          types = realloc(types, cap * sizeof *types);
          if (!names || !types) abort();
        }
        /* the type rides in front of the name so the sort keeps them paired */
        size_t ln = strlen(de->d_name);
        names[n] = malloc(ln + 2);
        if (!names[n]) abort();
        names[n][0] = (char)('0' + dirent_type(path, de));
        memcpy(names[n] + 1, de->d_name, ln + 1);
        n++;
      }
      closedir(d);
      /* libuv's scandir order: strcmp of the names */
      for (size_t i = 0; i < n; i++) names[i]++;
      qsort(names, n, sizeof *names, str_cmp);
      WnStr b = {0};
      wn_str_chr(&b, '[');
      for (size_t i = 0; i < n; i++) {
        if (i) wn_str_chr(&b, ',');
        if (x == 1) {
          char t[32];
          snprintf(t, sizeof t, "{\"%%dtype\":%d,\"name\":", names[i][-1] - '0');
          wn_str_cat(&b, t);
          json_name(&b, names[i]);
          wn_str_chr(&b, '}');
        } else
          json_name(&b, names[i]);
        free(names[i] - 1);
      }
      wn_str_chr(&b, ']');
      free(names);
      free(types);
      rc = put_content((const uint8_t *)b.p, b.n, 0, B, BL);
      free(b.p);
      break;
    }
    case 3: {
      /* The module stages the TEMPLATE (prefix + "XXXXXX", fs.ts's
       * buildReadLengthOp), so the path is used as is. */
      size_t n = strlen(path);
      char *t = malloc(n + 1);
      if (!t) abort();
      memcpy(t, path, n + 1);
      if (!mkdtemp(t)) rc = wn_fs_err(errno);
      else rc = wn_put_str(t, B, BL);
      free(t);
      break;
    }
    case 4: {
      char *res = NULL, *errp = NULL;
      int e = wn_realpath_walk(path, &res, &errp);
      if (e == 0) {
        rc = wn_put_str(res, B, BL);
        free(res);
      } else {
        /* the failing path: u16 count at slot B, then the code units */
        size_t ln = strlen(errp);
        size_t len = wn_utf8_to_16((const uint8_t *)errp, ln, NULL);
        if (len + 1 > BL) rc = (int32_t)(len + 1);
        else {
          uint16_t *u = malloc(len * 2 + 2);
          if (!u) abort();
          u[0] = (uint16_t)len;
          wn_utf8_to_16((const uint8_t *)errp, ln, u + 1);
          memcpy(w_hostmem + B, u, (len + 1) * 2);
          free(u);
          rc = wn_fs_err(e);
        }
        free(errp);
      }
      break;
    }
    case 5: {
      if (held_fd == x && held_buf) {
        rc = put_content(held_buf, held_n, 0, B, BL);
        if ((uint32_t)rc <= BL) {
          free(held_buf);
          held_buf = NULL;
          held_fd = -1;
        }
        break;
      }
      uint8_t *b;
      size_t n;
      int e = read_all(x, &b, &n);
      if (e) {
        rc = wn_fs_err(e);
        break;
      }
      rc = put_content(b, n, 0, B, BL);
      if ((uint32_t)rc > BL) {
        held_fd = x;
        held_buf = b;
        held_n = n;
      } else
        free(b);
      break;
    }
    case 6:
    case 23: {
      ssize_t r;
      do r = read(x, w_hostmem + B, BL);
      while (r < 0 && errno == EINTR);
      rc = r < 0 ? wn_fs_err(errno) : (int32_t)r;
      break;
    }
    case 7:
    case 8: {
      struct stat st;
      if ((op == 7 ? stat(path, &st) : lstat(path, &st)) != 0) {
        rc = wn_fs_err(errno);
        break;
      }
      uint8_t *p = w_hostmem + B;
      p[0] = S_ISREG(st.st_mode);
      p[1] = S_ISDIR(st.st_mode);
      p[2] = S_ISLNK(st.st_mode);
      p[3] = 0;
      double sz = (double)st.st_size, mt = (double)st.st_mtim.tv_sec * 1e3 + (double)st.st_mtim.tv_nsec / 1e6;
      memcpy(p + 4, &sz, 8);
      memcpy(p + 12, &mt, 8);
      break;
    }
    case 24: {
      /* the full stat record (abi.ts op 24): x = 0 stat, 1 lstat (path),
       * 2 fstat (fd = y); fourteen little-endian i64s. The birth time is
       * not read (BigIntStats.birthtime* refuse at compile time): 0. */
      struct stat st;
      int r = x == 2 ? fstat((int)y, &st) : x == 1 ? lstat(path, &st) : stat(path, &st);
      if (r != 0) {
        rc = wn_fs_err(errno);
        break;
      }
      int64_t v[14] = {
        (int64_t)st.st_dev, (int64_t)st.st_ino, (int64_t)st.st_mode, (int64_t)st.st_nlink,
        (int64_t)st.st_uid, (int64_t)st.st_gid, (int64_t)st.st_rdev, (int64_t)st.st_size,
        (int64_t)st.st_blksize, (int64_t)st.st_blocks,
        (int64_t)st.st_atim.tv_sec * 1000000000LL + st.st_atim.tv_nsec,
        (int64_t)st.st_mtim.tv_sec * 1000000000LL + st.st_mtim.tv_nsec,
        (int64_t)st.st_ctim.tv_sec * 1000000000LL + st.st_ctim.tv_nsec,
        0,
      };
      memcpy(w_hostmem + B, v, sizeof v);
      break;
    }
    case 9:
    case 10: {
      /* op 9's y bits: 1 = the bytes payload, 2 = exclusive create (flag "wx") */
      int fd = open(path, O_WRONLY | O_CREAT | O_CLOEXEC | (op == 9 ? O_TRUNC : O_APPEND) | (op == 9 && (y & 2) ? O_EXCL : 0), (op == 9 && x) ? (mode_t)(x - 1) : 0666);
      if (fd < 0) {
        rc = wn_fs_err(errno);
        break;
      }
      size_t n;
      char *data;
      int own = 0;
      if (op == 9 && (y & 1)) {
        data = (char *)(w_hostmem + B);
        n = BL;
      } else {
        data = wn_utf16_to_8(B, BL, &n);
        own = 1;
      }
      int e = write_all(fd, data, n);
      if (e) rc = wn_fs_err(e);
      if (own) free(data);
      close(fd);
      break;
    }
    case 11: {
      mode_t mode = x ? (mode_t)(x - 1) : 0777;
      if (y == 1) {
        if (wn_mkdir_p(path, mode) != 0) rc = wn_fs_err(errno);
      } else if (mkdir(path, mode) != 0)
        rc = wn_fs_err(errno);
      break;
    }
    case 12:
      if (rmdir(path) != 0) rc = wn_fs_err(errno);
      break;
    case 13:
      if (unlink(path) != 0) rc = wn_fs_err(errno);
      break;
    case 14: {
      struct stat st;
      if (x & 2) {
        /* fs.promises.rm (x = recursive | 2): validateRmOptions' lstat,
         * then rimraf; a failure writes slot B as u16 syscall tag, u16
         * code-unit count, the path's code units (BL code units of room;
         * a path that does not fit reports count 0: the argument itself) */
        WnRimrafErr e = {0, 0, 0, NULL};
        if (lstat(path, &st) != 0) {
          if (errno == ENOENT && y == 1) break;
          wn_rimraf_fail(&e, errno, 0, path);
        } else if (S_ISDIR(st.st_mode) && !(x & 1)) {
          rc = wn_fs_err(EISDIR);
          break;
        } else {
          wn_rimraf_path(path, &e);
        }
        if (e.err) {
          size_t ln = strlen(e.path);
          size_t len = wn_utf8_to_16((const uint8_t *)e.path, ln, NULL);
          uint16_t *u = malloc(len * 2 + 4);
          if (!u) abort();
          u[0] = (uint16_t)e.tag;
          if (len + 2 > BL) {
            u[1] = 0;
            len = 0;
          } else {
            u[1] = (uint16_t)len;
            wn_utf8_to_16((const uint8_t *)e.path, ln, u + 2);
          }
          memcpy(w_hostmem + B, u, (len + 2) * 2);
          free(u);
          free(e.path);
          rc = wn_fs_err(e.err);
        }
        break;
      }
      if (lstat(path, &st) != 0) {
        rc = (errno == ENOENT && y == 1) ? 0 : wn_fs_err(errno);
        break;
      }
      if (S_ISDIR(st.st_mode)) {
        if (x != 1) {
          rc = wn_fs_err(EISDIR);
          break;
        }
        if (nftw(path, wn_rm_cb, 64, FTW_DEPTH | FTW_PHYS) != 0) rc = wn_fs_err(errno);
      } else if (unlink(path) != 0)
        rc = wn_fs_err(errno);
      break;
    }
    case 15: {
      char *dst = path_arg(B, BL, "an fs path");
      int in = open(path, O_RDONLY | O_CLOEXEC);
      if (in < 0) {
        rc = wn_fs_err(errno);
        free(dst);
        break;
      }
      struct stat st;
      fstat(in, &st);
      if (S_ISDIR(st.st_mode)) {
        close(in);
        free(dst);
        rc = wn_fs_err(EISDIR);
        break;
      }
      /* libuv's uv__fs_copyfile: open without truncating, and when the
       * destination IS the source, do nothing (truncating first would
       * empty the file) */
      /* x = 1: COPYFILE_EXCL (the destination must not exist) */
      int out = open(dst, O_WRONLY | O_CREAT | O_CLOEXEC | (x & 1 ? O_EXCL : 0), st.st_mode & 07777);
      if (out < 0) {
        rc = wn_fs_err(errno);
        close(in);
        free(dst);
        break;
      }
      struct stat dt;
      if (fstat(out, &dt) == 0 && dt.st_dev == st.st_dev && dt.st_ino == st.st_ino) {
        close(in);
        close(out);
        free(dst);
        break;
      }
      if (ftruncate(out, 0) != 0) {
        rc = wn_fs_err(errno);
        close(in);
        close(out);
        free(dst);
        break;
      }
      uint8_t *b;
      size_t n;
      int e = read_all(in, &b, &n);
      if (!e) {
        e = write_all(out, (const char *)b, n);
        free(b);
      }
      if (e) rc = wn_fs_err(e);
      fchmod(out, st.st_mode & 07777);
      close(in);
      close(out);
      free(dst);
      break;
    }
    case 31:
    case 32:
    case 33: {
      /* rename(A, B), link(A, B), symlink(target A, path B) */
      char *dst = path_arg(B, BL, "an fs path");
      int r = op == 31 ? rename(path, dst) : op == 32 ? link(path, dst) : symlink(path, dst);
      if (r != 0) rc = wn_fs_err(errno);
      free(dst);
      break;
    }
    case 34: {
      /* readlink(A): the target's text into slot B, read-shaped */
      size_t cap = 256;
      for (;;) {
        char *b = malloc(cap);
        if (!b) abort();
        ssize_t n = readlink(path, b, cap);
        if (n < 0) {
          rc = wn_fs_err(errno);
          free(b);
          break;
        }
        if ((size_t)n < cap) {
          rc = put_content((const uint8_t *)b, (size_t)n, 0, B, BL);
          free(b);
          break;
        }
        free(b);
        cap *= 2;
      }
      break;
    }
    case 16:
      if (chmod(path, (mode_t)x) != 0) rc = wn_fs_err(errno);
      break;
    case 17:
      if (chown(path, (uid_t)x, (gid_t)y) != 0) rc = wn_fs_err(errno);
      break;
    case 18:
      if (x == held_fd) {
        free(held_buf);
        held_buf = NULL;
        held_fd = -1;
      }
      if (x != 0 && close(x) != 0) rc = wn_fs_err(errno);
      break;
    case 19:
      rc = access(path, F_OK) == 0 ? 0 : -1;
      break;
    case 20:
      if (access(path, x) != 0) rc = wn_fs_err(errno);
      break;
    case 21: {
      int fl = open_flags(x);
      if (fl < 0) {
        fprintf(stderr, "native runner: fsCall open with flags code %d\n", x);
        exit(70);
      }
      int fd = open(path, fl | O_CLOEXEC, (mode_t)y);
      rc = fd < 0 ? wn_fs_err(errno) : fd;
      break;
    }
    case 22: {
      struct stat st;
      if (fstat(x, &st) != 0) rc = wn_fs_err(errno);
      else rc = (int32_t)st.st_size;
      break;
    }
    case 25: {
      /* open with the host's own numeric O_* flags (fs.constants) */
      int fd = open(path, x | O_CLOEXEC, (mode_t)y);
      rc = fd < 0 ? wn_fs_err(errno) : fd;
      break;
    }
    case 26:
    case 27:
    case 29: {
      /* slot A: a little-endian f64 — the position (-1: the current one)
       * for 26 (read) and 27 (write, y = 1: every byte), the length for 29 */
      double a;
      memcpy(&a, w_hostmem + (uint32_t)aPtr, 8);
      if (op == 29) {
        if (ftruncate(x, (off_t)a) != 0) rc = wn_fs_err(errno);
        break;
      }
      size_t done = 0;
      for (;;) {
        ssize_t r;
        size_t want = (size_t)BL - done;
        do {
          if (op == 26) r = a < 0 ? read(x, w_hostmem + B, BL) : pread(x, w_hostmem + B, BL, (off_t)a);
          else r = a < 0 ? write(x, w_hostmem + B + done, want) : pwrite(x, w_hostmem + B + done, want, (off_t)a + (off_t)done);
        } while (r < 0 && errno == EINTR);
        if (r < 0) {
          rc = wn_fs_err(errno);
          break;
        }
        done += (size_t)r;
        rc = (int32_t)done;
        if (op == 26 || y != 1 || done >= (size_t)BL || r == 0) break;
      }
      break;
    }
    case 28:
      if ((y == 1 ? fdatasync(x) : fsync(x)) != 0) rc = wn_fs_err(errno);
      break;
    case 30:
      if (fchmod(x, (mode_t)y) != 0) rc = wn_fs_err(errno);
      break;
    default:
      fprintf(stderr, "native runner: fsCall op %d is not part of the host contract\n", op);
      exit(70);
  }
  free(path);
  return rc;
}
