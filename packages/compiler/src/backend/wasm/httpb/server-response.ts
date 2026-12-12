/* HttpBuilder part: ServerResponse (lib/_http_server.js): the
 * constructor, assignSocket / detachSocket, its 'close', writeContinue
 * and writeHead.
 *
 * Installed on HttpBuilder.prototype by installPart (http.ts). */
import { A, type X } from "../asm.js";
import { F64, I32 } from "../module.js";
import { NET_LISTS } from "../netb/lists.js";
import { NET_SOCK_HTTP } from "../netb/layout.js";
import {
  EQ_HEAP,
  I_MAJOR,
  I_MINOR,
  I_METHOD,
  O_DESTROYED,
  O_KEEPALIVE,
  O_CHUNKDEFAULT,
  O_SENDDATE,
  O_HASBODY,
  O_CORKED,
  O_CLOSED,
  O_SOCKET,
  O_HEADER,
  O_HDRS,
  O_HDRS_N,
  R_STATUS,
  R_STATUSMSG,
  R_SENT100,
  R_EXPECTCONT,
  R_CONN,
  K_RESCLOSE,
  E_NAME,
  E_VAL,
} from "./layout.js";
import { ENC_ASCII } from "./encodings.js";
import { HL } from "./lists.js";
import type { HttpBuilder } from "../http.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const httpbServerResponsePart = {
  /* ── ServerResponse (lib/_http_server.js) ────────────────────────── */
  /** new ServerResponse(req, { highWaterMark, rejectNonStandardBodyWrites }) */
  resNewFn(): number {
    return this.fn("resNew", [this.incRef(), I32], [this.resRef()], (f, $) => {
      const [REQ, HWMARG] = [0, 1];
      const R = f.local(this.resRef());
      const IT = this.IT;
      const c = f.c;
      this.pushOutInit(c, 1, $.l(HWMARG));
      c.localGet(REQ); // R_REQ
      c.f64Const(200); // R_STATUS (the prototype's)
      c.refNull(this.strT); // R_STATUSMSG (undefined)
      c.i32Const(0); // R_SENT100
      c.i32Const(0); // R_EXPECTCONT
      c.refNull(this.connT()); // R_CONN
      c.refNull(EQ_HEAP); // R_PENDCB
      c.refNull(this.strT); // R_PENDREASON
      c.structNew(this.RT);
      c.localSet(R);
      $.if(this.streq($, $.get(IT, I_METHOD, $.l(REQ)), this.lit($, "HEAD")), () => $.set(this.OT, O_HASBODY, $.l(R), $.i(0)));
      $.set(this.OT, O_SENDDATE, $.l(R), $.i(1));
      $.if($.or($.lt($.get(IT, I_MAJOR, $.l(REQ)), $.i(1)), $.lt($.get(IT, I_MINOR, $.l(REQ)), $.i(1))), () => {
        $.set(this.OT, O_CHUNKDEFAULT, $.l(R), $.call(this.incHeaderWordFn(), $.l(REQ), this.lit($, "te"), this.lit($, "chunked")));
        $.set(this.OT, O_KEEPALIVE, $.l(R), $.i(0));
      });
      $.do($.l(R));
    });
  },

  /** The socket setter's cork transfer, then this[kSocket] = val. */
  outSetSocket($: A, o: X, sock: X): void {
    $.run(this.outSetSocketFn(), o, sock);
  },

  outSetSocketFn(): number {
    return this.fn("setSocket", [this.outRef(), this.sockRef], [], (f, $) => {
      const [O, S] = [0, 1];
      const N = f.local(I32);
      $.for(N, $.i(0), $.get(this.OT, O_CORKED, $.l(O)), () => {
        $.if($.notNull($.l(S)), () => $.run(this.net.corkHelper(), $.l(S)));
        $.if($.notNull($.get(this.OT, O_SOCKET, $.l(O))), () => $.run(this.net.uncorkHelper(), $.get(this.OT, O_SOCKET, $.l(O))));
      });
      $.set(this.OT, O_SOCKET, $.l(O), $.l(S));
    });
  },

  /** ServerResponse.prototype.assignSocket(socket) */
  assignSocketFn(): number {
    return this.fn("assignSocket", [this.resRef(), this.sockRef], [], (f, $) => {
      const [R, S] = [0, 1];
      const K = f.local(this.ref(this.connT()));
      $.if($.notNull($.get(this.sockT, NET_SOCK_HTTP.S_HTTPMSG, $.l(S))), () => {
        this.throwErr($, "%Error", this.lit($, "ServerResponse has an already assigned socket"), "ERR_HTTP_SOCKET_ASSIGNED");
        $.ret();
      });
      $.set(this.sockT, NET_SOCK_HTTP.S_HTTPMSG, $.l(S), $.l(R));
      $.put(K, $.get(this.RT, R_CONN, $.l(R)));
      this.son($, NET_LISTS.L_CLOSE, $.l(S), $.get(this.connT(), K_RESCLOSE, $.l(K)));
      this.outSetSocket($, $.l(R), $.l(S));
      // this.emit('socket', socket): no listener can exist on a response here.
      $.run(this.outFlushFn(), $.l(R));
    });
  },

  /** ServerResponse.prototype.detachSocket(socket) */
  detachSocketFn(): number {
    return this.fn("detachSocket", [this.resRef(), this.sockRef], [], (f, $) => {
      const [R, S] = [0, 1];
      this.soff($, NET_LISTS.L_CLOSE, $.l(S), $.get(this.connT(), K_RESCLOSE, $.get(this.RT, R_CONN, $.l(R))));
      $.set(this.sockT, NET_SOCK_HTTP.S_HTTPMSG, $.l(S), $.nul(EQ_HEAP));
      this.outSetSocket($, $.l(R), $.nul(this.sockT));
    });
  },

  /** emitCloseNT(self) for a ServerResponse */
  resEmitCloseFn(): number {
    return this.fn("resEmitClose", [this.outRef()], [], (f, $) => {
      const O = 0;
      $.if($.not($.get(this.OT, O_CLOSED, $.l(O))), () => {
        $.set(this.OT, O_DESTROYED, $.l(O), $.i(1));
        $.set(this.OT, O_CLOSED, $.l(O), $.i(1));
        this.emit($, HL.OUT_CLOSE, $.l(O));
      });
    });
  },

  resEmitCloseTick(): number {
    return this.tick("emitCloseNT", ($, e) => $.run(this.resEmitCloseFn(), $.cast(this.OT, $.l(e.a))));
  },

  /** writeInformation(100, null, cb) as writeContinue uses it. */
  writeContinueFn(): number {
    return this.fn("writeContinue", [this.resRef()], [], (f, $) => {
      const R = 0;
      $.if($.notNull($.get(this.OT, O_HEADER, $.l(R))), () => {
        this.throwHeadersSent($, "write");
        $.ret();
      });
      $.drop($.call(this.outWriteRawFn(), $.l(R), this.lit($, "HTTP/1.1 100 Continue\r\n\r\n"), $.nul(this.deps.bytesType()), $.i(ENC_ASCII), $.nul(this.deps.errClos().clos)));
      $.set(this.RT, R_SENT100, $.l(R), $.i(1));
    });
  },

  /** ServerResponse.prototype.writeHead(statusCode[, reason][, obj]) — a
   * string `reason` is the reason phrase (null = none); `kind` is the
   * headers argument's shape (0 none, 1 an object, 2 a flat array) with
   * its `n` entries in `list`; `odd` is the flat array's
   * ERR_INVALID_ARG_VALUE (built by the caller) when its length is odd;
   * `orig` is String(statusCode) for the status error (null = render the
   * number). */
  /** (res, text): writeHead's own two first checks for a status code that
   * is not a number and is not a valid code (GH #86 review — the checked-
   * dynamic writeHead): headers already sent, then Node's RangeError
   * "Invalid status code: <String(code)>". Always throws. */
  writeHeadBadStatusFn(): number {
    return this.fn("writeHeadBadStatus", [this.resRef(), this.strRef], [], (f, $) => {
      $.if($.notNull($.get(this.OT, O_HEADER, $.l(0))), () => {
        this.throwHeadersSent($, "write");
        $.ret();
      });
      this.throwErr($, "%RangeError", this.cat($, this.lit($, "Invalid status code: "), $.l(1)), "ERR_HTTP_INVALID_STATUS_CODE");
    });
  },

  writeHeadFn(): number {
    return this.fn("writeHead", [this.resRef(), F64, this.strRef, I32, this.ref(this.hentArrT), I32], [], (f, $) => {
      const [R, SC0, REASON, KIND, LIST, N] = [0, 1, 2, 3, 4, 5];
      const OT = this.OT;
      const RT = this.RT;
      const SC = f.local(I32);
      const I = f.local(I32);
      const E = f.local(this.ref(this.hentT));
      const LINE = f.local(this.strRef);
      const r = $.l(R);
      $.if($.notNull($.get(OT, O_HEADER, r)), () => {
        this.throwHeadersSent($, "write");
        $.ret();
      });
      $.put(SC, $.call(this.toInt32Fn(), $.l(SC0)));
      $.if($.or($.lt($.l(SC), $.i(100)), $.gt($.l(SC), $.i(999))), () => {
        this.throwErr($, "%RangeError", this.cat($, this.lit($, "Invalid status code: "), this.num2str($, $.l(SC0))), "ERR_HTTP_INVALID_STATUS_CODE");
        $.ret();
      });
      $.if($.notNull($.l(REASON)), () => $.set(RT, R_STATUSMSG, r, $.l(REASON)), () => {
        $.if($.orElse($.isNull($.get(RT, R_STATUSMSG, r)), $.eq($.alen($.get(RT, R_STATUSMSG, r)), $.i(0))), () => {
          $.set(RT, R_STATUSMSG, r, $.call(this.statusTextFn(), $.l(SC)));
          $.if($.isNull($.get(RT, R_STATUSMSG, r)), () => $.set(RT, R_STATUSMSG, r, this.lit($, "unknown")));
        });
      });
      $.set(RT, R_STATUS, r, $.i2d($.l(SC)));
      const viaOut = (): void => {
        $.if($.eq($.l(KIND), $.i(2)), () => {
          $.for(I, $.i(0), $.l(N), () => {
            $.run(this.removeHeaderFn(), r, $.get(this.hentT, E_NAME, $.aget(this.hentArrT, $.l(LIST), $.l(I))));
            this.excReturn($);
          });
          $.for(I, $.i(0), $.l(N), () => {
            $.put(E, $.aget(this.hentArrT, $.l(LIST), $.l(I)));
            $.if($.gt($.alen($.get(this.hentT, E_NAME, $.l(E))), $.i(0)), () => {
              $.run(this.appendHeaderFn(), r, $.get(this.hentT, E_NAME, $.l(E)), $.get(this.hentT, E_VAL, $.l(E)));
              this.excReturn($);
            });
          });
        });
        $.if($.eq($.l(KIND), $.i(1)), () => {
          $.for(I, $.i(0), $.l(N), () => {
            $.put(E, $.aget(this.hentArrT, $.l(LIST), $.l(I)));
            $.if($.gt($.alen($.get(this.hentT, E_NAME, $.l(E))), $.i(0)), () => {
              $.run(this.setHeaderFn(), r, $.get(this.hentT, E_NAME, $.l(E)), $.get(this.hentT, E_VAL, $.l(E)));
              this.excReturn($);
            });
          });
        });
      };
      const hasOut = $.notNull($.get(OT, O_HDRS, r));
      // kind 3: an odd-length flat array (the caller throws its
      // ERR_INVALID_ARG_VALUE at the point this returns).
      $.if(hasOut, () => {
        $.if($.eq($.l(KIND), $.i(3)), () => $.ret());
        viaOut();
      });
      $.if($.call(this.checkInvalidHeaderCharFn(), $.get(RT, R_STATUSMSG, r)), () => {
        this.throwErr($, "%TypeError", this.lit($, "Invalid character in statusMessage"), "ERR_INVALID_CHAR");
        $.ret();
      });
      $.put(LINE, this.cat($, this.lit($, "HTTP/1.1 "), this.num2str($, $.i2d($.l(SC))), this.lit($, " "), $.get(RT, R_STATUSMSG, r), this.lit($, "\r\n")));
      $.if($.or($.or($.eq($.l(SC), $.i(204)), $.eq($.l(SC), $.i(304))), $.both($.ge($.l(SC), $.i(100)), $.le($.l(SC), $.i(199)))), () =>
        $.set(OT, O_HASBODY, r, $.i(0)),
      );
      $.if($.both($.get(RT, R_EXPECTCONT, r), $.not($.get(RT, R_SENT100, r))), () => $.set(OT, O_KEEPALIVE, r, $.i(0)));
      $.if($.eq($.l(KIND), $.i(3)), () => $.ret());
      $.if(hasOut, () => {
        $.run(this.storeHeaderFn(), r, $.l(LINE), $.get(OT, O_HDRS, r), $.get(OT, O_HDRS_N, r), $.i(0));
      }, () => {
        $.run(this.storeHeaderFn(), r, $.l(LINE), $.sel(this.ref(this.hentArrT), $.eq($.l(KIND), $.i(0)), $.nul(this.hentArrT), $.l(LIST)), $.l(N), $.i(1));
      });
    });
  },

  /** ToInt32 (the `|= 0`). */
  toInt32Fn(): number {
    return this.fn("toInt32", [F64], [I32], (f, $) => {
      const D = 0;
      const T = f.local(F64);
      $.if($.or($.dne($.l(D), $.l(D)), $.deq($.raw((c) => {
        c.localGet(D);
        c.f64Abs();
      }), $.d(Infinity))), () => $.ret($.i(0)));
      // trunc, then modulo 2^32 into the int32 range.
      $.put(T, $.raw((c) => {
        c.localGet(D);
        c.f64Trunc();
      }));
      $.put(T, $.raw((c) => {
        c.localGet(T);
        c.localGet(T);
        c.f64Const(4294967296);
        c.f64Div();
        c.f64Floor();
        c.f64Const(4294967296);
        c.f64Mul();
        c.f64Sub();
      }));
      $.do($.raw((c) => {
        c.localGet(T);
        c.i64TruncF64S();
        c.i32WrapI64();
      }));
    });
  },
} satisfies ThisType<HttpBuilder> & PartMethods;

declare module "../http.js" {
  interface HttpBuilder {
    resNewFn: (typeof httpbServerResponsePart)["resNewFn"];
    outSetSocket: (typeof httpbServerResponsePart)["outSetSocket"];
    outSetSocketFn: (typeof httpbServerResponsePart)["outSetSocketFn"];
    assignSocketFn: (typeof httpbServerResponsePart)["assignSocketFn"];
    detachSocketFn: (typeof httpbServerResponsePart)["detachSocketFn"];
    resEmitCloseFn: (typeof httpbServerResponsePart)["resEmitCloseFn"];
    resEmitCloseTick: (typeof httpbServerResponsePart)["resEmitCloseTick"];
    writeContinueFn: (typeof httpbServerResponsePart)["writeContinueFn"];
    writeHeadBadStatusFn: (typeof httpbServerResponsePart)["writeHeadBadStatusFn"];
    writeHeadFn: (typeof httpbServerResponsePart)["writeHeadFn"];
    toInt32Fn: (typeof httpbServerResponsePart)["toInt32Fn"];
  }
}
