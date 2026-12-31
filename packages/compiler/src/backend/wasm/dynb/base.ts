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

  /** `%w.dyn.recvKey(recv, key)` → `key`'s string through `conv`. On an
   * undefined or null `recv` Node throws the receiver's TypeError and never
   * converts the key: an object key throws it here (any other converts
   * unseen, and the operation itself throws). The message names the key only
   * where V8 has a text without running code: `#<Object>`, but nothing for
   * an array or an object with its own `toString`. Null: error pending.
   * `in` also tests for the other primitives, and gives the text V8 names
   * the key by, for the TypeError hasKey throws. */
  recvKey(op: "read" | "set" | "own" | "in", conv: "toPropertyKey" | "toStrUser"): number {
    return this.cached(`recvKey.${op}.${conv}`, [this.dynRef(), this.dynRef()], [this.deps.strRef()], (idx) => {
      const c = new Code();
      const K = 2;
      const T = 3;
      const kindIs = (param: number, kinds: number[], body: () => void): void => {
        c.localGet(param);
        c.structGet(this.dynT(), DYN_KIND);
        c.localSet(K);
        this.arm(c, K, kinds, body);
      };
      const convert = (): void => {
        c.localGet(1);
        c.call(this[conv]());
      };
      const primitive = [DK.BOOL, DK.NUM, DK.STR, DK.UNDEF, DK.NULL, DK.BIGINT, DK.SYMBOL];
      if (op === "in") {
        kindIs(1, primitive, convert);
        kindIs(0, primitive, () => {
          c.localGet(1);
          c.call(this.v8Str());
        });
      } else for (const [kind, unit] of [[DK.UNDEF, "undefined"], [DK.NULL, "null"]] as const) {
        kindIs(0, [kind], () => {
          kindIs(1, primitive, convert);
          if (op === "own") {
            this.pushToObjectFail(c);
          } else {
            const said = `Cannot ${op} properties of ${unit}`;
            const named = `${said} (${op === "read" ? "reading" : "setting"} '`;
            kindIs(1, [DK.OBJ], () => {
              this.deps.lit(c, named);
              c.localGet(1);
              c.call(this.v8ObjStr());
              c.call(this.deps.concat());
              this.deps.lit(c, "')");
              c.call(this.deps.concat());
              c.localTee(T);
              c.i32Const(named.length);
              c.arrayGetU(this.deps.strType());
              c.i32Const("[".charCodeAt(0)); // `[object Tag]`: V8 has no text
              c.i32Eq();
              c.ifVoid();
              this.deps.lit(c, said);
              c.localSet(T);
              c.end();
              this.deps.throwTypeError(c, (x) => x.localGet(T));
              c.refNull(this.deps.strType());
            });
            this.deps.throwTypeError(c, (x) => this.deps.lit(x, said));
          }
          c.refNull(this.deps.strType());
        });
      }
      convert();
      this.mb.setBody(idx, [I32, this.deps.strRef()], c.bytes());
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
    recvKey: (typeof dynBasePart)["recvKey"];
    dynT: (typeof dynBasePart)["dynT"];
    dynRef: (typeof dynBasePart)["dynRef"];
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
