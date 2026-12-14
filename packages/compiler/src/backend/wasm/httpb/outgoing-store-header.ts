/* HttpBuilder part: OutgoingMessage's head: the Date line (utcDate and
 * its UTC string), the Connection / Transfer-Encoding word match, and
 * _storeHeader.
 *
 * Installed on HttpBuilder.prototype by installPart (http.ts). */
import type { X } from "../asm.js";
import { F64, I32 } from "../module.js";
import {
  O_LAST,
  O_CHUNKED,
  O_KEEPALIVE,
  O_MAXREQREACHED,
  O_DEFKEEPALIVE,
  O_CHUNKDEFAULT,
  O_SENDDATE,
  O_RMCONN,
  O_RMCLEN,
  O_RMTE,
  O_CONTLEN,
  O_HASCONTLEN,
  O_HASBODY,
  O_HEADERSENT,
  O_HEADER,
  O_KATIMEOUT,
  O_MAXREQPERSOCK,
  R_STATUS,
  C_AGENT,
  E_NAME,
  E_VAL,
  V_KIND,
  V_STR,
  V_NUM,
  V_ARR,
  V_ARR_N,
} from "./layout.js";
import { ENC_NONE, ENC_LATIN1 } from "./encodings.js";
import type { HttpBuilder } from "../http.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const httpbOutgoingStoreHeaderPart = {
  /** utcDate(): the cached toUTCString, cleared by an unref'd timer at the
   * next second. */
  utcDateFn(): number {
    return this.fn("utcDate", [], [this.strRef], (f, $) => {
      const g = this.g();
      const NOW = f.local(F64);
      $.if($.isNull($.g(g.utc)), () => {
        $.put(NOW, $.raw((c) => {
          c.call(this.deps.wallClock());
          c.f64Floor();
        }));
        $.gput(g.utc, $.call(this.utcStringFn(), $.l(NOW)));
        // setUnrefTimeout(resetCache, 1000 - d.getMilliseconds())
        $.drop($.call(
          this.deps.unrefTimer(),
          $.call(
            this.deps.setTimeoutHandle(),
            $.cast(this.deps.voidClos().clos, this.clos($, this.tick("resetCache", ($2) => $2.gput(g.utc, $2.nul(this.strT))), "void", {})),
            $.dsub($.d(1000), $.raw((c) => {
              // getMilliseconds(): the ms field of the (integral) time value.
              c.localGet(NOW);
              c.localGet(NOW);
              c.f64Const(1000);
              c.f64Div();
              c.f64Floor();
              c.f64Const(1000);
              c.f64Mul();
              c.f64Sub();
            })),
          ),
        ));
      });
      $.do($.g(g.utc));
    });
  },

  /** `(f64 ms) -> string` — Date.prototype.toUTCString for a time value
   * of this era ("Wed, 21 Oct 2026 12:34:56 GMT"). */
  utcStringFn(): number {
    return this.fn("utcString", [F64], [this.strRef], (f, $) => {
      const T = 0;
      const DAYS = f.local(I32);
      const MS = f.local(I32);
      const Z = f.local(I32);
      const ERA = f.local(I32);
      const DOE = f.local(I32);
      const YOE = f.local(I32);
      const Y = f.local(I32);
      const DOY = f.local(I32);
      const MP = f.local(I32);
      const D = f.local(I32);
      const M = f.local(I32);
      const WD = f.local(I32);
      const two = (v: X): X => $.raw(() => {
        // a two-digit, zero-padded number
        this.cat($, $.sel(this.strRef, $.lt(v, $.i(10)), this.lit($, "0"), this.lit($, "")), this.num2str($, $.i2d(v)))();
      });
      $.put(DAYS, $.raw((c) => {
        c.localGet(T);
        c.f64Const(86400000);
        c.f64Div();
        c.f64Floor();
        c.i32TruncF64S();
      }));
      $.put(MS, $.raw((c) => {
        c.localGet(T);
        c.localGet(DAYS);
        c.f64ConvertI32S();
        c.f64Const(86400000);
        c.f64Mul();
        c.f64Sub();
        c.i32TruncF64S();
      }));
      // civil_from_days (Howard Hinnant), days >= 0 here.
      $.put(Z, $.add($.l(DAYS), $.i(719468)));
      $.put(ERA, $.raw((c) => {
        c.localGet(Z);
        c.i32Const(146097);
        c.i32DivS();
      }));
      $.put(DOE, $.sub($.l(Z), $.mul($.l(ERA), $.i(146097))));
      $.put(YOE, $.raw((c) => {
        // (doe - doe/1460 + doe/36524 - doe/146096) / 365
        c.localGet(DOE);
        c.localGet(DOE);
        c.i32Const(1460);
        c.i32DivS();
        c.i32Sub();
        c.localGet(DOE);
        c.i32Const(36524);
        c.i32DivS();
        c.i32Add();
        c.localGet(DOE);
        c.i32Const(146096);
        c.i32DivS();
        c.i32Sub();
        c.i32Const(365);
        c.i32DivS();
      }));
      $.put(Y, $.add($.l(YOE), $.mul($.l(ERA), $.i(400))));
      $.put(DOY, $.raw((c) => {
        // doe - (365*yoe + yoe/4 - yoe/100)
        c.localGet(DOE);
        c.localGet(YOE);
        c.i32Const(365);
        c.i32Mul();
        c.localGet(YOE);
        c.i32Const(4);
        c.i32DivS();
        c.i32Add();
        c.localGet(YOE);
        c.i32Const(100);
        c.i32DivS();
        c.i32Sub();
        c.i32Sub();
      }));
      $.put(MP, $.raw((c) => {
        c.localGet(DOY);
        c.i32Const(5);
        c.i32Mul();
        c.i32Const(2);
        c.i32Add();
        c.i32Const(153);
        c.i32DivS();
      }));
      $.put(D, $.raw((c) => {
        // doy - (153*mp+2)/5 + 1
        c.localGet(DOY);
        c.localGet(MP);
        c.i32Const(153);
        c.i32Mul();
        c.i32Const(2);
        c.i32Add();
        c.i32Const(5);
        c.i32DivS();
        c.i32Sub();
        c.i32Const(1);
        c.i32Add();
      }));
      $.put(M, $.sel(I32, $.lt($.l(MP), $.i(10)), $.add($.l(MP), $.i(3)), $.sub($.l(MP), $.i(9))));
      $.if($.le($.l(M), $.i(2)), () => $.put(Y, $.add($.l(Y), $.i(1))));
      $.put(WD, $.raw((c) => {
        // (days + 4) mod 7, 1970-01-01 a Thursday
        c.localGet(DAYS);
        c.i32Const(4);
        c.i32Add();
        c.i32Const(7);
        c.i32RemS();
      }));
      const pick = (v: number, names: string[], base: number): X => () => {
        const S = $.local(this.strRef);
        names.forEach((n, i) => $.if($.eq($.l(v), $.i(i + base)), () => $.put(S, this.lit($, n))));
        $.c.localGet(S);
      };
      const hh = $.raw((c) => {
        c.localGet(MS);
        c.i32Const(3600000);
        c.i32DivS();
      });
      const mm = $.raw((c) => {
        c.localGet(MS);
        c.i32Const(60000);
        c.i32DivS();
        c.i32Const(60);
        c.i32RemS();
      });
      const ss = $.raw((c) => {
        c.localGet(MS);
        c.i32Const(1000);
        c.i32DivS();
        c.i32Const(60);
        c.i32RemS();
      });
      $.do(
        this.cat(
          $,
          pick(WD, ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], 0),
          this.lit($, ", "),
          two($.l(D)),
          this.lit($, " "),
          pick(M, ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], 1),
          this.lit($, " "),
          this.num2str($, $.i2d($.l(Y))),
          this.lit($, " "),
          two(hh),
          this.lit($, ":"),
          two(mm),
          this.lit($, ":"),
          two(ss),
          this.lit($, " GMT"),
        ),
      );
    });
  },

  /** `(value, word) -> i32`: /(?:^|\W)word(?:$|\W)/i over String(value). */
  wordMatchFn(): number {
    return this.fn("wordMatch", [this.strRef, this.strRef], [I32], (f, $) => {
      const [S, W] = [0, 1];
      const I = f.local(I32);
      const J = f.local(I32);
      const CH = f.local(I32);
      const OK = f.local(I32);
      const isWord = (ch: X): X => $.or($.or($.both($.ge(ch, $.i(48)), $.le(ch, $.i(57))), $.both($.ge(ch, $.i(65)), $.le(ch, $.i(90)))), $.or($.both($.ge(ch, $.i(97)), $.le(ch, $.i(122))), $.eq(ch, $.i(95))));
      $.for(I, $.i(0), $.add($.sub($.alen($.l(S)), $.alen($.l(W))), $.i(1)), () => {
        $.put(OK, $.i(1));
        // (?:^|\W) before
        $.if($.gt($.l(I), $.i(0)), () => {
          $.if(isWord($.agetU(this.strT, $.l(S), $.sub($.l(I), $.i(1)))), () => $.put(OK, $.i(0)));
        });
        $.for(J, $.i(0), $.alen($.l(W)), () => {
          $.put(CH, $.agetU(this.strT, $.l(S), $.add($.l(I), $.l(J))));
          $.if($.both($.ge($.l(CH), $.i(65)), $.le($.l(CH), $.i(90))), () => $.put(CH, $.or($.l(CH), $.i(32))));
          $.if($.ne($.l(CH), $.agetU(this.strT, $.l(W), $.l(J))), () => $.put(OK, $.i(0)));
        });
        // (?:$|\W) after
        $.if($.lt($.add($.l(I), $.alen($.l(W))), $.alen($.l(S))), () => {
          $.if(isWord($.agetU(this.strT, $.l(S), $.add($.l(I), $.alen($.l(W))))), () => $.put(OK, $.i(0)));
        });
        $.if($.l(OK), () => $.ret($.i(1)));
      });
      $.do($.i(0));
    });
  },

  /** _storeHeader(firstLine, headers): `list` (n entries) is kOutHeaders
   * (validate 0) or the caller's own headers (validate 1); null = none. */
  storeHeaderFn(): number {
    return this.fn("_storeHeader", [this.outRef(), this.strRef, this.ref(this.hentArrT), I32, I32], [], (f, $) => {
      const [O, FIRST, LIST, N, VALIDATE] = [0, 1, 2, 3, 4];
      const OT = this.OT;
      const HT = this.hvT;
      const st = {
        connection: f.local(I32),
        contLen: f.local(I32),
        te: f.local(I32),
        date: f.local(I32),
        expect: f.local(I32),
        trailer: f.local(I32),
      };
      const HDR = f.local(this.strRef);
      const I = f.local(I32);
      const J = f.local(I32);
      const E = f.local(this.ref(this.hentT));
      const KEY = f.local(this.strRef);
      const V = f.local(this.ref(HT));
      const VS = f.local(this.strRef);
      const LK = f.local(this.strRef);
      const SHOULD = f.local(I32);
      const o = $.l(O);
      $.put(HDR, $.l(FIRST));
      /** storeHeader(self, state, key, value, validate) + matchHeader */
      const storeOne = (key: X, value: X): void => {
        $.if($.l(VALIDATE), () => {
          $.if($.not($.call(this.validateHeaderValueFn(), key, value)), () => $.ret());
        });
        $.put(VS, $.call(this.hvToStrFn(), value));
        $.put(HDR, this.cat($, $.l(HDR), key, this.lit($, ": "), $.l(VS), this.lit($, "\r\n")));
        // matchHeader
        $.if($.both($.ge($.alen(key), $.i(4)), $.le($.alen(key), $.i(17))), () => {
          $.put(LK, $.call(this.deps.toLowerCase(), key));
          $.if(this.streq($, $.l(LK), this.lit($, "connection")), () => {
            $.put(st.connection, $.i(1));
            $.set(OT, O_RMCONN, o, $.i(0));
            $.if($.call(this.wordMatchFn(), $.l(VS), this.lit($, "close")), () => $.set(OT, O_LAST, o, $.i(1)), () => $.set(OT, O_KEEPALIVE, o, $.i(1)));
          });
          $.if(this.streq($, $.l(LK), this.lit($, "transfer-encoding")), () => {
            $.put(st.te, $.i(1));
            $.set(OT, O_RMTE, o, $.i(0));
            $.if($.call(this.wordMatchFn(), $.l(VS), this.lit($, "chunked")), () => $.set(OT, O_CHUNKED, o, $.i(1)));
          });
          $.if(this.streq($, $.l(LK), this.lit($, "content-length")), () => {
            $.put(st.contLen, $.i(1));
            $.set(OT, O_CONTLEN, o, $.sel(F64, $.eq($.get(HT, V_KIND, value), $.i(1)), $.get(HT, V_NUM, value), $.call(this.deps.strToNumber(), $.l(VS))));
            $.set(OT, O_HASCONTLEN, o, $.i(1));
            $.set(OT, O_RMCLEN, o, $.i(0));
          });
          $.if(this.streq($, $.l(LK), this.lit($, "date")), () => $.put(st.date, $.i(1)));
          $.if(this.streq($, $.l(LK), this.lit($, "expect")), () => $.put(st.expect, $.i(1)));
          $.if(this.streq($, $.l(LK), this.lit($, "trailer")), () => $.put(st.trailer, $.i(1)));
          $.if(this.streq($, $.l(LK), this.lit($, "keep-alive")), () => $.set(OT, O_DEFKEEPALIVE, o, $.i(0)));
        });
      };
      $.if($.notNull($.l(LIST)), () => {
        $.for(I, $.i(0), $.l(N), () => {
          $.put(E, $.aget(this.hentArrT, $.l(LIST), $.l(I)));
          $.put(KEY, $.get(this.hentT, E_NAME, $.l(E)));
          $.put(V, $.get(this.hentT, E_VAL, $.l(E)));
          // processHeader
          $.if($.l(VALIDATE), () => {
            $.if($.not($.call(this.validateHeaderNameFn(), $.l(KEY))), () => $.ret());
          });
          // content-disposition with a content length: a latin1 Buffer
          // stringified as utf8.
          $.if(
            $.andThen(
              $.andThen($.eq($.alen($.l(KEY)), $.i(19)), this.streq($, $.call(this.deps.toLowerCase(), $.l(KEY)), this.lit($, "content-disposition"))),
              $.andThen($.get(OT, O_HASCONTLEN, o), $.dne($.get(OT, O_CONTLEN, o), $.d(0))),
            ),
            () => {
              $.if($.eq($.get(HT, V_KIND, $.l(V)), $.i(0)), () => {
                $.put(V, this.hvStrNew($, $.call(this.deps.utf8Decode(), $.call(this.encodeFn(), $.get(HT, V_STR, $.l(V)), $.i(ENC_LATIN1)))));
              });
            },
          );
          $.if($.eq($.get(HT, V_KIND, $.l(V)), $.i(2)), () => {
            // (value.length < 2 || !isCookieField(key)): one line each.
            $.if(
              $.orElse(
                $.lt($.get(HT, V_ARR_N, $.l(V)), $.i(2)),
                $.not($.andThen($.eq($.alen($.l(KEY)), $.i(6)), this.streq($, $.call(this.deps.toLowerCase(), $.l(KEY)), this.lit($, "cookie")))),
              ),
              () => {
                $.for(J, $.i(0), $.get(HT, V_ARR_N, $.l(V)), () => {
                  storeOne($.l(KEY), $.aget(this.hvArrT, $.cast(this.hvArrT, $.get(HT, V_ARR, $.l(V))), $.l(J)));
                });
              },
              () => {
                // value.join('; ')
                $.put(VS, this.lit($, ""));
                $.for(J, $.i(0), $.get(HT, V_ARR_N, $.l(V)), () => {
                  $.if($.gt($.l(J), $.i(0)), () => $.put(VS, this.cat($, $.l(VS), this.lit($, "; "))));
                  $.put(VS, this.cat($, $.l(VS), $.call(this.hvToStrFn(), $.aget(this.hvArrT, $.cast(this.hvArrT, $.get(HT, V_ARR, $.l(V))), $.l(J)))));
                });
                $.put(V, this.hvStrNew($, $.l(VS)));
                storeOne($.l(KEY), $.l(V));
              },
            );
          }, () => storeOne($.l(KEY), $.l(V)));
        });
      });
      $.if($.both($.get(OT, O_SENDDATE, o), $.not($.l(st.date))), () => {
        $.put(HDR, this.cat($, $.l(HDR), this.lit($, "Date: "), $.call(this.utcDateFn()), this.lit($, "\r\n")));
      });
      $.if($.andThen($.get(OT, O_CHUNKED, o), $.test(this.resT(), o)), () => {
        const sc = $.get(this.resT(), R_STATUS, $.cast(this.resT(), o));
        $.if($.or($.deq(sc, $.d(204)), $.deq(sc, $.d(304))), () => {
          $.set(OT, O_CHUNKED, o, $.i(0));
          $.set(OT, O_KEEPALIVE, o, $.i(0));
        });
      });
      $.if($.get(OT, O_RMCONN, o), () => $.set(OT, O_LAST, o, $.not($.get(OT, O_KEEPALIVE, o))), () => {
        $.if($.not($.l(st.connection)), () => {
          // shouldSendKeepAlive = shouldKeepAlive && (contLen || useChunkedEncodingByDefault || this.agent)
          $.put(SHOULD, $.both($.get(OT, O_KEEPALIVE, o), $.or($.or($.l(st.contLen), $.get(OT, O_CHUNKDEFAULT, o)), $.andThen($.test(this.creqT(), o), $.notNull($.get(this.creqT(), C_AGENT, $.cast(this.creqT(), o)))))));
          $.if($.both($.l(SHOULD), $.get(OT, O_MAXREQREACHED, o)), () => $.put(HDR, this.cat($, $.l(HDR), this.lit($, "Connection: close\r\n"))), () => {
            $.if($.l(SHOULD), () => {
              $.put(HDR, this.cat($, $.l(HDR), this.lit($, "Connection: keep-alive\r\n")));
              $.if($.both($.dne($.get(OT, O_KATIMEOUT, o), $.d(0)), $.get(OT, O_DEFKEEPALIVE, o)), () => {
                $.put(VS, this.lit($, ""));
                $.if($.dge($.get(OT, O_MAXREQPERSOCK, o), $.d(1)), () => $.put(VS, this.cat($, this.lit($, ", max="), this.num2str($, $.get(OT, O_MAXREQPERSOCK, o)))));
                $.put(HDR, this.cat($, $.l(HDR), this.lit($, "Keep-Alive: timeout="), this.num2str($, $.raw((c) => {
                  $.do($.get(OT, O_KATIMEOUT, o));
                  c.f64Const(1000);
                  c.f64Div();
                  c.f64Floor();
                })), $.l(VS), this.lit($, "\r\n")));
              });
            }, () => {
              $.set(OT, O_LAST, o, $.i(1));
              $.put(HDR, this.cat($, $.l(HDR), this.lit($, "Connection: close\r\n")));
            });
          });
        });
      });
      $.if($.both($.not($.l(st.contLen)), $.not($.l(st.te))), () => {
        $.if($.not($.get(OT, O_HASBODY, o)), () => $.set(OT, O_CHUNKED, o, $.i(0)), () => {
          $.if($.not($.get(OT, O_CHUNKDEFAULT, o)), () => $.set(OT, O_LAST, o, $.i(1)), () => {
            $.if($.both($.both($.not($.l(st.trailer)), $.not($.get(OT, O_RMCLEN, o))), $.get(OT, O_HASCONTLEN, o)), () => {
              $.put(HDR, this.cat($, $.l(HDR), this.lit($, "Content-Length: "), this.num2str($, $.get(OT, O_CONTLEN, o)), this.lit($, "\r\n")));
            }, () => {
              $.if($.not($.get(OT, O_RMTE, o)), () => {
                $.put(HDR, this.cat($, $.l(HDR), this.lit($, "Transfer-Encoding: chunked\r\n")));
                $.set(OT, O_CHUNKED, o, $.i(1));
              }, () => $.set(OT, O_LAST, o, $.i(1)));
            });
          });
        });
      });
      $.if($.both($.ne($.get(OT, O_CHUNKED, o), $.i(1)), $.l(st.trailer)), () => {
        this.throwErr($, "%Error", this.lit($, "Trailers are invalid with this transfer encoding"), "ERR_HTTP_TRAILER_INVALID");
        $.ret();
      });
      $.set(OT, O_HEADER, o, this.cat($, $.l(HDR), this.lit($, "\r\n")));
      $.set(OT, O_HEADERSENT, o, $.i(0));
      $.if($.l(st.expect), () => $.drop(this.send($, o, this.lit($, ""), $.nul(this.deps.bytesType()), $.i(ENC_NONE), $.nul(this.deps.errClos().clos))));
    });
  },
} satisfies ThisType<HttpBuilder> & PartMethods;

declare module "../http.js" {
  interface HttpBuilder {
    utcDateFn: (typeof httpbOutgoingStoreHeaderPart)["utcDateFn"];
    utcStringFn: (typeof httpbOutgoingStoreHeaderPart)["utcStringFn"];
    wordMatchFn: (typeof httpbOutgoingStoreHeaderPart)["wordMatchFn"];
    storeHeaderFn: (typeof httpbOutgoingStoreHeaderPart)["storeHeaderFn"];
  }
}
