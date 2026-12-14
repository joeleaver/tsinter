/* ObjModel part: Object.defineProperty and defineProperties over
 * defineOn, and the descriptor readers: getOwnPropertyDescriptor and
 * getOwnPropertyDescriptors over ownDesc.
 *
 * Installed on ObjModel.prototype by installPart (objmodel.ts). */
import { DK, DYN_KIND, DYN_REF, ENTRY_VALUE, FN_CLOS, FN_PROTO } from "../dynb/layout.js";
import { Code } from "../code.js";
import { emitArrPresent } from "../dyn-array.js";
import { FN_PROTO_STUB } from "../../../ir/nodes.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { I32 } from "../module.js";
import { SYM_HAS_INSTANCE, F_RO, F_NC, F_HID, A_E } from "./layout.js";
import type { ObjModel } from "../objmodel.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const omDescriptorsPart = {
  /** %w.om.defineOn(target box, key, value, get, set, mask) → i32 ok:
   * dispatch by the target's kind. */
  defineOn(): number {
    const dynT = this.d.dynT();
    return this.fn(
      "defineOn",
      [this.d.dynRef(), this.strRef(), this.d.dynRef(), this.d.dynRef(), this.d.dynRef(), I32],
      [I32],
      [I32, this.k.fnPropsRef()],
      (c) => {
      this.d.errMirrorGuard(c, (x) => x.localGet(0), (x) => x.localGet(1), "Object.defineProperty (or defineProperties, or an assignment through it) on a member");
      this.d.errStackGuard(c, (x) => x.localGet(0), (x) => x.localGet(1), "Object.defineProperty (or defineProperties) of");
        const K = 6;
        const FP = 7;
        // A well-known symbol's property is modeled only non-enumerable
        // (Node's inspect, spread and assign would show an enumerable one).
        // Any other symbol's key (symbols.ts keyStr: U+D800 '@@#') is an
        // ordinary property the walkers order after the string keys.
        c.localGet(1);
        c.call(this.isSymKey());
        if (this.d.symLive) {
          c.localGet(1);
          emitFlatCast(c, this.k.deps.strType());
          c.arrayLen();
          c.i32Const(6);
          c.i32Ne();
          c.i32And();
        }
        c.localGet(5);
        c.i32Const(A_E);
        c.i32And();
        c.i32Const(0);
        c.i32Ne();
        c.i32And();
        c.ifVoid();
        this.k.deps.fence(c, (x) => this.lit(x, "an enumerable symbol-keyed property on a dynamic value is not supported yet"));
        c.i32Const(0);
        c.return_();
        c.end();
        c.localGet(0);
        c.structGet(dynT, DYN_KIND);
        c.localSet(K);
        this.k.arm(c, K, [DK.OBJ], () => {
          if (this.d.viewsLive) {
            this.d.isView(c, (x) => x.localGet(0));
            c.ifVoid();
            this.k.deps.fence(c, (x) => this.lit(x, "Object.defineProperty on a typed value shared into a dynamic slot is not supported yet"));
            c.i32Const(0);
            c.return_();
            c.end();
          }
          this.d.objPayload(c, (x) => x.localGet(0));
          for (let i = 1; i <= 5; i++) c.localGet(i);
          c.call(this.define());
        });
        this.k.arm(c, K, [DK.FUNC], () => {
          // An ordinary function's `name` / `length` redefinition lands in
          // its table, which reads consult before the box's own slots
          // (keyGet, inspect), as Node redefines them. A STAND-IN box (a
          // function with no compiled form, FN_PROTO_STUB) reports facts
          // the lowering stamped from its definition, which typed reads
          // also carry, so redefining either there stops by name
          // (docs/design/function-type.md).
          for (const fixed of ["name", "length"]) {
            c.localGet(1);
            this.lit(c, fixed);
            c.call(this.k.deps.strEq());
            this.d.fnPayload(c, (x) => x.localGet(0));
            c.structGet(this.d.fnT(), FN_PROTO);
            c.i32Const(FN_PROTO_STUB);
            c.i32And();
            c.i32Const(0);
            c.i32Ne();
            c.i32And();
            c.ifVoid();
            this.k.deps.fence(c, (x) => this.lit(x, `redefining a function's '${fixed}' (Object.defineProperty, defineProperties or assign) is not supported yet`));
            c.i32Const(0);
            c.return_();
            c.end();
          }
          // A function's own table: enumerable keys in enumT, the rest in
          // its hidden table (keyGet/hasOwn read both).
          this.d.fnPayload(c, (x) => x.localGet(0));
          c.structGet(this.d.fnT(), FN_CLOS);
          c.call(this.k.fnPropsEnsure());
          c.localSet(FP);
          c.localGet(1);
          this.lit(c, "prototype");
          c.call(this.k.deps.strEq());
          c.ifVoid();
          c.localGet(0);
          c.call(this.fnPrototype());
          c.drop();
          c.end();
          this.d.objPayload(c, (x) => {
            x.localGet(FP);
            x.structGet(this.k.fnPropsT(), 1);
          });
          for (let i = 1; i <= 5; i++) c.localGet(i);
          c.call(this.define());
        });
        this.k.arm(c, K, [DK.ARR], () => {
          this.k.deps.fence(c, (x) => this.lit(x, "Object.defineProperty on an array is not supported yet"));
          c.i32Const(0);
        });
        this.throwType(c, (x) => this.lit(x, "Object.defineProperty called on non-object"));
        c.i32Const(0);
      },
    );
  },

  /** %w.om.defineProperty(target, key box, desc) → target (null pending). */
  defineProperty(): number {
    return this.fn("defineProperty", [this.d.dynRef(), this.d.dynRef(), this.d.dynRef()], [this.d.dynRef()], [this.strRef()], (c) => {
        this.tplFence(c, "Object.defineProperty", (x) => x.globalGet(this.d.undefinedGlobal()));
      const KS = 3;
      c.localGet(1);
      c.call(this.d.toPropertyKey());
      c.localTee(KS);
      c.refIsNull();
      c.ifVoid();
      c.refNull(this.d.dynT());
      c.return_();
      c.end();
      c.localGet(0);
      c.structGet(this.d.dynT(), DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Ne();
      c.localGet(0);
      c.structGet(this.d.dynT(), DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Ne();
      c.i32And();
      c.localGet(0);
      c.structGet(this.d.dynT(), DYN_KIND);
      c.i32Const(DK.ARR);
      c.i32Ne();
      c.i32And();
      c.ifVoid();
      this.throwType(c, (x) => this.lit(x, "Object.defineProperty called on non-object"));
      c.refNull(this.d.dynT());
      c.return_();
      c.end();
      c.localGet(0);
      c.localGet(KS);
      c.localGet(2);
      c.call(this.defineFromDesc());
      c.ifResult(this.d.dynRef());
      c.localGet(0);
      c.else_();
      c.refNull(this.d.dynT());
      c.end();
    });
  },

  /** %w.om.defineProperties(target, props) → target: every descriptor is
   * read before any is defined (the spec's two passes). */
  defineProperties(): number {
    const dynT = this.d.dynT();
    return this.fn(
      "defineProperties",
      [this.d.dynRef(), this.d.dynRef()],
      [this.d.dynRef()],
      [this.d.dynRef(), I32, this.d.dynRef(), this.d.dynRef(), this.d.arrRef()],
      (c) => {
        this.tplFence(c, "Object.defineProperties", (x) => x.globalGet(this.d.undefinedGlobal()));
        const KEYS = 2;
        const I = 3;
        const KB = 4;
        const DESC = 5;
        const DS = 6;
        c.localGet(0);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.OBJ);
        c.i32Ne();
        c.localGet(0);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.FUNC);
        c.i32Ne();
        c.i32And();
        c.ifVoid();
        this.throwType(c, (x) => this.lit(x, "Object.defineProperties called on non-object"));
        c.refNull(dynT);
        c.return_();
        c.end();
        c.localGet(1);
        c.i32Const(0);
        c.call(this.d.objWalk());
        c.localTee(KEYS);
        c.refIsNull();
        c.ifVoid();
        c.refNull(dynT);
        c.return_();
        c.end();
        // pass 1: read every descriptor
        this.d.pushNewArr(c);
        c.localSet(DS);
        const nKeys = (x: Code): void => this.d.arrLen(x, (y) => this.d.arrPayload(y, (z) => z.localGet(KEYS)));
        this.forI(c, I, nKeys, () => {
          this.d.arrOwn(c, (x) => this.d.arrPayload(x, (y) => y.localGet(KEYS)), (x) => x.localGet(I), "keys");
          c.localSet(KB);
          c.localGet(1);
          c.localGet(KB);
          c.structGet(dynT, DYN_REF);
          emitFlatCast(c, this.k.deps.strType());
          c.i32Const(0);
          c.call(this.d.keyGet());
          c.localTee(DESC);
          c.refIsNull();
          c.ifVoid();
          c.refNull(dynT);
          c.return_();
          c.end();
          c.localGet(DS);
          c.localGet(DESC);
          c.call(this.k.deps.arrPush());
        });
        // pass 2: define
        this.forI(c, I, nKeys, () => {
          c.localGet(0);
          this.d.arrOwn(c, (x) => this.d.arrPayload(x, (y) => y.localGet(KEYS)), (x) => x.localGet(I), "keys");
          c.structGet(dynT, DYN_REF);
          emitFlatCast(c, this.k.deps.strType());
          this.d.arrOwn(c, (x) => x.localGet(DS), (x) => x.localGet(I), "built");
          c.call(this.defineFromDesc());
          c.i32Eqz();
          c.ifVoid();
          c.refNull(dynT);
          c.return_();
          c.end();
        });
        c.localGet(0);
      },
    );
  },

  /* ── descriptors and own names ──────────────────────────────────────── */

  /** A fresh descriptor object from an own entry. */
  pushDescOf(c: Code, entry: number, flagsLocal: number, tmp: number): void {
    const entryT = this.d.entryT();
    const put = (key: string, val: (x: Code) => void): void => {
      c.localGet(tmp);
      this.lit(c, key);
      val(c);
      c.call(this.d.objAppend());
    };
    const bool = (x: Code, bit: number, invert: boolean): void => {
      x.localGet(flagsLocal);
      x.i32Const(bit);
      x.i32And();
      if (invert) x.i32Eqz();
      else {
        x.i32Const(0);
        x.i32Ne();
      }
      x.ifResult(this.d.dynRef());
      x.globalGet(this.d.boolGlobal(true));
      x.else_();
      x.globalGet(this.d.boolGlobal(false));
      x.end();
    };
    this.d.pushNewObj(c, false);
    c.localSet(tmp);
    c.localGet(entry);
    c.structGet(entryT, ENTRY_VALUE);
    this.d.isAccessorCell(c);
    c.ifVoid();
    put("get", (x) => { x.localGet(entry); x.structGet(entryT, ENTRY_VALUE); this.cellGetter(x); });
    put("set", (x) => { x.localGet(entry); x.structGet(entryT, ENTRY_VALUE); this.cellSetter(x); });
    c.else_();
    put("value", (x) => { x.localGet(entry); x.structGet(entryT, ENTRY_VALUE); });
    put("writable", (x) => bool(x, F_RO, true));
    c.end();
    put("enumerable", (x) => bool(x, F_HID, true));
    put("configurable", (x) => bool(x, F_NC, true));
    this.d.boxObj(c, (x) => x.localGet(tmp));
  },

  /** %w.om.ownDesc(target, key str) → the descriptor box or undefined. */
  ownDesc(): number {
    const dynT = this.d.dynT();
    return this.fn(
      "ownDesc",
      [this.d.dynRef(), this.strRef()],
      [this.d.dynRef()],
      [I32, this.d.entryRef(), I32, this.d.objRef(), this.k.fnPropsRef(), I32],
      (c) => {
        this.tplFence(c, "Object.getOwnPropertyDescriptor", (x) => x.globalGet(this.d.undefinedGlobal()));
        const K = 2;
        const E = 3;
        const F = 4;
        const TMP = 5;
        const FP = 6;
        const IX = 7;
        c.localGet(0);
        c.structGet(dynT, DYN_KIND);
        c.localSet(K);
        const fromObj = (pushObj: (x: Code) => void, extraFlags: number): void => {
          pushObj(c);
          c.localGet(1);
          c.call(this.ownEntry());
          c.localTee(E);
          c.refIsNull();
          c.i32Eqz();
          c.ifVoid();
          c.localGet(E);
          this.entryFlags(c);
          c.i32Const(extraFlags);
          c.i32Or();
          c.localSet(F);
          this.pushDescOf(c, E, F, TMP);
          c.return_();
          c.end();
        };
        this.k.arm(c, K, [DK.OBJ], () => {
          fromObj((x) => this.d.objPayload(x, (y) => y.localGet(0)), 0);
          c.globalGet(this.d.undefinedGlobal());
        });
        this.k.arm(c, K, [DK.FUNC], () => {
          c.localGet(1);
          this.lit(c, "prototype");
          c.call(this.k.deps.strEq());
          c.ifVoid();
          c.localGet(0);
          c.call(this.fnPrototype());
          c.drop();
          c.end();
          this.d.fnPayload(c, (x) => x.localGet(0));
          c.structGet(this.d.fnT(), FN_CLOS);
          c.call(this.k.fnPropsFind());
          c.localTee(FP);
          c.refIsNull();
          c.i32Eqz();
          c.ifVoid();
          fromObj((x) => this.d.objPayload(x, (y) => { y.localGet(FP); y.structGet(this.k.fnPropsT(), 1); }), 0);
          fromObj((x) => this.d.objPayload(x, (y) => { y.localGet(FP); y.structGet(this.k.fnPropsT(), 2); }), F_HID);
          c.end();
          // name and length: { value, writable: false, enumerable: false, configurable: true }
          for (const nm of ["name", "length"]) {
            c.localGet(1);
            this.lit(c, nm);
            c.call(this.k.deps.strEq());
            c.ifVoid();
            this.d.pushNewObj(c, false);
            c.localSet(TMP);
            c.localGet(TMP);
            this.lit(c, "value");
            c.localGet(0);
            this.lit(c, nm);
            c.i32Const(0);
            c.call(this.d.keyGet());
            c.call(this.d.objAppend());
            for (const [k, v] of [["writable", false], ["enumerable", false], ["configurable", true]] as const) {
              c.localGet(TMP);
              this.lit(c, k);
              c.globalGet(this.d.boolGlobal(v));
              c.call(this.d.objAppend());
            }
            this.d.boxObj(c, (x) => x.localGet(TMP));
            c.return_();
            c.end();
          }
          c.globalGet(this.d.undefinedGlobal());
        });
        this.k.arm(c, K, [DK.ARR], () => {
          c.localGet(1);
          c.call(this.d.canonIdx());
          c.localTee(IX);
          c.i32Const(0);
          c.i32GeS();
          c.ifVoid();
          c.localGet(IX);
          this.d.arrLen(c, (x) => this.d.arrPayload(x, (y) => y.localGet(0)));
          c.i32LtU();
          c.ifResult(I32); // a hole has no descriptor (design §3.1, gOPD)
          emitArrPresent(this.d, c, (x) => this.d.arrPayload(x, (y) => y.localGet(0)), (x) => x.localGet(IX));
          c.else_();
          c.i32Const(0);
          c.end();
          c.ifVoid();
          this.d.pushNewObj(c, false);
          c.localSet(TMP);
          c.localGet(TMP);
          this.lit(c, "value");
          this.d.arrGet(c, (x) => this.d.arrPayload(x, (y) => y.localGet(0)), (x) => x.localGet(IX));
          c.call(this.d.objAppend());
          for (const k of ["writable", "enumerable", "configurable"]) {
            c.localGet(TMP);
            this.lit(c, k);
            c.globalGet(this.d.boolGlobal(true));
            c.call(this.d.objAppend());
          }
          this.d.boxObj(c, (x) => x.localGet(TMP));
          c.return_();
          c.end();
          c.end();
          c.localGet(1);
          this.lit(c, "length");
          c.call(this.k.deps.strEq());
          c.ifVoid();
          this.d.pushNewObj(c, false);
          c.localSet(TMP);
          c.localGet(TMP);
          this.lit(c, "value");
          c.localGet(0);
          this.lit(c, "length");
          c.i32Const(0);
          c.call(this.d.keyGet());
          c.call(this.d.objAppend());
          for (const [k, v] of [["writable", true], ["enumerable", false], ["configurable", false]] as const) {
            c.localGet(TMP);
            this.lit(c, k);
            c.globalGet(this.d.boolGlobal(v));
            c.call(this.d.objAppend());
          }
          this.d.boxObj(c, (x) => x.localGet(TMP));
          c.return_();
          c.end();
          c.globalGet(this.d.undefinedGlobal());
        });
        this.k.arm(c, K, [DK.UNDEF, DK.NULL], () => {
          this.throwType(c, (x) => this.lit(x, "Cannot convert undefined or null to object"));
          c.refNull(dynT);
        });
        this.k.arm(c, K, [DK.NUM, DK.BOOL], () => c.globalGet(this.d.undefinedGlobal()));
        this.k.deps.fence(c, (x) => this.lit(x, "Object.getOwnPropertyDescriptor on this kind of dynamic value is not supported yet"));
        c.refNull(dynT);
      },
    );
  },

  /** %w.om.getOwnPropertyDescriptor(target, key box) → desc or undefined. */
  getOwnPropertyDescriptor(): number {
    return this.fn("gopd", [this.d.dynRef(), this.d.dynRef()], [this.d.dynRef()], [this.strRef()], (c) => {
      this.d.globalReflectGuard(c, (x) => x.localGet(0));
      c.localGet(1);
      c.call(this.d.toPropertyKey());
      c.localTee(2);
      c.refIsNull();
      c.ifVoid();
      c.refNull(this.d.dynT());
      c.return_();
      c.end();
      c.localGet(0);
      c.localGet(2);
      c.call(this.ownDesc());
    });
  },

  /** %w.om.getOwnPropertyDescriptors(target) → { key: desc, ... }. */
  getOwnPropertyDescriptors(): number {
    return this.fn(
      "gopds",
      [this.d.dynRef()],
      [this.d.dynRef()],
      [this.d.dynRef(), this.d.objRef(), I32, this.d.dynRef(), this.d.dynRef()],
      (c) => {
        this.tplFence(c, "Object.getOwnPropertyDescriptors", (x) => x.globalGet(this.d.undefinedGlobal()));
      this.d.globalReflectGuard(c, (x) => x.localGet(0));
        const NAMES = 1;
        const OUT = 2;
        const I = 3;
        const KB = 4;
        const D = 5;
        // Node lists symbol keys here too; one held under the reserved key
        // stops by name rather than going missing.
        c.localGet(0);
        c.structGet(this.d.dynT(), DYN_KIND);
        c.i32Const(DK.OBJ);
        c.i32Eq();
        c.localGet(0);
        c.structGet(this.d.dynT(), DYN_KIND);
        c.i32Const(DK.FUNC);
        c.i32Eq();
        c.i32Or();
        c.ifVoid();
        c.localGet(0);
        this.lit(c, SYM_HAS_INSTANCE);
        c.call(this.ownDesc());
        c.structGet(this.d.dynT(), DYN_KIND);
        c.i32Const(DK.UNDEF);
        c.i32Ne();
        c.ifVoid();
        this.k.deps.fence(c, (x) => this.lit(x, "Object.getOwnPropertyDescriptors of an object with a symbol-keyed property is not supported yet"));
        c.end();
        c.end();
        c.localGet(0);
        c.call(this.ownNames());
        c.localTee(NAMES);
        c.refIsNull();
        c.ifVoid();
        c.refNull(this.d.dynT());
        c.return_();
        c.end();
        this.d.pushNewObj(c, false);
        c.localSet(OUT);
        this.forI(c, I, (x) => this.d.arrLen(x, (y) => this.d.arrPayload(y, (z) => z.localGet(NAMES))), () => {
          this.d.arrOwn(c, (x) => this.d.arrPayload(x, (y) => y.localGet(NAMES)), (x) => x.localGet(I), "keys");
          c.localSet(KB);
          c.localGet(0);
          c.localGet(KB);
          c.structGet(this.d.dynT(), DYN_REF);
          emitFlatCast(c, this.k.deps.strType());
          c.call(this.ownDesc());
          c.localTee(D);
          c.refIsNull();
          c.ifVoid();
          c.refNull(this.d.dynT());
          c.return_();
          c.end();
          c.localGet(OUT);
          c.localGet(KB);
          c.structGet(this.d.dynT(), DYN_REF);
          emitFlatCast(c, this.k.deps.strType());
          c.localGet(D);
          c.call(this.d.objAppend());
        });
        this.d.boxObj(c, (x) => x.localGet(OUT));
      },
    );
  },
} satisfies ThisType<ObjModel> & PartMethods;

declare module "../objmodel.js" {
  interface ObjModel {
    defineOn: (typeof omDescriptorsPart)["defineOn"];
    defineProperty: (typeof omDescriptorsPart)["defineProperty"];
    defineProperties: (typeof omDescriptorsPart)["defineProperties"];
    pushDescOf: (typeof omDescriptorsPart)["pushDescOf"];
    ownDesc: (typeof omDescriptorsPart)["ownDesc"];
    getOwnPropertyDescriptor: (typeof omDescriptorsPart)["getOwnPropertyDescriptor"];
    getOwnPropertyDescriptors: (typeof omDescriptorsPart)["getOwnPropertyDescriptors"];
  }
}
