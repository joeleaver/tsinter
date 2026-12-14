/* FsBuilder part: the two-path ops: their error message and builder,
 * copyFileSync (op 15, plain and exclusive), renameSync, linkSync and
 * symlinkSync.
 *
 * Installed on FsBuilder.prototype by installPart (fs.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { CODES } from "./tables.js";
import type { FsBuilder } from "../fs.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const fsTwoPathPart = {
  /* ── copyFileSync (op 15) — the ONE two-path op ──────────────────────── */

  /** The two-path error message (`CODE: text, syscall 'src' -> 'dst'`) —
   * `emitThrowFromStatus` only knows "one"/"no" shapes; this is its
   * dedicated sibling for op 15 alone (OP_TABLE's own `shape:"two"` marks
   * it as NOT rendered by the ordinary helper). WHICH code fires (ENOENT
   * vs EISDIR) is entirely a HOST FACT (the missing-dest-parent-wins trap,
   * rev's own measured gotcha) — this function has no special-case logic
   * of its own, only the two-path TEMPLATE. */
  emitThrowFromStatusTwoPath(c: Code, statusLocal: number, srcLocal: number, dstLocal: number, matchedLocal: number, nLocal: number, defaultSyscall: string): void {
    c.i32Const(0);
    c.localSet(matchedLocal);
    for (let i = 0; i < CODES.length; i++) {
      const codeNum = i + 1;
      const [name, text] = CODES[i]!;
      c.localGet(statusLocal);
      c.i32Const(-codeNum);
      c.i32Eq();
      c.ifVoid();
      this.deps.throwCoded(
        c,
        "%Error",
        "Error",
        (cc) => {
          this.deps.pushStrLit(cc, `${name}: ${text}, ${defaultSyscall} '`);
          cc.localGet(srcLocal);
          cc.call(this.deps.concat());
          this.deps.pushStrLit(cc, `' -> '`);
          cc.call(this.deps.concat());
          cc.localGet(dstLocal);
          cc.call(this.deps.concat());
          this.deps.pushStrLit(cc, `'`);
          cc.call(this.deps.concat());
        },
        (cc) => this.deps.pushStrLit(cc, name),
      );
      c.i32Const(1);
      c.localSet(matchedLocal);
      c.end();
    }
    c.localGet(matchedLocal);
    c.i32Eqz();
    c.ifVoid();
    c.i32Const(-256);
    c.localGet(statusLocal);
    c.i32Sub();
    c.localSet(nLocal);
    this.deps.throwCoded(
      c,
      "%Error",
      "Error",
      (cc) => {
        this.deps.pushStrLit(cc, "Unknown system error -");
        cc.localGet(nLocal);
        cc.f64ConvertI32S();
        cc.call(this.deps.f64ToStr());
        cc.call(this.deps.concat());
      },
      (cc) => {
        this.deps.pushStrLit(cc, "E");
        cc.localGet(nLocal);
        cc.f64ConvertI32S();
        cc.call(this.deps.f64ToStr());
        cc.call(this.deps.concat());
      },
    );
    c.end();
  },

  /** `%w.fs.copyFileSync(src, dst) -> void` (op 15) — the SAME two-slot
   * staging `buildWriteOp` uses (slot A=src, slot B=dst), but neither
   * slot is "content": both are paths, and failure renders the two-path
   * message above, never `emitThrowFromStatus`. */
  copyFileSyncHelper(): number {
    return this.buildTwoPathOp("copyFileSync", 15, "copyfile", "src", "dest");
  },

  /** renameSync (op 31), linkSync (op 32) and symlinkSync (op 33, the
   * target first): copyFileSync's two-path staging and message, each with
   * its own syscall (paperclip's stdlib batch 3). Node validates both
   * paths before the call (its argument names), as here. */
  renameSyncHelper(): number {
    return this.buildTwoPathOp("renameSync", 31, "rename", "oldPath", "newPath");
  },

  linkSyncHelper(): number {
    return this.buildTwoPathOp("linkSync", 32, "link", "existingPath", "newPath");
  },

  symlinkSyncHelper(): number {
    return this.buildTwoPathOp("symlinkSync", 33, "symlink", "target", "path");
  },

  /** copyFileSync(src, dest, COPYFILE_EXCL): op 15 with x = 1 (the
   * destination opened O_EXCL — EEXIST when it exists, libuv's check). */
  copyFileExclSyncHelper(): number {
    return this.buildTwoPathOp("copyFileExclSync", 15, "copyfile", "src", "dest", 1);
  },

  buildTwoPathOp(name: string, op: number, syscall: string, argA: string, argB: string, x = 0): number {
    return this.cached(name, [this.strRef(), this.strRef()], [], (idx) => {
      const c = new Code();
      this.emitNulGuard(c, 0, argA, () => {});
      this.emitNulGuard(c, 1, argB, () => {});
      const SRC = 0;
      const DST = 1;
      const A_LEN = 2;
      const A_BASE = 3;
      const B_LEN = 4;
      const B_BASE = 5;
      const STATUS = 6;
      const MATCHED = 7;
      const N = 8;

      c.localGet(SRC);
      c.arrayLen();
      c.localSet(A_LEN);
      c.localGet(DST);
      c.arrayLen();
      c.localSet(B_LEN);
      this.deps.ensureCapacity(c, () => {
        c.localGet(A_LEN);
        c.i32Const(2);
        c.i32Mul();
        this.emitRoundUp2(c);
        c.localGet(B_LEN);
        c.i32Const(2);
        c.i32Mul();
        c.i32Add();
      });
      c.globalGet(this.deps.stageCursor());
      c.localSet(A_BASE);
      c.localGet(SRC);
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
      c.localGet(DST);
      c.localGet(B_BASE);
      c.call(this.stageStrUtf16AtHelper());
      c.drop();
      c.i32Const(op);
      c.localGet(A_BASE);
      c.localGet(A_LEN);
      c.localGet(B_BASE);
      c.localGet(B_LEN);
      c.i32Const(x);
      c.i32Const(0);
      c.call(this.deps.fsCallFunc(op));
      c.localSet(STATUS);
      c.localGet(STATUS);
      c.i32Const(0);
      c.i32LtS();
      c.ifVoid();
      this.emitThrowFromStatusTwoPath(c, STATUS, SRC, DST, MATCHED, N, syscall);
      c.end();

      this.mb.setBody(idx, [I32, I32, I32, I32, I32, I32, I32], c.bytes());
    });
  },
} satisfies ThisType<FsBuilder> & PartMethods;

declare module "../fs.js" {
  interface FsBuilder {
    emitThrowFromStatusTwoPath: (typeof fsTwoPathPart)["emitThrowFromStatusTwoPath"];
    copyFileSyncHelper: (typeof fsTwoPathPart)["copyFileSyncHelper"];
    renameSyncHelper: (typeof fsTwoPathPart)["renameSyncHelper"];
    linkSyncHelper: (typeof fsTwoPathPart)["linkSyncHelper"];
    symlinkSyncHelper: (typeof fsTwoPathPart)["symlinkSyncHelper"];
    copyFileExclSyncHelper: (typeof fsTwoPathPart)["copyFileExclSyncHelper"];
    buildTwoPathOp: (typeof fsTwoPathPart)["buildTwoPathOp"];
  }
}
