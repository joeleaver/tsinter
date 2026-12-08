/* ObjModel part: integrity levels. Object.freeze, seal and
 * preventExtensions (integrity) and isFrozen, isSealed and
 * isExtensible (isIntegrity), with the tagged template's fence.
 *
 * Installed on ObjModel.prototype by installPart (objmodel.ts). */
import { DK, DYN_KIND, ENTRY_KEY, ENTRY_VALUE, OBJ_ENTRIES, OBJ_LEN } from "../dynb/layout.js";
import { Code } from "../code.js";
import { emitTypedIntegrityHook } from "../dyn-typed-integrity.js";
import { I32 } from "../module.js";
import { F_RO, F_NC, OF_NONEXT } from "./layout.js";
import type { ObjModel } from "../objmodel.js";
import type { PartMethods } from "../assembler/install-part.js";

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
      [this.d.objRef(), I32, this.d.entryRef(), I32, I32],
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
    return this.fn("isIntegrity", [this.d.dynRef(), I32], [I32], [this.d.objRef(), I32, this.d.entryRef()], (c) => {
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
    integrity: (typeof omIntegrityPart)["integrity"];
    isIntegrity: (typeof omIntegrityPart)["isIntegrity"];
  }
}
