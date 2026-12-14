/* HttpBuilder part: the string helpers: latin1, lowercase, indexOf and
 * substring, the HTTP token and header-character checks, the
 * encodings' byte lengths, hex and the status texts.
 *
 * Installed on HttpBuilder.prototype by installPart (http.ts). */
import type { X } from "../asm.js";
import { I32 } from "../module.js";
import { ENC_UTF8, ENC_NAMES } from "./encodings.js";
import { STATUS_CODES } from "./tables.js";
import type { HttpBuilder } from "../http.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const httpbStringsPart = {
  /* ── strings ──────────────────────────────────────────────────────── */
  /** `(buf, from, to) -> string` — OneByteString over bytes (latin1). */
  latin1Fn(): number {
    return this.fn("latin1", [this.ref(this.deps.bufType()), I32, I32], [this.strRef], (f, $) => {
      const [B, FROM, TO] = [0, 1, 2];
      const S = f.local(this.strRef);
      const I = f.local(I32);
      $.put(S, $.anew(this.strT, $.sub($.l(TO), $.l(FROM))));
      $.for(I, $.i(0), $.sub($.l(TO), $.l(FROM)), () => {
        $.aset(this.strT, $.l(S), $.l(I), $.agetU(this.deps.bufType(), $.l(B), $.add($.l(FROM), $.l(I))));
      });
      $.do($.l(S));
    });
  },

  /** `(string) -> string`: ASCII lower-casing — String.prototype
   * toLowerCase on the latin1 header names llhttp hands over (a token, so
   * ASCII; checked by its own caller). */
  asciiLowerFn(): number {
    return this.fn("asciiLower", [this.strRef], [this.strRef], (f, $) => {
      const S = 0;
      const O = f.local(this.strRef);
      const I = f.local(I32);
      const CH = f.local(I32);
      $.put(O, $.anew(this.strT, $.alen($.l(S))));
      $.for(I, $.i(0), $.alen($.l(S)), () => {
        $.put(CH, $.agetU(this.strT, $.l(S), $.l(I)));
        $.if($.both($.ge($.l(CH), $.i(65)), $.le($.l(CH), $.i(90))), () => $.put(CH, $.or($.l(CH), $.i(32))));
        $.aset(this.strT, $.l(O), $.l(I), $.l(CH));
      });
      $.do($.l(O));
    });
  },

  /** `(string, code) -> i32` — the index of the first `code` unit, -1. */
  indexOfFn(): number {
    return this.fn("indexOf", [this.strRef, I32, I32], [I32], (f, $) => {
      const [S, CH, FROM] = [0, 1, 2];
      const I = f.local(I32);
      $.for(I, $.l(FROM), $.alen($.l(S)), () => {
        $.if($.eq($.agetU(this.strT, $.l(S), $.l(I)), $.l(CH)), () => $.ret($.l(I)));
      });
      $.do($.i(-1));
    });
  },

  /** `(string, from, to) -> string` */
  substrFn(): number {
    return this.fn("substr", [this.strRef, I32, I32], [this.strRef], (f, $) => {
      const [S, FROM, TO] = [0, 1, 2];
      const O = f.local(this.strRef);
      $.put(O, $.anew(this.strT, $.sub($.l(TO), $.l(FROM))));
      $.do($.l(O), $.i(0), $.l(S), $.l(FROM), $.sub($.l(TO), $.l(FROM)));
      f.c.arrayCopy(this.strT, this.strT);
      $.do($.l(O));
    });
  },

  /** `(string) -> i32` — checkIsHttpToken (lib/_http_common.js): the
   * validTokenChars table; the regex form for length >= 10 accepts the
   * same set. */
  checkIsHttpTokenFn(): number {
    return this.fn("checkIsHttpToken", [this.strRef], [I32], (f, $) => {
      const S = 0;
      const I = f.local(I32);
      const CH = f.local(I32);
      $.if($.eq($.alen($.l(S)), $.i(0)), () => $.ret($.i(0)));
      $.for(I, $.i(0), $.alen($.l(S)), () => {
        $.put(CH, $.agetU(this.strT, $.l(S), $.l(I)));
        // !"#$%&'()*+,-./ 0-9:;<=>? @A-O P-Z[\]^_ `a-o p-z{|}~
        const ok = (lo: number, hi: number): X => $.both($.ge($.l(CH), $.i(lo)), $.le($.l(CH), $.i(hi)));
        const is = (v: number): X => $.eq($.l(CH), $.i(v));
        $.if(
          $.not(
            $.or(
              $.or($.or(ok(48, 57), ok(65, 90)), $.or(ok(94, 122), is(124))),
              $.or(
                $.or($.or(is(33), ok(35, 39)), $.or(is(42), is(43))),
                $.or($.or(is(45), is(46)), is(126)),
              ),
            ),
          ),
          () => $.ret($.i(0)),
        );
      });
      $.do($.i(1));
    });
  },

  /** `(string) -> i32` — checkInvalidHeaderChar: /[^\t\x20-\x7e\x80-\xff]/. */
  checkInvalidHeaderCharFn(): number {
    return this.fn("checkInvalidHeaderChar", [this.strRef], [I32], (f, $) => {
      const S = 0;
      const I = f.local(I32);
      const CH = f.local(I32);
      $.for(I, $.i(0), $.alen($.l(S)), () => {
        $.put(CH, $.agetU(this.strT, $.l(S), $.l(I)));
        $.if(
          $.not(
            $.or(
              $.eq($.l(CH), $.i(9)),
              $.or($.both($.ge($.l(CH), $.i(0x20)), $.le($.l(CH), $.i(0x7e))), $.both($.ge($.l(CH), $.i(0x80)), $.le($.l(CH), $.i(0xff)))),
            ),
          ),
          () => $.ret($.i(1)),
        );
      });
      $.do($.i(0));
    });
  },

  /** `(string, enc) -> bytes` — the bytes a socket write of a string chunk
   * puts on the wire in that encoding. */
  encodeFn(): number {
    return this.fn("encode", [this.strRef, I32], [this.bytesRef], (f, $) => {
      const [S, ENC] = [0, 1];
      for (const [id, name] of ENC_NAMES) {
        if (id === ENC_UTF8) continue;
        $.if($.eq($.l(ENC), $.i(id)), () => $.ret($.call(this.deps.strToBytes(name), $.l(S))));
      }
      $.do($.call(this.deps.strToBytes("utf8"), $.l(S)));
    });
  },

  /** `(string) -> i32` — Buffer.byteLength(s, 'utf8'). */
  utf8LenFn(): number {
    return this.fn("utf8Len", [this.strRef], [I32], (f, $) => {
      $.do($.get(this.deps.bytesType(), 2, $.call(this.deps.strToBytes("utf8"), $.l(0))));
    });
  },

  /** `(string, enc) -> i32` — Buffer.byteLength(chunk, encoding). */
  byteLengthFn(): number {
    return this.fn("byteLength", [this.strRef, I32], [I32], (f, $) => {
      $.do($.get(this.deps.bytesType(), 2, $.call(this.encodeFn(), $.l(0), $.l(1))));
    });
  },

  /** `(i32) -> string` — n.toString(16) for a non-negative chunk length. */
  hexFn(): number {
    return this.fn("hex", [I32], [this.strRef], (f, $) => {
      const N = 0;
      const S = f.local(this.strRef);
      const L = f.local(I32);
      const T = f.local(I32);
      const D = f.local(I32);
      // Count the digits.
      $.put(L, $.i(1));
      $.put(T, $.shrU($.l(N), $.i(4)));
      $.while($.ne($.l(T), $.i(0)), () => {
        $.put(L, $.add($.l(L), $.i(1)));
        $.put(T, $.shrU($.l(T), $.i(4)));
      });
      $.put(S, $.anew(this.strT, $.l(L)));
      $.put(T, $.l(N));
      $.while($.gt($.l(L), $.i(0)), () => {
        $.put(L, $.sub($.l(L), $.i(1)));
        $.put(D, $.and($.l(T), $.i(15)));
        $.aset(this.strT, $.l(S), $.l(L), $.sel(I32, $.lt($.l(D), $.i(10)), $.add($.l(D), $.i(48)), $.add($.l(D), $.i(87))));
        $.put(T, $.shrU($.l(T), $.i(4)));
      });
      $.do($.l(S));
    });
  },

  /** STATUS_CODES[code] || null */
  statusTextFn(): number {
    return this.fn("statusText", [I32], [this.strRef], (f, $) => {
      for (const [code, text] of STATUS_CODES) {
        $.if($.eq($.l(0), $.i(code)), () => $.ret(this.lit($, text)));
      }
      $.do($.nul(this.strT));
    });
  },
} satisfies ThisType<HttpBuilder> & PartMethods;

declare module "../http.js" {
  interface HttpBuilder {
    latin1Fn: (typeof httpbStringsPart)["latin1Fn"];
    asciiLowerFn: (typeof httpbStringsPart)["asciiLowerFn"];
    indexOfFn: (typeof httpbStringsPart)["indexOfFn"];
    substrFn: (typeof httpbStringsPart)["substrFn"];
    checkIsHttpTokenFn: (typeof httpbStringsPart)["checkIsHttpTokenFn"];
    checkInvalidHeaderCharFn: (typeof httpbStringsPart)["checkInvalidHeaderCharFn"];
    encodeFn: (typeof httpbStringsPart)["encodeFn"];
    utf8LenFn: (typeof httpbStringsPart)["utf8LenFn"];
    byteLengthFn: (typeof httpbStringsPart)["byteLengthFn"];
    hexFn: (typeof httpbStringsPart)["hexFn"];
    statusTextFn: (typeof httpbStringsPart)["statusTextFn"];
  }
}
