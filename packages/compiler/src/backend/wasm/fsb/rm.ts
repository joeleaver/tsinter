/* FsBuilder part: rmSync (op 14) and its options, retry and promise
 * forms.
 *
 * Installed on FsBuilder.prototype by installPart (fs.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { EISDIR_CODE } from "./tables.js";
import type { FsBuilder } from "../fs.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const fsRmPart = {
  /** rmSync (op 14, recursive=0 force=0) — the S-1 key (D10-shaped: BUILT,
   * reached by no P4 program; its forced row is mandatory). */
  rmSyncHelper(): number {
    return this.buildSimpleOp(
      "rmSync",
      14,
      [],
      (c) => {
        c.i32Const(0); // x: recursive=0
        c.i32Const(0); // y: force=0
      },
      "lstat",
      true,
    );
  },

  /** rmOptsSync (op 14, [STRING, BOOL, BOOL] = recursive, force) — the
   * SAME op as rmSync, forwarding the program's own bool args as x/y. */
  rmOptsSyncHelper(): number {
    return this.buildSimpleOp(
      "rmOptsSync",
      14,
      [I32, I32],
      (c, _path, extras) => {
        c.localGet(extras[0]!); // x: recursive
        c.localGet(extras[1]!); // y: force
      },
      "lstat",
      true,
    );
  },

  /** `%w.fs.rmPromise(path, recursive, force)` — fs.promises.rm (op 14 with
   * x = recursive | 2): Node's promise form runs validateRmOptions' lstat,
   * then rimraf (lib/internal/fs/rimraf.js), so a failure names the
   * syscall that failed and the path it failed on (`unlink '<D>/ro/in'`,
   * `rmdir '<D>/ro/sd'`, `scandir …`, `lstat …`), which the host writes
   * into slot B: a u16 syscall tag (0 lstat, 1 unlink, 2 rmdir, 3
   * scandir), a u16 code-unit count (0: the argument itself), then the
   * code units. A non-recursive directory is ERR_FS_EISDIR, as rmSync's. */
  rmPromiseHelper(): number {
    return this.cached("rmPromise", [this.strRef(), I32, I32], [], (idx) => {
      const c = new Code();
      this.emitNulGuard(c, 0, "path", () => {});
      const PATH = 0, REC = 1, FORCE = 2;
      const A_LEN = 3, A_BASE = 4, B_BASE = 5, STATUS = 6, MATCHED = 7, N = 8, TAG = 9, ELEN = 10, PBASE = 11, I = 12, EPATH = 13;
      const B_UNITS = 4098;
      c.localGet(PATH);
      c.arrayLen();
      c.localSet(A_LEN);
      this.deps.ensureCapacity(c, () => {
        c.localGet(A_LEN);
        c.i32Const(2);
        c.i32Mul();
        this.emitRoundUp2(c);
        c.i32Const(B_UNITS * 2);
        c.i32Add();
      });
      c.globalGet(this.deps.stageCursor());
      c.localSet(A_BASE);
      c.localGet(PATH);
      c.localGet(A_BASE);
      c.call(this.stageStrUtf16AtHelper());
      c.drop();
      c.localGet(A_BASE);
      c.localGet(A_LEN);
      c.i32Const(2);
      c.i32Mul();
      this.emitRoundUp2(c);
      c.i32Add();
      c.localSet(B_BASE);
      c.i32Const(14);
      c.localGet(A_BASE);
      c.localGet(A_LEN);
      c.localGet(B_BASE);
      c.i32Const(B_UNITS);
      c.localGet(REC);
      c.i32Const(2);
      c.i32Or();
      c.localGet(FORCE);
      c.call(this.deps.fsCallFunc(14));
      c.localSet(STATUS);
      // ERR_FS_EISDIR first (S073's second sentence, rmSync's shape)
      c.localGet(STATUS);
      c.i32Const(-EISDIR_CODE);
      c.i32Eq();
      c.ifVoid();
      this.deps.throwCoded(
        c,
        "%Error",
        "Error",
        (cc) => {
          this.deps.pushStrLit(cc, "Path is a directory: rm returned EISDIR (is a directory) ");
          cc.localGet(PATH);
          cc.call(this.deps.concat());
        },
        (cc) => this.deps.pushStrLit(cc, "ERR_FS_EISDIR"),
      );
      c.return_();
      c.end();
      c.localGet(STATUS);
      c.i32Const(0);
      c.i32LtS();
      c.ifVoid();
      c.localGet(B_BASE);
      c.i32Load16U();
      c.localSet(TAG);
      c.localGet(B_BASE);
      c.i32Const(2);
      c.i32Add();
      c.localSet(PBASE);
      this.emitReadLengthPrefixedStrAt(c, PBASE, EPATH, ELEN, PBASE, I);
      c.localGet(ELEN);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(PATH);
      c.localSet(EPATH);
      c.end();
      const syscalls = ["lstat", "unlink", "rmdir", "scandir"];
      syscalls.forEach((sc, tag) => {
        c.localGet(TAG);
        c.i32Const(tag);
        c.i32Eq();
        c.ifVoid();
        this.emitThrowFromStatus(c, STATUS, EPATH, MATCHED, N, sc, "one", {});
        c.return_();
        c.end();
      });
      c.end();
      this.mb.setBody(idx, [I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, this.strRef()], c.bytes());
    });
  },

  /** rmRetrySync (op 14, a THIRD key — CP1 delta cp1b/C-2, D-3): [STRING,
   * BOOL, BOOL, F64, F64] = recursive, force, maxRetries, retryDelay.
   * recursive/force keep x/y exactly as rmOptsSync; maxRetries/retryDelay
   * ride the slot-B retry record (`retryExtras`, indices 2/3 into
   * `extras`) — measured byte-identical ENOENT text to rmSync/rmOptsSync
   * (rev's p5-rmretry-row.out), so this key adds NO new errno row, only
   * itself to op 14's `keys` array (already done in OP_TABLE). */
  rmRetrySyncHelper(): number {
    return this.buildSimpleOp(
      "rmRetrySync",
      14,
      [I32, I32, I32, I32],
      (c, _path, extras) => {
        c.localGet(extras[0]!); // x: recursive
        c.localGet(extras[1]!); // y: force
      },
      "lstat",
      true,
      [2, 3],
    );
  },
} satisfies ThisType<FsBuilder> & PartMethods;

declare module "../fs.js" {
  interface FsBuilder {
    rmSyncHelper: (typeof fsRmPart)["rmSyncHelper"];
    rmOptsSyncHelper: (typeof fsRmPart)["rmOptsSyncHelper"];
    rmPromiseHelper: (typeof fsRmPart)["rmPromiseHelper"];
    rmRetrySyncHelper: (typeof fsRmPart)["rmRetrySyncHelper"];
  }
}
