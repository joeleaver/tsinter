/* UriBuilder part: decodeURIComponent, the STRICT percent-escape and
 * UTF-8 decode.
 *
 * Installed on UriBuilder.prototype by installPart (uri.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import type { UriBuilder } from "../uri.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const uriDecodePart = {
  /** %w.uri.decodeUriComponent(s: str) -> str — the STRICT percent-
   * escape + UTF-8 decode (CP1 §6). Structurally the reverse of
   * percentEncode above and shaped like typed/to-string.ts's toStrHelper
   * utf8 arm (the SAME lead-byte class table, the SAME E0/ED/F0/F4
   * bound-tightening — CP1 addendum §B4/E10: the byte-shape validity
   * rules are identical between the lenient and strict decoders, only
   * the ON-VIOLATION disposition differs), with two differences: (1)
   * every "byte" here is read from a "%XX" escape over a STRING, never
   * a raw `bytes` array — any code unit NOT introduced by '%' copies
   * through verbatim as its own code unit, untouched (CP1 §3.3's own
   * "raw non-ASCII beside escape" row: a literal é next to %41 is NOT
   * itself UTF-8-decoded); (2) ANY violation — bad hex, a non-'%'
   * continuation, a truncated escape (M-9, CP1 addendum §A7), an
   * overlong form, an encoded surrogate, or an out-of-range code point —
   * THROWS immediately (deps.throwError, "URI malformed" — CP1 §3.3:
   * every malformed row, both directions, carries this exact text) with
   * no resync and no U+FFFD, rather than the lenient decoder's
   * substitute-and-continue. A completed code point above 0xFFFF emits
   * as a SURROGATE PAIR (the C reference's own decoder never does this —
   * it writes validated UTF-8 straight through and never forms a code
   * point at all, CP1 addendum §B4/E11 — so it is a grammar/validity
   * reference only, never an output-shape one). Output is at most as
   * long as the input (every produced unit is spent on at least one
   * input code unit), so SCRATCH is sized to N, no worst-case blowup. */
  decodeUriComponentHelper(): number {
    return this.cached("decodeUriComponent", [this.strRef()], [this.strRef()], (idx) => {
      const c = new Code();
      const S = 0,
        N = 1,
        SCRATCH = 2,
        I = 3,
        O = 4,
        CH = 5,
        LEAD = 6,
        H1 = 7,
        H2 = 8,
        NEEDED = 9,
        CP = 10,
        LOWER = 11,
        UPPER = 12,
        K = 13,
        BYTE = 14,
        TMP = 15;

      const throwMalformed = (): void => {
        this.deps.throwError(c, "%Error", "URIError", (x) => this.deps.lit(x, "URI malformed"));
        c.refNull(this.strType());
        c.return_();
      };
      // Reads one "%XX" escape at S[I..I+3), leaving the byte in BYTE and
      // advancing I by 3. Throws (not enough characters left, the
      // character at I is not '%', or either hex digit is invalid) —
      // used for BOTH the lead byte and every continuation byte, since
      // both are "the next thing in the input must be a %XX escape".
      const readByte = (): void => {
        c.localGet(I);
        c.i32Const(2);
        c.i32Add();
        c.localGet(N);
        c.i32GeU();
        c.ifVoid();
        throwMalformed();
        c.end();
        c.localGet(S);
        c.localGet(I);
        c.arrayGetU(this.strType());
        c.i32Const(0x25); // '%'
        c.i32Ne();
        c.ifVoid();
        throwMalformed();
        c.end();
        c.localGet(S);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.arrayGetU(this.strType());
        c.call(this.deps.hexVal());
        c.localSet(H1);
        c.localGet(S);
        c.localGet(I);
        c.i32Const(2);
        c.i32Add();
        c.arrayGetU(this.strType());
        c.call(this.deps.hexVal());
        c.localSet(H2);
        c.localGet(H1);
        c.i32Const(0);
        c.i32LtS();
        c.ifVoid();
        throwMalformed();
        c.end();
        c.localGet(H2);
        c.i32Const(0);
        c.i32LtS();
        c.ifVoid();
        throwMalformed();
        c.end();
        c.localGet(H1);
        c.i32Const(4);
        c.i32Shl();
        c.localGet(H2);
        c.i32Or();
        c.localSet(BYTE);
        c.localGet(I);
        c.i32Const(3);
        c.i32Add();
        c.localSet(I);
      };

      c.localGet(S);
      c.arrayLen();
      c.localSet(N);
      c.localGet(N);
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
      c.localSet(CH);
      c.localGet(CH);
      c.i32Const(0x25); // '%'
      c.i32Ne();
      c.ifVoid();
      {
        c.localGet(SCRATCH);
        c.localGet(O);
        c.localGet(CH);
        c.arraySet(this.strType());
        c.localGet(O);
        c.i32Const(1);
        c.i32Add();
        c.localSet(O);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
      }
      c.else_();
      {
        readByte();
        c.localGet(BYTE);
        c.localSet(LEAD);
        c.i32Const(0x80);
        c.localSet(LOWER);
        c.i32Const(0xbf);
        c.localSet(UPPER);

        c.localGet(LEAD);
        c.i32Const(0x80);
        c.i32LtU();
        c.ifVoid();
        {
          c.localGet(LEAD);
          c.localSet(CP);
          c.i32Const(0);
          c.localSet(NEEDED);
        }
        c.else_();
        {
          c.localGet(LEAD);
          c.i32Const(0xe0);
          c.i32And();
          c.i32Const(0xc0);
          c.i32Eq();
          c.ifVoid();
          {
            c.localGet(LEAD);
            c.i32Const(0xc2);
            c.i32LtU();
            c.ifVoid();
            throwMalformed(); // overlong 2-byte lead (C0/C1)
            c.end();
            c.localGet(LEAD);
            c.i32Const(0x1f);
            c.i32And();
            c.localSet(CP);
            c.i32Const(1);
            c.localSet(NEEDED);
          }
          c.else_();
          {
            c.localGet(LEAD);
            c.i32Const(0xf0);
            c.i32And();
            c.i32Const(0xe0);
            c.i32Eq();
            c.ifVoid();
            {
              c.localGet(LEAD);
              c.i32Const(0xe0);
              c.i32Eq();
              c.ifVoid();
              c.i32Const(0xa0);
              c.localSet(LOWER);
              c.end();
              c.localGet(LEAD);
              c.i32Const(0xed);
              c.i32Eq();
              c.ifVoid();
              c.i32Const(0x9f);
              c.localSet(UPPER);
              c.end();
              c.localGet(LEAD);
              c.i32Const(0x0f);
              c.i32And();
              c.localSet(CP);
              c.i32Const(2);
              c.localSet(NEEDED);
            }
            c.else_();
            {
              c.localGet(LEAD);
              c.i32Const(0xf8);
              c.i32And();
              c.i32Const(0xf0);
              c.i32Eq();
              c.localGet(LEAD);
              c.i32Const(0xf4);
              c.i32LeU();
              c.i32And();
              c.ifVoid();
              {
                c.localGet(LEAD);
                c.i32Const(0xf0);
                c.i32Eq();
                c.ifVoid();
                c.i32Const(0x90);
                c.localSet(LOWER);
                c.end();
                c.localGet(LEAD);
                c.i32Const(0xf4);
                c.i32Eq();
                c.ifVoid();
                c.i32Const(0x8f);
                c.localSet(UPPER);
                c.end();
                c.localGet(LEAD);
                c.i32Const(0x07);
                c.i32And();
                c.localSet(CP);
                c.i32Const(3);
                c.localSet(NEEDED);
              }
              c.else_();
              throwMalformed(); // a bare continuation byte, or F5-FF
              c.end();
            }
            c.end();
          }
          c.end();
        }
        c.end();

        c.i32Const(0);
        c.localSet(K);
        c.block();
        c.loop();
        c.localGet(K);
        c.localGet(NEEDED);
        c.i32GeS();
        c.brIf(1);
        readByte();
        c.localGet(BYTE);
        c.localGet(LOWER);
        c.i32LtU();
        c.localGet(BYTE);
        c.localGet(UPPER);
        c.i32GtU();
        c.i32Or();
        c.ifVoid();
        throwMalformed();
        c.end();
        c.localGet(CP);
        c.i32Const(6);
        c.i32Shl();
        c.localGet(BYTE);
        c.i32Const(0x3f);
        c.i32And();
        c.i32Or();
        c.localSet(CP);
        // Only the FIRST continuation byte uses the tightened bounds.
        c.i32Const(0x80);
        c.localSet(LOWER);
        c.i32Const(0xbf);
        c.localSet(UPPER);
        c.localGet(K);
        c.i32Const(1);
        c.i32Add();
        c.localSet(K);
        c.br(0);
        c.end();
        c.end();

        c.localGet(CP);
        c.i32Const(0xffff);
        c.i32LeU();
        c.ifVoid();
        {
          c.localGet(SCRATCH);
          c.localGet(O);
          c.localGet(CP);
          c.arraySet(this.strType());
          c.localGet(O);
          c.i32Const(1);
          c.i32Add();
          c.localSet(O);
        }
        c.else_();
        {
          c.localGet(CP);
          c.i32Const(0x10000);
          c.i32Sub();
          c.localSet(CP);
          c.localGet(SCRATCH);
          c.localGet(O);
          c.i32Const(0xd800);
          c.localGet(CP);
          c.i32Const(10);
          c.i32ShrU();
          c.i32Add();
          c.arraySet(this.strType());
          c.localGet(SCRATCH);
          c.localGet(O);
          c.i32Const(1);
          c.i32Add();
          c.i32Const(0xdc00);
          c.localGet(CP);
          c.i32Const(0x3ff);
          c.i32And();
          c.i32Add();
          c.arraySet(this.strType());
          c.localGet(O);
          c.i32Const(2);
          c.i32Add();
          c.localSet(O);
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
        [I32, this.strRef(), I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, this.strRef()],
        c.bytes(),
      );
      return idx;
    });
  },
} satisfies ThisType<UriBuilder> & PartMethods;

declare module "../uri.js" {
  interface UriBuilder {
    decodeUriComponentHelper: (typeof uriDecodePart)["decodeUriComponentHelper"];
  }
}
