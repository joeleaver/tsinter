/* Object.prototype's call (dynb/invoke-raw.ts builds InvokeProtoFrame from it after prologue.ts). */
import { I32 } from "../../module.js";
import { DK, DYN_KIND } from "../layout.js";
import { OBJPROTO_METHODS } from "../names.js";
import { fnOwnEnumerable } from "../fn-set.js";
import type { DynBuilder } from "../../dyn.js";
import type { InvokeFrame, ObjProtoForms } from "./frame.js";
import { argKeyText } from "../bytes-proto-text.js";

/** Object.prototype's call over receiver 0 (objProtoCall) and whether `method` is one of its
 * names (objProto); the OBJ arm and the inherited arms read both from InvokeProtoFrame. Emits
 * nothing itself. */
export function objProtoForms(this: DynBuilder, f: InvokeFrame): ObjProtoForms {
  const { method, dynT, c, K, R, S, M, argAt, bailIfPending } = f;
  /** Board #191: Object.prototype's `method` over receiver 0,
   * leaving the dyn result. Every own member is enumerable on the
   * tree except an array's or a string's `length` and a function's
   * `name` / `length` (hasOwn's arms), so propertyIsEnumerable is
   * hasOwn minus those; the tree has no prototype objects, so
   * isPrototypeOf is always false; valueOf is ToObject(this), the
   * receiver itself. */
  const objProtoCall = (): void => {
    // GH #238 (review): an error prototype's Object.prototype methods
    // (toString, toLocaleString, isPrototypeOf, ...) are its own
    // chain's in Node — Error.prototype.toString among them.
    this.errProtoGuard(c, (x) => x.localGet(0), "calling an Object.prototype method on");
    if (method === "valueOf") {
      c.localGet(0);
      return;
    }
    if (method === "isPrototypeOf") {
      this.boxBool(c, (x) => x.i32Const(0));
      return;
    }
    if (method === "toLocaleString") {
      // GH #134: Object.prototype.toLocaleString is
      // `this.toString()`, the member's own answer (any value) when
      // there is a toString member to find.
      this.primMemberInto(c, 0, M, "toString", (x) => x.refNull(dynT));
      c.localGet(M);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(M);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.i32Eqz();
      c.ifVoid();
      // V8's typed "<rendering> is not a function" is not built here.
      this.deps.fence(c, (x) => this.deps.lit(x, "toLocaleString over an object whose toString member is not a function is not supported yet"));
      c.refNull(dynT);
      c.return_();
      c.end();
      c.localGet(0);
      c.call(this.thisPush());
      c.localGet(M);
      c.i32Const(0);
      c.i32Const(0);
      c.arrayNewDefault(this.deps.arrVec().bufType);
      c.structNew(this.deps.arrVec().struct);
      this.deps.lit(c, "toString");
      c.call(this.callFn());
      c.localSet(R);
      c.call(this.thisPop());
      c.localGet(R);
      c.return_();
      c.end();
    }
    if (method === "toLocaleString" || method === "toString") {
      // OBJ only (OBJPROTO_METHODS' doc): this.toString(), which on
      // the tree is the ToString conversion (no toString member to
      // find here — invoke's own-member rung and the block above
      // answer that).
      c.localGet(0);
      c.call(this.toStr());
      c.localSet(S);
      bailIfPending();
      this.boxStr(c, (x) => x.localGet(S));
      return;
    }
    // hasOwnProperty / propertyIsEnumerable: ToPropertyKey(key).
    argAt(0);
    c.call(argKeyText(this));
    c.localSet(S);
    bailIfPending();
    if (method === "propertyIsEnumerable" && this.objModelLive) {
      // Units U3 + U4: a plain object's own property answers its
      // own enumerable attribute (a defineProperty'd key may be
      // hidden).
      c.localGet(K);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.ifVoid();
      c.localGet(0);
      c.localGet(S);
      c.call(this.om.ownDesc());
      c.localTee(M);
      c.refIsNull();
      c.ifVoid();
      c.refNull(dynT);
      c.return_();
      c.end();
      this.boxBool(c, (x) => {
        x.localGet(M);
        x.structGet(dynT, DYN_KIND);
        x.i32Const(DK.UNDEF);
        x.i32Eq();
        x.ifResult(I32);
        x.i32Const(0);
        x.else_();
        x.localGet(M);
        this.deps.lit(x, "enumerable");
        x.i32Const(0);
        x.call(this.keyGet());
        x.call(this.truthy());
        x.end();
      });
      c.return_();
      c.end();
    }
    if (method === "propertyIsEnumerable") {
      // A function: only what its own table holds as enumerable.
      c.localGet(K);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.ifVoid();
      this.boxBool(c, (x) => {
        x.localGet(0);
        x.localGet(S);
        x.call(fnOwnEnumerable(this));
      });
      c.return_();
      c.end();
    }
    this.boxBool(c, (x) => {
      x.localGet(0);
      x.localGet(S);
      x.call(this.hasOwn());
      if (method === "propertyIsEnumerable") {
        // hasOwn AND NOT an array's or string's `length`.
        this.pushIsLength(x, (y) => y.localGet(S));
        x.localGet(K);
        x.i32Const(DK.ARR);
        x.i32Eq();
        x.localGet(K);
        x.i32Const(DK.STR);
        x.i32Eq();
        x.i32Or();
        x.i32And();
        if (this.tplLive) {
          // S080 / unit A2: a tag call's strings array owns `raw`,
          // non-enumerable.
          x.localGet(0);
          x.refTest(this.tplT());
          x.localGet(S);
          this.deps.lit(x, "raw");
          x.call(this.deps.strEq());
          x.i32And();
          x.i32Or();
        }
        x.i32Eqz();
        x.i32And();
      }
    });
  };
  const objProto = OBJPROTO_METHODS.has(method);
  return { objProtoCall, objProto };
}
