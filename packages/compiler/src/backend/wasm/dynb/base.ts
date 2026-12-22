/* DynBuilder part: the builder kits objmodel.ts (with om/) and the dyn-arr-*.ts
 * modules emit with, ToPropertyKey, the $dyn and $dynPath types, and the
 * ARR payload.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { noteDynType } from "../ic-stats.js";
import { VEC_LEN, emitArrGet, emitArrHas, emitArrMove, emitArrOwn, emitArrSet, type OwnReason } from "../dyn-array.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { F64, I32, type ValType } from "../module.js";
import { DK, DYN_KIND, DYN_REF, EQ_HEAP } from "./layout.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynBasePart = {
  /** The builder internals objmodel.ts and its parts (om/) emit with. */
  omKit() {
    return {
      mb: this.mb,
      deps: this.deps,
      cached: (name: string, params: ValType[], results: ValType[], build: (idx: number) => void): number => this.cached(name, params, results, build),
      arm: (c: Code, kindLocal: number, kinds: number[], body: () => void): void => this.arm(c, kindLocal, kinds, body),
      fnPropsT: (): number => this.fnPropsT(),
      fnPropsRef: (): ValType => ({ kind: "ref", nullable: true, typeIndex: this.fnPropsT() }),
      fnPropsFind: (): number => this.fnPropsFind(),
      fnPropsEnsure: (): number => this.fnPropsEnsure(),
    };
  },

  /** The builder internals the dynamic-array method modules
   * (dyn-arr-*.ts) emit with. */
  arrKit() {
    return {
      mb: this.mb,
      deps: this.deps,
      cached: (name: string, params: ValType[], results: ValType[], build: (idx: number) => void): number => this.cached(name, params, results, build),
      arm: (c: Code, kindLocal: number, kinds: number[], body: () => void): void => this.arm(c, kindLocal, kinds, body),
    };
  },

  /** %w.dyn.toPropertyKey(v) → the property key string (ECMA-262
   * ToPropertyKey): a string as itself, a symbol as its reserved key
   * (symbols.ts keyStr, SEMANTICS.md S016's symbol-keys amendment); an
   * object or a function first through ToPrimitive with the string hint
   * (to-primitive.ts), whose symbol answer is that symbol's key; anything else
   * through the catchable ToString — or null with that error pending. */
  toPropertyKey(): number {
    return this.cached("toPropertyKey", [this.dynRef()], [this.deps.strRef()], (idx) => {
      const c = new Code();
      const K = 1;
      const P = 2;
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.localSet(K);
      this.arm(c, K, [DK.STR], () => {
        c.localGet(0);
        c.structGet(this.dynT(), DYN_REF);
        emitFlatCast(c, this.deps.strType());
      });
      this.symArm(c, K, () => {
        this.symPayload(c, 0);
        c.call(this.deps.sym!.keyStr());
      });
      this.arm(c, K, [DK.OBJ, DK.FUNC], () => {
        c.localGet(0);
        c.call(this.toPrimitive("string"));
        c.localTee(P);
        c.refIsNull();
        c.ifVoid();
        c.refNull(this.deps.strType());
        c.return_();
        c.end();
        c.localGet(P);
        c.structGet(this.dynT(), DYN_KIND);
        c.localSet(K);
        this.symArm(c, K, () => {
          this.symPayload(c, P);
          c.call(this.deps.sym!.keyStr());
        });
        c.localGet(P);
        c.call(this.toStr());
      });
      c.localGet(0);
      c.call(this.toStrUser());
      this.mb.setBody(idx, [I32, this.dynRef()], c.bytes());
    });
  },

  /** `$dyn` — { kind, num, ref }, all const. Keyed by MEANING rather
   * than interned by shape: identity here is a representation decision,
   * not a coincidence of field types, and a later `ref.cast` must be able
   * to name this type alone. */
  dynT(): number {
    this.dynType ??= this.mb.openStructType("dyn", [
      { storage: I32, mutable: false },
      { storage: F64, mutable: false },
      { storage: { kind: "ref", nullable: true, typeIndex: EQ_HEAP }, mutable: false },
    ]);
    noteDynType(this.dynType);
    return this.dynType;
  },

  /** `$dynStreamText` — a STR `$dyn` that remembers the Buffer it became
   * (TEXT_BUFFER's note, dynb/layout.ts). */
  streamTextT(): number {
    return this.mb.subStructType("dyn:streamText", [
      { storage: I32, mutable: false },
      { storage: F64, mutable: false },
      { storage: { kind: "ref", nullable: true, typeIndex: EQ_HEAP }, mutable: false },
      { storage: this.deps.bytesRefU8(), mutable: true },
    ], this.dynT());
  },

  dynRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.dynT() };
  },

  /** `$dynPath` — the heap path node C stack-allocates. Self-referential,
   * so it is its own singleton recursive group. */
  pathT(): number {
    if (this.pathType !== null) return this.pathType;
    // selfStructType's contract: nothing inside `make` may intern a type,
    // so both operands resolve first.
    const strRef = this.deps.strRef();
    this.pathType = this.mb.selfStructType("dyn:path", (self) => [
      { storage: { kind: "ref", nullable: true, typeIndex: self }, mutable: false },
      { storage: strRef, mutable: false },
      { storage: I32, mutable: false },
    ]);
    return this.pathType;
  },

  pathRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.pathT() };
  },

  /** Build a `$dynPath` node the caller's operands describe: an OBJECT
   * step (`key` non-null, index ignored) or an ARRAY step (`key` null).
   * C stack-allocates these one per frame; ours are ordinary garbage. */
  pushPathKey(c: Code, pushParent: (c: Code) => void, pushKey: (c: Code) => void): void {
    pushParent(c);
    pushKey(c);
    c.i32Const(0);
    c.structNew(this.pathT());
  },

  pushPathIndex(c: Code, pushParent: (c: Code) => void, pushIndex: (c: Code) => void): void {
    pushParent(c);
    c.refNull(this.deps.strType());
    pushIndex(c);
    c.structNew(this.pathT());
  },

  /* ── the ARR payload ────────────────────────────────────────────────── */

  arrRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.deps.arrVec().struct };
  },

  /** Wrap a dyn VECTOR the caller pushes into an ARR box. */
  boxArr(c: Code, pushVec: (c: Code) => void): void {
    c.i32Const(DK.ARR);
    c.f64Const(0);
    pushVec(c);
    c.structNew(this.dynT());
  },

  /** From a `$dyn` the caller pushes, its ARR payload vector. The kind is
   * the caller's to establish first (C reads `d->v.arr` the same way). */
  arrPayload(c: Code, pushDyn: (c: Code) => void): void {
    pushDyn(c);
    if (this.viewsLive) {
      // Unit H: a view's payload is a snapshot of its static value.
      c.call(this.arrOf());
      return;
    }
    c.structGet(this.dynT(), DYN_REF);
    c.refCast(this.deps.arrVec().struct);
  },

  /** The payload vector's length, as an i32. */
  arrLen(c: Code, pushVec: (c: Code) => void): void {
    pushVec(c);
    c.structGet(this.deps.arrVec().struct, VEC_LEN);
  },

  /** Element `i` as a JS value (a hole reads as `undefined`). The four
   * element accessors are dyn-array.ts's (GH #214). */
  arrGet(c: Code, pushVec: (c: Code) => void, pushIndex: (c: Code) => void): void {
    emitArrGet(this, c, pushVec, pushIndex);
  },

  /** Element `i`'s slot, null when it is a hole; the caller tests presence. */
  arrHas(c: Code, pushVec: (c: Code) => void, pushIndex: (c: Code) => void): void {
    emitArrHas(this, c, pushVec, pushIndex);
  },

  /** Element `i`'s slot for a copy into another vector's slot, hole kept. */
  arrMove(c: Code, pushVec: (c: Code) => void, pushIndex: (c: Code) => void): void {
    emitArrMove(this, c, pushVec, pushIndex);
  },

  /** Element `i` of an internal vector that cannot hold a hole, and why. */
  arrOwn(c: Code, pushVec: (c: Code) => void, pushIndex: (c: Code) => void, why: OwnReason): void {
    emitArrOwn(this, c, pushVec, pushIndex, why);
  },

  /** Element `i` = a value, unchecked (dyn-array.ts emitArrSet). */
  arrSet(c: Code, pushVec: (c: Code) => void, pushIndex: (c: Code) => void, pushValue: (c: Code) => void): void {
    emitArrSet(this, c, pushVec, pushIndex, pushValue);
  },

  /** A fresh empty dyn VECTOR — `scr_dyn_new_arr`'s payload. */
  pushNewArr(c: Code): void {
    c.f64Const(0);
    c.call(this.deps.arrNewLen());
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    omKit: (typeof dynBasePart)["omKit"];
    arrKit: (typeof dynBasePart)["arrKit"];
    toPropertyKey: (typeof dynBasePart)["toPropertyKey"];
    dynT: (typeof dynBasePart)["dynT"];
    dynRef: (typeof dynBasePart)["dynRef"];
    streamTextT: (typeof dynBasePart)["streamTextT"];
    pathT: (typeof dynBasePart)["pathT"];
    pathRef: (typeof dynBasePart)["pathRef"];
    pushPathKey: (typeof dynBasePart)["pushPathKey"];
    pushPathIndex: (typeof dynBasePart)["pushPathIndex"];
    arrRef: (typeof dynBasePart)["arrRef"];
    boxArr: (typeof dynBasePart)["boxArr"];
    arrPayload: (typeof dynBasePart)["arrPayload"];
    arrLen: (typeof dynBasePart)["arrLen"];
    arrGet: (typeof dynBasePart)["arrGet"];
    arrHas: (typeof dynBasePart)["arrHas"];
    arrMove: (typeof dynBasePart)["arrMove"];
    arrOwn: (typeof dynBasePart)["arrOwn"];
    arrSet: (typeof dynBasePart)["arrSet"];
    pushNewArr: (typeof dynBasePart)["pushNewArr"];
  }
}
