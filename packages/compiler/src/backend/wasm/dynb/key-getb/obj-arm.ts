/* %w.dyn.keyGet's OBJ arm (dynb/key-get.ts runs it after the prelude). */
import { DK, DYN_REF, OBJ_PROTO_MAP } from "../layout.js";
import type { DynBuilder } from "../../dyn.js";
import type { KeyGetFrame } from "./frame.js";

/** The OBJ arm: own members, then the prototype chain and accessors. */
export function emitObjArm(this: DynBuilder, f: KeyGetFrame): void {
  const { c, dynT, K, M } = f;
  // Objects answer their own members — and, unit A2, their
  // prototypes' where a link exists, with an accessor member read
  // through its getter (`this` = the receiver, wherever on the
  // chain the getter lives).
  this.arm(c, K, [DK.OBJ], () => {
    // GH #238: so do the error prototype objects.
    this.errProtoGuard(c, (x) => x.localGet(0), "reading a member of");
    if (this.objModelLive) {
      // Units U3 + U4: the Object.prototype stand-in models only its
      // identity; a member read through it stops by name.
      c.localGet(0);
      c.structGet(dynT, DYN_REF);
      c.call(this.om.objectProto());
      c.structGet(dynT, DYN_REF);
      c.refEq();
      c.ifVoid();
      this.deps.fence(c, (x) => this.deps.lit(x, "reading a member of Object.prototype held as a dynamic value is not supported yet"));
      c.refNull(dynT);
      c.return_();
      c.end();
    }
    // GH #137: an encoding's marker reads as the plain `true` (its
    // link stays inside the encoding).
    c.localGet(1);
    c.arrayLen();
    c.i32Const(6);
    c.i32Eq();
    c.ifVoid();
    c.localGet(1);
    this.deps.lit(c, "%error");
    c.call(this.deps.strEq());
    c.ifVoid();
    this.objPayload(c, (x) => x.localGet(0));
    c.call(this.errLinkOf());
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.globalGet(this.boolGlobal(true));
    c.return_();
    c.end();
    c.end();
    c.end();
    // GH #137: an error's encoding reads `name` / `message` off the
    // error itself (errWriteThrough keeps the two in step): a typed
    // write lands there without touching the encoding. GH #191: a
    // mirrored error's every own member reads live too.
    if (this.deps.errView !== undefined) {
      c.i32Const(1);
    } else {
      c.localGet(1);
      c.arrayLen();
      c.i32Const(4);
      c.i32Eq();
      c.localGet(1);
      c.arrayLen();
      c.i32Const(7);
      c.i32Eq();
      c.i32Or();
    }
    c.ifVoid();
    this.objPayload(c, (x) => x.localGet(0));
    c.localGet(1);
    c.call(this.errLiveMember());
    c.localTee(M);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(M);
    c.return_();
    c.end();
    c.end();
    if (this.regexLive) {
      // Unit F1: an island RegExp's own accessors and fenced
      // prototype functions come first.
      this.objPayload(c, (x) => x.localGet(0));
      c.refTest(this.objRegexT());
      c.ifVoid();
      this.objPayload(c, (x) => x.localGet(0));
      c.localGet(1);
      c.call(this.regexKey());
      c.localTee(M);
      c.refIsNull();
      c.i32Eqz();
      c.globalGet(this.deps.excKind());
      c.i32Or();
      c.ifVoid();
      c.localGet(M);
      c.return_();
      c.end();
      c.end();
    }
    if (this.builtinTablesLive) {
      // GH #183/#185: an untyped Map's `size` getter reads its table.
      c.localGet(0);
      c.call(this.builtinOf());
      c.i32Const(OBJ_PROTO_MAP);
      c.i32Eq();
      c.ifVoid();
      c.localGet(1);
      this.deps.lit(c, "size");
      c.call(this.deps.strEq());
      c.ifVoid();
      c.localGet(0);
      c.call(this.builtinTableFn());
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      this.boxSureNum(c, (x) => {
        x.localGet(0);
        x.call(this.builtinTableFn());
        x.refCastNull(this.deps.builtinTables!.mapT());
        x.call(this.deps.builtinTables!.mapFn("size"));
      });
      c.return_();
      c.end();
      c.end();
      c.end();
      // ...and its prototype methods read as their function values.
      c.localGet(0);
      c.localGet(1);
      c.call(this.builtinMember());
      c.localTee(M);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(M);
      c.return_();
      c.end();
    }
    if (this.urlLive) {
      // Unit I: a URL's modeled getters, and its fenced members.
      this.objPayload(c, (x) => x.localGet(0));
      c.refTest(this.objUrlT());
      c.ifVoid();
      this.objPayload(c, (x) => x.localGet(0));
      c.localGet(1);
      c.call(this.urlKey());
      c.localTee(M);
      c.refIsNull();
      c.i32Eqz();
      c.globalGet(this.deps.excKind());
      c.i32Or();
      c.ifVoid();
      c.localGet(M);
      c.return_();
      c.end();
      c.end();
    }
    this.objPayload(c, (x) => x.localGet(0));
    c.localGet(1);
    c.call(this.accessorsLive || this.protoLinkLive ? this.memberLookup() : this.objGet());
    c.localTee(M);
    c.refIsNull();
    c.ifResult(this.dynRef());
    // S138: a prototype member an Error subclass's encoding lacks.
    if (this.deps.errProtoDeclares !== undefined) {
      this.objPayload(c, (x) => x.localGet(0));
      c.localGet(1);
      c.call(this.errProtoFence());
    }
    c.globalGet(this.undefinedGlobal());
    c.else_();
    this.resolveCellInto(c, 0, M, (x) => x.refNull(dynT));
    c.localGet(M);
    c.end();
  });
}
