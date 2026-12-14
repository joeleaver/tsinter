/* UriBuilder part: the WHATWG btoa global (Latin-1 check, then base64
 * encode).
 *
 * Installed on UriBuilder.prototype by installPart (uri.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import type { UriBuilder } from "../uri.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const uriBtoaPart = {
  /** %w.uri.btoa(d: dyn) -> str — D5. ToString(d) (MEAS-11, same
   * coercion as atob's), then the Latin-1 range check (any code unit
   * over 0xFF throws — CP1 §3.7), then standard base64 ENCODE: 3 bytes
   * -> 4 characters, with '=' padding for a 1- or 2-byte remainder.
   * Node's btoa caller has exactly ONE error text (CP1 addendum §A5/E9),
   * unlike atob's two. */
  btoaHelper(): number {
    return this.cached("btoa", [this.deps.dynRef()], [this.strRef()], (idx) => {
      const c = new Code();
      const D = 0,
        S = 1,
        N = 2,
        I = 3,
        OUT = 5,
        O = 6,
        B0 = 7,
        B1 = 8,
        B2 = 9,
        REM = 10,
        TMP = 11;

      const throwInvalidChar = (): void => {
        this.deps.throwError(c, "%DOMException", "InvalidCharacterError", (x) => this.deps.lit(x, "Invalid character"));
        c.refNull(this.strType());
        c.return_();
      };

      c.localGet(D);
      c.call(this.deps.dynToStr());
      c.localSet(S);
      c.localGet(S);
      c.arrayLen();
      c.localSet(N);

      // Latin-1 range check: every code unit must be <= 0xFF.
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(this.strType());
      c.i32Const(0xff);
      c.i32GtU();
      c.ifVoid();
      throwInvalidChar();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();

      // Output: ceil(N/3)*4 units, worst case (N%3!=0 pads to a full group).
      c.localGet(N);
      c.i32Const(2);
      c.i32Add();
      c.i32Const(3);
      c.i32DivS();
      c.i32Const(4);
      c.i32Mul();
      c.arrayNewDefault(this.strType());
      c.localSet(OUT);
      c.i32Const(0);
      c.localSet(O);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.i32Const(3);
      c.i32Add();
      c.localGet(N);
      c.i32GtU();
      c.brIf(1); // fewer than 3 remain: fall to the leftover handling below
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(this.strType());
      c.localSet(B0);
      c.localGet(S);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.arrayGetU(this.strType());
      c.localSet(B1);
      c.localGet(S);
      c.localGet(I);
      c.i32Const(2);
      c.i32Add();
      c.arrayGetU(this.strType());
      c.localSet(B2);
      c.localGet(OUT);
      c.localGet(O);
      c.localGet(B0);
      c.i32Const(2);
      c.i32ShrU();
      c.call(this.b64EncodeCharHelper());
      c.arraySet(this.strType());
      c.localGet(OUT);
      c.localGet(O);
      c.i32Const(1);
      c.i32Add();
      c.localGet(B0);
      c.i32Const(0x3);
      c.i32And();
      c.i32Const(4);
      c.i32Shl();
      c.localGet(B1);
      c.i32Const(4);
      c.i32ShrU();
      c.i32Or();
      c.call(this.b64EncodeCharHelper());
      c.arraySet(this.strType());
      c.localGet(OUT);
      c.localGet(O);
      c.i32Const(2);
      c.i32Add();
      c.localGet(B1);
      c.i32Const(0xf);
      c.i32And();
      c.i32Const(2);
      c.i32Shl();
      c.localGet(B2);
      c.i32Const(6);
      c.i32ShrU();
      c.i32Or();
      c.call(this.b64EncodeCharHelper());
      c.arraySet(this.strType());
      c.localGet(OUT);
      c.localGet(O);
      c.i32Const(3);
      c.i32Add();
      c.localGet(B2);
      c.i32Const(0x3f);
      c.i32And();
      c.call(this.b64EncodeCharHelper());
      c.arraySet(this.strType());
      c.localGet(O);
      c.i32Const(4);
      c.i32Add();
      c.localSet(O);
      c.localGet(I);
      c.i32Const(3);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();

      c.localGet(N);
      c.localGet(I);
      c.i32Sub();
      c.localSet(REM);
      c.localGet(REM);
      c.i32Const(1);
      c.i32Eq();
      c.ifVoid();
      {
        c.localGet(S);
        c.localGet(I);
        c.arrayGetU(this.strType());
        c.localSet(B0);
        c.localGet(OUT);
        c.localGet(O);
        c.localGet(B0);
        c.i32Const(2);
        c.i32ShrU();
        c.call(this.b64EncodeCharHelper());
        c.arraySet(this.strType());
        c.localGet(OUT);
        c.localGet(O);
        c.i32Const(1);
        c.i32Add();
        c.localGet(B0);
        c.i32Const(0x3);
        c.i32And();
        c.i32Const(4);
        c.i32Shl();
        c.call(this.b64EncodeCharHelper());
        c.arraySet(this.strType());
        c.localGet(OUT);
        c.localGet(O);
        c.i32Const(2);
        c.i32Add();
        c.i32Const(0x3d); // '='
        c.arraySet(this.strType());
        c.localGet(OUT);
        c.localGet(O);
        c.i32Const(3);
        c.i32Add();
        c.i32Const(0x3d);
        c.arraySet(this.strType());
        c.localGet(O);
        c.i32Const(4);
        c.i32Add();
        c.localSet(O);
      }
      c.else_();
      {
        c.localGet(REM);
        c.i32Const(2);
        c.i32Eq();
        c.ifVoid();
        {
          c.localGet(S);
          c.localGet(I);
          c.arrayGetU(this.strType());
          c.localSet(B0);
          c.localGet(S);
          c.localGet(I);
          c.i32Const(1);
          c.i32Add();
          c.arrayGetU(this.strType());
          c.localSet(B1);
          c.localGet(OUT);
          c.localGet(O);
          c.localGet(B0);
          c.i32Const(2);
          c.i32ShrU();
          c.call(this.b64EncodeCharHelper());
          c.arraySet(this.strType());
          c.localGet(OUT);
          c.localGet(O);
          c.i32Const(1);
          c.i32Add();
          c.localGet(B0);
          c.i32Const(0x3);
          c.i32And();
          c.i32Const(4);
          c.i32Shl();
          c.localGet(B1);
          c.i32Const(4);
          c.i32ShrU();
          c.i32Or();
          c.call(this.b64EncodeCharHelper());
          c.arraySet(this.strType());
          c.localGet(OUT);
          c.localGet(O);
          c.i32Const(2);
          c.i32Add();
          c.localGet(B1);
          c.i32Const(0xf);
          c.i32And();
          c.i32Const(2);
          c.i32Shl();
          c.call(this.b64EncodeCharHelper());
          c.arraySet(this.strType());
          c.localGet(OUT);
          c.localGet(O);
          c.i32Const(3);
          c.i32Add();
          c.i32Const(0x3d); // '='
          c.arraySet(this.strType());
          c.localGet(O);
          c.i32Const(4);
          c.i32Add();
          c.localSet(O);
        }
        c.end();
      }
      c.end();

      c.localGet(O);
      c.arrayNewDefault(this.strType());
      c.localSet(TMP);
      c.localGet(TMP);
      c.i32Const(0);
      c.localGet(OUT);
      c.i32Const(0);
      c.localGet(O);
      c.arrayCopy(this.strType(), this.strType());
      c.localGet(TMP);
      this.mb.setBody(
        idx,
        [this.strRef(), I32, I32, I32, this.strRef(), I32, I32, I32, I32, I32, this.strRef()],
        c.bytes(),
      );
      return idx;
    });
  },
} satisfies ThisType<UriBuilder> & PartMethods;

declare module "../uri.js" {
  interface UriBuilder {
    btoaHelper: (typeof uriBtoaPart)["btoaHelper"];
  }
}
