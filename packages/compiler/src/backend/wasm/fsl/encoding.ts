/* FsLaddersBuilder part: the options.encoding check (assertEncoding)
 * shared by the mkdtempSync, readFile, opendir and stream-options ladders.
 *
 * Installed on FsLaddersBuilder.prototype by installPart (fs-ladders.ts). */
import { Code } from "../code.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { I32 } from "../module.js";
import { DK, DYN_KIND, DYN_NUM, DYN_REF } from "../dynb/layout.js";
import type { FsLaddersBuilder } from "../fs-ladders.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const fslEncodingPart = {
  /** assertEncoding(opts) -> i32 (1 = pass, 0 = fail + the cell already
   * set) — scr_fs_encoding_chk, :295, shared by mkdtempSyncChk/
   * readFileChk/opendirChk/streamOptsChk. THE FALSY GATE (Node's
   * `encoding && !Buffer.isEncoding(encoding)`, the C's own arm order):
   * an OBJECT's "encoding" MEMBER when present (absent -> pass);
   * otherwise opts itself. Then: absent -> pass; STRING empty -> pass,
   * a valid Buffer.isEncoding name -> pass; BOOL false -> pass; NUM 0 ->
   * pass; anything else throws ERR_INVALID_ARG_VALUE. The Received tail
   * is Node-exact (single-quoted) for the STRING case, which is the only
   * shape either corpus program supplies; every OTHER kind reaching the
   * throw (NUM nonzero, BOOL true, ARR/OBJ/FUNC/BYTES/PROMISE) is
   * ungated and uses specificType()'s rendering as a stated best-effort,
   * not a measured Node string — board #153 if a future row needs it
   * precisely. */
  assertEncoding(): number {
    return this.cached("assertEncoding", [this.deps.dynRef()], [I32], (idx) => {
      const c = new Code();
      const OPTS = 0;
      const ENC = 1;
      const K = 2;
      const GOT = 3;
      const S = 4;
      const dynT = this.deps.dynT();

      c.localGet(OPTS);
      c.localSet(ENC);
      c.localGet(OPTS);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.ifVoid();
      c.localGet(OPTS);
      c.structGet(dynT, DYN_REF);
      c.refCast(this.deps.objT());
      this.deps.pushStrLit(c, "encoding");
      c.call(this.deps.objGet());
      c.localSet(GOT);
      c.localGet(GOT);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.localGet(GOT);
      c.localSet(ENC);
      c.end();

      c.localGet(ENC);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);

      c.localGet(K);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.localGet(K);
      c.i32Const(DK.NULL);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();

      c.localGet(K);
      c.i32Const(DK.STR);
      c.i32Eq();
      c.ifVoid();
      c.localGet(ENC);
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, this.deps.strType());
      c.localSet(S);
      c.localGet(S);
      c.arrayLen();
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.localGet(S);
      c.call(this.deps.isEncoding());
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.end();

      c.localGet(K);
      c.i32Const(DK.BOOL);
      c.i32Eq();
      c.ifVoid();
      c.localGet(ENC);
      c.structGet(dynT, DYN_NUM);
      c.f64Const(0);
      c.f64Eq();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.end();

      c.localGet(K);
      c.i32Const(DK.NUM);
      c.i32Eq();
      c.ifVoid();
      c.localGet(ENC);
      c.structGet(dynT, DYN_NUM);
      c.f64Const(0);
      c.f64Eq();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.end();

      this.deps.setCellError(
        c,
        "%TypeError",
        "TypeError",
        (cc) => {
          cc.localGet(K);
          cc.i32Const(DK.STR);
          cc.i32Eq();
          cc.ifResult(this.deps.strRef());
          this.deps.pushStrLit(cc, "The argument 'encoding' is invalid encoding. Received '");
          cc.localGet(S);
          cc.call(this.deps.concat());
          this.deps.pushStrLit(cc, "'");
          cc.call(this.deps.concat());
          cc.else_();
          this.deps.pushStrLit(cc, "The argument 'encoding' is invalid encoding. Received ");
          cc.localGet(ENC);
          cc.call(this.deps.specificType());
          cc.call(this.deps.concat());
          cc.end();
        },
        "ERR_INVALID_ARG_VALUE",
      );
      c.i32Const(0);
      this.mb.setBody(idx, [this.deps.dynRef(), I32, this.deps.dynRef(), this.deps.strRef()], c.bytes());
    });
  },
} satisfies ThisType<FsLaddersBuilder> & PartMethods;

declare module "../fs-ladders.js" {
  interface FsLaddersBuilder {
    assertEncoding: (typeof fslEncodingPart)["assertEncoding"];
  }
}
