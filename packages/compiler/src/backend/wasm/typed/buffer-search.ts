/* BytesBuilder part: Buffer indexOf, lastIndexOf and includes, for a
 * Buffer, string or number needle.
 *
 * Installed on BytesBuilder.prototype by installPart (typedarrays.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import { STORAGE, OFF, BLEN } from "./bytes-fields.js";
import type { BytesBuilder } from "../typedarrays.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const bytesBufferSearchPart = {
  /** %w.bytes.indexOf:<fwd|bwd> — (b, needle, off, align) → f64; the
   * shared search core (scr_bytes_index_of), never throws. `align`==2 is
   * utf16le's even-offset stride; anything else steps by 1. Byte-compare
   * is a hand-rolled inner loop (WasmGC has no memcmp) structured as a
   * nested block/loop: the inner "all NLEN bytes matched" case returns
   * directly (`return_()` works from any nesting depth, unlike `br`,
   * which is why this needs no third branch target), a mismatch `br`s out
   * of the inner block to advance the outer search by `step`. */
  indexOfHelper(fwd: boolean): number {
    return this.cached(`indexOf:${fwd ? "fwd" : "bwd"}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), this.bytesRef(), F64, F64], [F64]),
        `%w.bytes.indexOf:${fwd ? "fwd" : "bwd"}`,
      );
      const c = new Code();
      // Push order matches the emitter's arg order (needle, align, then
      // byteOffset — validate.ts's [BYTES_U8, F64, F64] contract), NOT
      // alphabetical/mnemonic order — ALIGN is param 2, BOFF is param 3.
      // BOFF (not OFF) to avoid shadowing the file-scope struct-field
      // constant OFF=1 that structGet(bytesType(), OFF) below still needs.
      const B = 0, NEEDLE = 1, ALIGN = 2, BOFF = 3;
      const LENI = 4, NLEN = 5, STEP = 6, O = 7, START = 8, I = 9, J = 10, BUFL = 11, NBUFL = 12;
      c.localGet(B);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      c.localGet(NEEDLE);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(NLEN);
      c.localGet(ALIGN);
      c.f64Const(2);
      c.f64Eq();
      c.ifResult(I32);
      c.i32Const(2);
      c.else_();
      c.i32Const(1);
      c.end();
      c.localSet(STEP);
      // o = isNaN(off) ? (fwd ? 0 : len) : trunc(off)
      c.localGet(BOFF);
      c.localGet(BOFF);
      c.f64Ne();
      c.ifResult(F64);
      if (fwd) {
        c.f64Const(0);
      } else {
        c.localGet(LENI);
        c.f64ConvertI32S();
      }
      c.else_();
      c.localGet(BOFF);
      c.f64Trunc();
      c.end();
      c.localSet(O);
      // if (o < 0) { o += len; if (o < 0) { if (!fwd && nlen) return -1; o = 0; } }
      c.localGet(O);
      c.f64Const(0);
      c.f64Lt();
      c.ifVoid();
      {
        c.localGet(O);
        c.localGet(LENI);
        c.f64ConvertI32S();
        c.f64Add();
        c.localSet(O);
        c.localGet(O);
        c.f64Const(0);
        c.f64Lt();
        c.ifVoid();
        {
          // node_buffer.cc IndexOfOffset: before the start, a backward
          // search finds nothing but an empty needle, which is at 0.
          if (!fwd) {
            c.localGet(NLEN);
            c.ifVoid();
            c.f64Const(-1);
            c.return_();
            c.end();
          }
          c.f64Const(0);
          c.localSet(O);
        }
        c.end();
      }
      c.end();
      // if (nlen == 0) return o > len ? len : o
      c.localGet(NLEN);
      c.i32Eqz();
      c.ifVoid();
      {
        c.localGet(O);
        c.localGet(LENI);
        c.f64ConvertI32S();
        c.f64Gt();
        c.ifResult(F64);
        c.localGet(LENI);
        c.f64ConvertI32S();
        c.else_();
        c.localGet(O);
        c.end();
        c.return_();
      }
      c.end();
      // if (nlen > len) return -1
      c.localGet(NLEN);
      c.localGet(LENI);
      c.i32GtS();
      c.ifVoid();
      {
        c.f64Const(-1);
        c.return_();
      }
      c.end();
      c.localGet(B);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFL);
      c.localGet(NEEDLE);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(NBUFL);
      if (fwd) {
        c.localGet(O);
        c.localGet(LENI);
        c.f64ConvertI32S();
        c.f64Gt();
        c.ifResult(I32);
        c.localGet(LENI);
        c.else_();
        c.localGet(O);
        c.i32TruncF64S();
        c.end();
        c.localSet(START);
        // Rounds DOWN to the nearest even offset — measured directly
        // against Node (NOT the C reference's `start += start % 2`, which
        // rounds UP for forward search and does not match: on
        // Buffer.from("aXaY","utf16le"), indexOf("a", 1, "utf16le") is 0
        // on Node, not 4 — a genuine C-runtime divergence from Node,
        // filed on the board, not ported here). Backward already rounded
        // down and matched Node exactly at every offset tested.
        c.localGet(STEP);
        c.i32Const(2);
        c.i32Eq();
        c.ifVoid();
        {
          c.localGet(START);
          c.localGet(START);
          c.i32Const(2);
          c.i32RemS();
          c.i32Sub();
          c.localSet(START);
        }
        c.end();
      } else {
        // start = o > (len - nlen) ? (len - nlen) : o; if (step==2) start -= start%2
        c.localGet(O);
        c.localGet(LENI);
        c.localGet(NLEN);
        c.i32Sub();
        c.f64ConvertI32S();
        c.f64Gt();
        c.ifResult(I32);
        c.localGet(LENI);
        c.localGet(NLEN);
        c.i32Sub();
        c.else_();
        c.localGet(O);
        c.i32TruncF64S();
        c.end();
        c.localSet(START);
        c.localGet(STEP);
        c.i32Const(2);
        c.i32Eq();
        c.ifVoid();
        {
          c.localGet(START);
          c.localGet(START);
          c.i32Const(2);
          c.i32RemS();
          c.i32Sub();
          c.localSet(START);
        }
        c.end();
      }
      c.localGet(START);
      c.localSet(I);
      c.block();
      c.loop();
      if (fwd) {
        c.localGet(I);
        c.localGet(NLEN);
        c.i32Add();
        c.localGet(LENI);
        c.i32GtS();
        c.brIf(1);
      } else {
        c.localGet(I);
        c.i32Const(0);
        c.i32LtS();
        c.brIf(1);
      }
      c.block();
      c.i32Const(0);
      c.localSet(J);
      c.loop();
      c.localGet(J);
      c.localGet(NLEN);
      c.i32GeS();
      c.ifVoid();
      {
        c.localGet(I);
        c.f64ConvertI32S();
        c.return_();
      }
      c.end();
      c.localGet(BUFL);
      c.localGet(B);
      c.structGet(this.bytesType(), OFF);
      c.localGet(I);
      c.i32Add();
      c.localGet(J);
      c.i32Add();
      c.arrayGetU(this.bufType());
      c.localGet(NBUFL);
      c.localGet(NEEDLE);
      c.structGet(this.bytesType(), OFF);
      c.localGet(J);
      c.i32Add();
      c.arrayGetU(this.bufType());
      c.i32Ne();
      c.brIf(1);
      c.localGet(J);
      c.i32Const(1);
      c.i32Add();
      c.localSet(J);
      c.br(0);
      c.end();
      c.end();
      if (fwd) {
        c.localGet(I);
        c.localGet(STEP);
        c.i32Add();
        c.localSet(I);
      } else {
        // backward: if (i < step) break (handled by the i<0 check above
        // after this subtraction wraps negative — step<=2 and i>=0 here,
        // so i-step can go to exactly -1 or -2, caught next iteration).
        c.localGet(I);
        c.localGet(STEP);
        c.i32Sub();
        c.localSet(I);
      }
      c.br(0);
      c.end();
      c.end();
      c.f64Const(-1);
      this.mb.setBody(
        idx,
        [I32, I32, I32, F64, I32, I32, I32, this.bufRefNN(), this.bufRefNN()],
        c.bytes(),
      );
      return idx;
    });
  },

  /** %w.bytes.indexOfNum:<fwd|bwd> — (b, f64 value, f64 off) → f64; builds
   * a fresh 1-byte needle (`value` masked & 0xFF, the same coercion as an
   * element write) and defers to indexOfHelper with align=1 — mirrors the
   * C reference's stack-allocated single-byte `ScrBytes needle` (WasmGC
   * has no stack allocation, so this heap-allocates a tiny array+struct
   * per call instead; correctness over micro-optimization here). */
  indexOfNumHelper(fwd: boolean): number {
    return this.cached(`indexOfNum:${fwd ? "fwd" : "bwd"}`, () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.bytesRef(), F64, F64], [F64]),
        `%w.bytes.indexOfNum:${fwd ? "fwd" : "bwd"}`,
      );
      const c = new Code();
      const B = 0, V = 1, OFF = 2;
      const BYTE = 3, ARR = 4, NEEDLE = 5;
      c.localGet(V);
      c.call(this.deps.toInt32());
      c.i32Const(0xff);
      c.i32And();
      c.localSet(BYTE);
      c.i32Const(1);
      c.arrayNewDefault(this.bufType());
      c.localSet(ARR);
      c.localGet(ARR);
      c.i32Const(0);
      c.localGet(BYTE);
      c.arraySet(this.bufType());
      c.localGet(ARR);
      c.i32Const(0);
      c.i32Const(1);
      c.structNew(this.bytesType());
      c.localSet(NEEDLE);
      c.localGet(B);
      c.localGet(NEEDLE);
      c.f64Const(1); // align — indexOfHelper's param order is (b, needle, align, byteOffset)
      c.localGet(OFF);
      c.call(this.indexOfHelper(fwd));
      this.mb.setBody(idx, [I32, this.bufRefNN(), this.bytesRef()], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<BytesBuilder> & PartMethods;

declare module "../typedarrays.js" {
  interface BytesBuilder {
    indexOfHelper: (typeof bytesBufferSearchPart)["indexOfHelper"];
    indexOfNumHelper: (typeof bytesBufferSearchPart)["indexOfNumHelper"];
  }
}
