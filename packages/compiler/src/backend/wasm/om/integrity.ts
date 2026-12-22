/* ObjModel part: integrity levels. Object.freeze, seal and
 * preventExtensions (integrity) and isFrozen, isSealed and
 * isExtensible (isIntegrity), with the tagged template's fence.
 *
 * Installed on ObjModel.prototype by installPart (objmodel.ts). */
import { DK, DYN_KIND, DYN_NUM, ENTRY_KEY, ENTRY_VALUE, OBJ_ENTRIES, OBJ_LEN, VIEW_F4 } from "../dynb/layout.js";
import { Code } from "../code.js";
import { emitTypedIntegrityHook } from "../dyn-typed-integrity.js";
import { F64 as F64T, I32 } from "../module.js";
import { F_RO, F_NC, OF_NONEXT } from "./layout.js";
import type { ObjModel } from "../objmodel.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const omIntegrityPart = {
  /** S080: a tag call's frozen strings array (or its frozen raw — a
   * `$dynTpl` box) in parameter 0 stops by name: its own-property table
   * (non-writable indices, the non-enumerable `raw`) is not modeled. */
  tplFence(c: Code, what: string, pushResult: (x: Code) => void): void {
    if (!this.d.tplLive) return;
    c.localGet(0);
    c.refTest(this.d.tplT());
    c.ifVoid();
    this.k.deps.fence(c, (x) => this.lit(x, `${what} on a tagged template's frozen strings array is not supported yet`));
    pushResult(c);
    c.return_();
    c.end();
  },

  /** A view's integrity accessor (VIEW_F4, frontend integrity-views.ts;
   * SEMANTICS.md S156) on the `$dyn` in parameter 0: when it is a view
   * with one, `F` (a `$dyn` scratch local) takes integ(q, k)'s answer
   * (null with an exception pending) and `onAnswer` runs; a view without
   * one runs `onNone`. `pushQ` pushes q (f64), `pushK` k (a string). */
  viewInteg(
    c: Code,
    F: number,
    pushQ: (c: Code) => void,
    pushK: (c: Code) => void,
    onAnswer: (c: Code) => void,
    onNone?: (c: Code) => void,
  ): void {
    this.d.isView(c, (x) => x.localGet(0));
    c.ifVoid();
    this.d.viewField(c, (x) => x.localGet(0), VIEW_F4);
    c.localTee(F);
    c.refIsNull();
    c.ifVoid();
    onNone?.(c);
    c.else_();
    c.localGet(F);
    this.d.boxSureNum(c, pushQ);
    this.d.boxStr(c, pushK);
    c.call(this.d.viewCall(2));
    c.localSet(F);
    onAnswer(c);
    c.end();
    c.end();
  },

  /** Leaves the f64 answer of the accessor call in `F` (0 when it threw:
   * the exception is pending, the caller's answer is not looked at). */
  viewIntegAnswer(c: Code, F: number): void {
    c.localGet(F);
    c.refIsNull();
    c.ifResult(F64T);
    c.f64Const(0);
    c.else_();
    c.localGet(F);
    c.structGet(this.d.dynT(), DYN_NUM);
    c.end();
  },

  /** isIntegrity's view arm: a view with an integrity accessor returns
   * its answer to query parameter 1 (1 or 0). */
  viewIntegrity(c: Code, F: number): void {
    this.viewInteg(c, F, (x) => {
      x.localGet(1);
      x.f64ConvertI32U();
    }, (x) => this.lit(x, ""), (x) => {
      this.viewIntegAnswer(x, F);
      x.f64Const(0);
      x.f64Ne();
      x.return_();
    });
  },

  /* ── integrity levels ───────────────────────────────────────────────── */

  /** %w.om.integrity(o, level) → o: 0 preventExtensions, 1 seal, 2 freeze. */
  integrity(): number {
    const dynT = this.d.dynT();
    const L = this.d.objLinkedT();
    const objT = this.d.objT();
    const entries = this.d.entriesArrayType();
    const entryT = this.d.entryT();
    return this.fn(
      "integrity",
      [this.d.dynRef(), I32],
      [this.d.dynRef()],
      [this.d.objRef(), I32, this.d.entryRef(), I32, I32, ...(this.d.viewsLive ? [this.d.dynRef()] : [])],
      (c) => {
        // S080: a tag call's strings array (and its raw) is already frozen.
        if (this.d.tplLive) {
          c.localGet(0);
          c.refTest(this.d.tplT());
          c.ifVoid();
          c.localGet(0);
          c.return_();
          c.end();
        }
      this.d.globalReflectGuard(c, (x) => x.localGet(0));
      this.d.errMirrorGuard(c, (x) => x.localGet(0), null, "Object.freeze, seal or preventExtensions");
        const O = 2;
        const I = 3;
        // GH #382: a typed array or DataView (dyn-typed-integrity.ts).
        emitTypedIntegrityHook(this.d, c, true, I);
        const E = 4;
        const F = 5;
        const IDX = 6;
        // SEMANTICS.md S156: a view raises its typed value's level through
        // its integrity accessor (q 3 + level); a view without one is a
        // type whose level the build could not carry.
        if (this.d.viewsLive) {
          this.viewInteg(c, 7, (x) => {
            x.localGet(1);
            x.f64ConvertI32U();
            x.f64Const(3);
            x.f64Add();
          }, (x) => this.lit(x, ""), (x) => {
            x.localGet(0);
            x.return_();
          }, (x) => {
            this.k.deps.fence(x, (y) => this.lit(y, "Object.freeze/seal/preventExtensions of a typed value shared into a dynamic slot is not supported yet for this type (SEMANTICS.md S156)"));
            x.localGet(0);
            x.return_();
          });
        }
        c.localGet(0);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.OBJ);
        c.i32Ne();
        c.ifVoid();
        c.localGet(0);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.ARR);
        c.i32Eq();
        c.localGet(0);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.FUNC);
        c.i32Eq();
        c.i32Or();
        c.ifVoid();
        this.k.deps.fence(c, (x) => this.lit(x, "Object.freeze/seal/preventExtensions of a dynamic array or function is not supported yet"));
        c.end();
        c.localGet(0);
        c.return_();
        c.end();
        this.d.objPayload(c, (x) => x.localGet(0));
        c.localTee(O);
        c.refTest(L);
        c.i32Eqz();
        c.ifVoid();
        this.k.deps.fence(c, (x) => this.lit(x, "Object.freeze/seal/preventExtensions of this kind of dynamic object is not supported yet"));
        c.localGet(0);
        c.return_();
        c.end();
        c.localGet(O);
        c.refCast(L);
        c.localGet(O);
        c.refCast(L);
        c.structGet(L, this.d.olProto() + 3);
        c.i32Const(OF_NONEXT);
        c.i32Or();
        c.structSet(L, this.d.olProto() + 3);
        // U8b: a shaped object is extensible.
        this.d.shapes.drop(c, (x) => x.localGet(O));
        c.localGet(1);
        c.i32Eqz();
        c.ifVoid();
        c.localGet(0);
        c.return_();
        c.end();
        const each = (pushN: (x: Code) => void, pushTable: (x: Code) => void, codeOf: (x: Code) => void): void => {
          this.forI(c, I, pushN, () => {
            pushTable(c);
            c.localGet(I);
            c.arrayGet(entries);
            c.localTee(E);
            this.entryFlags(c);
            c.i32Const(F_NC);
            c.i32Or();
            c.localGet(1);
            c.i32Const(2);
            c.i32Eq();
            c.localGet(E);
            c.structGet(entryT, ENTRY_VALUE);
            this.d.isAccessorCell(c);
            c.i32Eqz();
            c.i32And();
            c.ifResult(I32);
            c.i32Const(F_RO);
            c.else_();
            c.i32Const(0);
            c.end();
            c.i32Or();
            c.localSet(F);
            codeOf(c);
            c.localSet(IDX);
            this.setEntryAt(c, O, IDX, (x) => {
              x.localGet(E);
              x.structGet(entryT, ENTRY_KEY);
              x.localGet(E);
              x.structGet(entryT, ENTRY_VALUE);
              x.localGet(F);
              x.structNew(this.entryAT());
            });
          });
        };
        each((x) => { x.localGet(O); x.structGet(objT, OBJ_LEN); }, (x) => { x.localGet(O); x.structGet(objT, OBJ_ENTRIES); }, (x) => x.localGet(I));
        each(
          (x) => { x.localGet(O); x.refCast(L); x.structGet(L, this.d.olProto() + 2); },
          (x) => { x.localGet(O); x.refCast(L); x.structGet(L, this.d.olProto() + 1); },
          (x) => { x.i32Const(-2); x.localGet(I); x.i32Sub(); },
        );
        c.localGet(0);
      },
    );
  },

  /** %w.om.isIntegrity(o, level) → i32: 0 isExtensible, 1 isSealed, 2
   * isFrozen. */
  isIntegrity(): number {
    const dynT = this.d.dynT();
    const L = this.d.objLinkedT();
    const objT = this.d.objT();
    const entries = this.d.entriesArrayType();
    const entryT = this.d.entryT();
    const locals = [this.d.objRef(), I32, this.d.entryRef(), ...(this.d.viewIntegLive ? [this.d.dynRef()] : [])];
    return this.fn("isIntegrity", [this.d.dynRef(), I32], [I32], locals, (c) => {
        // S080: a tag call's strings array (and its raw) is frozen: sealed
        // and frozen, never extensible (level 0 asks extensibility).
        if (this.d.tplLive) {
          c.localGet(0);
          c.refTest(this.d.tplT());
          c.ifVoid();
          c.localGet(1);
          c.i32Const(0);
          c.i32Ne();
          c.return_();
          c.end();
        }
      this.d.globalReflectGuard(c, (x) => x.localGet(0));
      const O = 2;
      const I = 3;
      const E = 4;
      // GH #382: a typed array or DataView (dyn-typed-integrity.ts).
      emitTypedIntegrityHook(this.d, c, false, I);
      // SEMANTICS.md S156/S080: a view of an array type something freezes
      // answers from the array's level (its integ accessor, VIEW_F4).
      if (this.d.viewIntegLive) this.viewIntegrity(c, 5);
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Ne();
      c.ifVoid();
      // primitives: not extensible, sealed and frozen; arrays/functions
      // here are never sealed or frozen
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.ARR);
      c.i32Eq();
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.i32Or();
      c.ifResult(I32);
      c.localGet(1);
      c.i32Eqz();
      c.else_();
      c.localGet(1);
      c.i32Const(0);
      c.i32Ne();
      c.end();
      c.return_();
      c.end();
      this.d.objPayload(c, (x) => x.localGet(0));
      c.localTee(O);
      c.refTest(L);
      c.ifResult(I32);
      c.localGet(O);
      c.refCast(L);
      c.structGet(L, this.d.olProto() + 3);
      c.i32Const(OF_NONEXT);
      c.i32And();
      c.else_();
      c.i32Const(0);
      c.end();
      c.i32Eqz();
      c.ifVoid();
      // extensible
      c.localGet(1);
      c.i32Eqz();
      c.return_();
      c.end();
      c.localGet(1);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      const check = (pushN: (x: Code) => void, pushTable: (x: Code) => void): void => {
        this.forI(c, I, pushN, () => {
          pushTable(c);
          c.localGet(I);
          c.arrayGet(entries);
          c.localTee(E);
          this.entryFlags(c);
          c.i32Const(F_NC);
          c.i32And();
          c.i32Eqz();
          c.ifVoid();
          c.i32Const(0);
          c.return_();
          c.end();
          c.localGet(1);
          c.i32Const(2);
          c.i32Eq();
          c.ifVoid();
          c.localGet(E);
          c.structGet(entryT, ENTRY_VALUE);
          this.d.isAccessorCell(c);
          c.i32Eqz();
          c.localGet(E);
          this.entryFlags(c);
          c.i32Const(F_RO);
          c.i32And();
          c.i32Eqz();
          c.i32And();
          c.ifVoid();
          c.i32Const(0);
          c.return_();
          c.end();
          c.end();
        });
      };
      check((x) => { x.localGet(O); x.structGet(objT, OBJ_LEN); }, (x) => { x.localGet(O); x.structGet(objT, OBJ_ENTRIES); });
      check((x) => { x.localGet(O); x.refCast(L); x.structGet(L, this.d.olProto() + 2); }, (x) => { x.localGet(O); x.refCast(L); x.structGet(L, this.d.olProto() + 1); });
      c.i32Const(1);
    });
  },
} satisfies ThisType<ObjModel> & PartMethods;

declare module "../objmodel.js" {
  interface ObjModel {
    tplFence: (typeof omIntegrityPart)["tplFence"];
    viewInteg: (typeof omIntegrityPart)["viewInteg"];
    viewIntegAnswer: (typeof omIntegrityPart)["viewIntegAnswer"];
    viewIntegrity: (typeof omIntegrityPart)["viewIntegrity"];
    integrity: (typeof omIntegrityPart)["integrity"];
    isIntegrity: (typeof omIntegrityPart)["isIntegrity"];
  }
}
