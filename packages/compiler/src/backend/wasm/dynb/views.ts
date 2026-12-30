/* DynBuilder part: live views (unit H, SEMANTICS.md S115): the view
 * payload and box, its walk token, the class-view fences, and a view's
 * length, elements, keys and snapshots.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { viewCell } from "../dyn-carried-cells.js";
import { Code } from "../code.js";
import { VEC_LEN } from "../dyn-array.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { I32 } from "../module.js";
import {
  DK,
  DYN_KIND,
  DYN_NUM,
  DYN_REF,
  FN_CLOS,
  FN_THUNK,
  VIEW_TOKEN,
  VIEW_LABEL,
  VIEW_F0,
  VIEW_F1,
  VIEW_F2,
  VIEW_F3,
  VIEW_F5,
  EQ_HEAP,
} from "./layout.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynViewsPart = {
  /** The view a callback-walking Array method is walking (its token) and
   * the snapshot the walk reads: a write through that view while the
   * walk runs lands in the snapshot too, so the walk reads it where
   * Node's live walk would (null when no walk runs). */
  walkTok(): number {
    this.walkTokG ??= this.mb.addGlobal({ kind: "ref", nullable: true, typeIndex: EQ_HEAP }, true, (w) => {
      w.u8(0xd0); // ref.null eq
      w.sleb(EQ_HEAP);
    });
    return this.walkTokG;
  },

  walkVec(): number {
    this.walkVecG ??= this.mb.addGlobal(this.arrRef(), true, (w) => {
      w.u8(0xd0); // ref.null
      w.sleb(this.deps.arrVec().struct);
    });
    return this.walkVecG;
  },

  viewT(): number {
    this.viewType ??= this.mb.openStructType("dyn:view", [
      { storage: { kind: "ref", nullable: true, typeIndex: EQ_HEAP }, mutable: false },
      { storage: I32, mutable: false },
      { storage: this.deps.strRef(), mutable: false },
      { storage: this.dynRef(), mutable: false },
      { storage: this.dynRef(), mutable: false },
      { storage: this.dynRef(), mutable: false },
      { storage: this.dynRef(), mutable: false },
      { storage: this.dynRef(), mutable: false },
      // VIEW_F5, only where some view carries inherited keys
      ...(this.viewInhLive ? [{ storage: this.dynRef(), mutable: false }] : []),
    ]);
    return this.viewType;
  },

  /** Box a view: the static value (`pushToken`), the type key's interned
   * id, the label, and the accessor FUNC boxes by slot (VIEW_F0..F5; an
   * absent one is null: a record's has, VIEW_F3, a view's integ, VIEW_F4,
   * and a record's inherited keys, VIEW_F5, where it has none). */
  boxView(
    c: Code,
    record: boolean,
    pushToken: (c: Code) => void,
    sig: number,
    pushLabel: (c: Code) => void,
    pushFns: readonly (((c: Code) => void) | undefined)[],
  ): void {
    c.i32Const(record ? DK.OBJ : DK.ARR);
    c.f64Const(0);
    pushToken(c);
    c.i32Const(sig);
    pushLabel(c);
    for (let i = 0; i < (this.viewInhLive ? 6 : 5); i++) {
      const f = pushFns[i];
      if (f) f(c);
      else c.refNull(this.dynT());
    }
    c.structNew(this.viewT());
    c.structNew(this.dynT());
  },

  /** Leaves i32: is the `$dyn` the caller pushes a view. */
  isView(c: Code, pushDyn: (c: Code) => void): void {
    pushDyn(c);
    c.structGet(this.dynT(), DYN_REF);
    c.refTest(this.viewT());
  },

  /** Printing a class-instance view (class-views.ts: a record view whose
   * fourth accessor slot is set) stops by name: Node prints the class
   * name and tracks cycles by the instance, which the snapshot printers
   * do not (SEMANTICS.md S115's class amendment). `after` leaves the
   * enclosing helper's result and returns. */
  classViewPrintFence(c: Code, d: number, after: (c: Code) => void): void {
    if (!this.viewsLive) return;
    this.isView(c, (x) => x.localGet(d));
    c.ifResult(I32);
    c.localGet(d);
    c.structGet(this.dynT(), DYN_KIND);
    c.i32Const(DK.OBJ);
    c.i32Eq();
    c.ifResult(I32);
    this.viewField(c, (x) => x.localGet(d), VIEW_F3);
    c.refIsNull();
    c.i32Eqz();
    c.else_();
    c.i32Const(0);
    c.end();
    c.else_();
    c.i32Const(0);
    c.end();
    c.ifVoid();
    this.deps.fence(c, (x) => {
      this.deps.lit(x, "printing a '");
      this.viewField(x, (y) => y.localGet(d), VIEW_LABEL);
      x.call(this.deps.concat());
      this.deps.lit(x, "' instance shared with dynamic code is not supported yet (SEMANTICS.md S115)");
      x.call(this.deps.concat());
    });
    after(c);
    c.end();
  },

  /** Leaves i32: is local `d` a record view whose prototype chain has
   * the member named by the string in local `k` — `k in d` beyond the own
   * fields: a class instance's method or getter (class-views.ts), or a
   * prototype literal's method (VIEW_F5, SEMANTICS.md S161). */
  classViewHasMember(c: Code, d: number, k: number): void {
    if (!this.viewsLive) {
      c.i32Const(0);
      return;
    }
    this.isView(c, (x) => x.localGet(d));
    c.ifResult(I32);
    c.localGet(d);
    c.structGet(this.dynT(), DYN_KIND);
    c.i32Const(DK.OBJ);
    c.i32Eq();
    c.ifResult(I32);
    this.viewField(c, (x) => x.localGet(d), VIEW_F3);
    c.refIsNull();
    c.ifResult(I32);
    c.i32Const(0);
    c.else_();
    this.viewField(c, (x) => x.localGet(d), VIEW_F3);
    this.boxStr(c, (x) => x.localGet(k));
    c.call(this.viewCall(1));
    c.call(this.truthy());
    c.end();
    if (this.viewInhLive) {
      c.localGet(d);
      c.localGet(k);
      c.call(this.viewInhHas());
      c.i32Or();
    }
    c.else_();
    c.i32Const(0);
    c.end();
    c.else_();
    c.i32Const(0);
    c.end();
  },

  /** Field `f` of the view the caller pushes (VIEW_* indices). */
  viewField(c: Code, pushDyn: (c: Code) => void, f: number): void {
    pushDyn(c);
    c.structGet(this.dynT(), DYN_REF);
    c.refCast(this.viewT());
    c.structGet(this.viewT(), f);
  },

  /** The reusable argument vector of arity `n` for the accessor calls —
   * no accessor re-enters another accessor call while its thunk reads
   * its arguments, so one vector per arity serves every call. */
  viewArgs(n: number): number {
    const hit = this.viewArgsG[n];
    if (hit !== null && hit !== undefined) return hit;
    const g = this.mb.addGlobal(this.arrRef(), true, (w) => {
      w.u8(0xd0); // ref.null
      w.sleb(this.deps.arrVec().struct);
    });
    this.viewArgsG[n] = g;
    return g;
  },

  /** %w.dyn.viewCall<n>(fn, args...) → the accessor's answer (null with
   * an exception pending): straight through the FUNC box's thunk (the
   * accessors are compiled closures the view itself built — no callee
   * check is needed) with the reusable argument vector. */
  viewCall(n: 0 | 1 | 2): number {
    const params = [this.dynRef(), ...Array.from({ length: n }, () => this.dynRef())];
    return this.cached(`viewCall${n}`, params, [this.dynRef()], (idx) => {
      const c = new Code();
      const V = n + 1;
      const g = this.viewArgs(n);
      c.globalGet(g);
      c.localTee(V);
      c.refIsNull();
      c.ifVoid();
      this.pushNewArr(c);
      c.localSet(V);
      for (let j = 0; j < n; j++) {
        c.localGet(V);
        c.globalGet(this.undefinedGlobal());
        c.call(this.deps.arrPush());
      }
      c.localGet(V);
      c.globalSet(g);
      c.end();
      for (let j = 0; j < n; j++) {
        this.arrSet(c, (x) => x.localGet(V), (x) => x.i32Const(j), (x) => x.localGet(1 + j));
      }
      this.fnPayload(c, (x) => x.localGet(0));
      c.structGet(this.fnT(), FN_CLOS);
      c.localGet(V);
      this.fnPayload(c, (x) => x.localGet(0));
      c.structGet(this.fnT(), FN_THUNK);
      c.callRef(this.thunkSig());
      this.mb.setBody(idx, [this.arrRef()], c.bytes());
    });
  },

  /** %w.dyn.viewLen(d) → i32: an array or tuple view's current length. */
  viewLen(): number {
    return this.cached("viewLen", [this.dynRef()], [I32], (idx) => {
      const c = new Code();
      const R = 1;
      this.viewField(c, (x) => x.localGet(0), VIEW_F0);
      c.call(this.viewCall(0));
      c.localTee(R);
      c.refIsNull();
      c.ifResult(I32);
      c.i32Const(0);
      c.else_();
      c.localGet(R);
      c.structGet(this.dynT(), DYN_NUM);
      c.i32TruncF64U();
      c.end();
      this.mb.setBody(idx, [this.dynRef()], c.bytes());
    });
  },

  /** %w.dyn.viewGetI(d, i) → element i (undefined past the end). */
  viewGetI(): number {
    return this.cached("viewGetI", [this.dynRef(), I32], [this.dynRef()], (idx) => {
      const c = new Code();
      this.viewField(c, (x) => x.localGet(0), VIEW_F1);
      this.boxSureNum(c, (x) => {
        x.localGet(1);
        x.f64ConvertI32U();
      });
      c.call(this.viewCall(1));
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** %w.dyn.viewSetI(d, i, v): element i = v (the declared-type check and
   * the hole / tuple-length refusals are the accessor's). */
  viewSetI(): number {
    return this.cached("viewSetI", [this.dynRef(), I32, this.dynRef()], [], (idx) => {
      const c = new Code();
      this.viewField(c, (x) => x.localGet(0), VIEW_F2);
      this.boxSureNum(c, (x) => {
        x.localGet(1);
        x.f64ConvertI32U();
      });
      c.localGet(2);
      c.call(this.viewCall(2));
      c.drop();
      // The walk mirror (walkTok's doc): only after a write that landed.
      c.globalGet(this.deps.excKind());
      c.ifVoid();
      c.return_();
      c.end();
      c.globalGet(this.walkVec());
      c.refIsNull();
      c.ifVoid();
      c.return_();
      c.end();
      this.viewField(c, (x) => x.localGet(0), VIEW_TOKEN);
      c.globalGet(this.walkTok());
      c.refEq();
      c.i32Eqz();
      c.ifVoid();
      c.return_();
      c.end();
      c.globalGet(this.walkVec());
      c.localSet(3);
      c.localGet(1);
      this.arrLen(c, (x) => x.localGet(3));
      c.i32LtU();
      c.ifVoid();
      this.arrSet(c, (x) => x.localGet(3), (x) => x.localGet(1), (x) => x.localGet(2));
      c.return_();
      c.end();
      c.localGet(1);
      this.arrLen(c, (x) => x.localGet(3));
      c.i32Eq();
      c.ifVoid();
      c.localGet(3);
      c.localGet(2);
      c.call(this.deps.arrPush());
      c.end();
      this.mb.setBody(idx, [this.arrRef()], c.bytes());
    });
  },

  /** %w.dyn.viewTrunc(d, n): length = n (growing refuses in the accessor). */
  viewTrunc(): number {
    return this.cached("viewTrunc", [this.dynRef(), I32], [], (idx) => {
      const c = new Code();
      this.viewField(c, (x) => x.localGet(0), VIEW_F3);
      this.boxSureNum(c, (x) => {
        x.localGet(1);
        x.f64ConvertI32U();
      });
      c.call(this.viewCall(1));
      c.drop();
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** %w.dyn.viewInhHas(d, k) → i32: is k among record view d's inherited
   * enumerable keys (VIEW_F5; 0 where the view has no such accessor, or
   * the accessor threw: the caller's pending check follows). */
  viewInhHas(): number {
    return this.cached("viewInhHas", [this.dynRef(), this.deps.strRef()], [I32], (idx) => {
      const c = new Code();
      const D = 2;
      const V = 3;
      const I = 4;
      c.localGet(0);
      c.call(this.viewInhKeys());
      c.localTee(D);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      this.arrPayload(c, (x) => x.localGet(D));
      c.localSet(V);
      c.block();
      c.loop();
      c.localGet(I);
      this.arrLen(c, (x) => x.localGet(V));
      c.i32GeU();
      c.brIf(1);
      this.arrOwn(c, (x) => x.localGet(V), (x) => x.localGet(I), "keys");
      c.structGet(this.dynT(), DYN_REF);
      emitFlatCast(c, this.deps.strType());
      c.localGet(1);
      c.call(this.deps.strEq());
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.i32Const(0);
      this.mb.setBody(idx, [this.dynRef(), this.arrRef(), I32], c.bytes());
    });
  },

  /** %w.dyn.viewInhKeys(d) → record view d's inherited enumerable keys
   * (VIEW_F5), a fresh ARR; null where d is no record view with that
   * accessor, or with an exception pending. Only where viewInhLive. */
  viewInhKeys(): number {
    return this.cached("viewInhKeys", [this.dynRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      this.isView(c, (x) => x.localGet(0));
      c.i32Eqz();
      c.ifVoid();
      c.refNull(this.dynT());
      c.return_();
      c.end();
      this.viewField(c, (x) => x.localGet(0), VIEW_F5);
      c.refIsNull();
      c.ifVoid();
      c.refNull(this.dynT());
      c.return_();
      c.end();
      this.viewField(c, (x) => x.localGet(0), VIEW_F5);
      c.call(this.viewCall(0));
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** %w.dyn.viewInhSet(d) → i32: is d a record view whose record's
   * prototype is a prototype literal (its VIEW_F5 accessor lists keys).
   * Only where viewInhLive. */
  viewInhSet(): number {
    return this.cached("viewInhSet", [this.dynRef()], [I32], (idx) => {
      const c = new Code();
      const D = 1;
      c.localGet(0);
      c.call(this.viewInhKeys());
      c.localTee(D);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      this.arrLen(c, (x) => this.arrPayload(x, (y) => y.localGet(D)));
      c.i32Const(0);
      c.i32Ne();
      this.mb.setBody(idx, [this.dynRef()], c.bytes());
    });
  },

  /** %w.dyn.viewKeys(d) → a fresh ARR of a record view's own keys. */
  viewKeys(): number {
    return this.cached("viewKeys", [this.dynRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      this.viewField(c, (x) => x.localGet(0), VIEW_F0);
      c.call(this.viewCall(0));
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** %w.dyn.viewOwnHas(d, k) → i32: is k among record view d's own keys?
   * Asked of the key names alone, reading no member's value. */
  viewOwnHas(): number {
    return this.cached("viewOwnHas", [this.dynRef(), this.deps.strRef()], [I32], (idx) => {
      const c = new Code();
      const KS = 2;
      const N = 3;
      const I = 4;
      this.deps.envViewName(c);
      c.localGet(0);
      c.call(this.viewKeys());
      c.structGet(this.dynT(), DYN_REF);
      c.refCast(this.deps.arrVec().struct);
      c.localTee(KS);
      c.structGet(this.deps.arrVec().struct, VEC_LEN);
      c.localSet(N);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      this.arrOwn(c, (x) => x.localGet(KS), (x) => x.localGet(I), "keys");
      c.structGet(this.dynT(), DYN_REF);
      emitFlatCast(c, this.deps.strType());
      c.localGet(1);
      c.call(this.deps.strEq());
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.i32Const(0);
      this.mb.setBody(idx, [this.arrRef(), I32, I32], c.bytes());
    });
  },

  /** Leaves i32: would a conversion find the member named by the string
   * in local `k` on record view `d` — an own key, a class instance's
   * method or getter, or a prototype literal's method? Answered from the
   * names alone, reading no member's value, so a field with no dynamic
   * form (a class's Map) does not stop a conversion that never reads it
   * (GH #683): the string conversions ask this instead of snapshotting
   * the view (to-string.ts). */
  viewHasMember(c: Code, d: number, k: number): void {
    c.localGet(d);
    c.localGet(k);
    c.call(this.viewOwnHas());
    this.classViewHasMember(c, d, k);
    c.i32Or();
  },

  /** %w.dyn.viewGetK(d, k) → a record view's member k (undefined when absent). */
  viewGetK(): number {
    return this.cached("viewGetK", [this.dynRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      this.deps.envViewName(c);
      this.viewField(c, (x) => x.localGet(0), VIEW_F1);
      this.boxStr(c, (x) => x.localGet(1));
      c.call(this.viewCall(1));
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** %w.dyn.viewSetK(d, k, v): a record view's member k = v. */
  viewSetK(): number {
    return this.cached("viewSetK", [this.dynRef(), this.deps.strRef(), this.dynRef()], [], (idx) => {
      const c = new Code();
      this.viewField(c, (x) => x.localGet(0), VIEW_F2);
      this.boxStr(c, (x) => x.localGet(1));
      c.localGet(2);
      c.call(this.viewCall(2));
      c.drop();
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** %w.dyn.viewArrSnap(d) → a fresh dyn vector of an array view's
   * current elements. */
  viewArrSnap(): number {
    return this.cached("viewArrSnap", [this.dynRef()], [this.arrRef()], (idx) => {
      const c = new Code();
      const N = 1;
      const I = 2;
      const V = 3;
      c.localGet(0);
      c.call(this.viewLen());
      c.localSet(N);
      this.pushNewArr(c);
      c.localSet(V);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      c.localGet(V);
      c.localGet(0);
      c.localGet(I);
      c.call(this.viewGetI());
      c.call(this.deps.arrPush());
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(V);
      this.mb.setBody(idx, [I32, I32, this.arrRef()], c.bytes());
    });
  },

  /** %w.dyn.viewObjSnap(d) → a fresh entry table of a record view's
   * current own members, in its own-key order. */
  viewObjSnap(): number {
    return this.cached("viewObjSnap", [this.dynRef()], [this.objRef()], (idx) => {
      const c = new Code();
      const O = 1;
      const KS = 2;
      const N = 3;
      const I = 4;
      const KX = 5;
      this.pushNewObj(c, false);
      c.localSet(O);
      c.localGet(0);
      c.call(this.viewKeys());
      c.structGet(this.dynT(), DYN_REF);
      c.refCast(this.deps.arrVec().struct);
      c.localTee(KS);
      c.structGet(this.deps.arrVec().struct, VEC_LEN);
      c.localSet(N);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      this.arrOwn(c, (x) => x.localGet(KS), (x) => x.localGet(I), "keys");
      c.structGet(this.dynT(), DYN_REF);
      emitFlatCast(c, this.deps.strType());
      c.localSet(KX);
      c.localGet(O);
      c.localGet(KX);
      c.localGet(0);
      c.localGet(KX);
      c.call(this.objModelLive ? viewCell(this) : this.viewGetK());
      c.call(this.objPut());
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(O);
      this.mb.setBody(idx, [this.objRef(), this.arrRef(), I32, I32, this.deps.strRef()], c.bytes());
    });
  },

  /** %w.dyn.arrOf(d) → the ARR payload vector, a view's snapshot. */
  arrOf(): number {
    return this.cached("arrOf", [this.dynRef()], [this.arrRef()], (idx) => {
      const c = new Code();
      this.isView(c, (x) => x.localGet(0));
      c.ifResult(this.arrRef());
      c.localGet(0);
      c.call(this.viewArrSnap());
      c.else_();
      c.localGet(0);
      c.structGet(this.dynT(), DYN_REF);
      c.refCast(this.deps.arrVec().struct);
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** %w.dyn.objOf(d) → the OBJ payload, a view's snapshot. */
  objOf(): number {
    return this.cached("objOf", [this.dynRef()], [this.objRef()], (idx) => {
      const c = new Code();
      this.isView(c, (x) => x.localGet(0));
      c.ifResult(this.objRef());
      c.localGet(0);
      c.call(this.viewObjSnap());
      c.else_();
      c.localGet(0);
      c.structGet(this.dynT(), DYN_REF);
      c.refCast(this.objT());
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    walkTok: (typeof dynViewsPart)["walkTok"];
    walkVec: (typeof dynViewsPart)["walkVec"];
    viewT: (typeof dynViewsPart)["viewT"];
    boxView: (typeof dynViewsPart)["boxView"];
    isView: (typeof dynViewsPart)["isView"];
    classViewPrintFence: (typeof dynViewsPart)["classViewPrintFence"];
    classViewHasMember: (typeof dynViewsPart)["classViewHasMember"];
    viewField: (typeof dynViewsPart)["viewField"];
    viewArgs: (typeof dynViewsPart)["viewArgs"];
    viewCall: (typeof dynViewsPart)["viewCall"];
    viewLen: (typeof dynViewsPart)["viewLen"];
    viewGetI: (typeof dynViewsPart)["viewGetI"];
    viewSetI: (typeof dynViewsPart)["viewSetI"];
    viewTrunc: (typeof dynViewsPart)["viewTrunc"];
    viewKeys: (typeof dynViewsPart)["viewKeys"];
    viewOwnHas: (typeof dynViewsPart)["viewOwnHas"];
    viewHasMember: (typeof dynViewsPart)["viewHasMember"];
    viewInhHas: (typeof dynViewsPart)["viewInhHas"];
    viewInhKeys: (typeof dynViewsPart)["viewInhKeys"];
    viewInhSet: (typeof dynViewsPart)["viewInhSet"];
    viewGetK: (typeof dynViewsPart)["viewGetK"];
    viewSetK: (typeof dynViewsPart)["viewSetK"];
    viewArrSnap: (typeof dynViewsPart)["viewArrSnap"];
    viewObjSnap: (typeof dynViewsPart)["viewObjSnap"];
    arrOf: (typeof dynViewsPart)["arrOf"];
    objOf: (typeof dynViewsPart)["objOf"];
  }
}
