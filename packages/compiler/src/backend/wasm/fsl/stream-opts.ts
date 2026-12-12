/* FsLaddersBuilder part: the createReadStream/createWriteStream options
 * ladder (options shape, encoding, options.fd, path).
 *
 * Installed on FsLaddersBuilder.prototype by installPart (fs-ladders.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import { DK, DYN_KIND, DYN_NUM, DYN_REF } from "../dynb/layout.js";
import type { FsLaddersBuilder } from "../fs-ladders.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const fslStreamOptsPart = {
  /** fs.streamOptsChk(path, opts, fence) -> void (scr_fs_stream_opts_chk,
   * :652). *** D2: a NEW leading options-shape guard, built per the
   * sealed brief's own instruction ("the wasm arm builds Node's") ***:
   * opts present, not a string, not an object -> ERR_INVALID_ARG_TYPE
   * "options". Then assertEncoding; options.fd (object opts only, when
   * present): type then range [0,2147483647] named "fd"; else path;
   * then the fence. */
  streamOptsChk(): number {
    return this.cached("streamOptsChk", [this.deps.dynRef(), this.deps.dynRef(), this.deps.strRef()], [], (idx) => {
      const c = new Code();
      const PATH = 0;
      const OPTS = 1;
      const FENCE = 2;
      const K = 3;
      const dynT = this.deps.dynT();
      const objT = this.deps.objT();

      // (0) D2's options-shape guard.
      c.localGet(OPTS);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      c.localGet(K);
      c.i32Const(DK.UNDEF);
      c.i32Ne();
      c.localGet(K);
      c.i32Const(DK.NULL);
      c.i32Ne();
      c.i32And();
      c.localGet(K);
      c.i32Const(DK.STR);
      c.i32Ne();
      c.i32And();
      c.localGet(K);
      c.i32Const(DK.OBJ);
      c.i32Ne();
      c.i32And();
      c.ifVoid();
      this.throwArgType(c, "options", "one of type string or object", (cc) => cc.localGet(OPTS));
      c.return_();
      c.end();

      // (1) assertEncoding.
      c.localGet(OPTS);
      c.call(this.assertEncoding());
      c.i32Eqz();
      c.ifVoid();
      c.return_();
      c.end();

      // (2) options.fd, when opts is an OBJECT and the member is present.
      const FD = 4;
      c.i32Const(0);
      c.localSet(FD); // 0 = "fd" absent, sentinel handled by refIsNull below
      c.localGet(K);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.ifVoid();
      c.localGet(OPTS);
      c.structGet(dynT, DYN_REF);
      c.refCast(objT);
      this.pushLitAsStr(c, "fd");
      c.call(this.deps.objGet());
      const FDV = 5;
      c.localSet(FDV);
      c.localGet(FDV);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(FDV);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.localGet(FDV);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.NULL);
      c.i32Eq();
      c.i32Or();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(FDV);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.NUM);
      c.i32Ne();
      c.ifVoid();
      this.deps.setCellError(
        c,
        "%TypeError",
        "TypeError",
        (cc) => {
          this.deps.pushStrLit(cc, `The "options.fd" property must be of type number or an instance of FileHandle. Received `);
          cc.localGet(FDV);
          cc.call(this.deps.specificType());
          cc.call(this.deps.concat());
        },
        "ERR_INVALID_ARG_TYPE",
      );
      c.return_();
      c.end();
      c.localGet(FDV);
      c.structGet(dynT, DYN_NUM);
      const FDN = 6;
      c.localSet(FDN);
      c.localGet(FDN);
      c.f64Const(0);
      c.f64Lt();
      c.localGet(FDN);
      c.f64Const(2147483647);
      c.f64Gt();
      c.localGet(FDN);
      c.localGet(FDN);
      c.f64Ne();
      c.i32Or();
      c.i32Or();
      c.ifVoid();
      this.deps.setCellError(
        c,
        "%RangeError",
        "RangeError",
        (cc) => {
          this.deps.pushStrLit(cc, `The value of "fd" is out of range. It must be >= 0 && <= 2147483647. Received `);
          cc.localGet(FDN);
          cc.call(this.deps.numReceived());
          cc.call(this.deps.concat());
        },
        "ERR_OUT_OF_RANGE",
      );
      c.return_();
      c.end();
      c.i32Const(1);
      c.localSet(FD); // fd WAS present and validated
      c.end(); // closes "FDV not (UNDEF|NULL)"
      c.end(); // closes "FDV not null"
      c.end(); // closes "K==OBJ"

      // (3) else path (only when no fd member was present at all).
      c.localGet(FD);
      c.i32Eqz();
      c.ifVoid();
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
      c.end();

      this.deps.fence(c, (cc) => cc.localGet(FENCE), "");
      this.mb.setBody(idx, [I32, I32, this.deps.dynRef(), F64], c.bytes());
    });
  },
} satisfies ThisType<FsLaddersBuilder> & PartMethods;

declare module "../fs-ladders.js" {
  interface FsLaddersBuilder {
    streamOptsChk: (typeof fslStreamOptsPart)["streamOptsChk"];
  }
}
