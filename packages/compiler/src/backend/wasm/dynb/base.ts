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

/** A keyed operation that converts its own key, by the test Node makes of
 * the receiver in front of the conversion. */
export type KeyedOp = "read" | "set" | "own" | "define" | "in";

/** The kinds from here on convert where the key stands (earlyKey): all but
 * the primitives, OBJ and ARR. (A BigInt is among them; nothing can see when
 * it converts.) */
export const EARLY_KEY_KINDS = DK.BYTES;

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

  /** The first half of a key's conversion, where the key stands:
   * `%w.dyn.earlyKey(key)` → a value recvKey turns into the string. An
   * object or an array stays as it is, because its conversion waits for the
   * receiver's check; so does a primitive, whose conversion nothing can see.
   * The rest (a function, a symbol, a promise, a typed array) converts here,
   * to a string value. Null: the conversion's error is pending. */
  earlyKey(conv: "toPropertyKey" | "toStrUser"): number {
    return this.cached(`earlyKey.${conv}`, [this.dynRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      const [K, S] = [1, 2];
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.localTee(K);
      c.i32Const(EARLY_KEY_KINDS);
      c.i32LtU();
      c.ifVoid();
      c.localGet(0);
      c.return_();
      c.end();
      c.localGet(0);
      c.call(this[conv]());
      c.localTee(S);
      c.refIsNull();
      c.ifVoid();
      c.refNull(this.dynT());
      c.return_();
      c.end();
      this.boxStr(c, (x) => x.localGet(S));
      this.mb.setBody(idx, [I32, this.deps.strRef()], c.bytes());
    });
  },

  /** The second half, once every operand has run: `%w.dyn.recvKey(recv,
   * key)` → `key`'s string through `conv`; null with an error pending. An
   * object or an array meets Node's test of the receiver first, so that its
   * conversion, which runs code and can throw (SEMANTICS.md S183), doesn't
   * happen in front of the receiver's TypeError. Every other key converts
   * at once, and the operation tests the receiver itself.
   * For `in` a failed test gives the text V8 names the key by, for the
   * TypeError hasKey then throws; the others throw their own here. */
  recvKey(op: KeyedOp, conv: "toPropertyKey" | "toStrUser"): number {
    return this.cached(`recvKey.${op}.${conv}`, [this.dynRef(), this.dynRef()], [this.deps.strRef()], (idx) => {
      const c = new Code();
      const [K, T] = [2, 3];
      const kindOf = (param: number): void => {
        c.localGet(param);
        c.structGet(this.dynT(), DYN_KIND);
        c.localSet(K);
      };
      kindOf(1);
      // The kinds that convert without an effect first: a loop's keys.
      this.arm(c, K, [DK.NUM], () => {
        c.localGet(1);
        c.call(this.toStr());
      });
      this.arm(c, K, [DK.STR], () => {
        c.localGet(1);
        c.structGet(this.dynT(), DYN_REF);
        emitFlatCast(c, this.deps.strType());
      });
      this.arm(c, K, [DK.OBJ, DK.ARR], () => {
        kindOf(0);
        if (op === "in") {
          this.arm(c, K, [DK.BOOL, DK.NUM, DK.STR, DK.UNDEF, DK.NULL, DK.BIGINT, DK.SYMBOL], () => {
            c.localGet(1);
            c.call(this.v8Str());
          });
        } else if (op === "own") {
          this.arm(c, K, [DK.UNDEF, DK.NULL], () => {
            this.pushToObjectFail(c);
            c.refNull(this.deps.strType());
          });
        } else if (op === "define") {
          c.localGet(K);
          c.i32Const(DK.OBJ);
          c.i32Ne();
          for (const kind of [DK.FUNC, DK.ARR]) {
            c.localGet(K);
            c.i32Const(kind);
            c.i32Ne();
            c.i32And();
          }
          c.ifVoid();
          this.deps.throwTypeError(c, (x) => this.deps.lit(x, "Object.defineProperty called on non-object"));
          c.refNull(this.deps.strType());
          c.return_();
          c.end();
        } else {
          for (const [kind, unit] of [[DK.UNDEF, "undefined"], [DK.NULL, "null"]] as const) {
            this.arm(c, K, [kind], () => {
              this.nullishKeyMessage(c, 1, T, `Cannot ${op} properties of ${unit}`, op === "read" ? "reading" : "setting");
              this.deps.throwTypeError(c, (x) => x.localGet(T));
              c.refNull(this.deps.strType());
            });
          }
        }
        c.localGet(1);
        c.call(this[conv]());
      });
      c.localGet(1);
      c.call(this[conv]());
      this.mb.setBody(idx, [I32, this.deps.strRef()], c.bytes());
    });
  },

  /** Local `t` = V8's message for the object or array key in `key` on an
   * undefined or null receiver: `said (doing 'text')` with v8Str's text,
   * which `in` uses too, or `said` alone where that text is only the
   * `[object Tag]` V8 falls back on (it asks NoSideEffectsToMaybeString). */
  nullishKeyMessage(c: Code, key: number, t: number, said: string, doing: string): void {
    c.localGet(key);
    c.call(this.v8Str());
    c.localSet(t);
    ["[object Array]", "[object Object]", "[object RegExp]", "[object URL]"].forEach((tag, i) => {
      c.localGet(t);
      this.deps.lit(c, tag);
      c.call(this.deps.strEq());
      if (i > 0) c.i32Or();
    });
    c.ifResult(this.deps.strRef());
    this.deps.lit(c, said);
    c.else_();
    this.deps.lit(c, `${said} (${doing} '`);
    c.localGet(t);
    c.call(this.deps.concat());
    this.deps.lit(c, "')");
    c.call(this.deps.concat());
    c.end();
    c.localSet(t);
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
    earlyKey: (typeof dynBasePart)["earlyKey"];
    recvKey: (typeof dynBasePart)["recvKey"];
    nullishKeyMessage: (typeof dynBasePart)["nullishKeyMessage"];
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
