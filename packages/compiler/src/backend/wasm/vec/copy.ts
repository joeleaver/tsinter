/* VecBuilder part: the copying methods. slice, splice, toReversed,
 * toSpliced and with, over the relative-index rule they share.
 *
 * Installed on VecBuilder.prototype by installPart (arrays.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import { emitVecCopy, emitVecRead } from "../dyn-array.js";
import { emitGrowNeedCheck } from "../vec-grow.js";
import { LEN, BUF } from "./layout.js";
import type { VecBuilder, VecInfo } from "../arrays.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const vecCopyPart = {
  /** Pushes trunc+relative+clamped i32 from the f64 in local X: negative
   * means len + x, then clamp to [0, len]. ±Infinity clamps too (the
   * frontend fills omitted ends with +Infinity), and NaN reads as 0 —
   * ToIntegerOrInfinity, which a bare i32.trunc would trap on. */
  emitRelIndex(c: Code, X: number, L: number): void {
    c.localGet(X);
    c.localGet(X);
    c.f64Ne();
    c.ifVoid();
    c.f64Const(0);
    c.localSet(X);
    c.end();
    c.localGet(X);
    c.f64Trunc();
    c.localSet(X);
    c.localGet(X);
    c.f64Const(0);
    c.f64Lt();
    c.ifVoid();
    c.localGet(L);
    c.f64ConvertI32S();
    c.localGet(X);
    c.f64Add();
    c.localSet(X);
    c.end();
    c.localGet(X);
    c.f64Const(0);
    c.f64Lt();
    c.ifResult(I32);
    c.i32Const(0);
    c.else_();
    c.localGet(X);
    c.localGet(L);
    c.f64ConvertI32S();
    c.f64Ge();
    c.ifResult(I32);
    c.localGet(L);
    c.else_();
    c.localGet(X);
    c.i32TruncF64S();
    c.end();
    c.end();
  },

  /** %w.vec.slice — (vec, start f64, end f64) → fresh vec. */
  slice(v: VecInfo): number {
    return this.cached(`${v.key}:slice`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.vecRef(v), F64, F64], [this.vecRef(v)]),
        `%w.vec.slice:${v.key}`,
      );
      const c = new Code();
      const V = 0;
      const S = 1;
      const E = 2;
      const L = 3; // i32 len
      const A = 4; // i32 start
      const N = 5; // i32 count
      const NB = 6; // new buf
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.localSet(L);
      this.emitRelIndex(c, S, L);
      c.localSet(A);
      this.emitRelIndex(c, E, L);
      c.localGet(A);
      c.i32Sub();
      c.localSet(N);
      c.localGet(N);
      c.i32Const(0);
      c.i32LtS();
      c.ifVoid();
      c.i32Const(0);
      c.localSet(N);
      c.end();
      c.localGet(N);
      c.arrayNewDefault(v.bufType);
      c.localSet(NB);
      c.localGet(NB);
      c.i32Const(0);
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localGet(A);
      c.localGet(N);
      c.arrayCopy(v.bufType, v.bufType);
      c.localGet(N);
      c.localGet(NB);
      c.refAsNonNull();
      c.structNew(v.struct);
      this.mb.setBody(idx, [I32, I32, I32, this.nullableBuf(v)], c.bytes());
      return idx;
    });
  },

  /** %w.vec.splice — (vec, start f64, count f64) → the removed vec; the
   * receiver compacts in place. Removal forms only (the IR fences
   * insertion). */
  splice(v: VecInfo): number {
    return this.cached(`${v.key}:splice`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.vecRef(v), F64, F64], [this.vecRef(v)]),
        `%w.vec.splice:${v.key}`,
      );
      const c = new Code();
      const V = 0;
      const S = 1;
      const CNT = 2;
      const L = 3; // i32 len
      const A = 4; // i32 start
      const N = 5; // i32 removal count
      const NB = 6; // removed buf
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.localSet(L);
      this.emitRelIndex(c, S, L);
      c.localSet(A);
      // n = clamp(trunc(count), 0, len - start); +Infinity → to the end,
      // NaN → 0 (ToIntegerOrInfinity; a bare trunc would trap).
      c.localGet(CNT);
      c.localGet(CNT);
      c.f64Ne();
      c.ifVoid();
      c.f64Const(0);
      c.localSet(CNT);
      c.end();
      c.localGet(CNT);
      c.f64Trunc();
      c.localSet(CNT);
      c.localGet(CNT);
      c.f64Const(0);
      c.f64Lt();
      c.ifResult(I32);
      c.i32Const(0);
      c.else_();
      c.localGet(CNT);
      c.localGet(L);
      c.localGet(A);
      c.i32Sub();
      c.f64ConvertI32S();
      c.f64Ge();
      c.ifResult(I32);
      c.localGet(L);
      c.localGet(A);
      c.i32Sub();
      c.else_();
      c.localGet(CNT);
      c.i32TruncF64S();
      c.end();
      c.end();
      c.localSet(N);
      // removed = fresh vec over buf[A, A+N)
      c.localGet(N);
      c.arrayNewDefault(v.bufType);
      c.localSet(NB);
      c.localGet(NB);
      c.i32Const(0);
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localGet(A);
      c.localGet(N);
      c.arrayCopy(v.bufType, v.bufType);
      // compact the tail left (array.copy is memmove-safe on overlap)
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localGet(A);
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localGet(A);
      c.localGet(N);
      c.i32Add();
      c.localGet(L);
      c.localGet(A);
      c.i32Sub();
      c.localGet(N);
      c.i32Sub();
      c.arrayCopy(v.bufType, v.bufType);
      c.localGet(V);
      c.localGet(L);
      c.localGet(N);
      c.i32Sub();
      c.structSet(v.struct, LEN);
      c.localGet(N);
      c.localGet(NB);
      c.refAsNonNull();
      c.structNew(v.struct);
      this.mb.setBody(idx, [I32, I32, I32, this.nullableBuf(v)], c.bytes());
      return idx;
    });
  },

  /** %w.vec.toReversed — (vec) → fresh vec, elements in reverse order;
   * the receiver is UNCHANGED (ES2023 copier — INC-27 U2). Every
   * ElemKind: a raw element copy (arrayGet/arraySet), no per-kind
   * formatting needed (unlike join). */
  toReversedHelper(v: VecInfo): number {
    return this.cached(`${v.key}:toReversed`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.vecRef(v)], [this.vecRef(v)]),
        `%w.vec.toReversed:${v.key}`,
      );
      const c = new Code();
      const V = 0;
      const L = 1; // i32 len
      const NB = 2; // new buf
      const I = 3; // loop cursor
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.localSet(L);
      c.localGet(L);
      c.arrayNewDefault(v.bufType);
      c.localSet(NB);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(L);
      c.i32GeS();
      c.brIf(1);
      // NB[i] = V.buf[L - 1 - i] — a raw slot copy (no absent-slot trap:
      // a receiver's own [0, len) slots are always populated).
      c.localGet(NB);
      c.localGet(I);
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localGet(L);
      c.i32Const(1);
      c.i32Sub();
      c.localGet(I);
      c.i32Sub();
      emitVecRead(c, v, this.deps.dynElems, "get");
      c.arraySet(v.bufType);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(L);
      c.localGet(NB);
      c.refAsNonNull();
      c.structNew(v.struct);
      this.mb.setBody(idx, [I32, this.nullableBuf(v), I32], c.bytes());
      return idx;
    });
  },

  /** %w.vec.toSpliced — (vec, start f64, deleteCount f64, items vec) →
   * fresh vec; the receiver is UNCHANGED (ES2023 copier — INC-27 U2).
   * `start`/`deleteCount` clamp exactly as splice's own (start via
   * emitRelIndex, deleteCount via the same NaN/negative/+Infinity
   * clamp splice uses) — the frontend has already canonicalised the
   * omitted-argument forms (lowering/containers/array-method.ts's toSpliced lowering:
   * no args → (0, 0, []); start only → (start, +Infinity, [])). `items`
   * arrives as an already-built vec of the SAME VecInfo (an arrayLit
   * IR node walked like any array literal), never a spread. */
  toSplicedHelper(v: VecInfo): number {
    return this.cached(`${v.key}:toSpliced`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.vecRef(v), F64, F64, this.vecRef(v)], [this.vecRef(v)]),
        `%w.vec.toSpliced:${v.key}`,
      );
      const c = new Code();
      const V = 0;
      const S = 1;
      const CNT = 2;
      const ITEMS = 3;
      const L = 4; // i32 len
      const A = 5; // i32 start
      const N = 6; // i32 delete count
      const IL = 7; // i32 items len
      const NL = 8; // i32 new len
      const NB = 9; // new buf
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.localSet(L);
      this.emitRelIndex(c, S, L);
      c.localSet(A);
      // n = clamp(trunc(count), 0, len - start); +Infinity → to the end,
      // NaN → 0 — the SAME clamp splice() uses (a bare trunc would trap
      // on +/-Infinity).
      c.localGet(CNT);
      c.localGet(CNT);
      c.f64Ne();
      c.ifVoid();
      c.f64Const(0);
      c.localSet(CNT);
      c.end();
      c.localGet(CNT);
      c.f64Trunc();
      c.localSet(CNT);
      c.localGet(CNT);
      c.f64Const(0);
      c.f64Lt();
      c.ifResult(I32);
      c.i32Const(0);
      c.else_();
      c.localGet(CNT);
      c.localGet(L);
      c.localGet(A);
      c.i32Sub();
      c.f64ConvertI32S();
      c.f64Ge();
      c.ifResult(I32);
      c.localGet(L);
      c.localGet(A);
      c.i32Sub();
      c.else_();
      c.localGet(CNT);
      c.i32TruncF64S();
      c.end();
      c.end();
      c.localSet(N);
      c.localGet(ITEMS);
      c.structGet(v.struct, LEN);
      c.localSet(IL);
      // newLen = len - n + itemsLen
      c.localGet(L);
      c.localGet(N);
      c.i32Sub();
      c.localGet(IL);
      c.i32Add();
      c.localSet(NL);
      // S152: inserted items can take a dynamic element vector past the
      // dense limit; stop by name before allocating (no-op for typed
      // element kinds, whose growLimit is undefined)
      emitGrowNeedCheck(c, this.growLimit(v), (x) => x.localGet(NL));
      c.localGet(NL);
      c.arrayNewDefault(v.bufType);
      c.localSet(NB);
      // NB[0, A) = V.buf[0, A)
      c.localGet(NB);
      c.i32Const(0);
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.i32Const(0);
      c.localGet(A);
      emitVecCopy(c, v, this.deps.dynElems, "fill");
      // NB[A, A+IL) = ITEMS.buf[0, IL)
      c.localGet(NB);
      c.localGet(A);
      c.localGet(ITEMS);
      c.structGet(v.struct, BUF);
      c.i32Const(0);
      c.localGet(IL);
      emitVecCopy(c, v, this.deps.dynElems, "fill");
      // NB[A+IL, NL) = V.buf[A+N, L)
      c.localGet(NB);
      c.localGet(A);
      c.localGet(IL);
      c.i32Add();
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localGet(A);
      c.localGet(N);
      c.i32Add();
      c.localGet(L);
      c.localGet(A);
      c.localGet(N);
      c.i32Add();
      c.i32Sub();
      emitVecCopy(c, v, this.deps.dynElems, "fill");
      c.localGet(NL);
      c.localGet(NB);
      c.refAsNonNull();
      c.structNew(v.struct);
      this.mb.setBody(idx, [I32, I32, I32, I32, I32, this.nullableBuf(v)], c.bytes());
      return idx;
    });
  },

  /** %w.vec.with — (vec, index f64, value elem) → fresh vec, one element
   * replaced (ES2023 copier — INC-27 U2). THROWS Node's catchable
   * RangeError "Invalid index : " + the ORIGINAL argument's
   * Number::toString on an out-of-range relative index — the SAME
   * throwError route and message shape
   * typed/array-methods.ts's BytesBuilder.withHelper already uses for
   * Uint8Array, ported to a GC vec instead of linear-memory bytes. The
   * index arrives as f64 (ToNumber is the boundary's, not the site's):
   * trunc, NaN → 0, negative → + len, then a range check that
   * THROWS (not clamps, unlike slice/splice's emitRelIndex). */
  withHelper(v: VecInfo): number {
    return this.cached(`${v.key}:with`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.vecRef(v), F64, v.elemVal], [this.vecRef(v)]),
        `%w.vec.with:${v.key}`,
      );
      const c = new Code();
      const V = 0;
      const IDX = 1;
      const VAL = 2;
      const L = 3; // i32 len
      const REL = 4; // f64 relative index
      const ACTUAL = 5; // i32 actual index
      const NB = 6; // new buf
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.localSet(L);
      c.localGet(IDX);
      c.localGet(IDX);
      c.f64Ne();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      c.localGet(IDX);
      c.f64Trunc();
      c.end();
      c.localSet(REL);
      c.localGet(REL);
      c.f64Const(0);
      c.f64Lt();
      c.ifVoid();
      c.localGet(L);
      c.f64ConvertI32S();
      c.localGet(REL);
      c.f64Add();
      c.localSet(REL);
      c.end();
      c.localGet(REL);
      c.f64Const(0);
      c.f64Lt();
      c.localGet(REL);
      c.localGet(L);
      c.f64ConvertI32S();
      c.f64Ge();
      c.i32Or();
      c.ifVoid();
      this.deps.throwError(
        c,
        "%RangeError",
        "RangeError",
        (mc) => {
          this.deps.lit(mc, "Invalid index : ");
          mc.localGet(IDX);
          mc.call(this.deps.f64ToStr());
          mc.call(this.deps.concat());
        },
        null,
      );
      c.refNull(v.struct);
      c.return_();
      c.end();
      c.localGet(REL);
      c.i32TruncF64S();
      c.localSet(ACTUAL);
      c.localGet(L);
      c.arrayNewDefault(v.bufType);
      c.localSet(NB);
      c.localGet(NB);
      c.i32Const(0);
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.i32Const(0);
      c.localGet(L);
      emitVecCopy(c, v, this.deps.dynElems, "fill");
      c.localGet(NB);
      c.localGet(ACTUAL);
      c.localGet(VAL);
      c.arraySet(v.bufType);
      c.localGet(L);
      c.localGet(NB);
      c.refAsNonNull();
      c.structNew(v.struct);
      this.mb.setBody(idx, [I32, F64, I32, this.nullableBuf(v)], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<VecBuilder> & PartMethods;

declare module "../arrays.js" {
  interface VecBuilder {
    emitRelIndex: (typeof vecCopyPart)["emitRelIndex"];
    slice: (typeof vecCopyPart)["slice"];
    splice: (typeof vecCopyPart)["splice"];
    toReversedHelper: (typeof vecCopyPart)["toReversedHelper"];
    toSplicedHelper: (typeof vecCopyPart)["toSplicedHelper"];
    withHelper: (typeof vecCopyPart)["withHelper"];
  }
}
