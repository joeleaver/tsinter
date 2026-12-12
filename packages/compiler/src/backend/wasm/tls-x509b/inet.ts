/* X509Builder part: IP addresses as text: IPv4 and PrintGeneralName's
 * IPv6 groups, and libuv's inet_ntop6 / inet_pton6 (canonicalizeIP).
 *
 * Installed on X509Builder.prototype by installPart (tls-x509.ts). */
import type { X } from "../asm.js";
import { I32 } from "../module.js";
import type { X509Builder } from "../tls-x509.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const x509InetPart = {
  /** "a.b.c.d" for four bytes at p. */
  ntop4Fn(): number {
    return this.fn("ntop4", [this.bRef, I32], [this.sRef], (f, $) => {
      const [BUF, P] = [0, 1];
      const d = (k: number): X => $.call(this.decFn(), this.byte($, $.l(BUF), $.add($.l(P), $.i(k))));
      $.do(this.cat($, d(0), this.lit($, "."), d(1), this.lit($, "."), d(2), this.lit($, "."), d(3)));
    });
  },

  /** PrintGeneralName's IPv6: eight %X groups joined by ':'. */
  groupsFn(): number {
    return this.fn("groups", [this.bRef, I32], [this.sRef], (f, $) => {
      const [BUF, P] = [0, 1];
      const R = f.local(this.sRef);
      const J = f.local(I32);
      $.put(R, $.anew(this.S, $.i(0)));
      $.for(J, $.i(0), $.i(8), () => {
        $.if($.l(J), () => $.put(R, this.cat($, $.l(R), this.lit($, ":"))));
        $.put(R, this.cat($, $.l(R), $.call(this.hexFn(true), $.or($.shl(this.byte($, $.l(BUF), $.add($.l(P), $.shl($.l(J), $.i(1)))), $.i(8)), this.byte($, $.l(BUF), $.add($.add($.l(P), $.shl($.l(J), $.i(1))), $.i(1)))))));
      });
      $.do($.l(R));
    });
  },

  /** libuv's inet_ntop6 over 16 bytes at p (canonicalizeIP's answer). */
  ntop6Fn(): number {
    return this.fn("ntop6", [this.bRef, I32], [this.sRef], (f, $) => {
      const [BUF, P] = [0, 1];
      const W = f.local(this.ref(this.I32A));
      const I = f.local(I32);
      const BB = f.local(I32);
      const BL = f.local(I32);
      const CB_ = f.local(I32);
      const CL = f.local(I32);
      const R = f.local(this.sRef);
      $.put(W, $.anew(this.I32A, $.i(8)));
      $.for(I, $.i(0), $.i(8), () => {
        $.aset(this.I32A, $.l(W), $.l(I), $.or($.shl(this.byte($, $.l(BUF), $.add($.l(P), $.shl($.l(I), $.i(1)))), $.i(8)), this.byte($, $.l(BUF), $.add($.add($.l(P), $.shl($.l(I), $.i(1))), $.i(1)))));
      });
      // the longest run of zero words (the first of equals), length >= 2
      $.put(BB, $.i(-1));
      $.put(CB_, $.i(-1));
      $.for(I, $.i(0), $.i(8), () => {
        $.if($.eq($.aget(this.I32A, $.l(W), $.l(I)), $.i(0)), () => {
          $.if($.eq($.l(CB_), $.i(-1)), () => {
            $.put(CB_, $.l(I));
            $.put(CL, $.i(1));
          }, () => $.put(CL, $.add($.l(CL), $.i(1))));
        }, () => {
          $.if($.ne($.l(CB_), $.i(-1)), () => {
            $.if($.either($.eq($.l(BB), $.i(-1)), $.gt($.l(CL), $.l(BL))), () => {
              $.put(BB, $.l(CB_));
              $.put(BL, $.l(CL));
            });
            $.put(CB_, $.i(-1));
          });
        });
      });
      $.if($.ne($.l(CB_), $.i(-1)), () => {
        $.if($.either($.eq($.l(BB), $.i(-1)), $.gt($.l(CL), $.l(BL))), () => {
          $.put(BB, $.l(CB_));
          $.put(BL, $.l(CL));
        });
      });
      $.if($.both($.ne($.l(BB), $.i(-1)), $.lt($.l(BL), $.i(2))), () => $.put(BB, $.i(-1)));
      $.put(R, $.anew(this.S, $.i(0)));
      $.for(I, $.i(0), $.i(8), () => {
        f.c.block();
        // inside the best run
        $.if($.both($.ne($.l(BB), $.i(-1)), $.both($.ge($.l(I), $.l(BB)), $.lt($.l(I), $.add($.l(BB), $.l(BL))))), () => {
          $.if($.eq($.l(I), $.l(BB)), () => $.put(R, this.cat($, $.l(R), this.lit($, ":"))));
          f.c.br(1);
        });
        $.if($.ne($.l(I), $.i(0)), () => $.put(R, this.cat($, $.l(R), this.lit($, ":"))));
        // an encapsulated IPv4 address
        $.if($.both($.eq($.l(I), $.i(6)), $.both($.eq($.l(BB), $.i(0)), $.either($.eq($.l(BL), $.i(6)), $.either($.both($.eq($.l(BL), $.i(7)), $.ne($.aget(this.I32A, $.l(W), $.i(7)), $.i(1))), $.both($.eq($.l(BL), $.i(5)), $.eq($.aget(this.I32A, $.l(W), $.i(5)), $.i(0xffff))))))), () => {
          $.put(R, this.cat($, $.l(R), $.call(this.ntop4Fn(), $.l(BUF), $.add($.l(P), $.i(12)))));
          $.ret($.l(R));
        });
        $.put(R, this.cat($, $.l(R), $.call(this.hexFn(false), $.aget(this.I32A, $.l(W), $.l(I)))));
        f.c.end();
      });
      // a trailing run
      $.if($.both($.ne($.l(BB), $.i(-1)), $.eq($.add($.l(BB), $.l(BL)), $.i(8))), () => $.put(R, this.cat($, $.l(R), this.lit($, ":"))));
      $.do($.l(R));
    });
  },

  /** inet_pton6 over a string net.isIP already accepted as IPv6 (no zone
   * id): the 16 bytes, or null. */
  pton6Fn(): number {
    return this.fn("pton6", [this.sRef], [this.bRef], (f, $) => {
      const S = 0;
      const R = f.local(this.bRef);
      const N = f.local(I32);
      const I = f.local(I32);
      const T = f.local(I32); // bytes written
      const COLONP = f.local(I32); // where '::' was, -1
      const CH = f.local(I32);
      const VAL = f.local(I32);
      const DIG = f.local(I32);
      const SEEN = f.local(I32);
      const START = f.local(I32);
      const DOTS = f.local(I32);
      const OCT = f.local(I32);
      const K = f.local(I32);
      const MOVE = f.local(I32);
      const at = (i: X): X => $.agetU(this.S, $.l(S), i);
      $.put(R, $.anew(this.B, $.i(16)));
      $.put(N, $.alen($.l(S)));
      $.put(COLONP, $.i(-1));
      $.if($.both($.gt($.l(N), $.i(1)), $.both($.eq(at($.i(0)), $.i(58)), $.eq(at($.i(1)), $.i(58)))), () => $.put(I, $.i(1)));
      $.put(START, $.l(I));
      $.while($.lt($.l(I), $.l(N)), () => {
        $.put(CH, at($.l(I)));
        $.put(I, $.add($.l(I), $.i(1)));
        $.put(DIG, $.i(-1));
        $.if($.both($.ge($.l(CH), $.i(48)), $.le($.l(CH), $.i(57))), () => $.put(DIG, $.sub($.l(CH), $.i(48))));
        $.if($.both($.ge($.l(CH), $.i(97)), $.le($.l(CH), $.i(102))), () => $.put(DIG, $.sub($.l(CH), $.i(87))));
        $.if($.both($.ge($.l(CH), $.i(65)), $.le($.l(CH), $.i(70))), () => $.put(DIG, $.sub($.l(CH), $.i(55))));
        $.if($.ge($.l(DIG), $.i(0)), () => {
          $.put(VAL, $.or($.shl($.l(VAL), $.i(4)), $.l(DIG)));
          $.if($.gt($.l(VAL), $.i(0xffff)), () => $.ret($.nul(this.B)));
          $.put(SEEN, $.i(1));
        }, () => {
          $.if($.eq($.l(CH), $.i(58)), () => {
            $.put(START, $.l(I));
            $.if($.not($.l(SEEN)), () => {
              $.if($.ne($.l(COLONP), $.i(-1)), () => $.ret($.nul(this.B)));
              $.put(COLONP, $.l(T));
            }, () => {
              $.if($.gt($.add($.l(T), $.i(2)), $.i(16)), () => $.ret($.nul(this.B)));
              $.aset(this.B, $.l(R), $.l(T), $.shrU($.l(VAL), $.i(8)));
              $.aset(this.B, $.l(R), $.add($.l(T), $.i(1)), $.and($.l(VAL), $.i(255)));
              $.put(T, $.add($.l(T), $.i(2)));
              $.put(SEEN, $.i(0));
              $.put(VAL, $.i(0));
            });
          }, () => {
            // a dotted IPv4 tail from START
            $.if($.both($.eq($.l(CH), $.i(46)), $.le($.add($.l(T), $.i(4)), $.i(16))), () => {
              $.put(K, $.l(START));
              $.put(DOTS, $.i(0));
              $.put(OCT, $.i(0));
              $.while($.lt($.l(K), $.l(N)), () => {
                $.put(CH, at($.l(K)));
                $.if($.eq($.l(CH), $.i(46)), () => {
                  $.aset(this.B, $.l(R), $.add($.l(T), $.l(DOTS)), $.l(OCT));
                  $.put(DOTS, $.add($.l(DOTS), $.i(1)));
                  $.put(OCT, $.i(0));
                }, () => $.put(OCT, $.add($.mul($.l(OCT), $.i(10)), $.sub($.l(CH), $.i(48)))));
                $.put(K, $.add($.l(K), $.i(1)));
              });
              $.aset(this.B, $.l(R), $.add($.l(T), $.i(3)), $.l(OCT));
              $.put(T, $.add($.l(T), $.i(4)));
              $.put(SEEN, $.i(0));
              $.put(I, $.l(N));
            }, () => $.ret($.nul(this.B)));
          });
        });
      });
      $.if($.l(SEEN), () => {
        $.if($.gt($.add($.l(T), $.i(2)), $.i(16)), () => $.ret($.nul(this.B)));
        $.aset(this.B, $.l(R), $.l(T), $.shrU($.l(VAL), $.i(8)));
        $.aset(this.B, $.l(R), $.add($.l(T), $.i(1)), $.and($.l(VAL), $.i(255)));
        $.put(T, $.add($.l(T), $.i(2)));
      });
      $.if($.ne($.l(COLONP), $.i(-1)), () => {
        // shift the bytes after '::' to the end
        $.put(MOVE, $.sub($.l(T), $.l(COLONP)));
        $.if($.eq($.l(T), $.i(16)), () => $.ret($.nul(this.B)));
        $.for(K, $.i(1), $.add($.l(MOVE), $.i(1)), () => {
          $.aset(this.B, $.l(R), $.sub($.i(16), $.l(K)), $.agetU(this.B, $.l(R), $.sub($.add($.l(COLONP), $.l(MOVE)), $.l(K))));
          $.aset(this.B, $.l(R), $.sub($.add($.l(COLONP), $.l(MOVE)), $.l(K)), $.i(0));
        });
        $.put(T, $.i(16));
      });
      $.if($.ne($.l(T), $.i(16)), () => $.ret($.nul(this.B)));
      $.do($.l(R));
    });
  },
} satisfies ThisType<X509Builder> & PartMethods;

declare module "../tls-x509.js" {
  interface X509Builder {
    ntop4Fn: (typeof x509InetPart)["ntop4Fn"];
    groupsFn: (typeof x509InetPart)["groupsFn"];
    ntop6Fn: (typeof x509InetPart)["ntop6Fn"];
    pton6Fn: (typeof x509InetPart)["pton6Fn"];
  }
}
