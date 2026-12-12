/* UrlEngine part: hosts (ada::parse_host): the IPv4 fast path and
 * check, ada's parse_ipv4 (std::from_chars) and parse_ipv6, their
 * serializers (itoa, lowercase hex, the IPv6 longest-zero-run form),
 * the xn-- check and parse_host itself.
 *
 * Installed on UrlEngine.prototype by installPart (url-whatwg.ts). */
import { A, type X } from "../asm.js";
import { I32, I64 } from "../module.js";
import type { Code } from "../code.js";
import { SET_C0 } from "./layout.js";
import type { UrlEngine } from "../url-whatwg.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const urlwHostPart = {
  /** checkers::try_parse_ipv4_fast succeeded (pure dotted decimal). */
  ipv4FastFn(): number {
    return this.fn("ipv4Fast", [this.bRef, I32, I32], [I32], (f, $) => {
      const [ARR, FROM, TO] = [0, 1, 2];
      const P = f.local(I32);
      const K = f.local(I32);
      const V = f.local(I32);
      const at = (): X => this.u8($, $.l(ARR), $.l(P));
      $.put(P, $.l(FROM));
      $.for(K, $.i(0), $.i(4), () => {
        $.if($.eq($.l(P), $.l(TO)), () => $.ret($.i(0)));
        $.if($.not(this.isDigit($, at())), () => $.ret($.i(0)));
        $.put(V, $.sub(at(), $.i(48)));
        $.put(P, $.add($.l(P), $.i(1)));
        $.if($.andThen($.lt($.l(P), $.l(TO)), this.isDigit($, at())), () => {
          $.if($.not($.l(V)), () => $.ret($.i(0)));
          $.put(V, $.add($.mul($.l(V), $.i(10)), $.sub(at(), $.i(48))));
          $.put(P, $.add($.l(P), $.i(1)));
          $.if($.andThen($.lt($.l(P), $.l(TO)), this.isDigit($, at())), () => {
            $.put(V, $.add($.mul($.l(V), $.i(10)), $.sub(at(), $.i(48))));
            $.put(P, $.add($.l(P), $.i(1)));
            $.if($.gt($.l(V), $.i(255)), () => $.ret($.i(0)));
          });
        });
        $.if($.lt($.l(K), $.i(3)), () => {
          $.if($.orElse($.eq($.l(P), $.l(TO)), $.ne(at(), $.i(46))), () => $.ret($.i(0)));
          $.put(P, $.add($.l(P), $.i(1)));
        });
      });
      $.if($.ne($.l(P), $.l(TO)), () => {
        $.if($.both($.eq($.l(P), $.sub($.l(TO), $.i(1))), $.eq(at(), $.i(46))), () => $.ret($.i(1)));
        $.ret($.i(0));
      });
      $.do($.i(1));
    });
  },

  /** checkers::is_ipv4 ("ends in a number") over lowercase arr[from, to). */
  isIpv4Fn(): number {
    return this.fn("isIpv4", [this.bRef, I32, I32], [I32], (f, $) => {
      const [ARR, FROM, TO0] = [0, 1, 2];
      const TO = f.local(I32);
      const L = f.local(I32);
      const D = f.local(I32);
      const I = f.local(I32);
      const at = (i: X): X => this.u8($, $.l(ARR), i);
      $.put(TO, $.l(TO0));
      $.if($.eq($.l(TO), $.l(FROM)), () => $.ret($.i(0)));
      $.if($.eq(at($.sub($.l(TO), $.i(1))), $.i(46)), () => {
        $.put(TO, $.sub($.l(TO), $.i(1)));
        $.if($.eq($.l(TO), $.l(FROM)), () => $.ret($.i(0)));
      });
      $.put(L, at($.sub($.l(TO), $.i(1))));
      $.if($.not($.either(this.isDigit($, $.l(L)), $.either($.both($.ge($.l(L), $.i(97)), $.le($.l(L), $.i(102))), $.eq($.l(L), $.i(120))))), () => $.ret($.i(0)));
      // the last label
      $.put(D, $.l(FROM));
      $.for(I, $.l(FROM), $.l(TO), () => $.if($.eq(at($.l(I)), $.i(46)), () => $.put(D, $.add($.l(I), $.i(1)))));
      $.put(L, $.i(1));
      $.for(I, $.l(D), $.l(TO), () => $.if($.not(this.isDigit($, at($.l(I)))), () => $.put(L, $.i(0))));
      $.if($.l(L), () => $.ret($.i(1)));
      $.if($.eq($.sub($.l(TO), $.l(D)), $.i(1)), () => $.ret($.i(0)));
      $.if($.not($.both($.eq(at($.l(D)), $.i(48)), $.eq(at($.add($.l(D), $.i(1))), $.i(120)))), () => $.ret($.i(0)));
      $.if($.eq($.sub($.l(TO), $.l(D)), $.i(2)), () => $.ret($.i(1)));
      $.for(I, $.add($.l(D), $.i(2)), $.l(TO), () => {
        $.if($.not($.either(this.isDigit($, at($.l(I))), $.both($.ge(at($.l(I)), $.i(97)), $.le(at($.l(I)), $.i(102))))), () => $.ret($.i(0)));
      });
      $.do($.i(1));
    });
  },

  div($: A, a: X, b: X): X {
    return () => {
      a();
      b();
      $.c.i32DivS();
    };
  },

  rem($: A, a: X, b: X): X {
    return () => {
      a();
      b();
      $.c.i32RemS();
    };
  },

  /** ob += decimal(v), 0 <= v < 2^31 */
  itoaFn(): number {
    return this.fn("itoa", [this.obRef, I32], [], (f, $) => {
      const [O, V] = [0, 1];
      const D = f.local(I32);
      $.put(D, $.i(1));
      $.while($.le($.l(D), this.div($, $.l(V), $.i(10))), () => $.put(D, $.mul($.l(D), $.i(10))));
      $.while($.gt($.l(D), $.i(0)), () => {
        this.push($, $.l(O), $.add($.i(48), this.div($, $.l(V), $.l(D))));
        $.put(V, this.rem($, $.l(V), $.l(D)));
        $.put(D, this.div($, $.l(D), $.i(10)));
      });
    });
  },

  /** ob += lowercase hex(v), no leading zeros (std::to_chars base 16) */
  hexLowerFn(): number {
    return this.fn("hexLower", [this.obRef, I32], [], (f, $) => {
      const [O, V] = [0, 1];
      const S = f.local(I32);
      const N = f.local(I32);
      $.put(S, $.i(12));
      $.while($.both($.gt($.l(S), $.i(0)), $.not($.and($.shrU($.l(V), $.l(S)), $.i(15)))), () => $.put(S, $.sub($.l(S), $.i(4))));
      $.while($.ge($.l(S), $.i(0)), () => {
        $.put(N, $.and($.shrU($.l(V), $.l(S)), $.i(15)));
        this.push($, $.l(O), $.sel(I32, $.lt($.l(N), $.i(10)), $.add($.l(N), $.i(48)), $.add($.l(N), $.i(87))));
        $.put(S, $.sub($.l(S), $.i(4)));
      });
    });
  },

  /** std::from_chars<uint32_t>(arr + from, arr + to, base): (end << 32) |
   * value, -1 for no digits, -2 for out of range (every digit is
   * consumed either way, as from_chars does). */
  fromCharsFn(): number {
    return this.fn("fromChars", [this.bRef, I32, I32, I32], [I64], (f, $) => {
      const [ARR, FROM, TO, BASE] = [0, 1, 2, 3];
      const P = f.local(I32);
      const V = f.local(I64);
      const OVF = f.local(I32);
      const DV = f.local(I32);
      const c = f.c;
      const digit = (b: X): X =>
        $.sel(I32, this.isDigit($, b), $.sub(b, $.i(48)), $.sel(I32, this.isAlpha($, b), $.sub($.or(b, $.i(0x20)), $.i(87)), $.i(99)));
      $.put(P, $.l(FROM));
      $.while($.andThen($.lt($.l(P), $.l(TO)), $.lt($.tee(DV, digit(this.u8($, $.l(ARR), $.l(P)))), $.l(BASE))), () => {
        c.localGet(V);
        c.localGet(BASE);
        c.i64ExtendI32U();
        c.i64Mul();
        c.localGet(DV);
        c.i64ExtendI32U();
        c.i64Add();
        c.localSet(V);
        $.if($.raw((cc) => {
          cc.localGet(V);
          cc.i64Const(0xffffffffn);
          cc.i64GtU();
        }), () => {
          $.put(OVF, $.i(1));
          $.put(V, $.j(0n));
        });
        $.put(P, $.add($.l(P), $.i(1)));
      });
      $.if($.eq($.l(P), $.l(FROM)), () => $.ret($.j(-1n)));
      $.if($.l(OVF), () => $.ret($.j(-2n)));
      $.do($.raw((cc) => {
        cc.localGet(P);
        cc.i64ExtendI32U();
        cc.i64Const(32n);
        cc.i64Shl();
        cc.localGet(V);
        cc.i64Or();
      }));
    });
  },

  /** url::parse_ipv4 over lowercase arr[from, to): the host, or null. */
  parseIpv4Fn(): number {
    return this.fn("parseIpv4", [this.bRef, I32, I32], [this.sRef], (f, $) => {
      const [ARR, FROM, TO0] = [0, 1, 2];
      const TO = f.local(I32);
      const P = f.local(I32);
      const CNT = f.local(I32);
      const PURE = f.local(I32);
      const IP = f.local(I64);
      const SEG = f.local(I64);
      const R = f.local(I64);
      const BASE = f.local(I32);
      const ST = f.local(I32);
      const FIN = f.local(I32);
      const HEX = f.local(I32);
      const SH = f.local(I32);
      const O = f.local(this.obRef);
      const K = f.local(I32);
      const at = (i: X): X => this.u8($, $.l(ARR), i);
      const i64 = (body: (c: Code) => void): X => $.raw(body);
      $.put(TO, $.l(TO0));
      $.if($.eq(at($.sub($.l(TO), $.i(1))), $.i(46)), () => $.put(TO, $.sub($.l(TO), $.i(1))));
      $.put(P, $.l(FROM));
      $.while($.both($.not($.l(FIN)), $.both($.lt($.l(CNT), $.i(4)), $.lt($.l(P), $.l(TO)))), () => {
        $.put(HEX, $.andThen($.ge($.sub($.l(TO), $.l(P)), $.i(2)), $.both($.eq(at($.l(P)), $.i(48)), $.eq($.or(at($.add($.l(P), $.i(1))), $.i(0x20)), $.i(120)))));
        $.if($.andThen($.l(HEX), $.orElse($.eq($.sub($.l(TO), $.l(P)), $.i(2)), $.eq(at($.add($.l(P), $.i(2))), $.i(46)))), () => {
          $.put(SEG, $.j(0n));
          $.put(P, $.add($.l(P), $.i(2)));
        }, () => {
          $.if($.l(HEX), () => {
            $.put(BASE, $.i(16));
            $.put(ST, $.add($.l(P), $.i(2)));
          }, () => {
            $.if($.andThen($.ge($.sub($.l(TO), $.l(P)), $.i(2)), $.both($.eq(at($.l(P)), $.i(48)), this.isDigit($, at($.add($.l(P), $.i(1)))))), () => {
              $.put(BASE, $.i(8));
              $.put(ST, $.add($.l(P), $.i(1)));
            }, () => {
              $.put(PURE, $.add($.l(PURE), $.i(1)));
              $.put(BASE, $.i(10));
              $.put(ST, $.l(P));
            });
          });
          $.put(R, $.call(this.fromCharsFn(), $.l(ARR), $.l(ST), $.l(TO), $.l(BASE)));
          $.if(i64((c) => {
            c.localGet(R);
            c.i64Const(0n);
            c.i64LtS();
          }), () => $.ret($.nul(this.S)));
          $.put(SEG, i64((c) => {
            c.localGet(R);
            c.i64Const(0xffffffffn);
            c.i64And();
          }));
          $.put(P, i64((c) => {
            c.localGet(R);
            c.i64Const(32n);
            c.i64ShrU();
            c.i32WrapI64();
          }));
        });
        $.if($.eq($.l(P), $.l(TO)), () => {
          $.put(SH, $.sub($.i(32), $.mul($.l(CNT), $.i(8))));
          // segment >= 2^(32 - 8 * count)
          $.if(i64((c) => {
            c.localGet(SEG);
            c.i64Const(1n);
            c.localGet(SH);
            c.i64ExtendI32U();
            c.i64Shl();
            c.i64GeU();
          }), () => $.ret($.nul(this.S)));
          $.put(IP, i64((c) => {
            c.localGet(IP);
            c.localGet(SH);
            c.i64ExtendI32U();
            c.i64Shl();
            c.localGet(SEG);
            c.i64Or();
          }));
          $.put(FIN, $.i(1));
        }, () => {
          $.if($.either(i64((c) => {
            c.localGet(SEG);
            c.i64Const(255n);
            c.i64GtU();
          }), $.ne(at($.l(P)), $.i(46))), () => $.ret($.nul(this.S)));
          $.put(IP, i64((c) => {
            c.localGet(IP);
            c.i64Const(8n);
            c.i64Shl();
            c.localGet(SEG);
            c.i64Or();
          }));
          $.put(P, $.add($.l(P), $.i(1)));
          $.put(CNT, $.add($.l(CNT), $.i(1)));
        });
      });
      $.if($.both($.not($.l(FIN)), $.either($.ne($.l(CNT), $.i(4)), $.ne($.l(P), $.l(TO)))), () => $.ret($.nul(this.S)));
      $.if($.eq($.l(PURE), $.i(4)), () => $.ret($.call(this.rangeStrFn(), $.l(ARR), $.l(FROM), $.l(TO))));
      $.put(O, this.obNew($));
      for (const shift of [24, 16, 8, 0]) {
        $.put(K, i64((c) => {
          c.localGet(IP);
          c.i64Const(BigInt(shift));
          c.i64ShrU();
          c.i32WrapI64();
          c.i32Const(255);
          c.i32And();
        }));
        $.run(this.itoaFn(), $.l(O), $.l(K));
        if (shift !== 0) this.push($, $.l(O), $.i(46));
      }
      $.do(this.obStr($, $.l(O)));
    });
  },

  /** url::parse_ipv6 over arr[from, to) (the brackets stripped): the
   * serialized "[...]" host, or null. */
  parseIpv6Fn(): number {
    return this.fn("parseIpv6", [this.bRef, I32, I32], [this.sRef], (f, $) => {
      const [IN, F, T] = [0, 1, 2];
      const AD = f.local(this.ref(this.I32A));
      const PI = f.local(I32);
      const COMP = f.local(I32);
      const P = f.local(I32);
      const V = f.local(I32);
      const LEN = f.local(I32);
      const NS = f.local(I32);
      const PIECE = f.local(I32);
      const N = f.local(I32);
      const BRK = f.local(I32);
      const SW = f.local(I32);
      const TMP = f.local(I32);
      const at = (i: X): X => this.u8($, $.l(IN), i);
      const ad = (i: X): X => $.aget(this.I32A, $.l(AD), i);
      const nul = (): void => $.ret($.nul(this.S));
      $.if($.eq($.l(F), $.l(T)), nul);
      $.put(AD, $.anew(this.I32A, $.i(8)));
      $.put(COMP, $.i(-1));
      $.put(P, $.l(F));
      $.if($.eq(at($.l(F)), $.i(58)), () => {
        $.if($.orElse($.eq($.sub($.l(T), $.l(F)), $.i(1)), $.ne(at($.add($.l(F), $.i(1))), $.i(58))), nul);
        $.put(P, $.add($.l(F), $.i(2)));
        $.put(PI, $.i(1));
        $.put(COMP, $.i(1));
      });
      $.while($.both($.ne($.l(P), $.l(T)), $.not($.l(BRK))), () => {
        $.if($.eq($.l(PI), $.i(8)), nul);
        $.if($.eq(at($.l(P)), $.i(58)), () => {
          $.if($.ge($.l(COMP), $.i(0)), nul);
          $.put(P, $.add($.l(P), $.i(1)));
          $.put(PI, $.add($.l(PI), $.i(1)));
          $.put(COMP, $.l(PI));
        }, () => {
          $.put(V, $.i(0));
          $.put(LEN, $.i(0));
          $.while($.andThen($.both($.lt($.l(LEN), $.i(4)), $.ne($.l(P), $.l(T))), this.isHexDigit($, at($.l(P)))), () => {
            $.put(V, $.add($.mul($.l(V), $.i(16)), this.hexVal($, at($.l(P)))));
            $.put(P, $.add($.l(P), $.i(1)));
            $.put(LEN, $.add($.l(LEN), $.i(1)));
          });
          $.if($.andThen($.ne($.l(P), $.l(T)), $.eq(at($.l(P)), $.i(46))), () => {
            $.if($.not($.l(LEN)), nul);
            $.put(P, $.sub($.l(P), $.l(LEN)));
            $.if($.gt($.l(PI), $.i(6)), nul);
            $.put(NS, $.i(0));
            $.while($.ne($.l(P), $.l(T)), () => {
              $.put(PIECE, $.i(-1));
              $.if($.gt($.l(NS), $.i(0)), () => {
                $.if($.both($.eq(at($.l(P)), $.i(46)), $.lt($.l(NS), $.i(4))), () => $.put(P, $.add($.l(P), $.i(1))), nul);
              });
              $.if($.orElse($.eq($.l(P), $.l(T)), $.not(this.isDigit($, at($.l(P))))), nul);
              $.while($.andThen($.ne($.l(P), $.l(T)), this.isDigit($, at($.l(P)))), () => {
                $.put(N, $.sub(at($.l(P)), $.i(48)));
                $.if($.eq($.l(PIECE), $.i(-1)), () => $.put(PIECE, $.l(N)), () => {
                  $.if($.eq($.l(PIECE), $.i(0)), nul);
                  $.put(PIECE, $.add($.mul($.l(PIECE), $.i(10)), $.l(N)));
                });
                $.if($.gt($.l(PIECE), $.i(255)), nul);
                $.put(P, $.add($.l(P), $.i(1)));
              });
              $.aset(this.I32A, $.l(AD), $.l(PI), $.and($.add($.mul(ad($.l(PI)), $.i(256)), $.l(PIECE)), $.i(0xffff)));
              $.put(NS, $.add($.l(NS), $.i(1)));
              $.if($.either($.eq($.l(NS), $.i(2)), $.eq($.l(NS), $.i(4))), () => $.put(PI, $.add($.l(PI), $.i(1))));
            });
            $.if($.ne($.l(NS), $.i(4)), nul);
            $.put(BRK, $.i(1));
          }, () => {
            $.if($.andThen($.ne($.l(P), $.l(T)), $.eq(at($.l(P)), $.i(58))), () => {
              $.put(P, $.add($.l(P), $.i(1)));
              $.if($.eq($.l(P), $.l(T)), nul);
            }, () => {
              $.if($.ne($.l(P), $.l(T)), nul);
            });
            $.aset(this.I32A, $.l(AD), $.l(PI), $.l(V));
            $.put(PI, $.add($.l(PI), $.i(1)));
          });
        });
      });
      $.if($.ge($.l(COMP), $.i(0)), () => {
        $.put(SW, $.sub($.l(PI), $.l(COMP)));
        $.put(PI, $.i(7));
        $.while($.both($.ne($.l(PI), $.i(0)), $.gt($.l(SW), $.i(0))), () => {
          $.put(TMP, ad($.l(PI)));
          $.aset(this.I32A, $.l(AD), $.l(PI), ad($.sub($.add($.l(COMP), $.l(SW)), $.i(1))));
          $.aset(this.I32A, $.l(AD), $.sub($.add($.l(COMP), $.l(SW)), $.i(1)), $.l(TMP));
          $.put(PI, $.sub($.l(PI), $.i(1)));
          $.put(SW, $.sub($.l(SW), $.i(1)));
        });
      }, () => {
        $.if($.ne($.l(PI), $.i(8)), nul);
      });
      $.do($.call(this.ipv6SerFn(), $.l(AD)));
    });
  },

  /** serializers::ipv6 */
  ipv6SerFn(): number {
    return this.fn("ipv6Ser", [this.ref(this.I32A)], [this.sRef], (f, $) => {
      const AD = 0;
      const CL = f.local(I32);
      const CP = f.local(I32);
      const I = f.local(I32);
      const NX = f.local(I32);
      const O = f.local(this.obRef);
      const PI = f.local(I32);
      const DONE = f.local(I32);
      const ad = (i: X): X => $.aget(this.I32A, $.l(AD), i);
      // find_longest_sequence_of_ipv6_pieces
      $.put(I, $.i(0));
      $.while($.lt($.l(I), $.i(8)), () => {
        $.if($.not(ad($.l(I))), () => {
          $.put(NX, $.add($.l(I), $.i(1)));
          $.while($.andThen($.ne($.l(NX), $.i(8)), $.not(ad($.l(NX)))), () => $.put(NX, $.add($.l(NX), $.i(1))));
          $.if($.lt($.l(CL), $.sub($.l(NX), $.l(I))), () => {
            $.put(CL, $.sub($.l(NX), $.l(I)));
            $.put(CP, $.l(I));
            $.if($.eq($.l(NX), $.i(8)), () => $.put(NX, $.i(16)));
            $.put(I, $.l(NX));
          });
        });
        $.put(I, $.add($.l(I), $.i(1)));
      });
      $.if($.le($.l(CL), $.i(1)), () => {
        $.put(CL, $.i(8));
        $.put(CP, $.i(8));
      });
      $.put(O, this.obNew($));
      this.push($, $.l(O), $.i(91));
      $.while($.not($.l(DONE)), () => {
        $.if($.eq($.l(PI), $.l(CP)), () => {
          this.push($, $.l(O), $.i(58));
          $.if($.not($.l(PI)), () => this.push($, $.l(O), $.i(58)));
          $.put(PI, $.add($.l(PI), $.l(CL)));
          $.if($.eq($.l(PI), $.i(8)), () => $.put(DONE, $.i(1)));
        });
        $.if($.not($.l(DONE)), () => {
          $.run(this.hexLowerFn(), $.l(O), ad($.l(PI)));
          $.put(PI, $.add($.l(PI), $.i(1)));
          $.if($.eq($.l(PI), $.i(8)), () => $.put(DONE, $.i(1)), () => this.push($, $.l(O), $.i(58)));
        });
      });
      this.push($, $.l(O), $.i(93));
      $.do(this.obStr($, $.l(O)));
    });
  },

  /** Does arr[from, to) contain "xn-"? */
  hasXnFn(): number {
    return this.fn("hasXn", [this.bRef, I32, I32], [I32], (f, $) => {
      const [ARR, FROM, TO] = [0, 1, 2];
      const I = f.local(I32);
      const at = (i: X): X => this.u8($, $.l(ARR), i);
      $.for(I, $.l(FROM), $.sub($.l(TO), $.i(2)), () => {
        $.if($.both($.eq(at($.l(I)), $.i(120)), $.both($.eq(at($.add($.l(I), $.i(1))), $.i(110)), $.eq(at($.add($.l(I), $.i(2))), $.i(45)))), () => $.ret($.i(1)));
      });
      $.do($.i(0));
    });
  },

  anyByteFn(name: string, pred: ($: A, b: X) => X): number {
    return this.fn(name, [this.bRef, I32, I32], [I32], (f, $) => {
      const [ARR, FROM, TO] = [0, 1, 2];
      const I = f.local(I32);
      $.for(I, $.l(FROM), $.l(TO), () => $.if(pred($, this.u8($, $.l(ARR), $.l(I))), () => $.ret($.i(1))));
      $.do($.i(0));
    });
  },

  /** url::parse_host over arr[from, to): the host, or null (failure). */
  parseHostFn(): number {
    return this.fn("parseHost", [this.bRef, I32, I32, I32], [this.sRef], (f, $) => {
      const [IN, F, T, SPECIAL] = [0, 1, 2, 3];
      const BUF = f.local(this.bRef);
      const N = f.local(I32);
      const O = f.local(this.obRef);
      const AS = f.local(this.bRef);
      const at = (i: X): X => this.u8($, $.l(IN), i);
      const forbiddenDomainAny = this.anyByteFn("anyForbiddenDomain", ($$, b) => this.forbiddenDomain($$, b));
      const forbiddenHostAny = this.anyByteFn("anyForbiddenHost", ($$, b) => this.forbiddenHost($$, b));
      $.if($.eq($.l(F), $.l(T)), () => $.ret($.nul(this.S)));
      $.if($.eq(at($.l(F)), $.i(91)), () => {
        $.if($.ne(at($.sub($.l(T), $.i(1))), $.i(93)), () => $.ret($.nul(this.S)));
        $.if($.eq($.sub($.l(T), $.l(F)), $.i(1)), () => $.ret($.nul(this.S)));
        $.ret($.call(this.parseIpv6Fn(), $.l(IN), $.add($.l(F), $.i(1)), $.sub($.l(T), $.i(1))));
      });
      $.if($.not($.l(SPECIAL)), () => {
        // parse_opaque_host
        $.if($.call(forbiddenHostAny, $.l(IN), $.l(F), $.l(T)), () => $.ret($.nul(this.S)));
        $.put(O, this.obNew($));
        this.pctEnc($, $.l(O), $.l(IN), $.l(F), $.l(T), SET_C0);
        $.ret(this.obStr($, $.l(O)));
      });
      $.if($.call(this.ipv4FastFn(), $.l(IN), $.l(F), $.l(T)), () => {
        $.ret($.call(this.rangeStrFn(), $.l(IN), $.l(F), $.sel(I32, $.eq(at($.sub($.l(T), $.i(1))), $.i(46)), $.sub($.l(T), $.i(1)), $.l(T))));
      });
      $.put(BUF, $.call(this.lowerCopyFn(), $.l(IN), $.l(F), $.l(T)));
      $.put(N, $.alen($.l(BUF)));
      $.if($.both($.not($.call(forbiddenDomainAny, $.l(BUF), $.i(0), $.l(N))), $.not($.call(this.hasXnFn(), $.l(BUF), $.i(0), $.l(N)))), () => {
        $.if($.call(this.isIpv4Fn(), $.l(BUF), $.i(0), $.l(N)), () => $.ret($.call(this.parseIpv4Fn(), $.l(BUF), $.i(0), $.l(N))));
        $.ret($.call(this.rangeStrFn(), $.l(BUF), $.i(0), $.l(N)));
      });
      // unicode::to_ascii: percent-decode, then domain to ASCII
      $.put(BUF, $.call(this.pctDecodeFn(), $.l(IN), $.l(F), $.l(T)));
      $.put(AS, $.call(this.deps.idnaToAscii(), $.l(BUF), $.i(0), $.alen($.l(BUF))));
      $.if($.isNull($.l(AS)), () => $.ret($.nul(this.S)));
      $.put(N, $.alen($.l(AS)));
      $.if($.orElse($.not($.l(N)), $.call(forbiddenDomainAny, $.l(AS), $.i(0), $.l(N))), () => $.ret($.nul(this.S)));
      $.if($.call(this.isIpv4Fn(), $.l(AS), $.i(0), $.l(N)), () => $.ret($.call(this.parseIpv4Fn(), $.l(AS), $.i(0), $.l(N))));
      $.do($.call(this.rangeStrFn(), $.l(AS), $.i(0), $.l(N)));
    });
  },
} satisfies ThisType<UrlEngine> & PartMethods;

declare module "../url-whatwg.js" {
  interface UrlEngine {
    ipv4FastFn: (typeof urlwHostPart)["ipv4FastFn"];
    isIpv4Fn: (typeof urlwHostPart)["isIpv4Fn"];
    div: (typeof urlwHostPart)["div"];
    rem: (typeof urlwHostPart)["rem"];
    itoaFn: (typeof urlwHostPart)["itoaFn"];
    hexLowerFn: (typeof urlwHostPart)["hexLowerFn"];
    fromCharsFn: (typeof urlwHostPart)["fromCharsFn"];
    parseIpv4Fn: (typeof urlwHostPart)["parseIpv4Fn"];
    parseIpv6Fn: (typeof urlwHostPart)["parseIpv6Fn"];
    ipv6SerFn: (typeof urlwHostPart)["ipv6SerFn"];
    hasXnFn: (typeof urlwHostPart)["hasXnFn"];
    anyByteFn: (typeof urlwHostPart)["anyByteFn"];
    parseHostFn: (typeof urlwHostPart)["parseHostFn"];
  }
}
