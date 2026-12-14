/* HttpBuilder part: an http.Server's connection
 * (connectionListenerInternal): the socket's listeners (data, error,
 * end, close, drain, timeout, resume, pause), the parser's onExecute
 * and onIncoming, and resOnFinish.
 *
 * Installed on HttpBuilder.prototype by installPart (http.ts). */
import { A, type X } from "../asm.js";
import { F64, I32 } from "../module.js";
import { NET_LISTS } from "../netb/lists.js";
import { NET_SOCK_HTTP } from "../netb/layout.js";
import { HTTP_REQUEST } from "../llhttpb/constants.js";
import { kEndEmitted, kResumeScheduled } from "./bits.js";
import {
  EQ_HEAP,
  EQ_REF,
  I_SOCK,
  I_MAJOR,
  I_MINOR,
  I_METHOD,
  I_UPGRADE,
  I_CONSUMING,
  I_SERVER,
  O_LAST,
  O_KEEPALIVE,
  O_NEEDDRAIN,
  O_FINISHED,
  O_HEADERSENT,
  O_KATIMEOUT,
  O_MAXREQPERSOCK,
  R_EXPECTCONT,
  R_CONN,
  H_TIMEOUT,
  H_KATIMEOUT,
  H_KABUFFER,
  H_REQUIREHOST,
  H_MAXHEADERS,
  H_MAXREQPERSOCK,
  H_HALFOPEN,
  H_CONNS,
  K_SRV,
  K_SOCK,
  K_PARSER,
  K_ONDATA,
  K_ONEND,
  K_ONCLOSE,
  K_ONDRAIN,
  K_OUT,
  K_OUT_N,
  K_IN,
  K_IN_N,
  K_OUTDATA,
  K_KASET,
  K_ONERROR,
  K_ONTIMEOUT,
  K_ONRESUME,
  K_ONPAUSE,
  K_RESCLOSE,
  P_SOCK,
  P_INCOMING,
  P_MAXPAIRS,
  P_CONSUMED,
  P_CONN,
  P_ONEXECUTE,
} from "./layout.js";
import { ENC_NONE, ENC_LATIN1 } from "./encodings.js";
import { HL } from "./lists.js";
import type { HttpBuilder } from "../http.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const httpbServerConnectionPart = {
  /** connectionListener(socket) (this = server): the parser, the state
   * and the socket listeners; the handle is consumed by the parser. */
  connectionListenerFn(): number {
    return this.closFn("connectionListener", "sock", ($, e, f, arg) => {
      const S = arg;
      const V = f.local(this.srvRef);
      const H = f.local(this.hsrvRef());
      const P = f.local(this.parserRef());
      const K = f.local(this.ref(this.connT()));
      const L = f.local(EQ_REF);
      const ST = NET_SOCK_HTTP;
      const KT = this.connT();
      const c = f.c;
      $.put(V, $.cast(this.srvT, $.l(e.a)));
      $.put(H, this.hsrvOf($, $.l(V)));
      $.set(this.sockT, ST.S_SERVER, $.l(S), $.l(V));
      $.if($.dne($.get(this.HT, H_TIMEOUT, $.l(H)), $.d(0)), () => $.run(this.net.setTimeoutHelper(), $.l(S), $.get(this.HT, H_TIMEOUT, $.l(H))));
      // state
      c.localGet(V);
      c.localGet(S);
      c.refNull(this.PT);
      for (let i = 0; i < 4; i++) c.refNull(EQ_HEAP);
      c.refNull(this.eqArrT);
      c.i32Const(0);
      c.refNull(this.eqArrT);
      c.i32Const(0);
      c.i32Const(0); // K_OUTDATA
      c.i32Const(0); // K_REQCOUNT
      c.i32Const(0); // K_KASET
      for (let i = 0; i < 5; i++) c.refNull(EQ_HEAP);
      c.f64Const(0);
      c.structNew(KT);
      c.localSet(K);
      $.set(KT, K_ONTIMEOUT, $.l(K), this.clos($, this.socketOnTimeoutFn(), "void", { a: $.l(S) }));
      this.son($, NET_LISTS.L_TIMEOUT, $.l(S), $.get(KT, K_ONTIMEOUT, $.l(K)));
      $.put(P, $.call(this.parserNewFn()));
      $.run(this.parserInitFn(), $.l(P), $.i(HTTP_REQUEST), $.sel(EQ_REF, $.isNull($.get(this.HT, H_CONNS, $.l(H))), $.nul(EQ_HEAP), $.l(H)));
      $.set(this.PT, P_SOCK, $.l(P), $.l(S));
      $.set(this.sockT, ST.S_PARSER, $.l(S), $.l(P));
      $.if($.ge($.get(this.HT, H_MAXHEADERS, $.l(H)), $.i(0)), () => $.set(this.PT, P_MAXPAIRS, $.l(P), $.shl($.get(this.HT, H_MAXHEADERS, $.l(H)), $.i(1))));
      $.set(KT, K_PARSER, $.l(K), $.l(P));
      $.set(KT, K_ONDATA, $.l(K), this.clos($, this.socketOnDataFn(), "data", { a: $.l(K) }));
      $.set(KT, K_ONEND, $.l(K), this.clos($, this.socketOnEndFn(), "void", { a: $.l(K) }));
      $.set(KT, K_ONCLOSE, $.l(K), this.clos($, this.socketOnCloseFn(), "void", { a: $.l(K) }));
      $.set(KT, K_ONDRAIN, $.l(K), this.clos($, this.socketOnDrainFn(), "void", { a: $.l(K) }));
      $.set(KT, K_ONERROR, $.l(K), this.clos($, this.socketOnErrorClosFn(), "err", { a: $.l(S) }));
      $.set(KT, K_RESCLOSE, $.l(K), this.clos($, this.onServerResponseCloseFn(), "void", { a: $.l(S) }));
      this.son($, NET_LISTS.L_DATA, $.l(S), $.get(KT, K_ONDATA, $.l(K)));
      $.run(this.net.dataAddedHelper(), $.l(S));
      this.son($, NET_LISTS.L_ERROR, $.l(S), $.get(KT, K_ONERROR, $.l(K)));
      this.son($, NET_LISTS.L_END, $.l(S), $.get(KT, K_ONEND, $.l(K)));
      this.son($, NET_LISTS.L_CLOSE, $.l(S), $.get(KT, K_ONCLOSE, $.l(K)));
      this.son($, NET_LISTS.L_DRAIN, $.l(S), $.get(KT, K_ONDRAIN, $.l(K)));
      $.set(this.PT, P_CONN, $.l(P), $.l(K));
      $.set(KT, K_ONRESUME, $.l(K), this.clos($, this.onSocketResumeFn(), "void", { a: $.l(S) }));
      $.set(KT, K_ONPAUSE, $.l(K), this.clos($, this.onSocketPauseFn(), "void", { a: $.l(S) }));
      this.son($, NET_LISTS.L_RESUME, $.l(S), $.get(KT, K_ONRESUME, $.l(K)));
      this.son($, NET_LISTS.L_PAUSE, $.l(S), $.get(KT, K_ONPAUSE, $.l(K)));
      // parser.consume(socket._handle)
      $.if($.both($.get(this.sockT, ST.S_HAS_HANDLE, $.l(S)), $.not($.get(this.sockT, ST.S_CONSUMED, $.l(S)))), () => {
        $.set(this.PT, P_CONSUMED, $.l(P), $.i(1));
        $.set(this.sockT, ST.S_CONSUMED, $.l(S), $.i(1));
      });
      $.set(this.PT, P_ONEXECUTE, $.l(P), $.i(1));
      $.set(this.sockT, ST.S_HPAUSED, $.l(S), $.i(0));
      void L;
    });
  },

  /** socketOnData(server, socket, parser, state, d) */
  socketOnDataFn(): number {
    return this.closFn("socketOnData", "data", ($, e, f, arg) => {
      const K = f.local(this.ref(this.connT()));
      const R = f.local(I32);
      $.put(K, $.cast(this.connT(), $.l(e.a)));
      const p = $.get(this.connT(), K_PARSER, $.l(K));
      $.put(R, $.call(this.executeFn(), p, $.l(arg)));
      $.if($.eq($.l(R), $.i(-1)), () => $.ret());
      $.run(this.onParserExecuteCommonFn(), $.l(K), $.l(R), $.l(arg));
    });
  },

  /** onParserExecute(server, socket, parser, state, ret) — the
   * kOnExecute callback of the consumed reader. */
  onParserExecuteFn(): number {
    return this.fn("onParserExecute", [this.parserRef(), I32], [], (f, $) => {
      const [P, R] = [0, 1];
      const K = f.local(this.ref(this.connT()));
      $.put(K, $.cast(this.connT(), $.get(this.PT, P_CONN, $.l(P))));
      $.run(this.net.unrefTimerHelper(), $.get(this.connT(), K_SOCK, $.l(K)));
      $.run(this.onParserExecuteCommonFn(), $.l(K), $.l(R), $.nul(this.deps.bytesType()));
    });
  },

  /** onParserExecuteCommon(server, socket, parser, state, ret, d): `ret`
   * -2 is a parse error (parseErr), else the bytes parsed. */
  onParserExecuteCommonFn(): number {
    return this.fn("onParserExecuteCommon", [this.ref(this.connT()), I32, this.bytesRef], [], (f, $) => {
      const [K, R] = [0, 1];
      const KT = this.connT();
      const S = f.local(this.sockRef);
      const P = f.local(this.parserRef());
      const INC = f.local(this.incRef());
      $.put(S, $.get(KT, K_SOCK, $.l(K)));
      $.put(P, $.get(KT, K_PARSER, $.l(K)));
      $.if($.eq($.l(R), $.i(-2)), () => {
        $.run(this.socketOnErrorFn(), $.l(S), $.g(this.parseErrGlobal()));
        this.excReturn($);
      }, () => {
        $.put(INC, $.sel(this.incRef(), $.isNull($.l(P)), $.nul(this.IT), $.get(this.PT, P_INCOMING, $.l(P))));
        $.if($.andThen($.notNull($.l(INC)), $.eq($.get(this.IT, I_UPGRADE, $.l(INC)), $.i(1))), () => {
          // Upgrade or CONNECT: no listener can exist here, so the socket
          // is destroyed once the parser is let go.
          this.soff($, NET_LISTS.L_DATA, $.l(S), $.get(KT, K_ONDATA, $.l(K)));
          this.soff($, NET_LISTS.L_END, $.l(S), $.get(KT, K_ONEND, $.l(K)));
          this.soff($, NET_LISTS.L_CLOSE, $.l(S), $.get(KT, K_ONCLOSE, $.l(K)));
          this.soff($, NET_LISTS.L_DRAIN, $.l(S), $.get(KT, K_ONDRAIN, $.l(K)));
          this.soff($, NET_LISTS.L_ERROR, $.l(S), $.get(KT, K_ONERROR, $.l(K)));
          this.soff($, NET_LISTS.L_TIMEOUT, $.l(S), $.get(KT, K_ONTIMEOUT, $.l(K)));
          $.run(this.unconsumeFn(), $.l(K));
          $.drop($.call(this.finishFn(), $.l(P)));
          this.excReturn($);
          $.run(this.freeParserFn(), $.l(P), $.l(INC), $.l(S));
          $.run(this.net.destroyHelper(), $.l(S), $.nul(this.deps.errType()));
        }, () => {
          $.if($.andThen($.notNull($.l(INC)), this.streq($, $.get(this.IT, I_METHOD, $.l(INC)), this.lit($, "PRI"))), () => {
            $.run(this.net.destroyHelper(), $.l(S), $.nul(this.deps.errType()));
          });
        });
      });
      $.if($.andThen($.get(this.sockT, NET_SOCK_HTTP.S_HPAUSED, $.l(S)), $.notNull($.get(this.sockT, NET_SOCK_HTTP.S_PARSER, $.l(S)))), () => {
        this.parserPause($, $.cast(this.PT, $.get(this.sockT, NET_SOCK_HTTP.S_PARSER, $.l(S))), true);
      });
    });
  },

  /** unconsume(parser, socket) */
  unconsumeFn(): number {
    return this.fn("unconsume", [this.ref(this.connT())], [], (f, $) => {
      const K = 0;
      const KT = this.connT();
      const S = $.get(KT, K_SOCK, $.l(K));
      const P = $.get(KT, K_PARSER, $.l(K));
      $.if($.get(this.sockT, NET_SOCK_HTTP.S_HAS_HANDLE, S), () => {
        $.if($.get(this.PT, P_CONSUMED, P), () => $.run(this.unconsumeHandleFn(), S));
        $.set(this.PT, P_CONSUMED, P, $.i(0));
        this.soff($, NET_LISTS.L_PAUSE, S, $.get(KT, K_ONPAUSE, $.l(K)));
        this.soff($, NET_LISTS.L_RESUME, S, $.get(KT, K_ONRESUME, $.l(K)));
      });
    });
  },

  srvNoop($: A): X {
    if (this.srvNoopG === null) {
      const pair = this.deps.errClos();
      this.srvNoopG = this.mb.addGlobal(this.eclosRef, true, (w) => {
        w.u8(0xd0);
        w.sleb(pair.clos);
      });
    }
    const g = this.srvNoopG;
    return () => {
      $.if($.isNull($.g(g)), () => $.gput(g, $.cast(this.deps.errClos().clos, this.clos($, this.closFn("noop", "err", () => {}), "err", {}))));
      $.c.globalGet(g);
    };
  },

  socketOnErrorClosFn(): number {
    return this.closFn("socketOnErrorL", "err", ($, e, f, arg) => {
      $.run(this.socketOnErrorFn(), $.cast(this.sockT, $.l(e.a)), $.l(arg));
    });
  },

  /** socketOnError(e) (this = socket) */
  socketOnErrorFn(): number {
    return this.fn("socketOnError", [this.sockRef, this.errRef], [], (f, $) => {
      const [S, E] = [0, 1];
      const K = f.local(this.ref(this.connT()));
      const M = f.local(EQ_REF);
      const CODE = f.local(this.strRef);
      const RESP = f.local(this.strRef);
      const P = f.local(this.parserRef());
      $.put(P, $.cast(this.PT, $.get(this.sockT, NET_SOCK_HTTP.S_PARSER, $.l(S))));
      $.if($.notNull($.l(P)), () => $.put(K, $.cast(this.connT(), $.get(this.PT, P_CONN, $.l(P)))));
      // this.removeListener('error', socketOnError): the per-socket closure.
      $.if($.notNull($.l(K)), () => this.soff($, NET_LISTS.L_ERROR, $.l(S), $.get(this.connT(), K_ONERROR, $.l(K))));
      $.if($.eq($.call(this.net.countHelper(NET_LISTS.L_ERROR), $.l(S)), $.i(0)), () => this.son($, NET_LISTS.L_ERROR, $.l(S), this.srvNoop($)));
      // this.server.emit('clientError', e, this): no listener here.
      $.put(M, $.get(this.sockT, NET_SOCK_HTTP.S_HTTPMSG, $.l(S)));
      $.if(
        $.andThen(
          $.call(this.net.writableGetterHelper(), $.l(S)),
          $.orElse($.isNull($.l(M)), $.not($.get(this.OT, O_HEADERSENT, $.cast(this.OT, $.l(M))))),
        ),
        () => {
          $.put(CODE, $.get(this.deps.errType(), 3, $.l(E)));
          $.put(RESP, this.lit($, "HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n"));
          $.if($.notNull($.l(CODE)), () => {
            $.if(this.streq($, $.l(CODE), this.lit($, "HPE_HEADER_OVERFLOW")), () => $.put(RESP, this.lit($, "HTTP/1.1 431 Request Header Fields Too Large\r\nConnection: close\r\n\r\n")));
            $.if(this.streq($, $.l(CODE), this.lit($, "HPE_CHUNK_EXTENSIONS_OVERFLOW")), () => $.put(RESP, this.lit($, "HTTP/1.1 413 Payload Too Large\r\nConnection: close\r\n\r\n")));
            $.if(this.streq($, $.l(CODE), this.lit($, "ERR_HTTP_REQUEST_TIMEOUT")), () => $.put(RESP, this.lit($, "HTTP/1.1 408 Request Timeout\r\nConnection: close\r\n\r\n")));
          });
          // this.write(response): a Buffer (ascii).
          $.drop($.call(this.net.sockWriteHelper(), $.l(S), $.call(this.encodeFn(), $.l(RESP), $.i(ENC_LATIN1)), $.alen($.l(RESP)), $.nul(this.deps.errClos().clos)));
          this.excReturn($);
        },
      );
      $.run(this.net.destroyHelper(), $.l(S), $.l(E));
    });
  },

  /** socketOnEnd(server, socket, parser, state) */
  socketOnEndFn(): number {
    return this.tick("socketOnEnd", ($, e, f) => {
      const K = f.local(this.ref(this.connT()));
      const R = f.local(I32);
      const S = f.local(this.sockRef);
      const KT = this.connT();
      $.put(K, $.cast(KT, $.l(e.a)));
      $.put(S, $.get(KT, K_SOCK, $.l(K)));
      $.put(R, $.call(this.finishFn(), $.get(KT, K_PARSER, $.l(K))));
      $.if($.eq($.l(R), $.i(-1)), () => $.ret());
      $.if($.eq($.l(R), $.i(-2)), () => {
        $.run(this.socketOnErrorFn(), $.l(S), $.g(this.parseErrGlobal()));
        $.ret();
      });
      $.if($.not($.get(this.HT, H_HALFOPEN, this.hsrvOf($, $.get(KT, K_SRV, $.l(K))))), () => {
        $.run(this.net.endHelper(), $.l(S), $.nul(this.deps.bytesType()), $.i(0), $.nul(this.deps.errClos().clos));
        $.ret();
      });
      // httpAllowHalfOpen is false here (no lowering sets it).
      $.run(this.net.endHelper(), $.l(S), $.nul(this.deps.bytesType()), $.i(0), $.nul(this.deps.errClos().clos));
    });
  },

  /** socketOnClose(socket, state) */
  socketOnCloseFn(): number {
    return this.tick("socketOnClose", ($, e, f) => {
      const K = f.local(this.ref(this.connT()));
      const KT = this.connT();
      const S = f.local(this.sockRef);
      $.put(K, $.cast(KT, $.l(e.a)));
      $.put(S, $.get(KT, K_SOCK, $.l(K)));
      $.run(this.freeParserFn(), $.cast(this.PT, $.get(this.sockT, NET_SOCK_HTTP.S_PARSER, $.l(S))), $.nul(EQ_HEAP), $.l(S));
      // abortIncoming / abortOutgoing
      $.while($.gt($.get(KT, K_IN_N, $.l(K)), $.i(0)), () => {
        $.run(this.incDestroyFn(), $.cast(this.IT, $.call(this.connShiftFn(K_IN, K_IN_N), $.l(K))), this.connReset($, "aborted"));
        this.excReturn($);
      });
      $.while($.gt($.get(KT, K_OUT_N, $.l(K)), $.i(0)), () => {
        $.run(this.outDestroyFn(), $.cast(this.OT, $.call(this.connShiftFn(K_OUT, K_OUT_N), $.l(K))), this.connReset($, "aborted"));
        this.excReturn($);
      });
    });
  },

  /** state.incoming / state.outgoing push and shift. */
  connPushFn(field: number, nfield: number): number {
    return this.fn(`connPush${field}`, [this.ref(this.connT()), EQ_REF], [], (f, $) => {
      const [K, V] = [0, 1];
      const KT = this.connT();
      const NA = f.local(this.ref(this.eqArrT));
      $.if($.isNull($.get(KT, field, $.l(K))), () => $.set(KT, field, $.l(K), $.anew(this.eqArrT, $.i(2))));
      const arr = $.get(KT, field, $.l(K));
      const n = $.get(KT, nfield, $.l(K));
      $.if($.geU(n, $.alen(arr)), () => {
        $.put(NA, $.anew(this.eqArrT, $.shl($.alen(arr), $.i(1))));
        $.do($.l(NA), $.i(0), arr, $.i(0), n);
        f.c.arrayCopy(this.eqArrT, this.eqArrT);
        $.set(KT, field, $.l(K), $.l(NA));
      });
      $.aset(this.eqArrT, arr, n, $.l(V));
      $.set(KT, nfield, $.l(K), $.add(n, $.i(1)));
    });
  },

  connShiftFn(field: number, nfield: number): number {
    return this.fn(`connShift${field}`, [this.ref(this.connT())], [EQ_REF], (f, $) => {
      const K = 0;
      const KT = this.connT();
      const V = f.local(EQ_REF);
      const arr = $.get(KT, field, $.l(K));
      const n = $.get(KT, nfield, $.l(K));
      $.if($.eq(n, $.i(0)), () => $.ret($.nul(EQ_HEAP)));
      $.put(V, $.aget(this.eqArrT, arr, $.i(0)));
      $.do(arr, $.i(0), arr, $.i(1), $.sub(n, $.i(1)));
      f.c.arrayCopy(this.eqArrT, this.eqArrT);
      $.set(KT, nfield, $.l(K), $.sub(n, $.i(1)));
      $.aset(this.eqArrT, arr, $.get(KT, nfield, $.l(K)), $.nul(EQ_HEAP));
      $.do($.l(V));
    });
  },

  /** updateOutgoingData(socket, state, delta) */
  updateOutgoingDataFn(): number {
    return this.fn("updateOutgoingData", [this.ref(this.connT()), I32], [], (f, $) => {
      $.set(this.connT(), K_OUTDATA, $.l(0), $.add($.get(this.connT(), K_OUTDATA, $.l(0)), $.l(1)));
      $.run(this.socketOnDrainImplFn(), $.l(0));
    });
  },

  socketOnDrainFn(): number {
    return this.tick("socketOnDrain", ($, e) => $.run(this.socketOnDrainImplFn(), $.cast(this.connT(), $.l(e.a))));
  },

  /** socketOnDrain(socket, state) */
  socketOnDrainImplFn(): number {
    return this.fn("socketOnDrainImpl", [this.ref(this.connT())], [], (f, $) => {
      const K = 0;
      const KT = this.connT();
      const S = f.local(this.sockRef);
      const NEEDPAUSE = f.local(I32);
      const M = f.local(this.outRef());
      $.put(S, $.get(KT, K_SOCK, $.l(K)));
      $.put(NEEDPAUSE, $.gt($.get(KT, K_OUTDATA, $.l(K)), $.call(this.net.defaultHwmFn())));
      $.if($.both($.get(this.sockT, NET_SOCK_HTTP.S_HPAUSED, $.l(S)), $.not($.l(NEEDPAUSE))), () => {
        $.set(this.sockT, NET_SOCK_HTTP.S_HPAUSED, $.l(S), $.i(0));
        $.if($.notNull($.get(this.sockT, NET_SOCK_HTTP.S_PARSER, $.l(S))), () => this.parserPause($, $.cast(this.PT, $.get(this.sockT, NET_SOCK_HTTP.S_PARSER, $.l(S))), false));
        $.run(this.net.resumeHelper(), $.l(S));
      });
      $.put(M, $.cast(this.OT, $.get(this.sockT, NET_SOCK_HTTP.S_HTTPMSG, $.l(S))));
      $.if(
        $.andThen(
          $.notNull($.l(M)),
          $.andThen($.both($.not($.get(this.OT, O_FINISHED, $.l(M))), $.get(this.OT, O_NEEDDRAIN, $.l(M))), $.eq($.call(this.outWritableLengthFn(), $.l(M)), $.i(0))),
        ),
        () => {
          $.set(this.OT, O_NEEDDRAIN, $.l(M), $.i(0));
          this.emit($, HL.OUT_DRAIN, $.l(M));
        },
      );
    });
  },

  /** socketOnTimeout (this = socket) */
  socketOnTimeoutFn(): number {
    return this.tick("socketOnTimeout", ($, e, f) => {
      const S = f.local(this.sockRef);
      const P = f.local(this.parserRef());
      const R = f.local(I32);
      const M = f.local(EQ_REF);
      $.put(S, $.cast(this.sockT, $.l(e.a)));
      $.put(P, $.cast(this.PT, $.get(this.sockT, NET_SOCK_HTTP.S_PARSER, $.l(S))));
      // req.emit('timeout') / server.emit('timeout'): no listener can exist
      // here; the response's own 'timeout' list can.
      $.put(M, $.get(this.sockT, NET_SOCK_HTTP.S_HTTPMSG, $.l(S)));
      $.if($.notNull($.l(M)), () => {
        $.put(R, $.call(this.emitFn(HL.OUT_TIMEOUT), $.cast(this.OT, $.l(M))));
        this.excReturn($);
      });
      $.if($.not($.l(R)), () => $.run(this.net.destroyHelper(), $.l(S), $.nul(this.deps.errType())));
      void P;
    });
  },

  /** onServerResponseClose (this = socket) */
  onServerResponseCloseFn(): number {
    return this.tick("onServerResponseClose", ($, e) => {
      const m = $.get(this.sockT, NET_SOCK_HTTP.S_HTTPMSG, $.cast(this.sockT, $.l(e.a)));
      $.if($.notNull(m), () => $.run(this.resEmitCloseFn(), $.cast(this.OT, m)));
    });
  },

  /** onSocketResume (this = socket) */
  onSocketResumeFn(): number {
    return this.tick("onSocketResume", ($, e, f) => {
      const S = f.local(this.sockRef);
      $.put(S, $.cast(this.sockT, $.l(e.a)));
      $.if($.get(this.sockT, NET_SOCK_HTTP.S_HPAUSED, $.l(S)), () => {
        $.run(this.net.pauseHelper(), $.l(S));
        $.ret();
      });
      $.if($.both($.get(this.sockT, NET_SOCK_HTTP.S_HAS_HANDLE, $.l(S)), $.not($.get(this.sockT, NET_SOCK_HTTP.S_READING, $.l(S)))), () => {
        $.run(this.net.readStartHandleHelper(), $.l(S));
      });
    });
  },

  /** onSocketPause (this = socket) */
  onSocketPauseFn(): number {
    return this.tick("onSocketPause", ($, e, f) => {
      const S = f.local(this.sockRef);
      $.put(S, $.cast(this.sockT, $.l(e.a)));
      $.if($.both($.get(this.sockT, NET_SOCK_HTTP.S_HAS_HANDLE, $.l(S)), $.get(this.sockT, NET_SOCK_HTTP.S_READING, $.l(S))), () => {
        $.run(this.net.readStopHandleHelper(), $.l(S));
      });
    });
  },

  /** resetSocketTimeout(server, socket, state) */
  resetSocketTimeout($: A, K: number): void {
    const KT = this.connT();
    $.if($.get(KT, K_KASET, $.l(K)), () => {
      $.run(this.net.setTimeoutHelper(), $.get(KT, K_SOCK, $.l(K)), $.get(this.HT, H_TIMEOUT, this.hsrvOf($, $.get(KT, K_SRV, $.l(K)))));
      $.set(KT, K_KASET, $.l(K), $.i(0));
    });
  },

  /** parserOnIncoming(server, socket, state, req, keepAlive) -> 0 / 2 */
  parserOnIncomingFn(): number {
    return this.fn("parserOnIncoming", [this.ref(this.connT()), this.incRef(), I32], [I32], (f, $) => {
      const [K, REQ, KEEP] = [0, 1, 2];
      const KT = this.connT();
      const IT = this.IT;
      const S = f.local(this.sockRef);
      const H = f.local(this.hsrvRef());
      const RES = f.local(this.resRef());
      const HANDLED = f.local(I32);
      const EXPECT = f.local(this.strRef);
      $.put(S, $.get(KT, K_SOCK, $.l(K)));
      $.put(H, this.hsrvOf($, $.get(KT, K_SRV, $.l(K))));
      $.set(IT, I_SERVER, $.l(REQ), $.i(1));
      this.resetSocketTimeout($, K);
      $.if($.eq($.get(IT, I_UPGRADE, $.l(REQ)), $.i(1)), () => {
        // req.method === 'CONNECT' || shouldUpgradeCallback(req) (no
        // 'upgrade' listener can exist here).
        $.set(IT, I_UPGRADE, $.l(REQ), this.streq($, $.get(IT, I_METHOD, $.l(REQ)), this.lit($, "CONNECT")));
        $.if($.get(IT, I_UPGRADE, $.l(REQ)), () => $.ret($.i(2)));
      });
      $.run(this.connPushFn(K_IN, K_IN_N), $.l(K), $.l(REQ));
      $.if($.not($.get(this.sockT, NET_SOCK_HTTP.S_HPAUSED, $.l(S))), () => {
        $.if($.or($.call(this.net.needDrainHelper(), $.l(S)), $.ge($.get(KT, K_OUTDATA, $.l(K)), $.call(this.net.defaultHwmFn()))), () => {
          $.set(this.sockT, NET_SOCK_HTTP.S_HPAUSED, $.l(S), $.i(1));
          $.run(this.net.pauseHelper(), $.l(S));
        });
      });
      $.put(RES, $.call(this.resNewFn(), $.l(REQ), $.call(this.net.defaultHwmFn())));
      $.set(this.RT, R_CONN, $.l(RES), $.l(K));
      $.set(this.OT, O_KATIMEOUT, $.l(RES), $.get(this.HT, H_KATIMEOUT, $.l(H)));
      $.set(this.OT, O_MAXREQPERSOCK, $.l(RES), $.get(this.HT, H_MAXREQPERSOCK, $.l(H)));
      $.set(this.OT, O_KEEPALIVE, $.l(RES), $.l(KEEP));
      $.if($.notNull($.get(this.sockT, NET_SOCK_HTTP.S_HTTPMSG, $.l(S))), () => $.run(this.connPushFn(K_OUT, K_OUT_N), $.l(K), $.l(RES)), () => {
        $.run(this.assignSocketFn(), $.l(RES), $.l(S));
        this.excReturn($, $.i(0));
      });
      this.on($, HL.OUT_FINISH, $.l(RES), this.clos($, this.resOnFinishFn(), "void", { a: $.l(REQ), b: $.l(RES), c: $.l(K) }));
      $.if($.both($.eq($.get(IT, I_MAJOR, $.l(REQ)), $.i(1)), $.eq($.get(IT, I_MINOR, $.l(REQ)), $.i(1))), () => {
        $.if($.both($.get(this.HT, H_REQUIREHOST, $.l(H)), $.isNull($.call(this.incHeaderFn(), $.l(REQ), this.lit($, "host")))), () => {
          // res.writeHead(400, ['Connection', 'close']); res.end();
          const L = $.local(this.ref(this.hentArrT));
          $.put(L, $.anew(this.hentArrT, $.i(1)));
          $.aset(this.hentArrT, $.l(L), $.i(0), $.new_(this.hentT, this.lit($, "connection"), this.lit($, "Connection"), this.hvStrNew($, this.lit($, "close"))));
          $.run(this.writeHeadFn(), $.l(RES), $.d(400), $.nul(this.strT), $.i(2), $.l(L), $.i(1));
          this.excReturn($, $.i(0));
          $.run(this.outEndFn(), $.l(RES), $.nul(this.strT), $.nul(this.deps.bytesType()), $.i(ENC_NONE), $.nul(this.deps.voidClos().clos));
          $.ret($.i(0));
        });
        // maxRequestsPerSocket is 0 here (no lowering sets it).
        $.put(EXPECT, $.call(this.incHeaderFn(), $.l(REQ), this.lit($, "expect")));
        $.if($.notNull($.l(EXPECT)), () => {
          $.put(HANDLED, $.i(1));
          $.if($.call(this.wordMatchFn(), $.l(EXPECT), this.lit($, "100-continue")), () => {
            $.set(this.RT, R_EXPECTCONT, $.l(RES), $.i(1));
            // no 'checkContinue' listener can exist here
            $.run(this.writeContinueFn(), $.l(RES));
            this.excReturn($, $.i(0));
            this.emit($, HL.SRV_REQUEST, $.l(H), $.l(REQ), $.l(RES));
          }, () => {
            $.run(this.writeHeadFn(), $.l(RES), $.d(417), $.nul(this.strT), $.i(0), $.nul(this.hentArrT), $.i(0));
            this.excReturn($, $.i(0));
            $.run(this.outEndFn(), $.l(RES), $.nul(this.strT), $.nul(this.deps.bytesType()), $.i(ENC_NONE), $.nul(this.deps.voidClos().clos));
          });
        });
      });
      $.if($.not($.l(HANDLED)), () => this.emit($, HL.SRV_REQUEST, $.l(H), $.l(REQ), $.l(RES)));
      $.do($.i(0));
    });
  },

  /** resOnFinish(req, res, socket, state, server) */
  resOnFinishFn(): number {
    return this.tick("resOnFinish", ($, e, f) => {
      const REQ = f.local(this.incRef());
      const RES = f.local(this.resRef());
      const K = f.local(this.ref(this.connT()));
      const S = f.local(this.sockRef);
      const H = f.local(this.hsrvRef());
      const KA = f.local(F64);
      const KB = f.local(F64);
      const M = f.local(EQ_REF);
      const KT = this.connT();
      $.put(REQ, $.cast(this.IT, $.l(e.a)));
      $.put(RES, $.cast(this.RT, $.l(e.b)));
      $.put(K, $.cast(KT, $.l(e.c)));
      $.put(S, $.get(KT, K_SOCK, $.l(K)));
      $.put(H, this.hsrvOf($, $.get(KT, K_SRV, $.l(K))));
      $.drop($.call(this.connShiftFn(K_IN, K_IN_N), $.l(K)));
      $.if($.both($.not($.get(this.IT, I_CONSUMING, $.l(REQ))), $.not(this.rbit($, $.l(REQ), kResumeScheduled))), () => {
        $.run(this.incDumpFn(), $.l(REQ));
      });
      $.run(this.detachSocketFn(), $.l(RES), $.l(S));
      $.run(this.clearIncomingFn(), $.l(REQ));
      this.nextTick($, this.resEmitCloseTick(), { a: $.l(RES) });
      $.if($.get(this.OT, O_LAST, $.l(RES)), () => $.run(this.net.destroySoonHelper(), $.l(S)), () => {
        $.if($.eq($.get(KT, K_OUT_N, $.l(K)), $.i(0)), () => {
          $.put(KA, $.get(this.HT, H_KATIMEOUT, $.l(H)));
          $.if($.or($.dne($.l(KA), $.l(KA)), $.dlt($.l(KA), $.d(0))), () => $.put(KA, $.d(0)));
          $.put(KB, $.get(this.HT, H_KABUFFER, $.l(H)));
          $.if($.or($.dne($.l(KB), $.l(KB)), $.dlt($.l(KB), $.d(0))), () => $.put(KB, $.d(1000)));
          $.if($.dne($.l(KA), $.d(0)), () => {
            $.run(this.net.setTimeoutHelper(), $.l(S), $.dadd($.l(KA), $.l(KB)));
            $.set(KT, K_KASET, $.l(K), $.i(1));
          });
        }, () => {
          $.put(M, $.call(this.connShiftFn(K_OUT, K_OUT_N), $.l(K)));
          $.if($.notNull($.l(M)), () => $.run(this.assignSocketFn(), $.cast(this.RT, $.l(M)), $.l(S)));
        });
      });
    });
  },

  /** clearIncoming(req) */
  clearIncomingFn(): number {
    return this.fn("clearIncoming", [this.incRef()], [], (f, $) => {
      const REQ = 0;
      const S = f.local(this.sockRef);
      const P = f.local(EQ_REF);
      $.put(S, $.get(this.IT, I_SOCK, $.l(REQ)));
      $.if($.isNull($.l(S)), () => $.ret());
      $.put(P, $.get(this.sockT, NET_SOCK_HTTP.S_PARSER, $.l(S)));
      $.if($.andThen($.notNull($.l(P)), $.refEq($.get(this.PT, P_INCOMING, $.cast(this.PT, $.l(P))), $.l(REQ))), () => {
        $.if(this.rbit($, $.l(REQ), kEndEmitted), () => $.set(this.PT, P_INCOMING, $.cast(this.PT, $.l(P)), $.nul(this.IT)), () => {
          this.on($, HL.INC_END, $.l(REQ), this.clos($, this.tick("clearIncomingL", ($2, e) => $2.run(this.clearIncomingFn(), $2.cast(this.IT, $2.l(e.a)))), "void", { a: $.l(REQ) }));
        });
      });
    });
  },
} satisfies ThisType<HttpBuilder> & PartMethods;

declare module "../http.js" {
  interface HttpBuilder {
    connectionListenerFn: (typeof httpbServerConnectionPart)["connectionListenerFn"];
    socketOnDataFn: (typeof httpbServerConnectionPart)["socketOnDataFn"];
    onParserExecuteFn: (typeof httpbServerConnectionPart)["onParserExecuteFn"];
    onParserExecuteCommonFn: (typeof httpbServerConnectionPart)["onParserExecuteCommonFn"];
    unconsumeFn: (typeof httpbServerConnectionPart)["unconsumeFn"];
    srvNoop: (typeof httpbServerConnectionPart)["srvNoop"];
    socketOnErrorClosFn: (typeof httpbServerConnectionPart)["socketOnErrorClosFn"];
    socketOnErrorFn: (typeof httpbServerConnectionPart)["socketOnErrorFn"];
    socketOnEndFn: (typeof httpbServerConnectionPart)["socketOnEndFn"];
    socketOnCloseFn: (typeof httpbServerConnectionPart)["socketOnCloseFn"];
    connPushFn: (typeof httpbServerConnectionPart)["connPushFn"];
    connShiftFn: (typeof httpbServerConnectionPart)["connShiftFn"];
    updateOutgoingDataFn: (typeof httpbServerConnectionPart)["updateOutgoingDataFn"];
    socketOnDrainFn: (typeof httpbServerConnectionPart)["socketOnDrainFn"];
    socketOnDrainImplFn: (typeof httpbServerConnectionPart)["socketOnDrainImplFn"];
    socketOnTimeoutFn: (typeof httpbServerConnectionPart)["socketOnTimeoutFn"];
    onServerResponseCloseFn: (typeof httpbServerConnectionPart)["onServerResponseCloseFn"];
    onSocketResumeFn: (typeof httpbServerConnectionPart)["onSocketResumeFn"];
    onSocketPauseFn: (typeof httpbServerConnectionPart)["onSocketPauseFn"];
    resetSocketTimeout: (typeof httpbServerConnectionPart)["resetSocketTimeout"];
    parserOnIncomingFn: (typeof httpbServerConnectionPart)["parserOnIncomingFn"];
    resOnFinishFn: (typeof httpbServerConnectionPart)["resOnFinishFn"];
    clearIncomingFn: (typeof httpbServerConnectionPart)["clearIncomingFn"];
  }
}
