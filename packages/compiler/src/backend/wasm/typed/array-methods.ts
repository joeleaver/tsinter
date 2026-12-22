/* BytesBuilder part: the TypedArray.prototype methods join, with,
 * toReversed and fill, and Buffer equals.
 *
 * Installed on BytesBuilder.prototype by installPart (typedarrays.ts). */
import { bytesElemSize } from "../../../ir/nodes.js";
import { Code } from "../code.js";
import { buildTypedEquals } from "../typed-equals.js";
import { F64, I32, type ValType } from "../module.js";
import { STORAGE, OFF, BLEN } from "./bytes-fields.js";
import { emitArgDefault } from "./optional-args.js";
import type { BytesBuilder, BytesElem } from "../typedarrays.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const bytesArrayMethodsPart = {
  /** %w.bytes.join:<elem> — (bytes, str sep) → str; Array.prototype.join
   * over the elements' Number ToString (Uint8Array.prototype.join, u8-
   * only at the lowering — this file stays generic like everything
   * else). Mirrors VecBuilder.join's f64-element arm (board #291's
   * measure-then-copy shape, which board #317 brought here: this body
   * still accumulated with one %w.concat per element, quadratic in the
   * element count), reading bytes storage directly instead of a vec
   * buffer. Pass 1 formats each element once into PARTS and sums the
   * lengths; pass 2 copies separators and parts into one fresh array. */
  joinHelper(elem: BytesElem): number {
    const esz = this.esize(elem);
    return this.cached(`join:${elem}`, () => {
      const strRefT = this.deps.strRef();
      const strT = this.deps.strType();
      const partsType = this.mb.arrayType(strRefT, true);
      const partsRefT: ValType = { kind: "ref", nullable: true, typeIndex: partsType };
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), strRefT], [strRefT]),
        `%w.bytes.join:${elem}`,
      );
      const c = new Code();
      const V = 0, SEP = 1, LENI = 2, I = 3, ACC = 4, BUFL = 5, ADDR = 6, BITS = 7;
      const TOT = 8, POS = 9, PARTS = 10, S = 11;
      const forEach = (body: () => void): void => {
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(LENI);
        c.i32GeS();
        c.brIf(1);
        body();
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
      };
      c.localGet(V);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      c.localGet(V);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFL);
      c.localGet(LENI);
      c.arrayNewDefault(partsType);
      c.localSet(PARTS);
      // separators: (n - 1) * |sep| when n > 0
      c.localGet(LENI);
      c.ifResult(I32);
      c.localGet(LENI);
      c.i32Const(1);
      c.i32Sub();
      c.localGet(SEP);
      c.arrayLen();
      c.i32Mul();
      c.else_();
      c.i32Const(0);
      c.end();
      c.localSet(TOT);
      forEach(() => {
        c.localGet(V);
        c.structGet(this.bytesType(), OFF);
        c.localGet(I);
        if (esz > 1) {
          c.i32Const(esz);
          c.i32Mul();
        }
        c.i32Add();
        c.localSet(ADDR);
        this.emitWidenElem(c, elem, BUFL, ADDR, BITS, S + 1);
        c.call(this.deps.f64ToStr());
        c.localSet(S);
        c.localGet(PARTS);
        c.localGet(I);
        c.localGet(S);
        c.arraySet(partsType);
        c.localGet(S);
        c.arrayLen();
        c.localGet(TOT);
        c.i32Add();
        c.localSet(TOT);
      });
      c.localGet(TOT);
      c.arrayNewDefault(strT);
      c.localSet(ACC);
      c.i32Const(0);
      c.localSet(POS);
      const copyIn = (pushSrc: () => void): void => {
        c.localGet(ACC);
        c.localGet(POS);
        pushSrc();
        c.i32Const(0);
        pushSrc();
        c.arrayLen();
        c.arrayCopy(strT, strT);
        c.localGet(POS);
        pushSrc();
        c.arrayLen();
        c.i32Add();
        c.localSet(POS);
      };
      forEach(() => {
        c.localGet(I);
        c.ifVoid();
        copyIn(() => c.localGet(SEP));
        c.end();
        c.localGet(PARTS);
        c.localGet(I);
        c.arrayGet(partsType);
        c.localSet(S);
        copyIn(() => c.localGet(S));
      });
      c.localGet(ACC);
      this.mb.setBody(
        idx,
        [I32, I32, strRefT, this.bufRefNN(), I32, I32, I32, I32, partsRefT, strRefT, ...this.widenLocals(elem)],
        c.bytes(),
      );
      return idx;
    });
  },

  /** %w.bytes.with:<elem> — (bytes, f64 index, f64 value) → bytes; a
   * fresh copy with one element replaced. THROWS Node's constant "Invalid
   * typed array index" RangeError (measured: no dynamic parts) on an
   * out-of-range relative index. u8-only at the lowering. */
  withHelper(elem: BytesElem): number {
    const esz = this.esize(elem);
    return this.cached(`with:${elem}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), F64, F64], [this.bytesRef()]),
        `%w.bytes.with:${elem}`,
      );
      const c = new Code();
      const V = 0, IDX = 1, VAL = 2, LENI = 3, REL = 4, ACTUAL = 5, OUTBUF = 6, ADDR = 7, BITS = 8;
      c.localGet(V);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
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
      c.localGet(LENI);
      c.f64ConvertI32S();
      c.localGet(REL);
      c.f64Add();
      c.localSet(REL);
      c.end();
      c.localGet(REL);
      c.f64Const(0);
      c.f64Lt();
      c.localGet(REL);
      c.localGet(LENI);
      c.f64ConvertI32S();
      c.f64Ge();
      c.i32Or();
      c.ifVoid();
      this.deps.throwError(
        c,
        "%RangeError",
        "RangeError",
        (x) => this.deps.lit(x, "Invalid typed array index"),
        null,
      );
      c.refNull(this.bytesType());
      c.return_();
      c.end();
      c.localGet(REL);
      c.i32TruncF64S();
      c.localSet(ACTUAL);
      c.localGet(LENI);
      if (esz > 1) {
        c.i32Const(esz);
        c.i32Mul();
      }
      c.arrayNewDefault(this.bufType());
      c.localSet(OUTBUF);
      c.localGet(OUTBUF);
      c.i32Const(0);
      c.localGet(V);
      c.structGet(this.bytesType(), STORAGE);
      c.localGet(V);
      c.structGet(this.bytesType(), OFF);
      c.localGet(LENI);
      if (esz > 1) {
        c.i32Const(esz);
        c.i32Mul();
      }
      c.arrayCopy(this.bufType(), this.bufType());
      c.localGet(ACTUAL);
      if (esz > 1) {
        c.i32Const(esz);
        c.i32Mul();
      }
      c.localSet(ADDR);
      this.emitScatterElem(c, elem, VAL, OUTBUF, ADDR, BITS);
      c.localGet(OUTBUF);
      c.i32Const(0);
      c.localGet(LENI);
      c.structNew(this.bytesType());
      this.mb.setBody(idx, [I32, F64, I32, this.bufRefNN(), I32, I32], c.bytes());
      return idx;
    });
  },

  /** %w.bytes.toReversed:<elem> — (bytes) → bytes; a fresh reversed copy. */
  toReversedHelper(elem: BytesElem): number {
    const esz = this.esize(elem);
    return this.cached(`toReversed:${elem}`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.bytesRef()], [this.bytesRef()]), `%w.bytes.toReversed:${elem}`);
      const c = new Code();
      const V = 0, LENI = 1, OUTBUF = 2, I = 3, SRCADDR = 4, DSTADDR = 5, BUFL = 6;
      c.localGet(V);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      c.localGet(LENI);
      if (esz > 1) {
        c.i32Const(esz);
        c.i32Mul();
      }
      c.arrayNewDefault(this.bufType());
      c.localSet(OUTBUF);
      c.localGet(V);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFL);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(LENI);
      c.i32GeS();
      c.brIf(1);
      c.localGet(V);
      c.structGet(this.bytesType(), OFF);
      c.localGet(LENI);
      c.i32Const(1);
      c.i32Sub();
      c.localGet(I);
      c.i32Sub();
      if (esz > 1) {
        c.i32Const(esz);
        c.i32Mul();
      }
      c.i32Add();
      c.localSet(SRCADDR);
      c.localGet(I);
      if (esz > 1) {
        c.i32Const(esz);
        c.i32Mul();
      }
      c.localSet(DSTADDR);
      for (let k = 0; k < esz; k++) {
        c.localGet(OUTBUF);
        c.localGet(DSTADDR);
        if (k > 0) {
          c.i32Const(k);
          c.i32Add();
        }
        c.localGet(BUFL);
        c.localGet(SRCADDR);
        if (k > 0) {
          c.i32Const(k);
          c.i32Add();
        }
        c.arrayGetU(this.bufType());
        c.arraySet(this.bufType());
      }
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(OUTBUF);
      c.i32Const(0);
      c.localGet(LENI);
      c.structNew(this.bytesType());
      this.mb.setBody(idx, [I32, this.bufRefNN(), I32, I32, I32, this.bufRefNN()], c.bytes());
      return idx;
    });
  },

  /** %w.bytes.fillElem:<elem> — (bytes, f64 value, f64 start, f64 end) →
   * bytes (the RECEIVER — chaining, identity-preserving); TypedArray.
   * prototype.fill on NON-u8 receivers: per-element coercion, slice-
   * clamped relative indices, NEVER throws (u8 keeps the separate,
   * throwing Buffer fill family — deferred, see the header note). */
  fillElemHelper(elem: BytesElem): number {
    const esz = this.esize(elem);
    return this.cached(`fillElem:${elem}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), F64, F64, F64], [this.bytesRef()]),
        `%w.bytes.fillElem:${elem}`,
      );
      const c = new Code();
      const V = 0, VAL = 1, A = 2, B = 3, LENI = 4, S = 5, E = 6, BUFL = 7, I = 8, ADDR = 9, BITS = 10;
      c.localGet(V);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      this.emitRelIndex(c, A, LENI);
      c.localSet(S);
      emitArgDefault(c, B, () => c.f64Const(Infinity));
      this.emitRelIndex(c, B, LENI);
      c.localSet(E);
      c.localGet(V);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFL);
      c.localGet(S);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(E);
      c.i32GeS();
      c.brIf(1);
      c.localGet(V);
      c.structGet(this.bytesType(), OFF);
      c.localGet(I);
      if (esz > 1) {
        c.i32Const(esz);
        c.i32Mul();
      }
      c.i32Add();
      c.localSet(ADDR);
      this.emitScatterElem(c, elem, VAL, BUFL, ADDR, BITS);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(V);
      this.mb.setBody(idx, [I32, I32, I32, this.bufRefNN(), I32, I32, I32], c.bytes());
      return idx;
    });
  },

  /* ── comparison ─────────────────────────────────────────────────────── */

  /** %w.bytes.equals[.xN] — (a, b) → i32 bool; element count + the
   * `len × esize` content bytes of `elem`'s kind, never throws
   * (typed-equals.ts). Interned per element SIZE: the compare reads only
   * raw storage bytes, so kinds of one size share it. */
  equalsHelper(elem: BytesElem): number {
    const esize = bytesElemSize(elem);
    return this.cached(`equals:${esize}`, () =>
      buildTypedEquals(
        {
          mb: this.mb,
          bytesType: this.bytesType(),
          bytesRef: this.bytesRef(),
          bufType: this.bufType(),
          bufRefNN: this.bufRefNN(),
          fields: { storage: STORAGE, off: OFF, len: BLEN },
        },
        esize,
      ),
    );
  },
} satisfies ThisType<BytesBuilder> & PartMethods;

declare module "../typedarrays.js" {
  interface BytesBuilder {
    joinHelper: (typeof bytesArrayMethodsPart)["joinHelper"];
    withHelper: (typeof bytesArrayMethodsPart)["withHelper"];
    toReversedHelper: (typeof bytesArrayMethodsPart)["toReversedHelper"];
    fillElemHelper: (typeof bytesArrayMethodsPart)["fillElemHelper"];
    equalsHelper: (typeof bytesArrayMethodsPart)["equalsHelper"];
  }
}
