/* X509Builder part: PEM writing (OpenSSL's PEM_write_bio_X509 text and
 * Node's bundled-root text) and the unsigned divisions it uses.
 *
 * Installed on X509Builder.prototype by installPart (tls-x509.ts). */
import type { X } from "../asm.js";
import { I32 } from "../module.js";
import type { X509Builder } from "../tls-x509.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const x509PemWritePart = {
  /* ── PEM writing ──────────────────────────────────────────────────── */

  /** `(buf, off, len) -> string`: the DER as a CERTIFICATE PEM block,
   * base64 in `width`-column lines, a trailing newline when `nl`. */
  pemFn(width: number, nl: boolean): number {
    return this.fn(`pem${width}${nl ? "n" : ""}`, [this.bRef, I32, I32], [this.sRef], (f, $) => {
      const [BUF, OFF, LEN] = [0, 1, 2];
      const head = "-----BEGIN CERTIFICATE-----\n";
      const tail = "-----END CERTIFICATE-----" + (nl ? "\n" : "");
      const NB = f.local(I32);
      const NL = f.local(I32);
      const R = f.local(this.sRef);
      const P = f.local(I32);
      const I = f.local(I32);
      const COL = f.local(I32);
      const W = f.local(I32);
      const K = f.local(I32);
      const g = this.g();
      // 4 * ceil(len / 3) base64 chars, ceil(nb / width) lines.
      $.put(NB, $.mul($.i(4), $.call(this.divU3Fn(), $.add($.l(LEN), $.i(2)))));
      $.put(NL, $.call(this.divUFn(), $.add($.l(NB), $.i(width - 1)), $.i(width)));
      $.put(R, $.anew(this.S, $.add($.add($.l(NB), $.l(NL)), $.i(head.length + tail.length))));
      const put = (ch: X): void => {
        $.aset(this.S, $.l(R), $.l(P), ch);
        $.put(P, $.add($.l(P), $.i(1)));
      };
      for (const ch of head) put($.i(ch.charCodeAt(0)));
      const TB = f.local(this.bRef);
      $.put(TB, $.call(this.tableFn("b64")));
      void g;
      const b64 = (v: X): X => $.agetU(this.B, $.l(TB), v);
      const emit = (v: X): void => {
        put(b64(v));
        $.put(COL, $.add($.l(COL), $.i(1)));
        $.if($.eq($.l(COL), $.i(width)), () => {
          put($.i(10));
          $.put(COL, $.i(0));
        });
      };
      const at = (k: X): X => this.byte($, $.l(BUF), $.add($.l(OFF), k));
      $.while($.lt($.add($.l(I), $.i(2)), $.l(LEN)), () => {
        $.put(W, $.or($.or($.shl(at($.l(I)), $.i(16)), $.shl(at($.add($.l(I), $.i(1))), $.i(8))), at($.add($.l(I), $.i(2)))));
        emit($.shrU($.l(W), $.i(18)));
        emit($.and($.shrU($.l(W), $.i(12)), $.i(63)));
        emit($.and($.shrU($.l(W), $.i(6)), $.i(63)));
        emit($.and($.l(W), $.i(63)));
        $.put(I, $.add($.l(I), $.i(3)));
      });
      $.put(K, $.sub($.l(LEN), $.l(I)));
      $.if($.eq($.l(K), $.i(1)), () => {
        $.put(W, $.shl(at($.l(I)), $.i(16)));
        emit($.shrU($.l(W), $.i(18)));
        emit($.and($.shrU($.l(W), $.i(12)), $.i(63)));
        put($.i(61));
        $.put(COL, $.add($.l(COL), $.i(1)));
        $.if($.eq($.l(COL), $.i(width)), () => {
          put($.i(10));
          $.put(COL, $.i(0));
        });
        put($.i(61));
        $.put(COL, $.add($.l(COL), $.i(1)));
      });
      $.if($.eq($.l(K), $.i(2)), () => {
        $.put(W, $.or($.shl(at($.l(I)), $.i(16)), $.shl(at($.add($.l(I), $.i(1))), $.i(8))));
        emit($.shrU($.l(W), $.i(18)));
        emit($.and($.shrU($.l(W), $.i(12)), $.i(63)));
        emit($.and($.shrU($.l(W), $.i(6)), $.i(63)));
        put($.i(61));
        $.put(COL, $.add($.l(COL), $.i(1)));
      });
      $.if($.ne($.l(COL), $.i(0)), () => put($.i(10)));
      for (const ch of tail) put($.i(ch.charCodeAt(0)));
      $.do($.l(R));
    });
  },

  divU3Fn(): number {
    return this.fn("divU3", [I32], [I32], (f, $) => {
      $.do($.l(0), $.i(3));
      f.c.i32DivU();
    });
  },

  divUFn(): number {
    return this.fn("divU", [I32, I32], [I32], (f, $) => {
      $.do($.l(0), $.l(1));
      f.c.i32DivU();
    });
  },
} satisfies ThisType<X509Builder> & PartMethods;

declare module "../tls-x509.js" {
  interface X509Builder {
    pemFn: (typeof x509PemWritePart)["pemFn"];
    divU3Fn: (typeof x509PemWritePart)["divU3Fn"];
    divUFn: (typeof x509PemWritePart)["divUFn"];
  }
}
