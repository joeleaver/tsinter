/* FsLaddersBuilder part: the fs.mkdtemp and fs.mkdtempSync ladders.
 *
 * Installed on FsLaddersBuilder.prototype by installPart (fs-ladders.ts). */
import { Code } from "../code.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { I32 } from "../module.js";
import { DK, DYN_KIND, DYN_REF, OBJ_LEN, OBJ_ENTRIES, ENTRY_KEY, ENTRY_VALUE } from "../dynb/layout.js";
import type { FsLaddersBuilder } from "../fs-ladders.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const fslMkdtempPart = {
  /** fs.mkdtempChk(prefix, cb, fence) -> void (scr_fs_mkdtemp_chk, :413).
   * cb, then prefix; the async op fences. Node's ENCODING step is
   * UNBUILDABLE#154: the IR lowering passes only args[0]/prefix and the
   * LAST arg/cb, dropping any options object before the runtime ever
   * sees it (lowering/builtins/fs-ladder.ts's "mkdtemp" case) — stated, not built. */
  mkdtempChk(): number {
    return this.cached("mkdtempChk", [this.deps.dynRef(), this.deps.dynRef(), this.deps.strRef()], [], (idx) => {
      const c = new Code();
      const PREFIX = 0;
      const CB = 1;
      const FENCE = 2;
      const dynT = this.deps.dynT();

      c.localGet(CB);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Ne();
      c.ifVoid();
      this.throwArgType(c, "cb", "of type function", (cc) => cc.localGet(CB));
      c.return_();
      c.end();

      c.localGet(PREFIX);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.STR);
      c.i32Eq();
      c.localGet(PREFIX);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.BYTES);
      c.i32Eq();
      c.i32Or();
      c.i32Eqz();
      c.ifVoid();
      this.throwArgType(c, "prefix", "of type string or an instance of Buffer or URL", (cc) => cc.localGet(PREFIX));
      c.return_();
      c.end();

      this.deps.fence(c, (cc) => cc.localGet(FENCE), "");
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },

  /** fs.mkdtempSyncChk(prefix, opts, fence) -> str (scr_fs_mkdtemp_sync_
   * chk, :424). *** D1 (build-determining): Node's order is ENCODING
   * FIRST, then prefix *** — the C has it inverted (board #153). Then
   * the REAL mkdtemp runs when the options KEEP utf8 semantics (absent,
   * `{}`, or an encoding spelled utf8/utf-8) AND the prefix is a
   * string; the fence otherwise — quoted from the C, not paraphrased:
   * `if (!utf8 || prefix->kind != SCR_DYN_STR) { fence; }`. */
  mkdtempSyncChk(): number {
    return this.cached("mkdtempSyncChk", [this.deps.dynRef(), this.deps.dynRef(), this.deps.strRef()], [this.deps.strRef()], (idx) => {
      const c = new Code();
      const PREFIX = 0;
      const OPTS = 1;
      const FENCE = 2;
      const UTF8 = 3;
      const I = 4;
      const N = 5;
      const E = 6;
      const ENCV = 7;
      const dynT = this.deps.dynT();
      const objT = this.deps.objT();
      const entries = this.deps.entriesArrayType();
      const entryT = this.deps.entryT();

      // (1) assertEncoding — D1: FIRST.
      c.localGet(OPTS);
      c.call(this.assertEncoding());
      c.i32Eqz();
      c.ifVoid();
      c.refNull(this.deps.strType());
      c.return_();
      c.end();

      // (2) prefix.
      c.localGet(PREFIX);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.STR);
      c.i32Eq();
      c.localGet(PREFIX);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.BYTES);
      c.i32Eq();
      c.i32Or();
      c.i32Eqz();
      c.ifVoid();
      this.throwArgType(c, "prefix", "of type string or an instance of Buffer or URL", (cc) => cc.localGet(PREFIX));
      c.refNull(this.deps.strType());
      c.return_();
      c.end();

      // (3) utf8 walk (scr_fs_mkdtemp_sync_chk's own entry loop, ported):
      // starts true; an OBJECT's every entry either narrows an "encoding"
      // key to a utf8-spelled string or (any other key, or a
      // non-utf8-spelled encoding) clears utf8; a bare STRING opts value
      // is utf8 iff it IS "utf8"/"utf-8"; anything else present clears it.
      c.i32Const(1);
      c.localSet(UTF8);
      c.localGet(OPTS);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.ifVoid();
      c.localGet(OPTS);
      c.structGet(dynT, DYN_REF);
      c.refCast(objT);
      const OBJV = 8;
      c.localSet(OBJV);
      c.localGet(OBJV);
      c.structGet(objT, OBJ_LEN);
      c.localSet(N);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      c.localGet(OBJV);
      c.structGet(objT, OBJ_ENTRIES);
      c.localGet(I);
      c.arrayGet(entries);
      c.localTee(E);
      c.structGet(entryT, ENTRY_KEY);
      this.pushLitAsStr(c, "encoding");
      c.call(this.deps.strEq());
      c.ifVoid();
      c.localGet(E);
      c.structGet(entryT, ENTRY_VALUE);
      this.deps.guardCell(c);
      c.localSet(ENCV);
      c.localGet(ENCV);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.STR);
      c.i32Eq();
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.localSet(UTF8);
      c.else_();
      c.localGet(ENCV);
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, this.deps.strType());
      this.pushLitAsStr(c, "utf8");
      c.call(this.deps.strEq());
      c.localGet(ENCV);
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, this.deps.strType());
      this.pushLitAsStr(c, "utf-8");
      c.call(this.deps.strEq());
      c.i32Or();
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.localSet(UTF8);
      c.end();
      c.end();
      c.else_();
      c.i32Const(0);
      c.localSet(UTF8);
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.else_();
      c.localGet(OPTS);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.STR);
      c.i32Eq();
      c.ifVoid();
      c.localGet(OPTS);
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, this.deps.strType());
      this.pushLitAsStr(c, "utf8");
      c.call(this.deps.strEq());
      c.localGet(OPTS);
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, this.deps.strType());
      this.pushLitAsStr(c, "utf-8");
      c.call(this.deps.strEq());
      c.i32Or();
      c.localSet(UTF8);
      c.else_();
      c.localGet(OPTS);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.localGet(OPTS);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.NULL);
      c.i32Eq();
      c.i32Or();
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.localSet(UTF8);
      c.end();
      c.end();
      c.end();

      // (4) the gate: !utf8 || prefix is not a plain string -> the fence.
      c.localGet(UTF8);
      c.i32Eqz();
      c.localGet(PREFIX);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.STR);
      c.i32Ne();
      c.i32Or();
      c.ifVoid();
      this.deps.fence(c, (cc) => cc.localGet(FENCE), "");
      c.refNull(this.deps.strType());
      c.return_();
      c.end();

      c.localGet(PREFIX);
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, this.deps.strType());
      c.call(this.deps.mkdtempSyncHelper());
      this.mb.setBody(idx, [I32, I32, I32, this.deps.entryRef(), this.deps.dynRef(), this.deps.objRef()], c.bytes());
    });
  },
} satisfies ThisType<FsLaddersBuilder> & PartMethods;

declare module "../fs-ladders.js" {
  interface FsLaddersBuilder {
    mkdtempChk: (typeof fslMkdtempPart)["mkdtempChk"];
    mkdtempSyncChk: (typeof fslMkdtempPart)["mkdtempSyncChk"];
  }
}
