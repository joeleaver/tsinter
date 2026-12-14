/* VecBuilder part: element reads. The storage-appropriate element read,
 * the element kind's undefined (unit U, SEMANTICS.md S119) and the scan
 * for it, the index check, and get, getOrUndef and getFlat.
 *
 * Installed on VecBuilder.prototype by installPart (arrays.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import { UNDEF_BOOL, UNDEF_F64_BITS } from "../undef.js";
import { emitVecRead } from "../dyn-array.js";
import { LEN, BUF } from "./layout.js";
import type { VecBuilder, VecInfo } from "../arrays.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const vecReadPart = {
  /** buf[i] with the storage-appropriate get, plus the absent-slot trap
   * for ref elements. Expects (buf, i) on the stack. */
  emitElemRead(c: Code, v: VecInfo): void {
    emitVecRead(c, v, this.deps.dynElems, "get");
    // Unit U: an absent ref slot IS the element's undefined (null) — except
    // in a union-element vector, whose undefined is an interned instance
    // (the emitter's arrayGet maps null to it; other readers stay loud).
    if (v.refElem && !(this.deps.undefSlots === true && v.key !== "vec(union)")) c.refAsNonNull();
  },

  /** Unit U: pushes the element kind's undefined (f64: the signaling-NaN
   * pattern; bool: 2; ref: null — a union vector's caller maps it). */
  emitUndef(c: Code, v: VecInfo): void {
    // A dyn slot's undefined is the undefined box: a null slot is a hole.
    if (this.deps.dynElems?.owns(v) === true) {
      this.deps.dynElems.undef(c);
      return;
    }
    if (v.key === "vec(union)" && this.deps.unionUndefGlobal !== undefined) {
      c.globalGet(this.deps.unionUndefGlobal());
      return;
    }
    if (v.elemKind === "f64") {
      c.i64Const(UNDEF_F64_BITS);
      c.f64ReinterpretI64();
    } else if (v.elemKind === "bool") {
      c.i32Const(UNDEF_BOOL);
    } else {
      if (v.elemVal.kind !== "ref") throw new Error("emitUndef on a non-ref element");
      c.refNull(v.elemVal.typeIndex);
    }
  },

  /** %w.vec.hasUndef — (vec) → i32: unit U's scan for an element holding
   * its kind's undefined (f64: the signaling-NaN pattern; bool: 2; ref:
   * null — in a union vector only a hole is null). */
  hasUndef(v: VecInfo, unionUndefTag = -1): number {
    return this.cached(`${v.key}:hasUndef:${unionUndefTag}`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.vecRef(v)], [I32]), `%w.vec.hasUndef:${v.key}:${unionUndefTag}`);
      const c = new Code();
      const V = 0;
      const I = 1;
      const N = 2;
      const E = 3;
      const T = 4;
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.localSet(N);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localGet(I);
      emitVecRead(c, v, this.deps.dynElems, "has");
      if (v.elemKind === "f64") {
        c.i64ReinterpretF64();
        c.i64Const(UNDEF_F64_BITS);
        c.i64Eq();
      } else if (v.elemKind === "bool") {
        c.i32Const(UNDEF_BOOL);
        c.i32Eq();
      } else if (v.key === "vec(union)") {
        // a union element: null (a grown gap), the reserved tag (-1), or
        // the union's own undefined arm (an elision's or an explicit one)
        c.localTee(E);
        c.refIsNull();
        c.ifResult(I32);
        c.i32Const(1);
        c.else_();
        c.localGet(E);
        if (v.elemVal.kind !== "ref") throw new Error("union vector element is not a ref");
        c.structGet(v.elemVal.typeIndex, 0);
        c.localTee(T);
        c.i32Const(-1);
        c.i32Eq();
        c.localGet(T);
        c.i32Const(unionUndefTag);
        c.i32Eq();
        c.i32Or();
        c.end();
      } else {
        c.refIsNull();
      }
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
      this.mb.setBody(idx, [I32, I32, v.elemVal, I32], c.bytes());
      return idx;
    });
  },

  /** %w.vec.getU — (vec, f64) → elem: unit U's `a[i]`. An integer index in
   * [0, len) reads the element; any other index — past the end, negative,
   * fractional, NaN — names no element, and JS answers undefined
   * (SEMANTICS.md S119; the native lanes keep S003's trap). */
  getOrUndef(v: VecInfo): number {
    return this.cached(`${v.key}:getU`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.vecRef(v), F64], [v.elemVal]),
        `%w.vec.getU:${v.key}`,
      );
      const c = new Code();
      const V = 0;
      const X = 1;
      const I = 2;
      // in range: i = trunc_sat(x) names x exactly (fractions, NaN and
      // out-of-i32 values fail) and 0 <= i < len (unsigned: negatives fail)
      c.localGet(X);
      c.i32TruncSatF64S();
      c.localTee(I);
      c.f64ConvertI32S();
      c.localGet(X);
      c.f64Eq();
      c.localGet(I);
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.i32LtU();
      c.i32And();
      c.ifResult(v.elemVal);
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localGet(I);
      this.emitElemRead(c, v);
      c.else_();
      this.emitUndef(c, v);
      c.end();
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  },

  /** %w.vec.getUi — getOrUndef with an i32 index (perf unit P1: an index
   * the emitter proved int32-valued). The same answer as getOrUndef for
   * that integer: in [0, len) reads, anything else is undefined. */
  getOrUndefI32(v: VecInfo): number {
    return this.cached(`${v.key}:getUi`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.vecRef(v), I32], [v.elemVal]), `%w.vec.getUi:${v.key}`);
      const c = new Code();
      const V = 0;
      const I = 1;
      c.localGet(I);
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.i32LtU();
      c.ifResult(v.elemVal);
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localGet(I);
      this.emitElemRead(c, v);
      c.else_();
      this.emitUndef(c, v);
      c.end();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** Validates the f64 index in local X: an integer, ≥ 0, and ≤ the limit
   * `pushLimitF64` pushes. Traps otherwise (S003); leaves the i32 index
   * in local I. */
  emitIndexCheck(c: Code, X: number, I: number, pushLimitF64: () => void): void {
    c.localGet(X);
    c.f64Trunc();
    c.localGet(X);
    c.f64Ne();
    c.ifVoid();
    c.unreachable();
    c.end();
    c.localGet(X);
    c.f64Const(0);
    c.f64Lt();
    c.ifVoid();
    c.unreachable();
    c.end();
    c.localGet(X);
    pushLimitF64();
    c.f64Gt();
    c.ifVoid();
    c.unreachable();
    c.end();
    c.localGet(X);
    c.i32TruncF64S();
    c.localSet(I);
  },

  /** %w.vec.get — (vec, f64) → elem; traps outside [0, len). */
  get(v: VecInfo): number {
    return this.cached(`${v.key}:get`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.vecRef(v), F64], [v.elemVal]),
        `%w.vec.get:${v.key}`,
      );
      const c = new Code();
      const V = 0;
      const X = 1;
      const I = 2;
      this.emitIndexCheck(c, X, I, () => {
        c.localGet(V);
        c.structGet(v.struct, LEN);
        c.i32Const(1);
        c.i32Sub();
        c.f64ConvertI32S();
      });
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localGet(I);
      this.emitElemRead(c, v);
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  },

  /** %w.vec.getFlat:<key> — `get` over a string[] whose element arrives
   * FLAT (`$chars`, deps.flat): the element read for helpers that walk a
   * string array's code units (path.join, argv/env vectors, spawn args). */
  getFlat(v: VecInfo): number {
    return this.cached(`${v.key}:getFlat`, () => {
      const strRefT = this.deps.strRef();
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.vecRef(v), F64], [strRefT]),
        `%w.vec.getFlat:${v.key}`,
      );
      const c = new Code();
      c.localGet(0);
      c.localGet(1);
      c.call(this.get(v));
      this.deps.flat(c);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<VecBuilder> & PartMethods;

declare module "../arrays.js" {
  interface VecBuilder {
    emitElemRead: (typeof vecReadPart)["emitElemRead"];
    emitUndef: (typeof vecReadPart)["emitUndef"];
    hasUndef: (typeof vecReadPart)["hasUndef"];
    getOrUndef: (typeof vecReadPart)["getOrUndef"];
    getOrUndefI32: (typeof vecReadPart)["getOrUndefI32"];
    emitIndexCheck: (typeof vecReadPart)["emitIndexCheck"];
    get: (typeof vecReadPart)["get"];
    getFlat: (typeof vecReadPart)["getFlat"];
  }
}
