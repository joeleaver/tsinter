/* invokeRaw's OBJ arm (dynb/invoke-raw.ts runs it after objProtoForms, obj-proto.ts). */
import type { Code } from "../../code.js";
import { DK, DYN_KIND, OBJ_PROTO } from "../layout.js";
import type { DynBuilder } from "../../dyn.js";
import type { InvokeProtoFrame } from "./frame.js";

// OBJ: the OWN member calls — own properties shadow prototypes in
// JS too, so this arm exists for every name. C binds the
// receiver through the ambient-`this` window for the call
// (scr_dyn_invoke.c:358-363 — `scr_dyn_this_push_dyn(recv)`
// around `scr_dyn_call`, unconditionally popped after); ported
// below via thisPush/thisPop, R staging callFn()'s result across
// the pop the way C's local `r` does.
/** OBJ: the receiver's own member called, else the URL / RegExp / error / Object.prototype
 * answers, else is-not-a-function. */
export function emitObjArm(this: DynBuilder, o: InvokeProtoFrame): void {
  const { method, dynT, c, K, R, S, M, argAt, throwNotFn, objProtoCall, objProto } = o;
  this.arm(c, K, [DK.OBJ], () => {
    if (this.urlLive && (method === "toString" || method === "toJSON")) {
      // Unit I: a URL's toString/toJSON (its only methods) answer its
      // href; any other name takes the ordinary object ladder below
      // (Object.prototype's, else "<x> is not a function").
      this.objPayload(c, (x) => x.localGet(0));
      c.refTest(this.objUrlT());
      c.ifVoid();
      this.boxStr(c, (x) => {
        this.objPayload(x, (y) => y.localGet(0));
        x.call(this.urlHref());
      });
      c.return_();
      c.end();
    }
    if (this.regexLive && ["test", "exec", "toString", "compile"].includes(method)) {
      // Unit F1: an island RegExp's own methods. test is the typed
      // RegExp.prototype.test (RegExpBuiltinExec: a global or sticky
      // regex reads and moves the value's own lastIndex); exec (its
      // result array carries index/input/groups, which a dyn array
      // cannot hold) and compile fence by name.
      const reT = this.deps.regex!.reType();
      const pushRe = (x: Code): void => {
        this.objPayload(x, (y) => y.localGet(0));
        x.refCast(this.objRegexT());
        x.structGet(this.objRegexT(), this.objPayloadSlot());
        x.refCast(reT);
      };
      this.objPayload(c, (x) => x.localGet(0));
      c.refTest(this.objRegexT());
      c.ifVoid();
      if (method === "toString") {
        this.boxStr(c, (x) => {
          this.objPayload(x, (y) => y.localGet(0));
          x.call(this.regexStr());
        });
        c.return_();
      } else if (method === "test") {
        argAt(0);
        c.call(this.toStr());
        c.localSet(S);
        this.boxBool(c, (x) => {
          pushRe(x);
          x.localGet(S);
          x.call(this.deps.regex!.test());
        });
        c.return_();
      } else {
        this.deps.fence(c, (x) =>
          this.deps.lit(x, `'RegExp.prototype.${method}' on an island value is not supported yet`));
        c.refNull(dynT);
        c.return_();
      }
      c.end();
    }
    this.objPayload(c, (x) => x.localGet(0));
    this.deps.lit(c, method);
    if (this.accessorsLive || this.protoLinkLive) {
      // Unit A2: the method member is looked up along the prototype
      // chain, and an accessor member is read through its getter
      // first (`o.m()` with `get m()` calls what the getter answers).
      c.call(this.memberLookup());
      c.localTee(M);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      this.resolveCellInto(c, 0, M, (x) => x.refNull(dynT));
      c.end();
      c.localGet(M);
    } else {
      c.call(this.objGet());
    }
    c.localSet(M);
    // GH #191: a mirrored error's own method (or member) of that name.
    if (this.deps.errView !== undefined) {
      c.localGet(M);
      c.refIsNull();
      c.ifVoid();
      this.objPayload(c, (x) => x.localGet(0));
      this.deps.lit(c, method);
      c.call(this.errLiveMemberCall());
      c.localSet(M);
      c.end();
    }
    c.localGet(M);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(M);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.FUNC);
    c.i32Eq();
    c.ifVoid();
    c.localGet(0);
    c.call(this.thisPush());
    c.localGet(M);
    c.localGet(1);
    c.localGet(2);
    c.call(this.callFn());
    c.localSet(R);
    c.call(this.thisPop());
    c.localGet(R);
    c.return_();
    c.end();
    c.end();
    // S138: a method an Error subclass declares, which its encoding
    // lacks (any other name keeps the answers below).
    if (this.deps.errProtoDeclares !== undefined) {
      c.localGet(M);
      c.refIsNull();
      c.ifVoid();
      this.objPayload(c, (x) => x.localGet(0));
      this.deps.lit(c, method);
      c.call(this.errProtoFence());
      c.end();
    }
    if (objProto) {
      // No own member, and a prototype to inherit from: every proto
      // code but null-prototype's reaches Object.prototype (a Map
      // stand-in through Map.prototype, which declares none of
      // these names).
      c.localGet(M);
      c.refIsNull();
      c.ifVoid();
      this.objPayload(c, (x) => x.localGet(0));
      c.structGet(this.objT(), OBJ_PROTO);
      this.protoIsNull(c);
      c.i32Eqz();
      c.ifVoid();
      objProtoCall();
      c.return_();
      c.end();
      c.end();
    }
    throwNotFn();
  });
}
