/* The path walks fsCall (wn_fs.c) shares with wn_fspath.c. */
#ifndef WN_FS_H
#define WN_FS_H

#include <ftw.h>
#include <sys/stat.h>
#include <sys/types.h>

/* fs.promises.rm's rimraf: the first failure in libuv's scandir order
 * (err, the syscall as tag: 0 lstat, 1 unlink, 2 rmdir, 3 scandir, and its
 * malloc'd path), and how many failed */
typedef struct {
  int err, tag, count;
  char *path;
} WnRimrafErr;
void wn_rimraf_path(const char *p, WnRimrafErr *e);
/* records a failure: the first one's errno, tag and path are kept */
void wn_rimraf_fail(WnRimrafErr *e, int err, int tag, const char *p);
/* fs.rmSync's nftw callback: rmdir a directory after its children, else
 * unlink */
int wn_rm_cb(const char *p, const struct stat *sb, int fl, struct FTW *f);
/* mkdir -p (path is modified while walking and restored) */
int wn_mkdir_p(char *path, mode_t mode);
/* fs.realpathSync's walk: 0 and a malloc'd *result, else an errno and the
 * malloc'd component path that failed in *errpath */
int wn_realpath_walk(const char *input, char **result, char **errpath);

#endif
