/* ObjModel part: [[Set]], with the receiver's printed name in V8's
 * write errors (ctorNameOf, ctorName) and the strict/sloppy rejection.
 *
 * Installed on ObjModel.prototype by installPart (objmodel.ts). */
import { DK, DYN_KIND, DYN_REF, ENTRY_VALUE } from "../dynb/layout.js";
import { Code } from "../code.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { I32 } from "../module.js";
import { F_RO, OF_NONEXT } from "./layout.js";
import type { ObjModel } from "../objmodel.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const omSetPart = {
  /* ── the receiver's printed name in V8's write errors ───────────────── */

  /** %w.om.ctorNameOf(obj box) → "#<Name>" — V8's receiver spelling in
   * "Cannot assign to read only property 'x' of object '#<Object>'". */
  ctorNameOf(): number {
    return this.fn("ctorNameOf", [this.d.dynRef()], [this.strRef()], [this.strRef()], (c) => {
      const N = 1;
      c.localGet(0);
      c.call(this.ctorName());
      c.localTee(N);
      c.refIsNull();
      c.ifResult(this.strRef());
      this.lit(c, "#<Object>");
      c.else_();
      this.lit(c, "#<");
      c.localGet(N);
      this.concat(c);
      this.lit(c, ">");
      this.concat(c);
      c.end();
    });
  },

  /** %w.om.ctorName(box) → the name of the first `constructor` an OBJ's
   * prototype chain owns (as inspect and V8 find it), or null for
   * Object / none. */
  ctorName(): number {
    const dynT = this.d.dynT();
    const L = this.d.objLinkedT();
    return this.fn("ctorName", [this.d.dynRef()], [this.strRef()], [this.d.dynRef(), this.d.entryRef(), this.d.dynRef(), I32, this.strRef()], (c) => {
      const P = 1;
      const E = 2;
      const F = 3;
      const GUARD = 4;
      const N = 5;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Ne();
      c.ifVoid();
      c.refNull(this.k.deps.strType());
      c.return_();
      c.end();
      c.localGet(0);
      c.call(this.protoBox());
      c.localSet(P);
      c.block();
      c.loop();
      c.localGet(P);
      c.refIsNull();
      c.brIf(1);
      c.localGet(GUARD);
      c.i32Const(1000);
      c.i32GtU();
      c.brIf(1);
      c.localGet(GUARD);
      c.i32Const(1);
      c.i32Add();
      c.localSet(GUARD);
      c.localGet(P);
      c.structGet(dynT, DYN_REF);
      c.refCast(this.d.objT());
      this.lit(c, "constructor");
      c.call(this.ownEntry());
      c.localTee(E);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(E);
      c.structGet(this.d.entryT(), ENTRY_VALUE);
      c.localTee(F);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.ifVoid();
      // its `name` as a read sees it (a defined own `name` first)
      c.localGet(F);
      this.lit(c, "name");
      c.i32Const(0);
      c.call(this.d.keyGet());
      c.localTee(P);
      c.refIsNull();
      c.ifVoid();
      c.refNull(this.k.deps.strType());
      c.return_();
      c.end();
      c.localGet(P);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.STR);
      c.i32Ne();
      c.ifVoid();
      c.refNull(this.k.deps.strType());
      c.return_();
      c.end();
      c.localGet(P);
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, this.k.deps.strType());
      c.localTee(N);
      c.refIsNull();
      c.ifVoid();
      c.refNull(this.k.deps.strType());
      c.return_();
      c.end();
      // an anonymous constructor (and Object's own) names nothing
      c.localGet(N);
      this.lit(c, "");
      c.call(this.k.deps.strEq());
      c.localGet(N);
      this.lit(c, "Object");
      c.call(this.k.deps.strEq());
      c.i32Or();
      c.ifVoid();
      c.refNull(this.k.deps.strType());
      c.return_();
      c.end();
      c.localGet(N);
      c.return_();
      c.end();
      c.refNull(this.k.deps.strType());
      c.return_();
      c.end();
      c.localGet(P);
      c.call(this.protoBox());
      c.localSet(P);
      c.br(0);
      c.end();
      c.end();
      void L;
      c.refNull(this.k.deps.strType());
    });
  },

  /* ── [[Set]] ────────────────────────────────────────────────────────── */

  /** The rejection of a write: a TypeError in strict code (the message the
   * caller pushes), nothing in sloppy code. The caller returns after. */
  reject(c: Code, push: (c: Code) => void, sloppyLocal?: number): void {
    if (sloppyLocal !== undefined) c.localGet(sloppyLocal);
    else c.globalGet(this.sloppyGlobal());
    c.i32Eqz();
    c.ifVoid();
    this.throwType(c, push);
    c.end();
  },

  /** %w.om.set(recvBox, key, value) — [[Set]] on an OBJ receiver: an own
   * data property (writable) is replaced, an own or inherited accessor
   * runs its setter, a read-only one (own or inherited) or a new key on a
   * non-extensible object is rejected; else the key appends. */
  set(): number {
    const dynT = this.d.dynT();
    const entryT = this.d.entryT();
    const L = this.d.objLinkedT();
    return this.fn(
      "set",
      [this.d.dynRef(), this.strRef(), this.d.dynRef()],
      [],
      [this.d.objRef(), I32, this.d.entryRef(), this.d.dynRef(), I32, I32],
      (c) => {
        const O = 3;
        const IDX = 4;
        const E = 5;
        const P = 6;
        const OWN = 7;
        const SL = 8;
        c.globalGet(this.sloppyGlobal());
        c.localSet(SL);
        c.i32Const(0);
        c.globalSet(this.sloppyGlobal());
        this.d.objPayload(c, (x) => x.localGet(0));
        c.localSet(O);
        c.i32Const(1);
        c.localSet(OWN);
        c.localGet(0);
        c.localSet(P);
        c.block();
        c.loop();
        this.d.objPayload(c, (x) => x.localGet(P));
        c.localGet(1);
        c.call(this.ownIdx());
        c.localTee(IDX);
        c.i32Const(-1);
        c.i32Ne();
        c.ifVoid();
        // Found on this object of the chain.
        this.d.objPayload(c, (x) => x.localGet(P));
        c.localSet(O);
        this.pushEntryAt(c, O, IDX);
        c.localTee(E);
        c.structGet(entryT, ENTRY_VALUE);
        this.d.isAccessorCell(c);
        c.ifVoid();
        c.localGet(0);
        c.localGet(E);
        c.structGet(entryT, ENTRY_VALUE);
        c.localGet(2);
        c.call(this.callSetter());
        c.i32Eqz();
        c.ifVoid();
        this.reject(c, (x) => {
          this.lit(x, "Cannot set property ");
          x.localGet(1);
          this.d.keyText(x);
          this.concat(x);
          this.lit(x, " of ");
          this.concat(x);
          x.localGet(0);
          x.call(this.ctorNameOf());
          this.concat(x);
          this.lit(x, " which has only a getter");
          this.concat(x);
        }, SL);
        c.end();
        c.return_();
        c.end();
        c.localGet(E);
        this.entryFlags(c);
        c.i32Const(F_RO);
        c.i32And();
        c.ifVoid();
        this.reject(c, (x) => {
          this.lit(x, "Cannot assign to read only property '");
          x.localGet(1);
          this.d.keyText(x);
          this.concat(x);
          this.lit(x, "' of object '");
          this.concat(x);
          x.localGet(0);
          x.call(this.ctorNameOf());
          this.concat(x);
          this.lit(x, "'");
          this.concat(x);
        }, SL);
        c.return_();
        c.end();
        c.localGet(OWN);
        c.ifVoid();
        // through objPutW: an error's encoding keeps name/message in step
        c.localGet(O);
        c.localGet(1);
        c.localGet(2);
        c.call(this.d.objPutW());
        c.return_();
        c.end();
        // An inherited writable data property: shadow it (fall out).
        c.br(2);
        c.end();
        c.localGet(P);
        c.call(this.protoBox());
        c.localTee(P);
        c.refIsNull();
        c.brIf(1);
        c.i32Const(0);
        c.localSet(OWN);
        c.br(0);
        c.end();
        c.end();
        this.d.objPayload(c, (x) => x.localGet(0));
        c.localTee(O);
        c.refTest(L);
        c.ifVoid();
        c.localGet(O);
        c.refCast(L);
        c.structGet(L, this.d.olProto() + 3);
        c.i32Const(OF_NONEXT);
        c.i32And();
        c.ifVoid();
        this.reject(c, (x) => {
          this.lit(x, "Cannot add property ");
          x.localGet(1);
          this.d.keyText(x);
          this.concat(x);
          this.lit(x, ", object is not extensible");
          this.concat(x);
        }, SL);
        c.return_();
        c.end();
        c.end();
        c.localGet(O);
        c.localGet(1);
        c.localGet(2);
        c.call(this.d.objPutW());
        void dynT;
        void entryT;
      },
    );
  },
} satisfies ThisType<ObjModel> & PartMethods;

declare module "../objmodel.js" {
  interface ObjModel {
    ctorNameOf: (typeof omSetPart)["ctorNameOf"];
    ctorName: (typeof omSetPart)["ctorName"];
    reject: (typeof omSetPart)["reject"];
    set: (typeof omSetPart)["set"];
  }
}
