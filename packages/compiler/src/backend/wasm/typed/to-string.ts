/* BytesBuilder part: Buffer toString, one decoder per canonical
 * encoding.
 *
 * Installed on BytesBuilder.prototype by installPart (typedarrays.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { STORAGE, OFF, BLEN } from "./bytes-fields.js";
import type { BytesBuilder } from "../typedarrays.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const bytesToStringPart = {
  /** %w.bytes.toStr:<enc> — (bytes<u8>) → str; the `toString(enc)`
   * decode surface (Buffer.prototype.toString / util.TextDecoder share
   * this — utf8's WHATWG maximal-subpart replacement rule, the OTHER six
   * encodings' simpler element-wise walks). Never throws. */
  toStrHelper(enc: string): number {
    return this.cached(`toStr:${enc}`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.bytesRef()], [this.strRefN()]), `%w.bytes.toStr:${enc}`);
      const c = new Code();
      if (enc === "hex") {
        const V = 0, LENI = 1, BUFL = 2, OUT = 3, I = 4, BYTE = 5, HI = 6, LO = 7;
        c.localGet(V);
        c.structGet(this.bytesType(), BLEN);
        c.localSet(LENI);
        c.localGet(V);
        c.structGet(this.bytesType(), STORAGE);
        c.localSet(BUFL);
        c.localGet(LENI);
        c.i32Const(2);
        c.i32Mul();
        c.arrayNewDefault(this.deps.strType());
        c.localSet(OUT);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(LENI);
        c.i32GeS();
        c.brIf(1);
        c.localGet(BUFL);
        c.localGet(V);
        c.structGet(this.bytesType(), OFF);
        c.localGet(I);
        c.i32Add();
        c.arrayGetU(this.bufType());
        c.localSet(BYTE);
        c.localGet(BYTE);
        c.i32Const(4);
        c.i32ShrU();
        c.localSet(HI);
        c.localGet(BYTE);
        c.i32Const(0xf);
        c.i32And();
        c.localSet(LO);
        c.localGet(OUT);
        c.localGet(I);
        c.i32Const(2);
        c.i32Mul();
        this.emitHexDigit(c, HI);
        c.arraySet(this.deps.strType());
        c.localGet(OUT);
        c.localGet(I);
        c.i32Const(2);
        c.i32Mul();
        c.i32Const(1);
        c.i32Add();
        this.emitHexDigit(c, LO);
        c.arraySet(this.deps.strType());
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.localGet(OUT);
        this.mb.setBody(idx, [I32, this.bufRefNN(), this.strBufRefNN(), I32, I32, I32, I32], c.bytes());
        return idx;
      }
      if (enc === "base64" || enc === "base64url") {
        const url = enc === "base64url";
        const V = 0, LENI = 1, BUFL = 2, ALPHA = 3, OUTLEN = 4, OUT = 5, I = 6, O = 7, VAL = 8, B0 = 9, B1 = 10, B2 = 11, REM = 12;
        c.localGet(V);
        c.structGet(this.bytesType(), BLEN);
        c.localSet(LENI);
        c.localGet(V);
        c.structGet(this.bytesType(), STORAGE);
        c.localSet(BUFL);
        this.deps.lit(
          c,
          url
            ? "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
            : "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/",
        );
        c.localSet(ALPHA);
        if (url) {
          // full*4 + (rem==0?0:rem+1)
          c.localGet(LENI);
          c.i32Const(3);
          c.i32DivS();
          c.i32Const(4);
          c.i32Mul();
          c.localGet(LENI);
          c.i32Const(3);
          c.i32RemS();
          c.ifResult(I32);
          c.localGet(LENI);
          c.i32Const(3);
          c.i32RemS();
          c.i32Const(1);
          c.i32Add();
          c.else_();
          c.i32Const(0);
          c.end();
          c.i32Add();
        } else {
          c.localGet(LENI);
          c.i32Const(2);
          c.i32Add();
          c.i32Const(3);
          c.i32DivS();
          c.i32Const(4);
          c.i32Mul();
        }
        c.localSet(OUTLEN);
        c.localGet(OUTLEN);
        c.arrayNewDefault(this.deps.strType());
        c.localSet(OUT);
        c.i32Const(0);
        c.localSet(I);
        c.i32Const(0);
        c.localSet(O);
        c.block();
        c.loop();
        c.localGet(I);
        c.i32Const(3);
        c.i32Add();
        c.localGet(LENI);
        c.i32GtS();
        c.brIf(1);
        c.localGet(BUFL);
        c.localGet(V);
        c.structGet(this.bytesType(), OFF);
        c.localGet(I);
        c.i32Add();
        c.arrayGetU(this.bufType());
        c.localSet(B0);
        c.localGet(BUFL);
        c.localGet(V);
        c.structGet(this.bytesType(), OFF);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.i32Add();
        c.arrayGetU(this.bufType());
        c.localSet(B1);
        c.localGet(BUFL);
        c.localGet(V);
        c.structGet(this.bytesType(), OFF);
        c.localGet(I);
        c.i32Const(2);
        c.i32Add();
        c.i32Add();
        c.arrayGetU(this.bufType());
        c.localSet(B2);
        c.localGet(B0);
        c.i32Const(16);
        c.i32Shl();
        c.localGet(B1);
        c.i32Const(8);
        c.i32Shl();
        c.i32Or();
        c.localGet(B2);
        c.i32Or();
        c.localSet(VAL);
        for (let k = 0; k < 4; k++) {
          c.localGet(OUT);
          c.localGet(O);
          if (k > 0) {
            c.i32Const(k);
            c.i32Add();
          }
          c.localGet(ALPHA);
          c.localGet(VAL);
          c.i32Const((3 - k) * 6);
          c.i32ShrU();
          c.i32Const(63);
          c.i32And();
          c.arrayGetU(this.deps.strType());
          c.arraySet(this.deps.strType());
        }
        c.localGet(I);
        c.i32Const(3);
        c.i32Add();
        c.localSet(I);
        c.localGet(O);
        c.i32Const(4);
        c.i32Add();
        c.localSet(O);
        c.br(0);
        c.end();
        c.end();
        c.localGet(LENI);
        c.localGet(I);
        c.i32Sub();
        c.localSet(REM);
        c.localGet(REM);
        c.i32Const(1);
        c.i32Eq();
        c.ifVoid();
        {
          c.localGet(BUFL);
          c.localGet(V);
          c.structGet(this.bytesType(), OFF);
          c.localGet(I);
          c.i32Add();
          c.arrayGetU(this.bufType());
          c.i32Const(16);
          c.i32Shl();
          c.localSet(VAL);
          c.localGet(OUT);
          c.localGet(O);
          c.localGet(ALPHA);
          c.localGet(VAL);
          c.i32Const(18);
          c.i32ShrU();
          c.i32Const(63);
          c.i32And();
          c.arrayGetU(this.deps.strType());
          c.arraySet(this.deps.strType());
          c.localGet(OUT);
          c.localGet(O);
          c.i32Const(1);
          c.i32Add();
          c.localGet(ALPHA);
          c.localGet(VAL);
          c.i32Const(12);
          c.i32ShrU();
          c.i32Const(63);
          c.i32And();
          c.arrayGetU(this.deps.strType());
          c.arraySet(this.deps.strType());
          if (!url) {
            c.localGet(OUT);
            c.localGet(O);
            c.i32Const(2);
            c.i32Add();
            c.i32Const(0x3d);
            c.arraySet(this.deps.strType());
            c.localGet(OUT);
            c.localGet(O);
            c.i32Const(3);
            c.i32Add();
            c.i32Const(0x3d);
            c.arraySet(this.deps.strType());
          }
        }
        c.else_();
        c.localGet(REM);
        c.i32Const(2);
        c.i32Eq();
        c.ifVoid();
        {
          c.localGet(BUFL);
          c.localGet(V);
          c.structGet(this.bytesType(), OFF);
          c.localGet(I);
          c.i32Add();
          c.arrayGetU(this.bufType());
          c.i32Const(16);
          c.i32Shl();
          c.localGet(BUFL);
          c.localGet(V);
          c.structGet(this.bytesType(), OFF);
          c.localGet(I);
          c.i32Const(1);
          c.i32Add();
          c.i32Add();
          c.arrayGetU(this.bufType());
          c.i32Const(8);
          c.i32Shl();
          c.i32Or();
          c.localSet(VAL);
          for (let k = 0; k < 3; k++) {
            c.localGet(OUT);
            c.localGet(O);
            if (k > 0) {
              c.i32Const(k);
              c.i32Add();
            }
            c.localGet(ALPHA);
            c.localGet(VAL);
            c.i32Const((3 - k) * 6);
            c.i32ShrU();
            c.i32Const(63);
            c.i32And();
            c.arrayGetU(this.deps.strType());
            c.arraySet(this.deps.strType());
          }
          if (!url) {
            c.localGet(OUT);
            c.localGet(O);
            c.i32Const(3);
            c.i32Add();
            c.i32Const(0x3d);
            c.arraySet(this.deps.strType());
          }
        }
        c.end();
        c.end();
        c.localGet(OUT);
        this.mb.setBody(
          idx,
          [I32, this.bufRefNN(), this.strRefN(), I32, this.strBufRefNN(), I32, I32, I32, I32, I32, I32, I32],
          c.bytes(),
        );
        return idx;
      }
      if (enc === "latin1" || enc === "ascii") {
        const V = 0, LENI = 1, BUFL = 2, OUT = 3, I = 4, BYTE = 5;
        c.localGet(V);
        c.structGet(this.bytesType(), BLEN);
        c.localSet(LENI);
        c.localGet(V);
        c.structGet(this.bytesType(), STORAGE);
        c.localSet(BUFL);
        c.localGet(LENI);
        c.arrayNewDefault(this.deps.strType());
        c.localSet(OUT);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(LENI);
        c.i32GeS();
        c.brIf(1);
        c.localGet(BUFL);
        c.localGet(V);
        c.structGet(this.bytesType(), OFF);
        c.localGet(I);
        c.i32Add();
        c.arrayGetU(this.bufType());
        c.localSet(BYTE);
        c.localGet(OUT);
        c.localGet(I);
        c.localGet(BYTE);
        if (enc === "ascii") {
          c.i32Const(0x7f);
          c.i32And();
        }
        c.arraySet(this.deps.strType());
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.localGet(OUT);
        this.mb.setBody(idx, [I32, this.bufRefNN(), this.strBufRefNN(), I32, I32], c.bytes());
        return idx;
      }
      if (enc === "utf16le") {
        const V = 0, LENI = 1, BUFL = 2, OUTLEN = 3, OUT = 4, U = 5;
        c.localGet(V);
        c.structGet(this.bytesType(), BLEN);
        c.localSet(LENI);
        c.localGet(V);
        c.structGet(this.bytesType(), STORAGE);
        c.localSet(BUFL);
        c.localGet(LENI);
        c.i32Const(2);
        c.i32DivS();
        c.localSet(OUTLEN);
        c.localGet(OUTLEN);
        c.arrayNewDefault(this.deps.strType());
        c.localSet(OUT);
        c.i32Const(0);
        c.localSet(U);
        c.block();
        c.loop();
        c.localGet(U);
        c.localGet(OUTLEN);
        c.i32GeS();
        c.brIf(1);
        c.localGet(OUT);
        c.localGet(U);
        c.localGet(BUFL);
        c.localGet(V);
        c.structGet(this.bytesType(), OFF);
        c.localGet(U);
        c.i32Const(2);
        c.i32Mul();
        c.i32Add();
        c.arrayGetU(this.bufType());
        c.localGet(BUFL);
        c.localGet(V);
        c.structGet(this.bytesType(), OFF);
        c.localGet(U);
        c.i32Const(2);
        c.i32Mul();
        c.i32Const(1);
        c.i32Add();
        c.i32Add();
        c.arrayGetU(this.bufType());
        c.i32Const(8);
        c.i32Shl();
        c.i32Or();
        c.arraySet(this.deps.strType());
        c.localGet(U);
        c.i32Const(1);
        c.i32Add();
        c.localSet(U);
        c.br(0);
        c.end();
        c.end();
        c.localGet(OUT);
        this.mb.setBody(idx, [I32, this.bufRefNN(), I32, this.strBufRefNN(), I32], c.bytes());
        return idx;
      }
      // utf8: WHATWG maximal-subpart replacement decode, ported from
      // scr_bytes_decode_utf8 with the output step changed from
      // re-encoded UTF-8 (the C runtime's own storage) to UTF-16 code
      // units (this tier's storage, S002) — a surrogate pair for
      // cp > 0xFFFF rather than a 4-byte re-encoding. Allocates the
      // worst case (one output unit per input byte — the ratio when
      // every byte is independently invalid) and shrinks via
      // emitStrFromScratch, exactly the C reference's own "malloc
      // worst-case, return only what was used" shape.
      const V = 0,
        LENI = 1,
        BUFL = 2,
        SCRATCH = 3,
        I = 4,
        O = 5,
        CP = 6,
        NEEDED = 7,
        LOWER = 8,
        UPPER = 9,
        BYTE = 10,
        TMP = 11;
      const storeUnit = (push: () => void): void => {
        c.localGet(SCRATCH);
        c.localGet(O);
        push();
        c.arraySet(this.deps.strType());
        c.localGet(O);
        c.i32Const(1);
        c.i32Add();
        c.localSet(O);
      };
      c.localGet(V);
      c.structGet(this.bytesType(), BLEN);
      c.localSet(LENI);
      c.localGet(V);
      c.structGet(this.bytesType(), STORAGE);
      c.localSet(BUFL);
      c.localGet(LENI);
      c.arrayNewDefault(this.deps.strType());
      c.localSet(SCRATCH);
      c.i32Const(0);
      c.localSet(I);
      c.i32Const(0);
      c.localSet(O);
      c.i32Const(0);
      c.localSet(NEEDED);
      c.i32Const(0x80);
      c.localSet(LOWER);
      c.i32Const(0xbf);
      c.localSet(UPPER);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(LENI);
      c.i32GeU();
      c.brIf(1);
      c.localGet(BUFL);
      c.localGet(V);
      c.structGet(this.bytesType(), OFF);
      c.localGet(I);
      c.i32Add();
      c.arrayGetU(this.bufType());
      c.localSet(BYTE);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.localGet(NEEDED);
      c.i32Eqz();
      c.ifVoid();
      {
        c.localGet(BYTE);
        c.i32Const(0x7f);
        c.i32LeU();
        c.ifVoid();
        storeUnit(() => c.localGet(BYTE));
        c.else_();
        c.localGet(BYTE);
        c.i32Const(0xc2);
        c.i32GeU();
        c.localGet(BYTE);
        c.i32Const(0xdf);
        c.i32LeU();
        c.i32And();
        c.ifVoid();
        {
          c.i32Const(1);
          c.localSet(NEEDED);
          c.localGet(BYTE);
          c.i32Const(0x1f);
          c.i32And();
          c.localSet(CP);
        }
        c.else_();
        c.localGet(BYTE);
        c.i32Const(0xe0);
        c.i32GeU();
        c.localGet(BYTE);
        c.i32Const(0xef);
        c.i32LeU();
        c.i32And();
        c.ifVoid();
        {
          c.localGet(BYTE);
          c.i32Const(0xe0);
          c.i32Eq();
          c.ifVoid();
          c.i32Const(0xa0);
          c.localSet(LOWER);
          c.end();
          c.localGet(BYTE);
          c.i32Const(0xed);
          c.i32Eq();
          c.ifVoid();
          c.i32Const(0x9f);
          c.localSet(UPPER);
          c.end();
          c.i32Const(2);
          c.localSet(NEEDED);
          c.localGet(BYTE);
          c.i32Const(0xf);
          c.i32And();
          c.localSet(CP);
        }
        c.else_();
        c.localGet(BYTE);
        c.i32Const(0xf0);
        c.i32GeU();
        c.localGet(BYTE);
        c.i32Const(0xf4);
        c.i32LeU();
        c.i32And();
        c.ifVoid();
        {
          c.localGet(BYTE);
          c.i32Const(0xf0);
          c.i32Eq();
          c.ifVoid();
          c.i32Const(0x90);
          c.localSet(LOWER);
          c.end();
          c.localGet(BYTE);
          c.i32Const(0xf4);
          c.i32Eq();
          c.ifVoid();
          c.i32Const(0x8f);
          c.localSet(UPPER);
          c.end();
          c.i32Const(3);
          c.localSet(NEEDED);
          c.localGet(BYTE);
          c.i32Const(0x7);
          c.i32And();
          c.localSet(CP);
        }
        c.else_();
        storeUnit(() => c.i32Const(0xfffd));
        c.end();
        c.end();
        c.end();
        c.end();
      }
      c.else_();
      {
        c.localGet(BYTE);
        c.localGet(LOWER);
        c.i32LtU();
        c.localGet(BYTE);
        c.localGet(UPPER);
        c.i32GtU();
        c.i32Or();
        c.ifVoid();
        {
          storeUnit(() => c.i32Const(0xfffd));
          c.i32Const(0);
          c.localSet(NEEDED);
          c.i32Const(0x80);
          c.localSet(LOWER);
          c.i32Const(0xbf);
          c.localSet(UPPER);
          c.localGet(I);
          c.i32Const(1);
          c.i32Sub();
          c.localSet(I);
        }
        c.else_();
        {
          c.i32Const(0x80);
          c.localSet(LOWER);
          c.i32Const(0xbf);
          c.localSet(UPPER);
          c.localGet(CP);
          c.i32Const(6);
          c.i32Shl();
          c.localGet(BYTE);
          c.i32Const(0x3f);
          c.i32And();
          c.i32Or();
          c.localSet(CP);
          c.localGet(NEEDED);
          c.i32Const(1);
          c.i32Sub();
          c.localSet(NEEDED);
          c.localGet(NEEDED);
          c.i32Eqz();
          c.ifVoid();
          {
            c.localGet(CP);
            c.i32Const(0xffff);
            c.i32LeU();
            c.ifVoid();
            storeUnit(() => c.localGet(CP));
            c.else_();
            {
              c.localGet(CP);
              c.i32Const(0x10000);
              c.i32Sub();
              c.localSet(CP);
              storeUnit(() => {
                c.i32Const(0xd800);
                c.localGet(CP);
                c.i32Const(10);
                c.i32ShrU();
                c.i32Add();
              });
              storeUnit(() => {
                c.i32Const(0xdc00);
                c.localGet(CP);
                c.i32Const(0x3ff);
                c.i32And();
                c.i32Add();
              });
            }
            c.end();
          }
          c.end();
        }
        c.end();
      }
      c.end();
      c.br(0);
      c.end();
      c.end();
      c.localGet(NEEDED);
      c.i32Const(0);
      c.i32GtS();
      c.ifVoid();
      storeUnit(() => c.i32Const(0xfffd));
      c.end();
      this.emitStrFromScratch(c, SCRATCH, O, TMP);
      this.mb.setBody(
        idx,
        [I32, this.bufRefNN(), this.strBufRefNN(), I32, I32, I32, I32, I32, I32, I32, this.strBufRefNN()],
        c.bytes(),
      );
      return idx;
    });
  },
} satisfies ThisType<BytesBuilder> & PartMethods;

declare module "../typedarrays.js" {
  interface BytesBuilder {
    toStrHelper: (typeof bytesToStringPart)["toStrHelper"];
  }
}
