/* ObjModel part: the delete operator on a dynamic receiver (deleteKey).
 *
 * Installed on ObjModel.prototype by installPart (objmodel.ts). */
import { DK, DYN_KIND, FN_CLOS } from "../dynb/layout.js";
import { emitDeleteElement } from "../dyn-array.js";
import { I32 } from "../module.js";
import { F_NC } from "./layout.js";
import { KEY_ABSENT, KEY_CONSTANT, KEY_PROTOTYPE, KEY_SHOWN, builtinKey, markGone, pushBuiltinKeyIs } from "../dynb/builtin-ctor-keys.js";
import { pushKeyIn } from "../dynb/conv-fn-members.js";
import type { ObjModel } from "../objmodel.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const omDeletePart = {
  /* ── delete ─────────────────────────────────────────────────────────── */

  /** %w.om.delete(target, key str) → i32 (the delete's boolean; a strict
   * non-configurable delete leaves the TypeError pending and answers 0). */
  deleteKey(): number {
    const dynT = this.d.dynT();
    return this.fn(
      "delete",
      [this.d.dynRef(), this.strRef()],
      [I32],
      [I32, this.d.objRef(), I32, this.k.fnPropsRef(), I32, ...(this.d.viewIntegLive ? [this.d.dynRef()] : []), ...(this.d.viewExtrasOn() ? [this.d.dynRef()] : [])],
      (c) => {
        this.tplFence(c, "'delete'", (x) => x.i32Const(0));
      this.d.errMirrorGuard(c, (x) => x.localGet(0), (x) => x.localGet(1), "'delete' of a member");
      this.d.errStackGuard(c, (x) => x.localGet(0), (x) => x.localGet(1), "'delete' of");
        const K = 2;
        const O = 3;
        const IDX = 4;
        const FP = 5;
        const IX = 6;
        const delFrom = (pushOf: (x: typeof c) => void, onDelete: () => void = () => {}): void => {
          c.localGet(O);
          c.localGet(1);
          c.call(this.ownIdx());
          c.localTee(IDX);
          c.i32Const(-1);
          c.i32Ne();
          c.ifVoid();
          this.pushEntryAt(c, O, IDX);
          this.entryFlags(c);
          c.i32Const(F_NC);
          c.i32And();
          c.ifVoid();
          this.reject(c, (x) => {
            this.lit(x, "Cannot delete property '");
            x.localGet(1);
            this.d.keyText(x);
            this.concat(x);
            this.lit(x, "' of ");
            this.concat(x);
            pushOf(x);
            this.concat(x);
          });
          c.i32Const(0);
          c.return_();
          c.end();
          c.localGet(O);
          c.localGet(IDX);
          c.call(this.removeAt());
          onDelete();
          c.i32Const(1);
          c.return_();
          c.end();
        };
        // SEMANTICS.md S159: a named member of an array-extending interface's
        // value lives in its extras table (dynb/view-extras.ts), so a delete
        // through a view looks there first: the table's flags are the
        // member's (its integrity level is the core's), and Node's receiver
        // in the message is the array. A key the table lacks goes on to the
        // view's integrity accessor and the arms below, as before.
        if (this.d.viewExtrasOn()) {
          const T = this.d.viewIntegLive ? 8 : 7;
          this.d.viewExtras(c, (x) => x.localGet(0));
          c.localTee(T);
          c.refIsNull();
          c.i32Eqz();
          c.ifVoid();
          this.d.objPayload(c, (x) => x.localGet(T));
          c.localSet(O);
          delFrom((x) => this.lit(x, "[object Array]"));
          c.end();
        }
        // SEMANTICS.md S156: a view's integrity accessor checks the delete
        // against its typed value's level (q 6 strict, 7 sloppy): 1 refused
        // (sloppy code's false; in strict code the accessor has already thrown
        // the TypeError, so it is pending on return), 2 no
        // own property (true), 0 the arms below decide.
        if (this.d.viewIntegLive) {
          const F = 7;
          this.viewInteg(c, F, (x) => {
            x.globalGet(this.sloppyGlobal());
            x.f64ConvertI32U();
            x.f64Const(6);
            x.f64Add();
          }, (x) => x.localGet(1), (x) => {
            x.localGet(F);
            x.refIsNull();
            x.ifVoid();
            x.i32Const(0);
            x.return_();
            x.end();
            this.viewIntegAnswer(x, F);
            x.f64Const(1);
            x.f64Eq();
            x.ifVoid();
            x.i32Const(0);
            x.return_();
            x.end();
            this.viewIntegAnswer(x, F);
            x.f64Const(2);
            x.f64Eq();
            x.ifVoid();
            x.i32Const(1);
            x.return_();
            x.end();
          });
        }
        c.localGet(0);
        c.structGet(dynT, DYN_KIND);
        c.localSet(K);
        this.k.arm(c, K, [DK.OBJ], () => {
          if (this.d.viewsLive) {
            this.d.isView(c, (x) => x.localGet(0));
            c.ifVoid();
            this.k.deps.fence(c, (x) => this.lit(x, "'delete' on a typed value shared into a dynamic slot is not supported yet"));
            c.i32Const(0);
            c.return_();
            c.end();
          }
          this.d.objPayload(c, (x) => x.localGet(0));
          c.localSet(O);
          delFrom((x) => {
            x.localGet(0);
            x.call(this.ctorNameOf());
          });
          c.i32Const(1);
        });
        this.k.arm(c, K, [DK.FUNC], () => {
          // A function's `name` and `length` go for good in Node: the box
          // would answer them again, so the delete stops by name. What else
          // Node created on a built-in constructor is recorded as deleted
          // (markGone), replaced or not.
          pushKeyIn(this.d, c, ["name", "length"]);
          c.ifVoid();
          this.k.deps.fence(c, (x) => {
            this.lit(x, "deleting a function's '");
            x.localGet(1);
            this.concat(x);
            this.lit(x, "' is not supported yet");
            this.concat(x);
          });
          c.end();
          const recordGone = (): void => {
            c.localGet(0);
            c.localGet(1);
            c.call(builtinKey(this.d));
            c.i32Const(KEY_ABSENT);
            c.i32GtS();
            c.ifVoid();
            c.localGet(0);
            c.localGet(1);
            c.call(markGone(this.d));
            c.end();
          };
          this.d.fnPayload(c, (x) => x.localGet(0));
          c.structGet(this.d.fnT(), FN_CLOS);
          c.call(this.k.fnPropsFind());
          c.localTee(FP);
          c.refIsNull();
          c.i32Eqz();
          c.ifVoid();
          for (const f of [1, 2]) {
            this.d.objPayload(c, (x) => { x.localGet(FP); x.structGet(this.k.fnPropsT(), f); });
            c.localSet(O);
            delFrom((x) => {
              x.localGet(0);
              x.call(this.d.toStr());
            }, recordGone);
          }
          c.end();
          pushBuiltinKeyIs(this.d, c, KEY_PROTOTYPE, KEY_CONSTANT, KEY_SHOWN);
          c.ifVoid();
          this.reject(c, (x) => {
            this.lit(x, "Cannot delete property '");
            x.localGet(1);
            this.concat(x);
            this.lit(x, "' of ");
            this.concat(x);
            x.localGet(0);
            x.call(this.d.toStr());
            this.concat(x);
          });
          c.i32Const(0);
          c.return_();
          c.end();
          pushKeyIn(this.d, c, ["prototype"]);
          c.ifVoid();
          this.k.deps.fence(c, (x) => this.lit(x, "deleting a function's 'prototype' is not supported yet"));
          c.end();
          recordGone();
          c.i32Const(1);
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
          c.ifVoid();
          emitDeleteElement(this.d, c, (x) => x.localGet(0), (x) => x.localGet(IX), (x, msg) => this.k.deps.fence(x, (y) => this.lit(y, msg)));
          c.end();
          c.end();
          c.localGet(1);
          this.lit(c, "length");
          c.call(this.k.deps.strEq());
          c.ifVoid();
          this.reject(c, (x) => this.lit(x, "Cannot delete property 'length' of [object Array]"));
          c.i32Const(0);
          c.return_();
          c.end();
          c.i32Const(1);
        });
        this.k.arm(c, K, [DK.UNDEF, DK.NULL], () => {
          this.throwType(c, (x) => this.lit(x, "Cannot convert undefined or null to object"));
          c.i32Const(0);
        });
        this.k.arm(c, K, [DK.NUM, DK.BOOL], () => c.i32Const(1));
        this.k.deps.fence(c, (x) => this.lit(x, "'delete' on this kind of dynamic value is not supported yet"));
        c.i32Const(0);
      },
    );
  },

  /** %w.om.deleteDyn(target, key box) → i32: `delete o[k]` with a dynamic
   * key. Node's order: the receiver's ToObject (a nullish one throws before
   * the key converts), then ToPropertyKey (a symbol as its reserved key, an
   * object through its catchable toString: a throw stays pending and
   * answers 0), then the delete itself. A converted key spelled with the
   * reserved prefix must BE a key this build made (the store's identity
   * check, dynb/keys-order.ts storeKeyGuard), so a program string never
   * aliases a symbol's property. */
  deleteDynKey(): number {
    return this.fn("deleteDyn", [this.d.dynRef(), this.d.dynRef()], [I32], [I32, this.strRef()], (c) => {
      const K = 2;
      const KS = 3;
      c.localGet(0);
      c.structGet(this.d.dynT(), DYN_KIND);
      c.localSet(K);
      this.k.arm(c, K, [DK.UNDEF, DK.NULL], () => {
        this.throwType(c, (x) => this.lit(x, "Cannot convert undefined or null to object"));
        c.i32Const(0);
      });
      c.localGet(1);
      c.call(this.d.toPropertyKey());
      c.localTee(KS);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      this.d.storeKeyGuard(c, (x) => x.localGet(KS));
      c.localGet(0);
      c.localGet(KS);
      c.call(this.deleteKey());
    });
  },
} satisfies ThisType<ObjModel> & PartMethods;

declare module "../objmodel.js" {
  interface ObjModel {
    deleteKey: (typeof omDeletePart)["deleteKey"];
    deleteDynKey: (typeof omDeletePart)["deleteDynKey"];
  }
}
