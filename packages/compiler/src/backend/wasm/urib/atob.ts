/* UriBuilder part: the WHATWG atob global (forgiving-base64 decode) and
 * the ASCII whitespace set it strips.
 *
 * Installed on UriBuilder.prototype by installPart (uri.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import type { UriBuilder } from "../uri.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const uriAtobPart = {
  /** %w.uri.isAtobWs(ch: i32) -> i32 bool — EXACTLY the five ASCII
   * whitespace characters forgiving-base64 strips (TAB/LF/FF/CR/SPACE).
   * NOT `%w.str.isWs` (CP1 addendum §A1/E8, independently verified by
   * reading strings.ts's own isWs builder): that helper is the full
   * ECMA-262 WhiteSpace ∪ LineTerminator set and additionally accepts
   * U+000B and NBSP, both of which Node's atob treats as INVALID
   * CHARACTERS, not strippable whitespace — reusing it would make atob
   * silently ACCEPT inputs Node rejects and return a WRONG VALUE, with
   * no corpus program to catch it. */
  isAtobWsHelper(): number {
    return this.cached("isAtobWs", [I32], [I32], (idx) => {
      const c = new Code();
      const CH = 0;
      const chars = [0x09, 0x0a, 0x0c, 0x0d, 0x20];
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

  /** %w.uri.atob(d: dyn) -> str — D5. Node's error-selection rule
   * (lead-atob-rule-p5-v3.txt, sha256 056a97b7c88797b3931b4e9877e11cc577
   * ed9a816c7c4c04a36855fcdffc7f68 — cite v3, not v1/v2: v2's WORDING
   * dropped a load-bearing clause, caught by measurement, not argued;
   * the RULE ITSELF is what v1 stated and what this builds), a SURVIVING
   * MODEL over ~3.6M refutation attempts across three independent
   * implementations, not a proof — the D5 pin (wasm-uri.test.ts) still
   * computes every expected value from Node in-process and is the
   * actual authority; if this code and that pin ever disagree, the
   * finding is against v3, not the pin.
   *   Let S = the ToString'd input with the five whitespace characters
   *     removed from anywhere in it.
   *   Let P = the size of the maximal run of '=' at the END of S.
   *   Let D = S with that trailing run removed ("the data").
   *   1. P > 2                                    -> InvalidCharacterError
   *      "Invalid character"
   *   2. any character of D outside [A-Za-z0-9+/]  -> same (an INTERIOR
   *      '=' counts: it is not part of the trailing run, so it is IN D)
   *   3. |D| mod 4 == 1                            -> InvalidCharacterError
   *      "The string to be decoded is not correctly encoded."
   *   4. P > 0 AND (|D| + P) mod 4 != 0            -> "Invalid character"
   *   5. otherwise decode D, discarding leftover bits.
   * Step 3 BEFORE step 4 is rev's six survivor rows (E6/D-3 — carried as
   * INPUTS in the pin, computed from Node, never transcribed). Step 1
   * BEFORE step 3 is why "Y===" answers CHARACTER despite |D|=1.
   * `.code` is real in Node (5, INVALID_CHARACTER_ERR) but not wired
   * here (codeLit=null) — nothing D4's eight exposes it through (E7). */
  atobHelper(): number {
    return this.cached("atob", [this.deps.dynRef()], [this.strRef()], (idx) => {
      const c = new Code();
      const D = 0,
        S = 1,
        N = 2,
        STRIPPED = 3,
        SN = 4,
        I = 5,
        O = 6,
        CH = 7,
        P = 8,
        DN = 9,
        K = 10,
        V = 11,
        ACC = 12,
        HAVE = 13,
        OUT = 14,
        OI = 15,
        TMP = 16;

      const throwInvalidChar = (): void => {
        this.deps.throwError(c, "%DOMException", "InvalidCharacterError", (x) => this.deps.lit(x, "Invalid character"));
        c.refNull(this.strType());
        c.return_();
      };
      const throwNotEncoded = (): void => {
        this.deps.throwError(c, "%DOMException", "InvalidCharacterError", (x) =>
          this.deps.lit(x, "The string to be decoded is not correctly encoded."),
        );
        c.refNull(this.strType());
        c.return_();
      };

      // S = ToString(D).
      c.localGet(D);
      c.call(this.deps.dynToStr());
      c.localSet(S);
      c.localGet(S);
      c.arrayLen();
      c.localSet(N);

      // STRIPPED = S with the five whitespace characters removed, in order.
      c.localGet(N);
      c.arrayNewDefault(this.strType());
      c.localSet(STRIPPED);
      c.i32Const(0);
      c.localSet(O);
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
      c.localSet(CH);
      c.localGet(CH);
      c.call(this.isAtobWsHelper());
      c.ifVoid();
      // dropped
      c.else_();
      {
        c.localGet(STRIPPED);
        c.localGet(O);
        c.localGet(CH);
        c.arraySet(this.strType());
        c.localGet(O);
        c.i32Const(1);
        c.i32Add();
        c.localSet(O);
      }
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(O);
      c.localSet(SN);

      // P = the trailing '=' run's size.
      c.i32Const(0);
      c.localSet(P);
      c.block();
      c.loop();
      c.localGet(P);
      c.localGet(SN);
      c.i32GeS();
      c.brIf(1);
      c.localGet(STRIPPED);
      c.localGet(SN);
      c.i32Const(1);
      c.i32Sub();
      c.localGet(P);
      c.i32Sub();
      c.arrayGetU(this.strType());
      c.i32Const(0x3d); // '='
      c.i32Ne();
      c.brIf(1);
      c.localGet(P);
      c.i32Const(1);
      c.i32Add();
      c.localSet(P);
      c.br(0);
      c.end();
      c.end();

      c.localGet(SN);
      c.localGet(P);
      c.i32Sub();
      c.localSet(DN);

      // Step 1.
      c.localGet(P);
      c.i32Const(2);
      c.i32GtS();
      c.ifVoid();
      throwInvalidChar();
      c.end();

      // Step 2: every character of D (STRIPPED[0, DN)) must be alphabet.
      c.i32Const(0);
      c.localSet(K);
      c.block();
      c.loop();
      c.localGet(K);
      c.localGet(DN);
      c.i32GeS();
      c.brIf(1);
      c.localGet(STRIPPED);
      c.localGet(K);
      c.arrayGetU(this.strType());
      c.call(this.b64ValHelper());
      c.i32Const(0);
      c.i32LtS();
      c.ifVoid();
      throwInvalidChar();
      c.end();
      c.localGet(K);
      c.i32Const(1);
      c.i32Add();
      c.localSet(K);
      c.br(0);
      c.end();
      c.end();

      // Step 3.
      c.localGet(DN);
      c.i32Const(4);
      c.i32RemS();
      c.i32Const(1);
      c.i32Eq();
      c.ifVoid();
      throwNotEncoded();
      c.end();

      // Step 4.
      c.localGet(P);
      c.i32Const(0);
      c.i32GtS();
      c.ifVoid();
      {
        c.localGet(DN);
        c.localGet(P);
        c.i32Add();
        c.i32Const(4);
        c.i32RemS();
        c.i32Const(0);
        c.i32Ne();
        c.ifVoid();
        throwInvalidChar();
        c.end();
      }
      c.end();

      // Step 5: decode D, discarding leftover bits. Every byte is
      // masked to 8 bits explicitly before storing — unlike typedarrays.
      // ts's own base64-decode-to-bytes<u8> precedent, this output is a
      // STRING (16-bit storage), which does not truncate on its own.
      c.localGet(DN);
      c.arrayNewDefault(this.strType());
      c.localSet(OUT);
      c.i32Const(0);
      c.localSet(OI);
      c.i32Const(0);
      c.localSet(ACC);
      c.i32Const(0);
      c.localSet(HAVE);
      c.i32Const(0);
      c.localSet(K);
      c.block();
      c.loop();
      c.localGet(K);
      c.localGet(DN);
      c.i32GeS();
      c.brIf(1);
      c.localGet(STRIPPED);
      c.localGet(K);
      c.arrayGetU(this.strType());
      c.call(this.b64ValHelper());
      c.localSet(V);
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
        for (const shift of [16, 8, 0]) {
          c.localGet(OUT);
          c.localGet(OI);
          c.localGet(ACC);
          c.i32Const(shift);
          c.i32ShrU();
          c.i32Const(0xff);
          c.i32And();
          c.arraySet(this.strType());
          c.localGet(OI);
          c.i32Const(1);
          c.i32Add();
          c.localSet(OI);
        }
        c.i32Const(0);
        c.localSet(ACC);
        c.i32Const(0);
        c.localSet(HAVE);
      }
      c.end();
      c.localGet(K);
      c.i32Const(1);
      c.i32Add();
      c.localSet(K);
      c.br(0);
      c.end();
      c.end();
      c.localGet(HAVE);
      c.i32Const(2);
      c.i32Eq();
      c.ifVoid();
      {
        c.localGet(OUT);
        c.localGet(OI);
        c.localGet(ACC);
        c.i32Const(4);
        c.i32ShrU();
        c.i32Const(0xff);
        c.i32And();
        c.arraySet(this.strType());
        c.localGet(OI);
        c.i32Const(1);
        c.i32Add();
        c.localSet(OI);
      }
      c.else_();
      {
        c.localGet(HAVE);
        c.i32Const(3);
        c.i32Eq();
        c.ifVoid();
        {
          c.localGet(OUT);
          c.localGet(OI);
          c.localGet(ACC);
          c.i32Const(10);
          c.i32ShrU();
          c.i32Const(0xff);
          c.i32And();
          c.arraySet(this.strType());
          c.localGet(OUT);
          c.localGet(OI);
          c.i32Const(1);
          c.i32Add();
          c.localGet(ACC);
          c.i32Const(2);
          c.i32ShrU();
          c.i32Const(0xff);
          c.i32And();
          c.arraySet(this.strType());
          c.localGet(OI);
          c.i32Const(2);
          c.i32Add();
          c.localSet(OI);
        }
        c.end();
      }
      c.end();

      c.localGet(OI);
      c.arrayNewDefault(this.strType());
      c.localSet(TMP);
      c.localGet(TMP);
      c.i32Const(0);
      c.localGet(OUT);
      c.i32Const(0);
      c.localGet(OI);
      c.arrayCopy(this.strType(), this.strType());
      c.localGet(TMP);
      this.mb.setBody(
        idx,
        [
          this.strRef(),
          I32,
          this.strRef(),
          I32,
          I32,
          I32,
          I32,
          I32,
          I32,
          I32,
          I32,
          I32,
          I32,
          this.strRef(),
          I32,
          this.strRef(),
        ],
        c.bytes(),
      );
      return idx;
    });
  },
} satisfies ThisType<UriBuilder> & PartMethods;

declare module "../uri.js" {
  interface UriBuilder {
    isAtobWsHelper: (typeof uriAtobPart)["isAtobWsHelper"];
    atobHelper: (typeof uriAtobPart)["atobHelper"];
  }
}
