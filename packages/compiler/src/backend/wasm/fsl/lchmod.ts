/* FsLaddersBuilder part: fs.lchmod and fs.lchmodSync (the Linux arm:
 * the not-a-function refusal).
 *
 * Installed on FsLaddersBuilder.prototype by installPart (fs-ladders.ts). */
import { Code } from "../code.js";
import type { FsLaddersBuilder } from "../fs-ladders.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const fslLchmodPart = {
  /** fs.lchmodChk(path, mode, cb, fence) -> void (scr_fs_lchmod_chk,
   * :505). *** D3: LINUX ARM ONLY *** — scr_fs_lchmod_defined("fs.
   * lchmod") fires before any other check; notFn reused verbatim (CP1's
   * FIRST MEASUREMENT B). Every other C check is macOS-only and NOT
   * built (§0.8/D3). `fence` is unused on Linux — still an IR argument
   * so the signature matches, never read. */
  lchmodChk(): number {
    return this.cached(
      "lchmodChk",
      [this.deps.dynRef(), this.deps.dynRef(), this.deps.dynRef(), this.deps.strRef()],
      [],
      (idx) => {
        const c = new Code();
        this.deps.pushStrLit(c, "fs.lchmod");
        c.call(this.deps.notFn());
        this.mb.setBody(idx, [], c.bytes());
      },
    );
  },

  /** fs.lchmodSyncChk(path, mode) -> dyn (scr_fs_lchmod_sync_chk, :526).
   * *** D3: LINUX ARM ONLY ***. */
  lchmodSyncChk(): number {
    return this.cached("lchmodSyncChk", [this.deps.dynRef(), this.deps.dynRef()], [this.deps.dynRef()], (idx) => {
      const c = new Code();
      this.deps.pushStrLit(c, "fs.lchmodSync");
      c.call(this.deps.notFn());
      c.globalGet(this.deps.undefinedGlobal()); // placeholder; emitPendingCheck unwinds first
      this.mb.setBody(idx, [], c.bytes());
    });
  },
} satisfies ThisType<FsLaddersBuilder> & PartMethods;

declare module "../fs-ladders.js" {
  interface FsLaddersBuilder {
    lchmodChk: (typeof fslLchmodPart)["lchmodChk"];
    lchmodSyncChk: (typeof fslLchmodPart)["lchmodSyncChk"];
  }
}
