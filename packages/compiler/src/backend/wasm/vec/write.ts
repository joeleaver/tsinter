/* VecBuilder part: construction and writes. newLen, set with its growth
 * past the end (unit U's holes), push and spread, over the doubling
 * growth rule (vec-grow.ts).
 *
 * Installed on VecBuilder.prototype by installPart (arrays.ts). */
import { Code } from "../code.js";
import { F64, I32, type ValType } from "../module.js";
import { emitVecCopy } from "../dyn-array.js";
import { emitCapClamp, emitDoubledCap, emitGrowNeedCheck, type VecGrowLimit } from "../vec-grow.js";
import { LEN, BUF } from "./layout.js";
import type { VecBuilder, VecInfo } from "../arrays.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const vecWritePart = {
  /** if (slot L is beyond capacity) → fresh buffer at max(4, 2*cap), old
   * LEN elements copied over, installed. NB is a (ref null buf) local. */
  emitEnsureCapacity(c: Code, v: VecInfo, V: number, L: number, NB: number): void {
    c.localGet(L);
    c.localGet(V);
    c.structGet(v.struct, BUF);
    c.arrayLen();
    c.i32GeS();
    c.ifVoid();
    {
      // ncap = (cap * 2) | 4 — doubles, and lifts the cap-0 empty case
      // to 4; L == len ≤ cap keeps the slot inside the new buffer. A dyn
      // vector stops past its limit and caps the doubling (vec-grow.ts).
      const lim = this.growLimit(v);
      emitGrowNeedCheck(c, lim, (x) => { x.localGet(L); x.i32Const(1); x.i32Add(); });
      emitCapClamp(c, lim, (x) => emitDoubledCap(x, (y) => { y.localGet(V); y.structGet(v.struct, BUF); y.arrayLen(); }));
      c.arrayNewDefault(v.bufType);
      c.localSet(NB);
      c.localGet(NB);
      c.i32Const(0);
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.i32Const(0);
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.arrayCopy(v.bufType, v.bufType);
      c.localGet(V);
      c.localGet(NB);
      c.refAsNonNull();
      c.structSet(v.struct, BUF);
    }
    c.end();
  },

  /** A dyn-slot vector's length limit (vec-grow.ts); none for others. */
  growLimit(v: VecInfo): VecGrowLimit | undefined {
    return this.deps.dynElems?.owns(v) === true ? this.deps.dynElems.growLimit : undefined;
  },

  nullableBuf(v: VecInfo): ValType {
    return { kind: "ref", nullable: true, typeIndex: v.bufType };
  },

  /** %w.vec.newLen — (f64) → vec of n ABSENT slots (arrayNewLen: ref
   * elements start null, reads trap until assigned — SEMANTICS.md 46).
   * The bound truncates; negative/NaN give an empty array; a bound at or
   * past 2^31 traps (allocation that size is unrepresentable anyway). */
  newLen(v: VecInfo): number {
    return this.cached(`${v.key}:newLen`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([F64], [this.vecRef(v)]), `%w.vec.newLen:${v.key}`);
      const c = new Code();
      const X = 0;
      const N = 1; // i32
      c.localGet(X);
      c.f64Const(1);
      c.f64Ge();
      c.ifResult(I32);
      {
        c.localGet(X);
        c.f64Const(2147483648);
        c.f64Ge();
        c.ifVoid();
        c.unreachable();
        c.end();
        c.localGet(X);
        c.f64Trunc();
        c.i32TruncF64S();
      }
      c.else_();
      c.i32Const(0);
      c.end();
      c.localSet(N);
      c.localGet(N);
      c.localGet(N);
      c.arrayNewDefault(v.bufType);
      c.structNew(v.struct);
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  },

  /** The index check of an element write (unit U): X (f64) must be an
   * integer in [0, 2^31 - 2]; it lands in I as an i32. Anything else is a
   * key Node stores as a named property (`a[-1] = v`, `a[1.5] = v`, NaN)
   * or, up to 2^32 - 2, as an element past this compiler's array limit;
   * the vector holds neither: the program ends at a named run-time
   * fence (SEMANTICS.md S122) instead of a bare trap. One test on the
   * valid path, as before; the fence is out of line. */
  emitWriteIndexCheck(c: Code, X: number, I: number): void {
    c.localGet(X);
    c.f64Trunc();
    c.localGet(X);
    c.f64Ne();
    c.localGet(X);
    c.f64Const(0);
    c.f64Lt();
    c.i32Or();
    c.localGet(X);
    c.f64Const(2147483646);
    c.f64Gt();
    c.i32Or();
    c.ifVoid();
    if (this.deps.fence !== undefined) {
      this.deps.fence(c, (m) => {
        this.deps.lit(m, "an array element write at index ");
        m.localGet(X);
        m.call(this.deps.f64ToStr());
        m.call(this.deps.concat());
        this.deps.lit(m, " (negative, fractional or past this compiler's array limit of 2^31 - 2; Node accepts it, as a named property or an element — SEMANTICS.md S122)");
        m.call(this.deps.concat());
      });
    } else {
      c.unreachable();
    }
    c.end();
    c.localGet(X);
    c.i32TruncF64S();
    c.localSet(I);
  },

  /** %w.vec.set — (vec, f64, elem) → (); [0, len] with i == len append.
   * `within`: this caller never writes past the end. */
  set(v: VecInfo, within = false): number {
    if (!within) this.deps.mayRaiseHoles?.();
    return this.cached(`${v.key}:set`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.vecRef(v), F64, v.elemVal], []),
        `%w.vec.set:${v.key}`,
      );
      const c = new Code();
      const V = 0;
      const X = 1;
      const E = 2;
      const I = 3;
      const NB = 4;
      if (this.deps.undefSlots === true) {
        // Unit U (SEMANTICS.md S119): any integer index up to 2^31 - 2 is
        // writable — a write at or past the end goes out of line
        // (setGrow: the append, or the growth past the end that leaves
        // holes), so the in-range write stays the one store. A negative,
        // fractional or larger index (an ordinary property in JS, not an
        // element this vector can hold) ends the program by name.
        this.emitWriteIndexCheck(c, X, I);
        c.localGet(I);
        c.localGet(V);
        c.structGet(v.struct, LEN);
        c.i32GeS();
        c.ifVoid();
        c.localGet(V);
        c.localGet(I);
        c.call(this.setGrow(v));
        c.end();
        c.localGet(V);
        c.structGet(v.struct, BUF);
        c.localGet(I);
        c.localGet(E);
        c.arraySet(v.bufType);
        this.mb.setBody(idx, [I32, this.nullableBuf(v)], c.bytes());
        return idx;
      }
      this.emitIndexCheck(c, X, I, () => {
        c.localGet(V);
        c.structGet(v.struct, LEN);
        c.f64ConvertI32S();
      });
      // Append: grow capacity if needed, then bump len.
      c.localGet(I);
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.i32Eq();
      c.ifVoid();
      this.emitEnsureCapacity(c, v, V, I, NB);
      c.localGet(V);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.structSet(v.struct, LEN);
      c.end();
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localGet(I);
      c.localGet(E);
      c.arraySet(v.bufType);
      this.mb.setBody(idx, [I32, this.nullableBuf(v)], c.bytes());
      return idx;
    });
  },

  /** %w.vec.setGrow — (vec, i32 i) → (), i ≥ length: unit U's out-of-line
   * half of `a[i] = x` — the gap (growGap) when i > length, then the
   * append's capacity and length (the caller stores slot i). */
  setGrow(v: VecInfo): number {
    return this.cached(`${v.key}:setGrow`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.vecRef(v), I32], []), `%w.vec.setGrow:${v.key}`);
      const c = new Code();
      const V = 0;
      const I = 1;
      const NB = 2;
      c.localGet(I);
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.i32GtS();
      c.ifVoid();
      c.localGet(V);
      c.localGet(I);
      c.call(this.growGap(v));
      c.end();
      this.emitEnsureCapacity(c, v, V, I, NB);
      c.localGet(V);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.structSet(v.struct, LEN);
      this.mb.setBody(idx, [this.nullableBuf(v)], c.bytes());
      return idx;
    });
  },

  /** %w.vec.growGap — (vec, i32 i) → (): unit U's write past the end (i >
   * length). JS grows the array to i + 1 and leaves HOLES at [length, i),
   * which read as undefined: the gap holds the element's undefined, the
   * length becomes i (the caller's append path then takes slot i), and
   * the module's holes flag is raised (SEMANTICS.md S119 (b)). */
  growGap(v: VecInfo): number {
    return this.cached(`${v.key}:growGap`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.vecRef(v), I32], []), `%w.vec.growGap:${v.key}`);
      const c = new Code();
      const V = 0;
      const I = 1;
      const NB = 2;
      const J = 3;
      // capacity for slot I: grow to max(2 * cap | 4, I + 1), within a
      // dyn vector's limit (vec-grow.ts)
      c.localGet(I);
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.arrayLen();
      c.i32GeS();
      c.ifVoid();
      const lim = this.growLimit(v);
      emitGrowNeedCheck(c, lim, (x) => { x.localGet(I); x.i32Const(1); x.i32Add(); });
      emitCapClamp(c, lim, (x) => {
        emitDoubledCap(x, (y) => { y.localGet(V); y.structGet(v.struct, BUF); y.arrayLen(); });
        x.localTee(J);
        x.localGet(I);
        x.i32Const(1);
        x.i32Add();
        x.localGet(J);
        x.localGet(I);
        x.i32GtS();
        x.select();
      });
      c.arrayNewDefault(v.bufType);
      c.localSet(NB);
      c.localGet(NB);
      c.i32Const(0);
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.i32Const(0);
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.arrayCopy(v.bufType, v.bufType);
      c.localGet(V);
      c.localGet(NB);
      c.refAsNonNull();
      c.structSet(v.struct, BUF);
      c.end();
      // fill [len, I) with the element's undefined
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.localSet(J);
      c.block();
      c.loop();
      c.localGet(J);
      c.localGet(I);
      c.i32GeS();
      c.brIf(1);
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localGet(J);
      this.emitUndef(c, v);
      c.arraySet(v.bufType);
      c.localGet(J);
      c.i32Const(1);
      c.i32Add();
      c.localSet(J);
      c.br(0);
      c.end();
      c.end();
      c.localGet(V);
      c.localGet(I);
      c.structSet(v.struct, LEN);
      if (this.deps.holesFlag !== undefined) {
        c.i32Const(1);
        c.globalSet(this.deps.holesFlag());
      }
      this.mb.setBody(idx, [this.nullableBuf(v), I32], c.bytes());
      return idx;
    });
  },

  /** %w.vec.push1 — (vec, elem) → (); the unchecked append. */
  pushOne(v: VecInfo): number {
    return this.cached(`${v.key}:push1`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.vecRef(v), v.elemVal], []),
        `%w.vec.push1:${v.key}`,
      );
      const c = new Code();
      const V = 0;
      const E = 1;
      const L = 2;
      const NB = 3;
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.localSet(L);
      this.emitEnsureCapacity(c, v, V, L, NB);
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localGet(L);
      c.localGet(E);
      c.arraySet(v.bufType);
      c.localGet(V);
      c.localGet(L);
      c.i32Const(1);
      c.i32Add();
      c.structSet(v.struct, LEN);
      this.mb.setBody(idx, [I32, this.nullableBuf(v)], c.bytes());
      return idx;
    });
  },

  /** %w.vec.pushN — (vec, srcVec) → (); append a whole array (spread). */
  pushSpread(v: VecInfo): number {
    return this.cached(`${v.key}:pushN`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.vecRef(v), this.vecRef(v)], []),
        `%w.vec.pushN:${v.key}`,
      );
      const c = new Code();
      const V = 0;
      const S = 1;
      const L = 2;
      const N = 3;
      const NB = 4;
      c.localGet(V);
      c.structGet(v.struct, LEN);
      c.localSet(L);
      c.localGet(S);
      c.structGet(v.struct, LEN);
      c.localSet(N);
      // Ensure the last new slot (L + N - 1) fits; a doubling may not
      // suffice for a large source, so grow to exactly the need then.
      c.localGet(L);
      c.localGet(N);
      c.i32Add();
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.arrayLen();
      c.i32GtS();
      c.ifVoid();
      {
        // ncap = max(2*cap | 4, L + N), within a dyn vector's limit
        // (vec-grow.ts)
        const lim = this.growLimit(v);
        const need = (x: Code): void => { x.localGet(L); x.localGet(N); x.i32Add(); };
        const doubled = (x: Code): void => emitDoubledCap(x, (y) => { y.localGet(V); y.structGet(v.struct, BUF); y.arrayLen(); });
        emitGrowNeedCheck(c, lim, need);
        emitCapClamp(c, lim, (x) => {
          need(x);
          doubled(x);
          need(x);
          doubled(x);
          x.i32GtS();
          x.select();
        });
        c.arrayNewDefault(v.bufType);
        c.localSet(NB);
        c.localGet(NB);
        c.i32Const(0);
        c.localGet(V);
        c.structGet(v.struct, BUF);
        c.i32Const(0);
        c.localGet(L);
        c.arrayCopy(v.bufType, v.bufType);
        c.localGet(V);
        c.localGet(NB);
        c.refAsNonNull();
        c.structSet(v.struct, BUF);
      }
      c.end();
      c.localGet(V);
      c.structGet(v.struct, BUF);
      c.localGet(L);
      c.localGet(S);
      c.structGet(v.struct, BUF);
      c.i32Const(0);
      c.localGet(N);
      emitVecCopy(c, v, this.deps.dynElems, "fill");
      c.localGet(V);
      c.localGet(L);
      c.localGet(N);
      c.i32Add();
      c.structSet(v.struct, LEN);
      this.mb.setBody(idx, [I32, I32, this.nullableBuf(v)], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<VecBuilder> & PartMethods;

declare module "../arrays.js" {
  interface VecBuilder {
    emitEnsureCapacity: (typeof vecWritePart)["emitEnsureCapacity"];
    growLimit: (typeof vecWritePart)["growLimit"];
    nullableBuf: (typeof vecWritePart)["nullableBuf"];
    newLen: (typeof vecWritePart)["newLen"];
    set: (typeof vecWritePart)["set"];
    emitWriteIndexCheck: (typeof vecWritePart)["emitWriteIndexCheck"];
    setGrow: (typeof vecWritePart)["setGrow"];
    growGap: (typeof vecWritePart)["growGap"];
    pushOne: (typeof vecWritePart)["pushOne"];
    pushSpread: (typeof vecWritePart)["pushSpread"];
  }
}
