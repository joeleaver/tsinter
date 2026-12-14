/* UriBuilder part: the ENCODE direction: the two unreserved-set
 * predicates, the uppercase hex digit, the shared percentEncode walk,
 * and encodeURIComponent and encodeURI over it.
 *
 * Installed on UriBuilder.prototype by installPart (uri.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import type { UriBuilder } from "../uri.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const uriEncodePart = {
  /** %w.uri.baseUnreserved(ch: i32) -> i32 bool — ALPHA / DIGIT /
   * `-_.!~*'()`, the 71-character set BOTH encoders leave alone (CP1
   * §3.1's measured `encodeURIComponent` set exactly; matches scr_
   * string.c's own stated component alphabet, confirmed not merely
   * assumed — CP1 §3.1). */
  baseUnreservedHelper(): number {
    return this.cached("baseUnreserved", [I32], [I32], (idx) => {
      const c = new Code();
      const CH = 0;
      c.localGet(CH);
      c.i32Const(0x41); // 'A'
      c.i32GeS();
      c.localGet(CH);
      c.i32Const(0x5a); // 'Z'
      c.i32LeS();
      c.i32And();
      c.localGet(CH);
      c.i32Const(0x61); // 'a'
      c.i32GeS();
      c.localGet(CH);
      c.i32Const(0x7a); // 'z'
      c.i32LeS();
      c.i32And();
      c.i32Or();
      c.localGet(CH);
      c.i32Const(0x30); // '0'
      c.i32GeS();
      c.localGet(CH);
      c.i32Const(0x39); // '9'
      c.i32LeS();
      c.i32And();
      c.i32Or();
      // - _ . ! ~ * ' ( )
      for (const ch of [0x2d, 0x5f, 0x2e, 0x21, 0x7e, 0x2a, 0x27, 0x28, 0x29]) {
        c.localGet(CH);
        c.i32Const(ch);
        c.i32Eq();
        c.i32Or();
      }
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** %w.uri.extraReserved(ch: i32) -> i32 bool — the 11 characters
   * `encodeURI` ALSO leaves alone that `encodeURIComponent` escapes:
   * `#$&+,/:;=?@` (CP1 §3.1's measured delta, character-for-character —
   * NOT the spec's own reserved-set grouping, just the exact 11-code-
   * point set the 128-point sweep found). */
  extraReservedHelper(): number {
    return this.cached("extraReserved", [I32], [I32], (idx) => {
      const c = new Code();
      const CH = 0;
      const chars = [0x23, 0x24, 0x26, 0x2b, 0x2c, 0x2f, 0x3a, 0x3b, 0x3d, 0x3f, 0x40];
      c.localGet(CH);
      c.i32Const(chars[0]!);
      c.i32Eq();
      for (const ch of chars.slice(1)) {
        c.localGet(CH);
        c.i32Const(ch);
        c.i32Eq();
        c.i32Or();
      }
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** %w.uri.hexDigit(nibble: i32) -> i32 — the UPPERCASE hex digit
   * character for a 0..15 nibble (CP1 §3.1: every encode row measured
   * renders uppercase, never lowercase — the M-8 mutation's own axis). */
  hexDigitHelper(): number {
    return this.cached("hexDigit", [I32], [I32], (idx) => {
      const c = new Code();
      const N = 0;
      c.localGet(N);
      c.i32Const(10);
      c.i32LtS();
      c.ifResult(I32);
      c.localGet(N);
      c.i32Const(0x30); // '0'
      c.i32Add();
      c.else_();
      c.localGet(N);
      c.i32Const(10);
      c.i32Sub();
      c.i32Const(0x41); // 'A'
      c.i32Add();
      c.end();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** %w.uri.percentEncode(s: str, keepReserved: i32) -> str — the
   * shared ENCODE walk both `encodeURI` (keepReserved=1) and
   * `encodeURIComponent` (keepReserved=0) call, a RUNTIME arg threaded
   * through ONE definition rather than two builders under different
   * names (v6 §11.2 CACHED). Per UTF-16 code unit: unreserved (base, or
   * base+extra when keepReserved) copies through; otherwise UTF-8-
   * encode the code point (1/2/3/4 bytes — a surrogate PAIR combines
   * into one astral code point exactly like typed/from-string.ts's fromStr
   * utf8 arm; a LONE surrogate is the one place this walk's disposition
   * differs from that arm — THROW, never substitute, CP1 §3.2/§5's own
   * measured headline rule) and percent-escape each byte as uppercase
   * "%XX" directly into the output STRING (no intermediate `bytes`
   * value is ever materialized — CP1 §5's own stated design). Worst
   * case 9 output units per input unit (one BMP code point outside the
   * unreserved sets, 3 UTF-8 bytes, "%XX%XX%XX"), shrunk via a copy at
   * the end, the typedarrays.ts SCRATCH-then-shrink shape. */
  percentEncodeHelper(): number {
    return this.cached("percentEncode", [this.strRef(), I32], [this.strRef()], (idx) => {
      const c = new Code();
      const S = 0,
        KEEP = 1,
        N = 2,
        SCRATCH = 3,
        I = 4,
        O = 5,
        U = 6,
        NEXT = 7,
        PAIRED = 8,
        CP = 9,
        BYTE = 10,
        TMP = 11;
      const emitPercentByte = (pushByte: () => void): void => {
        // SCRATCH[O] = '%'; SCRATCH[O+1] = hex(byte>>4); SCRATCH[O+2] = hex(byte&0xF); O += 3.
        c.localGet(SCRATCH);
        c.localGet(O);
        c.i32Const(0x25); // '%'
        c.arraySet(this.strType());
        c.localGet(SCRATCH);
        c.localGet(O);
        c.i32Const(1);
        c.i32Add();
        pushByte();
        c.localSet(BYTE);
        c.localGet(BYTE);
        c.i32Const(4);
        c.i32ShrU();
        c.call(this.hexDigitHelper());
        c.arraySet(this.strType());
        c.localGet(SCRATCH);
        c.localGet(O);
        c.i32Const(2);
        c.i32Add();
        c.localGet(BYTE);
        c.i32Const(0x0f);
        c.i32And();
        c.call(this.hexDigitHelper());
        c.arraySet(this.strType());
        c.localGet(O);
        c.i32Const(3);
        c.i32Add();
        c.localSet(O);
      };
      const throwMalformed = (): void => {
        this.deps.throwError(c, "%Error", "URIError", (x) => this.deps.lit(x, "URI malformed"));
        c.refNull(this.strType());
        c.return_();
      };

      c.localGet(S);
      c.arrayLen();
      c.localSet(N);
      c.localGet(N);
      c.i32Const(9);
      c.i32Mul();
      c.arrayNewDefault(this.strType());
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
      c.arrayGetU(this.strType());
      c.localSet(U);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);

      // Unreserved (base, or base+extra under keepReserved): copy through.
      c.localGet(U);
      c.call(this.baseUnreservedHelper());
      c.localGet(KEEP);
      c.ifResult(I32);
      c.localGet(U);
      c.call(this.extraReservedHelper());
      c.else_();
      c.i32Const(0);
      c.end();
      c.i32Or();
      c.ifVoid();
      {
        c.localGet(SCRATCH);
        c.localGet(O);
        c.localGet(U);
        c.arraySet(this.strType());
        c.localGet(O);
        c.i32Const(1);
        c.i32Add();
        c.localSet(O);
      }
      c.else_();
      {
        c.localGet(U);
        c.i32Const(0x80);
        c.i32LtU();
        c.ifVoid();
        {
          emitPercentByte(() => c.localGet(U));
        }
        c.else_();
        {
          c.localGet(U);
          c.i32Const(0x800);
          c.i32LtU();
          c.ifVoid();
          {
            emitPercentByte(() => {
              c.i32Const(0xc0);
              c.localGet(U);
              c.i32Const(6);
              c.i32ShrU();
              c.i32Or();
            });
            emitPercentByte(() => {
              c.i32Const(0x80);
              c.localGet(U);
              c.i32Const(0x3f);
              c.i32And();
              c.i32Or();
            });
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
              // A surrogate (high or low). Paired only if THIS is a high
              // half (< 0xDC00) and a low half immediately follows.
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
              c.arrayGetU(this.strType());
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
                c.localSet(CP);
                c.localGet(I);
                c.i32Const(1);
                c.i32Add();
                c.localSet(I); // consume the low half too
                emitPercentByte(() => {
                  c.i32Const(0xf0);
                  c.localGet(CP);
                  c.i32Const(18);
                  c.i32ShrU();
                  c.i32Or();
                });
                emitPercentByte(() => {
                  c.i32Const(0x80);
                  c.localGet(CP);
                  c.i32Const(12);
                  c.i32ShrU();
                  c.i32Const(0x3f);
                  c.i32And();
                  c.i32Or();
                });
                emitPercentByte(() => {
                  c.i32Const(0x80);
                  c.localGet(CP);
                  c.i32Const(6);
                  c.i32ShrU();
                  c.i32Const(0x3f);
                  c.i32And();
                  c.i32Or();
                });
                emitPercentByte(() => {
                  c.i32Const(0x80);
                  c.localGet(CP);
                  c.i32Const(0x3f);
                  c.i32And();
                  c.i32Or();
                });
              }
              c.else_();
              {
                // A lone surrogate: THROW, never substitute (CP1 §3.2 —
                // the headline rule this whole pass exists to build).
                throwMalformed();
              }
              c.end();
            }
            c.else_();
            {
              // BMP, non-surrogate, >= 0x800: 3 bytes.
              emitPercentByte(() => {
                c.i32Const(0xe0);
                c.localGet(U);
                c.i32Const(12);
                c.i32ShrU();
                c.i32Or();
              });
              emitPercentByte(() => {
                c.i32Const(0x80);
                c.localGet(U);
                c.i32Const(6);
                c.i32ShrU();
                c.i32Const(0x3f);
                c.i32And();
                c.i32Or();
              });
              emitPercentByte(() => {
                c.i32Const(0x80);
                c.localGet(U);
                c.i32Const(0x3f);
                c.i32And();
                c.i32Or();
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
      // Shrink SCRATCH[0, O) into a fresh, exactly-sized result.
      c.localGet(O);
      c.arrayNewDefault(this.strType());
      c.localSet(TMP);
      c.localGet(TMP);
      c.i32Const(0);
      c.localGet(SCRATCH);
      c.i32Const(0);
      c.localGet(O);
      c.arrayCopy(this.strType(), this.strType());
      c.localGet(TMP);
      this.mb.setBody(
        idx,
        [I32, this.strRef(), I32, I32, I32, I32, I32, I32, I32, this.strRef()],
        c.bytes(),
      );
      return idx;
    });
  },

  /** %w.uri.encodeUriComponent(s) -> str — percentEncode with
   * keepReserved=0. */
  encodeUriComponentHelper(): number {
    return this.cached("encodeUriComponent", [this.strRef()], [this.strRef()], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.i32Const(0);
      c.call(this.percentEncodeHelper());
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** %w.uri.encodeUri(s) -> str — percentEncode with keepReserved=1. */
  encodeUriHelper(): number {
    return this.cached("encodeUri", [this.strRef()], [this.strRef()], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.i32Const(1);
      c.call(this.percentEncodeHelper());
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<UriBuilder> & PartMethods;

declare module "../uri.js" {
  interface UriBuilder {
    baseUnreservedHelper: (typeof uriEncodePart)["baseUnreservedHelper"];
    extraReservedHelper: (typeof uriEncodePart)["extraReservedHelper"];
    hexDigitHelper: (typeof uriEncodePart)["hexDigitHelper"];
    percentEncodeHelper: (typeof uriEncodePart)["percentEncodeHelper"];
    encodeUriComponentHelper: (typeof uriEncodePart)["encodeUriComponentHelper"];
    encodeUriHelper: (typeof uriEncodePart)["encodeUriHelper"];
  }
}
