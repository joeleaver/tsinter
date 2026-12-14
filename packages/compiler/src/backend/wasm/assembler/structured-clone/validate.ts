/* Assembler part: structuredClone's option check (INC-27 U5), Node's
 * checks in its order, and the WebIDL object test over a dyn box.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { DK, DYN_KIND } from "../../dynb/layout.js";
import { Code } from "../../code.js";
import { I32 } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const structuredCloneValidatePart = {
  /** %w.sc.validate(options) — Node's option checks, in its order:
   * undefined/null → none; a primitive → the dictionary TypeError; an
   * object's `transfer` member absent/undefined → none; not an array → the
   * sequence TypeError; a member that is not an object → the indexed
   * TypeError; otherwise a non-empty list → DataCloneError (nothing this
   * tier holds is transferable). Leaves the error in the cell. */
  scValidateHelper(): number {
    if (this.scValidateFunc !== null) return this.scValidateFunc;
    const dyn = this.dyn;
    const dynT = dyn.dynT();
    const idx = this.mb.declareFunc(this.mb.funcType([dyn.dynRef()], []), "%w.sc.validate");
    this.scValidateFunc = idx;
    const c = new Code();
    const K = 1;
    const T = 2;
    const A = 3;
    const N = 4;
    const I = 5;
    const X = 6;
    const typeErr = (push: (x: Code) => void): void => {
      this.emitSetCellError(c, "%TypeError", "TypeError", push, "ERR_INVALID_ARG_TYPE");
      c.return_();
    };
    c.localGet(0);
    c.structGet(dynT, DYN_KIND);
    c.localTee(K);
    c.i32Const(DK.UNDEF);
    c.i32Eq();
    c.localGet(K);
    c.i32Const(DK.NULL);
    c.i32Eq();
    c.i32Or();
    c.ifVoid();
    c.return_();
    c.end();
    c.localGet(K);
    c.i32Const(DK.BOOL);
    c.i32Eq();
    c.localGet(K);
    c.i32Const(DK.NUM);
    c.i32Eq();
    c.i32Or();
    c.localGet(K);
    c.i32Const(DK.STR);
    c.i32Eq();
    c.i32Or();
    c.ifVoid();
    typeErr((x) => this.pushStrLitInto(x, "Failed to execute 'structuredClone': Options cannot be converted to a dictionary"));
    c.end();
    // Any other object is a dictionary; only a plain object can carry a
    // `transfer` member on this tier.
    c.localGet(K);
    c.i32Const(DK.OBJ);
    c.i32Ne();
    c.ifVoid();
    c.return_();
    c.end();
    dyn.objPayload(c, (x) => x.localGet(0));
    this.pushStrLitInto(c, "transfer");
    c.call(dyn.objGet());
    c.localTee(T);
    c.refIsNull();
    c.ifVoid();
    c.return_();
    c.end();
    c.localGet(T);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.UNDEF);
    c.i32Eq();
    c.ifVoid();
    c.return_();
    c.end();
    c.localGet(T);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.ARR);
    c.i32Ne();
    c.ifVoid();
    typeErr((x) => this.pushStrLitInto(x, "Failed to execute 'structuredClone': transfer in Options cannot be converted to sequence."));
    c.end();
    dyn.arrPayload(c, (x) => x.localGet(T));
    c.localSet(A);
    dyn.arrLen(c, (x) => x.localGet(A));
    c.localTee(N);
    c.i32Eqz();
    c.ifVoid();
    c.return_();
    c.end();
    c.i32Const(0);
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(N);
    c.i32GeU();
    c.brIf(1);
    dyn.arrGet(c, (x) => x.localGet(A), (x) => x.localGet(I));
    c.localTee(X);
    c.refIsNull();
    c.ifResult(I32);
    c.i32Const(0);
    c.else_();
    this.emitDynIsObjectInto(c, X);
    c.end();
    c.i32Eqz();
    c.ifVoid();
    typeErr((x) => {
      this.pushStrLitInto(x, "Failed to execute 'structuredClone': transfer in Options[");
      x.localGet(I);
      x.f64ConvertI32U();
      x.call(this.f64ToStrHelper());
      x.call(this.concatHelper());
      this.pushStrLitInto(x, "] is not an object.");
      x.call(this.concatHelper());
    });
    c.end();
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    this.emitSetCellError(c, "%DOMException", "DataCloneError", (x) => this.pushStrLitInto(x, "Found invalid value in transferList."), null);
    this.mb.setBody(idx, [I32, dyn.dynRef(), dyn.arrRef(), I32, I32, dyn.dynRef()], c.bytes());
    return idx;
  },

  /** Push i32: is the dyn box in local `slot` a JS OBJECT (WebIDL's
   * `object` type — anything but a primitive)? */
  emitDynIsObjectInto(c: Code, slot: number): void {
    const dynT = this.dyn.dynT();
    const kinds = [DK.OBJ, DK.ARR, DK.FUNC, DK.BYTES, DK.PROMISE];
    kinds.forEach((k, i) => {
      c.localGet(slot);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(k);
      c.i32Eq();
      if (i > 0) c.i32Or();
    });
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    scValidateHelper: (typeof structuredCloneValidatePart)["scValidateHelper"];
    emitDynIsObjectInto: (typeof structuredCloneValidatePart)["emitDynIsObjectInto"];
  }
}
