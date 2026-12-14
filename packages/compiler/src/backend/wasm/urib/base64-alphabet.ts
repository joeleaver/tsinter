/* UriBuilder part: the standard base64 alphabet both ways, a character's
 * value (atob) and a value's character (btoa).
 *
 * Installed on UriBuilder.prototype by installPart (uri.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import type { UriBuilder } from "../uri.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const uriBase64AlphabetPart = {
  /** %w.uri.b64Val(ch: i32) -> i32 — the standard base64 alphabet's
   * value (0-63), or -1: A-Z=0-25, a-z=26-51, 0-9=52-61, +=62, /=63. A
   * SEPARATE table from url.ts's hexVal (a different alphabet), so a
   * separate name (CP1 §8). */
  b64ValHelper(): number {
    return this.cached("b64Val", [I32], [I32], (idx) => {
      const c = new Code();
      const CH = 0;
      c.localGet(CH);
      c.i32Const(0x41); // 'A'
      c.i32GeS();
      c.localGet(CH);
      c.i32Const(0x5a); // 'Z'
      c.i32LeS();
      c.i32And();
      c.ifResult(I32);
      c.localGet(CH);
      c.i32Const(0x41);
      c.i32Sub();
      c.else_();
      c.localGet(CH);
      c.i32Const(0x61); // 'a'
      c.i32GeS();
      c.localGet(CH);
      c.i32Const(0x7a); // 'z'
      c.i32LeS();
      c.i32And();
      c.ifResult(I32);
      c.localGet(CH);
      c.i32Const(0x61);
      c.i32Sub();
      c.i32Const(26);
      c.i32Add();
      c.else_();
      c.localGet(CH);
      c.i32Const(0x30); // '0'
      c.i32GeS();
      c.localGet(CH);
      c.i32Const(0x39); // '9'
      c.i32LeS();
      c.i32And();
      c.ifResult(I32);
      c.localGet(CH);
      c.i32Const(0x30);
      c.i32Sub();
      c.i32Const(52);
      c.i32Add();
      c.else_();
      c.localGet(CH);
      c.i32Const(0x2b); // '+'
      c.i32Eq();
      c.ifResult(I32);
      c.i32Const(62);
      c.else_();
      c.localGet(CH);
      c.i32Const(0x2f); // '/'
      c.i32Eq();
      c.ifResult(I32);
      c.i32Const(63);
      c.else_();
      c.i32Const(-1);
      c.end();
      c.end();
      c.end();
      c.end();
      c.end();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** %w.uri.b64EncodeChar(v: i32 0..63) -> i32 — the inverse table. */
  b64EncodeCharHelper(): number {
    return this.cached("b64EncodeChar", [I32], [I32], (idx) => {
      const c = new Code();
      const V = 0;
      c.localGet(V);
      c.i32Const(26);
      c.i32LtS();
      c.ifResult(I32);
      c.localGet(V);
      c.i32Const(0x41); // 'A'
      c.i32Add();
      c.else_();
      c.localGet(V);
      c.i32Const(52);
      c.i32LtS();
      c.ifResult(I32);
      c.localGet(V);
      c.i32Const(26);
      c.i32Sub();
      c.i32Const(0x61); // 'a'
      c.i32Add();
      c.else_();
      c.localGet(V);
      c.i32Const(62);
      c.i32LtS();
      c.ifResult(I32);
      c.localGet(V);
      c.i32Const(52);
      c.i32Sub();
      c.i32Const(0x30); // '0'
      c.i32Add();
      c.else_();
      c.localGet(V);
      c.i32Const(62);
      c.i32Eq();
      c.ifResult(I32);
      c.i32Const(0x2b); // '+'
      c.else_();
      c.i32Const(0x2f); // '/'  (the only remaining case, v==63)
      c.end();
      c.end();
      c.end();
      c.end();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<UriBuilder> & PartMethods;

declare module "../uri.js" {
  interface UriBuilder {
    b64ValHelper: (typeof uriBase64AlphabetPart)["b64ValHelper"];
    b64EncodeCharHelper: (typeof uriBase64AlphabetPart)["b64EncodeCharHelper"];
  }
}
