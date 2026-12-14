/* FsBuilder part: the simple ops (one path, up to two i32 options, no
 * result): their builder, mkdirSync's four forms (op 11), rmdirSync
 * and unlinkSync.
 *
 * Installed on FsBuilder.prototype by installPart (fs.ts). */
import { Code } from "../code.js";
import { I32, type ValType } from "../module.js";
import { EISDIR_CODE } from "./tables.js";
import type { FsBuilder } from "../fs.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const fsSimpleOpsPart = {
  /* ── simple ops: single path (+ up to two i32 options), VOID result ──── */

  /** `%w.fs.<name>(path[, x[, y]]) -> void`. `pushXY` pushes the op's own
   * `x`/`y` arguments (constants for the fixed-arity keys, forwarded
   * params for rmOptsSync/accessSync). `rmEisdirSpecial` is op 14's own
   * pre-check (S073's second sentence) — tested BEFORE the ordinary
   * table, never inside it. */
  /** `retryExtras`, when given, names the [maxRetries, retryDelay] indices
   * into `extras` (rmRetrySync ONLY — CP1 delta cp1b/C-2): slot B carries
   * them as a two-i32 LE record (bLen=8), written through `emitI32Store`
   * — NEVER an Int32Array on the host side (N-1's rule at 4-byte
   * granularity, M-24: slot B sits at 2 mod 4 on every odd-code-unit
   * path). x/y keep P4's own meanings byte for byte (recursive, force);
   * `fsCall`'s two integer slots were already full, so the retry pair
   * rides the slot every OTHER write-shaped op leaves free (`bPtr=bLen=0`
   * below is exactly what rmSync/rmOptsSync still send). */
  buildSimpleOp(name: string, op: number, extraParams: ValType[], pushXY: (c: Code, path: number, extras: number[]) => void, defaultSyscall: string, rmEisdirSpecial: boolean, retryExtras: readonly [number, number] | null = null): number {
    return this.cached(name, [this.strRef(), ...extraParams], [], (idx) => {
      const c = new Code();
      this.emitNulGuard(c, 0, "path", () => {});
      const PATH = 0;
      const extras = extraParams.map((_, i) => 1 + i);
      const base = 1 + extraParams.length;
      const A_LEN = base;
      const A_BASE = base + 1;
      const STATUS = base + 2;
      const MATCHED = base + 3;
      const N = base + 4;
      const B_BASE = base + 5;

      c.localGet(PATH);
      c.arrayLen();
      c.localSet(A_LEN);
      this.deps.ensureCapacity(c, () => {
        c.localGet(A_LEN);
        c.i32Const(2);
        c.i32Mul();
        this.emitRoundUp2(c);
        if (retryExtras !== null) {
          c.i32Const(8); // the retry record's own fixed byte width
          c.i32Add();
        }
      });
      c.globalGet(this.deps.stageCursor());
      c.localSet(A_BASE);
      c.localGet(PATH);
      c.localGet(A_BASE);
      c.call(this.stageStrUtf16AtHelper());
      c.drop();
      c.i32Const(op);
      c.localGet(A_BASE);
      c.localGet(A_LEN);
      if (retryExtras !== null) {
        c.localGet(A_BASE);
        c.localGet(A_LEN);
        c.i32Const(2);
        c.i32Mul();
        this.emitRoundUp2(c);
        c.i32Add();
        c.localSet(B_BASE);
        c.localGet(B_BASE); // maxRetries @ +0
        c.localGet(extras[retryExtras[0]]!);
        c.i32Store();
        c.localGet(B_BASE);
        c.i32Const(4);
        c.i32Add(); // retryDelay @ +4
        c.localGet(extras[retryExtras[1]]!);
        c.i32Store();
        c.localGet(B_BASE); // bPtr
        c.i32Const(8); // bLen
      } else {
        c.i32Const(0); // bPtr unused
        c.i32Const(0); // bLen unused
      }
      pushXY(c, PATH, extras);
      c.call(this.deps.fsCallFunc(op));
      c.localSet(STATUS);

      if (rmEisdirSpecial) {
        // S073's second sentence: op 14 + EISDIR is the special
        // SystemError shape, checked FIRST, never inside the ordinary
        // twelve-way table below.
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
        c.end();
        c.localGet(STATUS);
        c.i32Const(-EISDIR_CODE);
        c.i32Ne();
        c.ifVoid();
      }
      c.localGet(STATUS);
      c.i32Const(0);
      c.i32LtS();
      c.ifVoid();
      this.emitThrowFromStatus(c, STATUS, PATH, MATCHED, N, defaultSyscall, "one", {});
      c.end();
      if (rmEisdirSpecial) {
        c.end();
      }

      this.mb.setBody(idx, [...extraParams, I32, I32, I32, I32, I32, I32], c.bytes());
    });
  },

  /** mkdirSync (op 11, recursive=0). */
  mkdirSyncHelper(): number {
    return this.buildSimpleOp(
      "mkdirSync",
      11,
      [],
      (c) => {
        c.i32Const(0); // x: mode (unsupported at this tier's own signature — 0 is inert)
        c.i32Const(0); // y: recursive=0
      },
      "mkdir",
      false,
    );
  },

  /** mkdirRecursiveSync (op 11, recursive=1) — the SAME op number, VOID
   * result (K-3/S073's second sentence: the first-created-path return is
   * frontend-fenced to statement position). */
  mkdirRecursiveSyncHelper(): number {
    return this.buildSimpleOp(
      "mkdirRecursiveSync",
      11,
      [],
      (c) => {
        c.i32Const(0); // x: mode
        c.i32Const(1); // y: recursive=1
      },
      "mkdir",
      false,
    );
  },

  /** mkdirModeSync (op 11, recursive=0, a REAL mode forwarded as x+1 —
   * delta-3db d7e1c3db B-1: biased by one, same reasoning as
   * writeFileModeSync's own — x===0 already means "absent" for
   * mkdirSync/mkdirRecursiveSync above, so an unbiased x would collapse
   * an explicit mode 0 into "no mode"). */
  mkdirModeSyncHelper(): number {
    return this.buildSimpleOp(
      "mkdirModeSync",
      11,
      [I32],
      (c, _path, extras) => {
        c.localGet(extras[0]!);
        c.i32Const(1);
        c.i32Add(); // x: mode + 1
        c.i32Const(0); // y: recursive=0
      },
      "mkdir",
      false,
    );
  },

  /** mkdirRecursiveModeSync (op 11, recursive=1, a REAL mode forwarded as
   * x+1 — delta-3db d7e1c3db B-1, same bias as mkdirModeSync's own) —
   * VOID result, same K-3/S073 fencing as mkdirRecursiveSync. */
  mkdirRecursiveModeSyncHelper(): number {
    return this.buildSimpleOp(
      "mkdirRecursiveModeSync",
      11,
      [I32],
      (c, _path, extras) => {
        c.localGet(extras[0]!);
        c.i32Const(1);
        c.i32Add(); // x: mode + 1
        c.i32Const(1); // y: recursive=1
      },
      "mkdir",
      false,
    );
  },

  rmdirSyncHelper(): number {
    return this.buildSimpleOp("rmdirSync", 12, [], (c) => {
      c.i32Const(0);
      c.i32Const(0);
    }, "rmdir", false);
  },

  unlinkSyncHelper(): number {
    return this.buildSimpleOp("unlinkSync", 13, [], (c) => {
      c.i32Const(0);
      c.i32Const(0);
    }, "unlink", false);
  },
} satisfies ThisType<FsBuilder> & PartMethods;

declare module "../fs.js" {
  interface FsBuilder {
    buildSimpleOp: (typeof fsSimpleOpsPart)["buildSimpleOp"];
    mkdirSyncHelper: (typeof fsSimpleOpsPart)["mkdirSyncHelper"];
    mkdirRecursiveSyncHelper: (typeof fsSimpleOpsPart)["mkdirRecursiveSyncHelper"];
    mkdirModeSyncHelper: (typeof fsSimpleOpsPart)["mkdirModeSyncHelper"];
    mkdirRecursiveModeSyncHelper: (typeof fsSimpleOpsPart)["mkdirRecursiveModeSyncHelper"];
    rmdirSyncHelper: (typeof fsSimpleOpsPart)["rmdirSyncHelper"];
    unlinkSyncHelper: (typeof fsSimpleOpsPart)["unlinkSyncHelper"];
  }
}
