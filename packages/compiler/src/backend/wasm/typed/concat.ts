/* BytesBuilder part: Buffer.concat, with and without its total length.
 *
 * Installed on BytesBuilder.prototype by installPart (typedarrays.ts). */
import { BUF, LEN } from "../vec/layout.js";
import { Code } from "../code.js";
import { F64, I32, type ValType } from "../module.js";
import { STORAGE, OFF, BLEN } from "./bytes-fields.js";
import type { BytesBuilder } from "../typedarrays.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const bytesConcatPart = {
  bytesVecRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.deps.bytesVec().struct };
  },

  bytesVecBufRefNN(): ValType {
    return { kind: "ref", nullable: false, typeIndex: this.deps.bytesVec().bufType };
  },

  /** %w.bytes.concatLen — (list: vec(bytes<u8>), f64 total) → bytes<u8>;
   * Buffer.concat(list, totalLength) (scr_bytes_concat_len). The EMPTY-
   * LIST short-circuit runs BEFORE `total` is even looked at — measured
   * directly: `Buffer.concat([], -1)` and `Buffer.concat([], NaN)` both
   * answer `""`, NEITHER throwing, confirming the C reference's own
   * comment here (unlike this round's two other C-reference divergences
   * — this one held up). Otherwise: `total` validates via
   * validateOffHelper ("length", [0, MAX_SAFE_INTEGER]) — THEN
   * emitByteSizeGuard runs (S034's THIRD call site; `total` is already a
   * BYTE count, esz=1) — the doc comment on that guard requires running
   * it AFTER any catchable-RangeError validation, which this preserves.
   * The copy loop truncates (stops once `total` bytes are written,
   * whichever parts are left over are simply never copied) or zero-pads
   * (a fresh `array.new_default` is already zero-filled by WasmGC —
   * measured: `Buffer.concat([a,b], 8)` on a 5-byte sum zero-pads the
   * trailing 3 bytes, matching the C reference's own memcpy-into-a-
   * calloc'd-buffer shape, which this mirrors for free by construction). */
  concatLenHelper(): number {
    return this.cached("concatLen", () => {
      const v = this.deps.bytesVec();
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesVecRef(), F64], [this.bytesRef()]),
        "%w.bytes.concatLen",
      );
      const c = new Code();
      const LIST = 0, TOTAL = 1;
      const LISTLEN = 2, LISTBUF = 3, TOTALI = 4, OUT = 5, O = 6, I = 7, PART = 8, TAKE = 9;
      c.localGet(LIST);
      c.structGet(v.struct, LEN);
      c.localSet(LISTLEN);
      c.localGet(LISTLEN);
      c.i32Eqz();
      c.ifVoid();
      {
        c.i32Const(0);
        c.arrayNewDefault(this.bufType());
        c.i32Const(0);
        c.i32Const(0);
        c.structNew(this.bytesType());
        c.return_();
      }
      c.end();
      this.deps.lit(c, "length");
      c.localGet(TOTAL);
      c.f64Const(9007199254740991);
      c.call(this.validateOffHelper());
      c.i32Eqz();
      c.ifVoid();
      {
        c.refNull(this.bytesType());
        c.return_();
      }
      c.end();
      this.emitByteSizeGuard(c, 1, () => c.localGet(TOTAL));
      c.localGet(TOTAL);
      c.i32TruncF64S();
      c.localSet(TOTALI);
      c.localGet(TOTALI);
      c.arrayNewDefault(this.bufType());
      c.localSet(OUT);
      c.localGet(LIST);
      c.structGet(v.struct, BUF);
      c.localSet(LISTBUF);
      c.i32Const(0);
      c.localSet(O);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(LISTLEN);
      c.i32GeS();
      c.brIf(1);
      c.localGet(O);
      c.localGet(TOTALI);
      c.i32GeS();
      c.brIf(1);
      c.localGet(LISTBUF);
      c.localGet(I);
      c.arrayGet(v.bufType);
      c.refAsNonNull();
      c.localSet(PART);
      c.localGet(PART);
      c.structGet(this.bytesType(), BLEN);
      c.localGet(TOTALI);
      c.localGet(O);
      c.i32Sub();
      c.i32GtS();
      c.ifResult(I32);
      c.localGet(TOTALI);
      c.localGet(O);
      c.i32Sub();
      c.else_();
      c.localGet(PART);
      c.structGet(this.bytesType(), BLEN);
      c.end();
      c.localSet(TAKE);
      c.localGet(OUT);
      c.localGet(O);
      c.localGet(PART);
      c.structGet(this.bytesType(), STORAGE);
      c.localGet(PART);
      c.structGet(this.bytesType(), OFF);
      c.localGet(TAKE);
      c.arrayCopy(this.bufType(), this.bufType());
      c.localGet(O);
      c.localGet(TAKE);
      c.i32Add();
      c.localSet(O);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(OUT);
      c.i32Const(0);
      c.localGet(TOTALI);
      c.structNew(this.bytesType());
      this.mb.setBody(
        idx,
        [I32, this.bytesVecBufRefNN(), I32, this.bufRefNN(), I32, I32, this.bytesRef(), I32],
        c.bytes(),
      );
      return idx;
    });
  },

  /** %w.bytes.concat — (list: vec(bytes<u8>)) → bytes<u8>; Buffer.concat
   * (list) with no explicit length — total is the SUM of every part's
   * length, accumulated in F64 (not i32): each part's length is already
   * < 2^31 individually (S034), but summing enough of them in i32
   * arithmetic could wrap (2 near-cap buffers wraps negative; 3+ can
   * wrap back to a small positive) — accumulating in f64 instead (exact
   * up to 2^53, far past anything reachable here) sidesteps that
   * entirely, so emitByteSizeGuard's own check (reached via
   * concatLenHelper, which this defers to once the total is known) is
   * what decides oversized-or-not, not an accidental wraparound. Never
   * returns the SAME reference as a single-element input — measured:
   * `Buffer.concat([a]) === a` is `false` on Node; concat always copies,
   * with no single-element special case. */
  concatHelper(): number {
    return this.cached("concat", () => {
      const v = this.deps.bytesVec();
      const idx = this.mb.declareFunc(this.mb.funcType([this.bytesVecRef()], [this.bytesRef()]), "%w.bytes.concat");
      const c = new Code();
      const LIST = 0;
      const LISTLEN = 1, LISTBUF = 2, TOTAL = 3, I = 4;
      c.localGet(LIST);
      c.structGet(v.struct, LEN);
      c.localSet(LISTLEN);
      c.localGet(LIST);
      c.structGet(v.struct, BUF);
      c.localSet(LISTBUF);
      c.f64Const(0);
      c.localSet(TOTAL);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(LISTLEN);
      c.i32GeS();
      c.brIf(1);
      c.localGet(TOTAL);
      c.localGet(LISTBUF);
      c.localGet(I);
      c.arrayGet(v.bufType);
      c.refAsNonNull();
      c.structGet(this.bytesType(), BLEN);
      c.f64ConvertI32S();
      c.f64Add();
      c.localSet(TOTAL);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(LIST);
      c.localGet(TOTAL);
      c.call(this.concatLenHelper());
      this.mb.setBody(idx, [I32, this.bytesVecBufRefNN(), F64, I32], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<BytesBuilder> & PartMethods;

declare module "../typedarrays.js" {
  interface BytesBuilder {
    bytesVecRef: (typeof bytesConcatPart)["bytesVecRef"];
    bytesVecBufRefNN: (typeof bytesConcatPart)["bytesVecBufRefNN"];
    concatLenHelper: (typeof bytesConcatPart)["concatLenHelper"];
    concatHelper: (typeof bytesConcatPart)["concatHelper"];
  }
}
