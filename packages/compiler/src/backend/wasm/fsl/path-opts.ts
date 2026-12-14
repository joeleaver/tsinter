/* FsLaddersBuilder part: the path, options and callback/listener ladders
 * of fs.readFile, fs.opendir and fs.watchFile.
 *
 * Installed on FsLaddersBuilder.prototype by installPart (fs-ladders.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { DK, DYN_KIND } from "../dynb/layout.js";
import type { FsLaddersBuilder } from "../fs-ladders.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const fslPathOptsPart = {
  /** fs.readFileChk(path, opts, cb, fence) -> void (scr_fs_read_file_chk,
   * :460). cb, assertEncoding, path; the async read fences. */
  readFileChk(): number {
    return this.cached(
      "readFileChk",
      [this.deps.dynRef(), this.deps.dynRef(), this.deps.dynRef(), this.deps.strRef()],
      [],
      (idx) => {
        const c = new Code();
        const PATH = 0;
        const OPTS = 1;
        const CB = 2;
        const FENCE = 3;
        const dynT = this.deps.dynT();

        c.localGet(CB);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.FUNC);
        c.i32Ne();
        c.ifVoid();
        this.throwArgType(c, "cb", "of type function", (cc) => cc.localGet(CB));
        c.return_();
        c.end();

        c.localGet(OPTS);
        c.call(this.assertEncoding());
        c.i32Eqz();
        c.ifVoid();
        c.return_();
        c.end();

        c.localGet(PATH);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.STR);
        c.i32Eq();
        c.localGet(PATH);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.BYTES);
        c.i32Eq();
        c.i32Or();
        c.i32Eqz();
        c.ifVoid();
        this.throwArgType(c, "path", "of type string or an instance of Buffer or URL", (cc) => cc.localGet(PATH));
        c.return_();
        c.end();

        this.deps.fence(c, (cc) => cc.localGet(FENCE), "");
        this.mb.setBody(idx, [I32], c.bytes());
      },
    );
  },

  /** fs.opendirChk(path, opts, fence) -> void (scr_fs_opendir_chk, :470).
   * path, then assertEncoding; the Dir machinery fences. */
  opendirChk(): number {
    return this.cached("opendirChk", [this.deps.dynRef(), this.deps.dynRef(), this.deps.strRef()], [], (idx) => {
      const c = new Code();
      const PATH = 0;
      const OPTS = 1;
      const FENCE = 2;
      const dynT = this.deps.dynT();

      c.localGet(PATH);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.STR);
      c.i32Eq();
      c.localGet(PATH);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.BYTES);
      c.i32Eq();
      c.i32Or();
      c.i32Eqz();
      c.ifVoid();
      this.throwArgType(c, "path", "of type string or an instance of Buffer or URL", (cc) => cc.localGet(PATH));
      c.return_();
      c.end();

      c.localGet(OPTS);
      c.call(this.assertEncoding());
      c.i32Eqz();
      c.ifVoid();
      c.return_();
      c.end();

      this.deps.fence(c, (cc) => cc.localGet(FENCE), "");
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },

  /** fs.watchFileChk(path, listener, fence) -> void (scr_fs_watch_file_
   * chk, :478). path, then listener's function contract; real watching
   * fences. */
  watchFileChk(): number {
    return this.cached("watchFileChk", [this.deps.dynRef(), this.deps.dynRef(), this.deps.strRef()], [], (idx) => {
      const c = new Code();
      const PATH = 0;
      const LISTENER = 1;
      const FENCE = 2;
      const dynT = this.deps.dynT();

      c.localGet(PATH);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.STR);
      c.i32Eq();
      c.localGet(PATH);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.BYTES);
      c.i32Eq();
      c.i32Or();
      c.i32Eqz();
      c.ifVoid();
      this.throwArgType(c, "path", "of type string or an instance of Buffer or URL", (cc) => cc.localGet(PATH));
      c.return_();
      c.end();

      c.localGet(LISTENER);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Ne();
      c.ifVoid();
      this.throwArgType(c, "listener", "of type function", (cc) => cc.localGet(LISTENER));
      c.return_();
      c.end();

      this.deps.fence(c, (cc) => cc.localGet(FENCE), "");
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },
} satisfies ThisType<FsLaddersBuilder> & PartMethods;

declare module "../fs-ladders.js" {
  interface FsLaddersBuilder {
    readFileChk: (typeof fslPathOptsPart)["readFileChk"];
    opendirChk: (typeof fslPathOptsPart)["opendirChk"];
    watchFileChk: (typeof fslPathOptsPart)["watchFileChk"];
  }
}
