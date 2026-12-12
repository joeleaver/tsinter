/* X509Builder part: SHA-1 and the comparison of two digests
 * (X509_cmp's order).
 *
 * Installed on X509Builder.prototype by installPart (tls-x509.ts). */
import type { X } from "../asm.js";
import { I32 } from "../module.js";
import type { X509Builder } from "../tls-x509.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const x509Sha1Part = {
  /* ── SHA-1 ────────────────────────────────────────────────────────── */

  /** `(buf, off, len) -> i32[5]` — the digest's five big-endian words. */
  sha1Fn(): number {
    return this.fn("sha1", [this.bRef, I32, I32], [this.ref(this.I32A)], (f, $) => {
      const [BUF, OFF, LEN] = [0, 1, 2];
      const H = f.local(this.ref(this.I32A));
      const W = f.local(this.ref(this.I32A));
      const BLK = f.local(I32);
      const NBLK = f.local(I32);
      const T = f.local(I32);
      const J = f.local(I32);
      const P = f.local(I32);
      const BV = f.local(I32);
      const a = f.local(I32);
      const b = f.local(I32);
      const c = f.local(I32);
      const d = f.local(I32);
      const e = f.local(I32);
      const FV = f.local(I32);
      const KV = f.local(I32);
      const TMP = f.local(I32);
      const rotl = (x: X, n: number): X => $.or($.shl(x, $.i(n)), $.shrU(x, $.i(32 - n)));
      $.put(H, $.anew(this.I32A, $.i(5)));
      [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0].forEach((v, i) => $.aset(this.I32A, $.l(H), $.i(i), $.i(v | 0)));
      $.put(W, $.anew(this.I32A, $.i(80)));
      // ceil((len + 9) / 64) blocks of the padded message.
      $.put(NBLK, $.shrU($.add($.l(LEN), $.i(72)), $.i(6)));
      // the padded message's byte p: data, 0x80, zeros, the 64-bit bit length
      const byteAt = (p: X): X => () => {
        $.put(P, p);
        $.if($.lt($.l(P), $.l(LEN)), () => $.put(BV, this.byte($, $.l(BUF), $.add($.l(OFF), $.l(P)))), () => {
          $.if($.eq($.l(P), $.l(LEN)), () => $.put(BV, $.i(0x80)), () => {
            // the last 8 bytes carry len * 8 big-endian (len < 2^29 here)
            $.put(T, $.sub($.shl($.l(NBLK), $.i(6)), $.l(P)));
            $.put(BV, $.sel(I32, $.le($.l(T), $.i(4)), $.and($.shrU($.shl($.l(LEN), $.i(3)), $.shl($.sub($.l(T), $.i(1)), $.i(3))), $.i(255)), $.i(0)));
          });
        });
        $.do($.l(BV));
      };
      $.for(BLK, $.i(0), $.l(NBLK), () => {
        $.for(J, $.i(0), $.i(16), () => {
          const base = $.add($.shl($.l(BLK), $.i(6)), $.shl($.l(J), $.i(2)));
          $.put(TMP, $.shl(byteAt(base), $.i(24)));
          $.put(TMP, $.or($.l(TMP), $.shl(byteAt($.add(base, $.i(1))), $.i(16))));
          $.put(TMP, $.or($.l(TMP), $.shl(byteAt($.add(base, $.i(2))), $.i(8))));
          $.put(TMP, $.or($.l(TMP), byteAt($.add(base, $.i(3)))));
          $.aset(this.I32A, $.l(W), $.l(J), $.l(TMP));
        });
        $.for(J, $.i(16), $.i(80), () => {
          const w = (k: number): X => $.aget(this.I32A, $.l(W), $.sub($.l(J), $.i(k)));
          $.put(TMP, $.xor($.xor(w(3), w(8)), $.xor(w(14), w(16))));
          $.aset(this.I32A, $.l(W), $.l(J), rotl($.l(TMP), 1));
        });
        $.put(a, $.aget(this.I32A, $.l(H), $.i(0)));
        $.put(b, $.aget(this.I32A, $.l(H), $.i(1)));
        $.put(c, $.aget(this.I32A, $.l(H), $.i(2)));
        $.put(d, $.aget(this.I32A, $.l(H), $.i(3)));
        $.put(e, $.aget(this.I32A, $.l(H), $.i(4)));
        $.for(J, $.i(0), $.i(80), () => {
          $.if($.lt($.l(J), $.i(20)), () => {
            $.put(FV, $.or($.and($.l(b), $.l(c)), $.and($.xor($.l(b), $.i(-1)), $.l(d))));
            $.put(KV, $.i(0x5a827999));
          }, () => {
            $.if($.lt($.l(J), $.i(40)), () => {
              $.put(FV, $.xor($.xor($.l(b), $.l(c)), $.l(d)));
              $.put(KV, $.i(0x6ed9eba1));
            }, () => {
              $.if($.lt($.l(J), $.i(60)), () => {
                $.put(FV, $.or($.or($.and($.l(b), $.l(c)), $.and($.l(b), $.l(d))), $.and($.l(c), $.l(d))));
                $.put(KV, $.i(0x8f1bbcdc | 0));
              }, () => {
                $.put(FV, $.xor($.xor($.l(b), $.l(c)), $.l(d)));
                $.put(KV, $.i(0xca62c1d6 | 0));
              });
            });
          });
          $.put(TMP, $.add($.add($.add(rotl($.l(a), 5), $.l(FV)), $.add($.l(e), $.l(KV))), $.aget(this.I32A, $.l(W), $.l(J))));
          $.put(e, $.l(d));
          $.put(d, $.l(c));
          $.put(c, rotl($.l(b), 30));
          $.put(b, $.l(a));
          $.put(a, $.l(TMP));
        });
        [a, b, c, d, e].forEach((v, i) => $.aset(this.I32A, $.l(H), $.i(i), $.add($.aget(this.I32A, $.l(H), $.i(i)), $.l(v))));
      });
      $.do($.l(H));
    });
  },

  /** `(h1, h2) -> -1 | 0 | 1` — memcmp of two digests. */
  sha1CmpFn(): number {
    return this.fn("sha1Cmp", [this.ref(this.I32A), this.ref(this.I32A)], [I32], (f, $) => {
      const I = f.local(I32);
      const A1 = f.local(I32);
      const A2 = f.local(I32);
      $.for(I, $.i(0), $.i(5), () => {
        $.put(A1, $.aget(this.I32A, $.l(0), $.l(I)));
        $.put(A2, $.aget(this.I32A, $.l(1), $.l(I)));
        $.if($.ltU($.l(A1), $.l(A2)), () => $.ret($.i(-1)));
        $.if($.gtU($.l(A1), $.l(A2)), () => $.ret($.i(1)));
      });
      $.do($.i(0));
    });
  },
} satisfies ThisType<X509Builder> & PartMethods;

declare module "../tls-x509.js" {
  interface X509Builder {
    sha1Fn: (typeof x509Sha1Part)["sha1Fn"];
    sha1CmpFn: (typeof x509Sha1Part)["sha1CmpFn"];
  }
}
