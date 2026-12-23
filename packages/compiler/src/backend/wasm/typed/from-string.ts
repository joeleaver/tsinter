/* BytesBuilder part: Buffer.from(string, encoding), one encoder per
 * canonical encoding.
 *
 * Installed on BytesBuilder.prototype by installPart (typedarrays.ts). */
import { Code } from "../code.js";
import type { IrBytesKind } from "../../../ir/nodes.js";
import { BYTES_KIND_SUFFIX } from "../codeb/bytes-struct.js";
import { I32 } from "../module.js";
import type { BytesBuilder } from "../typedarrays.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const bytesFromStringPart = {
  /** %w.bytes.fromStr:<enc> — (str) → bytes<u8>; the `Buffer.from(string,
   * enc)` / fillStr / writeStr shared ENCODE surface. Never throws (every
   * encoding here is Node-lenient or total). `kind`: what the program gets
   * for the encoded bytes. */
  fromStrHelper(enc: string, kind: IrBytesKind): number {
    return this.cached(`fromStr:${enc}${BYTES_KIND_SUFFIX[kind]}`, () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.strRefN()], [this.bytesRef()]), `%w.bytes.fromStr:${enc}`);
      const c = new Code();
      if (enc === "latin1" || enc === "ascii") {
        // Node writes charCodeAt(i) & 0xFF for BOTH spellings (measured
        // against Node directly — an astral char's two surrogate units
        // each contribute their own low byte; ascii-ENCODE does NOT mask
        // to 7 bits the way ascii-DECODE does). Fixed output length = N.
        const S = 0, N = 1, OUT = 2, I = 3;
        c.localGet(S);
        c.arrayLen();
        c.localSet(N);
        c.localGet(N);
        c.arrayNewDefault(this.bufType());
        c.localSet(OUT);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeS();
        c.brIf(1);
        c.localGet(OUT);
        c.localGet(I);
        c.localGet(S);
        c.localGet(I);
        c.arrayGetU(this.deps.strType());
        c.arraySet(this.bufType());
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.localGet(OUT);
        c.i32Const(0);
        c.localGet(N);
        this.alloc(c, kind);
        this.mb.setBody(idx, [I32, this.bufRefNN(), I32], c.bytes());
        return idx;
      }
      if (enc === "utf16le") {
        const S = 0, N = 1, OUT = 2, I = 3, U = 4;
        c.localGet(S);
        c.arrayLen();
        c.localSet(N);
        c.localGet(N);
        c.i32Const(2);
        c.i32Mul();
        c.arrayNewDefault(this.bufType());
        c.localSet(OUT);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeS();
        c.brIf(1);
        c.localGet(S);
        c.localGet(I);
        c.arrayGetU(this.deps.strType());
        c.localSet(U);
        c.localGet(OUT);
        c.localGet(I);
        c.i32Const(2);
        c.i32Mul();
        c.localGet(U);
        c.i32Const(0xff);
        c.i32And();
        c.arraySet(this.bufType());
        c.localGet(OUT);
        c.localGet(I);
        c.i32Const(2);
        c.i32Mul();
        c.i32Const(1);
        c.i32Add();
        c.localGet(U);
        c.i32Const(8);
        c.i32ShrU();
        c.arraySet(this.bufType());
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.localGet(OUT);
        c.i32Const(0);
        c.localGet(N);
        c.i32Const(2);
        c.i32Mul();
        this.alloc(c, kind);
        this.mb.setBody(idx, [I32, this.bufRefNN(), I32, I32], c.bytes());
        return idx;
      }
      if (enc === "hex") {
        // Node-lenient: stop at the first invalid pair or the odd tail.
        const S = 0, N = 1, WORST = 2, SCRATCH = 3, I = 4, O = 5, U0 = 6, U1 = 7, HI = 8, LO = 9, TMP = 10;
        c.localGet(S);
        c.arrayLen();
        c.localSet(N);
        c.localGet(N);
        c.i32Const(2);
        c.i32DivS();
        c.localSet(WORST);
        c.localGet(WORST);
        c.arrayNewDefault(this.bufType());
        c.localSet(SCRATCH);
        c.i32Const(0);
        c.localSet(I);
        c.i32Const(0);
        c.localSet(O);
        c.block();
        c.loop();
        c.localGet(I);
        c.i32Const(2);
        c.i32Add();
        c.localGet(N);
        c.i32GtS();
        c.brIf(1);
        c.localGet(S);
        c.localGet(I);
        c.arrayGetU(this.deps.strType());
        c.localSet(U0);
        c.localGet(S);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.arrayGetU(this.deps.strType());
        c.localSet(U1);
        this.emitHexVal(c, U0);
        c.localSet(HI);
        this.emitHexVal(c, U1);
        c.localSet(LO);
        c.localGet(HI);
        c.i32Const(0);
        c.i32LtS();
        c.localGet(LO);
        c.i32Const(0);
        c.i32LtS();
        c.i32Or();
        c.brIf(1);
        c.localGet(SCRATCH);
        c.localGet(O);
        c.localGet(HI);
        c.i32Const(4);
        c.i32Shl();
        c.localGet(LO);
        c.i32Or();
        c.arraySet(this.bufType());
        c.localGet(O);
        c.i32Const(1);
        c.i32Add();
        c.localSet(O);
        c.localGet(I);
        c.i32Const(2);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        this.emitBytesFromScratch(c, kind, SCRATCH, O, TMP);
        this.mb.setBody(idx, [I32, I32, this.bufRefNN(), I32, I32, I32, I32, I32, I32, this.bufRefNN()], c.bytes());
        return idx;
      }
      if (enc === "base64" || enc === "base64url") {
        // Node-lenient: skip bytes outside the (standard + url-safe)
        // alphabets; decode 4-char groups, a 2/3-char tail into 1/2 bytes.
        const S = 0, N = 1, WORST = 2, SCRATCH = 3, I = 4, O = 5, ACC = 6, HAVE = 7, U = 8, V = 9, TMP = 10;
        c.localGet(S);
        c.arrayLen();
        c.localSet(N);
        c.localGet(N);
        c.i32Const(4);
        c.i32DivS();
        c.i32Const(3);
        c.i32Mul();
        c.i32Const(2);
        c.i32Add();
        c.localSet(WORST);
        c.localGet(WORST);
        c.arrayNewDefault(this.bufType());
        c.localSet(SCRATCH);
        c.i32Const(0);
        c.localSet(O);
        c.i32Const(0);
        c.localSet(ACC);
        c.i32Const(0);
        c.localSet(HAVE);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeS();
        c.brIf(1);
        c.localGet(S);
        c.localGet(I);
        c.arrayGetU(this.deps.strType());
        c.localSet(U);
        this.emitB64Val(c, U);
        c.localSet(V);
        c.localGet(V);
        c.i32Const(0);
        c.i32GeS();
        c.ifVoid();
        {
          c.localGet(ACC);
          c.i32Const(6);
          c.i32Shl();
          c.localGet(V);
          c.i32Or();
          c.localSet(ACC);
          c.localGet(HAVE);
          c.i32Const(1);
          c.i32Add();
          c.localSet(HAVE);
          c.localGet(HAVE);
          c.i32Const(4);
          c.i32Eq();
          c.ifVoid();
          {
            for (let k = 0; k < 3; k++) {
              c.localGet(SCRATCH);
              c.localGet(O);
              if (k > 0) {
                c.i32Const(k);
                c.i32Add();
              }
              c.localGet(ACC);
              c.i32Const((2 - k) * 8);
              c.i32ShrU();
              c.arraySet(this.bufType());
            }
            c.localGet(O);
            c.i32Const(3);
            c.i32Add();
            c.localSet(O);
            c.i32Const(0);
            c.localSet(ACC);
            c.i32Const(0);
            c.localSet(HAVE);
          }
          c.end();
        }
        c.end();
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.localGet(HAVE);
        c.i32Const(2);
        c.i32Eq();
        c.ifVoid();
        {
          c.localGet(SCRATCH);
          c.localGet(O);
          c.localGet(ACC);
          c.i32Const(4);
          c.i32ShrU();
          c.arraySet(this.bufType());
          c.localGet(O);
          c.i32Const(1);
          c.i32Add();
          c.localSet(O);
        }
        c.else_();
        c.localGet(HAVE);
        c.i32Const(3);
        c.i32Eq();
        c.ifVoid();
        {
          c.localGet(SCRATCH);
          c.localGet(O);
          c.localGet(ACC);
          c.i32Const(10);
          c.i32ShrU();
          c.arraySet(this.bufType());
          c.localGet(SCRATCH);
          c.localGet(O);
          c.i32Const(1);
          c.i32Add();
          c.localGet(ACC);
          c.i32Const(2);
          c.i32ShrU();
          c.arraySet(this.bufType());
          c.localGet(O);
          c.i32Const(2);
          c.i32Add();
          c.localSet(O);
        }
        c.end();
        c.end();
        this.emitBytesFromScratch(c, kind, SCRATCH, O, TMP);
        this.mb.setBody(
          idx,
          [I32, I32, this.bufRefNN(), I32, I32, I32, I32, I32, I32, this.bufRefNN()],
          c.bytes(),
        );
        return idx;
      }
      // utf8: the write-boundary transcode ported from %w.stage
      // (emitter.ts) to target a GC bytes array instead of linear
      // memory — the SAME algorithm (surrogate pairs → one 4-byte
      // sequence, lone surrogates → U+FFFD), which %w.stage already
      // carries every console.log call through, so this is a
      // retargeting, not a new derivation. Worst case 3 bytes/unit
      // (%w.stage's own reserved capacity), shrunk to the actual count.
      const S = 0, N = 1, SCRATCH = 2, I = 3, O = 4, U = 5, NEXT = 6, PAIRED = 7, TMP = 8;
      const storeByte = (off: number, push: () => void): void => {
        c.localGet(SCRATCH);
        c.localGet(O);
        if (off > 0) {
          c.i32Const(off);
          c.i32Add();
        }
        push();
        c.arraySet(this.bufType());
      };
      const advance = (n: number): void => {
        c.localGet(O);
        c.i32Const(n);
        c.i32Add();
        c.localSet(O);
      };
      c.localGet(S);
      c.arrayLen();
      c.localSet(N);
      c.localGet(N);
      c.i32Const(3);
      c.i32Mul();
      c.arrayNewDefault(this.bufType());
      c.localSet(SCRATCH);
      c.i32Const(0);
      c.localSet(I);
      c.i32Const(0);
      c.localSet(O);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(this.deps.strType());
      c.localSet(U);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.localGet(U);
      c.i32Const(0x80);
      c.i32LtU();
      c.ifVoid();
      {
        storeByte(0, () => c.localGet(U));
        advance(1);
      }
      c.else_();
      {
        c.localGet(U);
        c.i32Const(0x800);
        c.i32LtU();
        c.ifVoid();
        {
          storeByte(0, () => {
            c.i32Const(0xc0);
            c.localGet(U);
            c.i32Const(6);
            c.i32ShrU();
            c.i32Or();
          });
          storeByte(1, () => {
            c.i32Const(0x80);
            c.localGet(U);
            c.i32Const(0x3f);
            c.i32And();
            c.i32Or();
          });
          advance(2);
        }
        c.else_();
        {
          c.localGet(U);
          c.i32Const(0xf800);
          c.i32And();
          c.i32Const(0xd800);
          c.i32Eq();
          c.ifVoid();
          {
            c.i32Const(0);
            c.localSet(PAIRED);
            c.localGet(U);
            c.i32Const(0xdc00);
            c.i32LtU();
            c.ifVoid();
            c.localGet(I);
            c.localGet(N);
            c.i32LtU();
            c.ifVoid();
            c.localGet(S);
            c.localGet(I);
            c.arrayGetU(this.deps.strType());
            c.localSet(NEXT);
            c.localGet(NEXT);
            c.i32Const(0xfc00);
            c.i32And();
            c.i32Const(0xdc00);
            c.i32Eq();
            c.ifVoid();
            c.i32Const(1);
            c.localSet(PAIRED);
            c.end();
            c.end();
            c.end();
            c.localGet(PAIRED);
            c.ifVoid();
            {
              c.localGet(U);
              c.i32Const(0xd800);
              c.i32Sub();
              c.i32Const(10);
              c.i32Shl();
              c.localGet(NEXT);
              c.i32Const(0xdc00);
              c.i32Sub();
              c.i32Add();
              c.i32Const(0x10000);
              c.i32Add();
              c.localSet(U);
              storeByte(0, () => {
                c.i32Const(0xf0);
                c.localGet(U);
                c.i32Const(18);
                c.i32ShrU();
                c.i32Or();
              });
              storeByte(1, () => {
                c.i32Const(0x80);
                c.localGet(U);
                c.i32Const(12);
                c.i32ShrU();
                c.i32Const(0x3f);
                c.i32And();
                c.i32Or();
              });
              storeByte(2, () => {
                c.i32Const(0x80);
                c.localGet(U);
                c.i32Const(6);
                c.i32ShrU();
                c.i32Const(0x3f);
                c.i32And();
                c.i32Or();
              });
              storeByte(3, () => {
                c.i32Const(0x80);
                c.localGet(U);
                c.i32Const(0x3f);
                c.i32And();
                c.i32Or();
              });
              advance(4);
              c.localGet(I);
              c.i32Const(1);
              c.i32Add();
              c.localSet(I);
            }
            c.else_();
            {
              storeByte(0, () => c.i32Const(0xef));
              storeByte(1, () => c.i32Const(0xbf));
              storeByte(2, () => c.i32Const(0xbd));
              advance(3);
            }
            c.end();
          }
          c.else_();
          {
            storeByte(0, () => {
              c.i32Const(0xe0);
              c.localGet(U);
              c.i32Const(12);
              c.i32ShrU();
              c.i32Or();
            });
            storeByte(1, () => {
              c.i32Const(0x80);
              c.localGet(U);
              c.i32Const(6);
              c.i32ShrU();
              c.i32Const(0x3f);
              c.i32And();
              c.i32Or();
            });
            storeByte(2, () => {
              c.i32Const(0x80);
              c.localGet(U);
              c.i32Const(0x3f);
              c.i32And();
              c.i32Or();
            });
            advance(3);
          }
          c.end();
        }
        c.end();
      }
      c.end();
      c.br(0);
      c.end();
      c.end();
      this.emitBytesFromScratch(c, kind, SCRATCH, O, TMP);
      this.mb.setBody(idx, [I32, this.bufRefNN(), I32, I32, I32, I32, I32, this.bufRefNN()], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<BytesBuilder> & PartMethods;

declare module "../typedarrays.js" {
  interface BytesBuilder {
    fromStrHelper: (typeof bytesFromStringPart)["fromStrHelper"];
  }
}
