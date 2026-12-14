/* HttpBuilder part: a ClientRequest's socket and response: the socket's
 * data / end / close / error listeners, parserOnIncomingClient,
 * responseOnEnd, requestOnFinish, the keep-alive hand-back, and
 * destroy.
 *
 * Installed on HttpBuilder.prototype by installPart (http.ts). */
import { A, type X } from "../asm.js";
import { I32 } from "../module.js";
import { NET_LISTS } from "../netb/lists.js";
import { NET_SOCK_HTTP } from "../netb/layout.js";
import {
  EQ_REF,
  I_SOCK,
  I_COMPLETE,
  I_STATUS,
  I_ABORTED,
  I_UPGRADE,
  I_SKIP,
  I_REQ,
  O_OD,
  O_OD_N,
  O_DESTROYED,
  O_KEEPALIVE,
  O_CLOSED,
  O_SOCKET,
  C_METHOD,
  C_ENDED,
  C_RES,
  C_ABORTED,
  C_TIMEOUTCB,
  C_UPGRADEORCONNECT,
  C_ERROR,
  P_SOCK,
  P_INCOMING,
} from "./layout.js";
import { HL } from "./lists.js";
import type { HttpBuilder } from "../http.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const httpbClientSocketPart = {
  /** The socket's ClientRequest (socket._httpMessage). */
  sockReq($: A, s: X): X {
    return $.cast(this.CT, $.get(this.sockT, NET_SOCK_HTTP.S_HTTPMSG, s));
  },

  /** socketOnData (the client's, this = socket) */
  cliSocketOnDataFn(): number {
    return this.closFn("cliSocketOnData", "data", ($, e, f, arg) => {
      const S = f.local(this.sockRef);
      const Q = f.local(this.creqRef());
      const P = f.local(this.parserRef());
      const R = f.local(I32);
      const INC = f.local(this.incRef());
      $.put(S, $.cast(this.sockT, $.l(e.a)));
      $.put(Q, this.sockReq($, $.l(S)));
      $.put(P, $.cast(this.PT, $.get(this.sockT, NET_SOCK_HTTP.S_PARSER, $.l(S))));
      $.put(R, $.call(this.executeFn(), $.l(P), $.l(arg)));
      $.if($.eq($.l(R), $.i(-1)), () => $.ret());
      $.if($.eq($.l(R), $.i(-2)), () => {
        $.run(this.freeParserFn(), $.l(P), $.l(Q), $.l(S));
        this.soff($, NET_LISTS.L_DATA, $.l(S), this.hcli($, $.l(S), 0));
        this.soff($, NET_LISTS.L_END, $.l(S), this.hcli($, $.l(S), 1));
        $.run(this.net.destroyHelper(), $.l(S), $.nul(this.deps.errType()));
        $.set(this.sockT, NET_SOCK_HTTP.S_HADERR, $.get(this.OT, O_SOCKET, $.l(Q)), $.i(1));
        this.emit($, HL.OUT_ERROR, $.l(Q), $.g(this.parseErrGlobal()));
        $.ret();
      });
      $.put(INC, $.get(this.PT, P_INCOMING, $.l(P)));
      $.if($.andThen($.notNull($.l(INC)), $.eq($.get(this.IT, I_UPGRADE, $.l(INC)), $.i(1))), () => {
        // Upgrade / CONNECT: no 'upgrade' / 'connect' listener can exist
        // here, so the socket is destroyed.
        $.set(this.CT, C_RES, $.l(Q), $.l(INC));
        this.soff($, NET_LISTS.L_DATA, $.l(S), this.hcli($, $.l(S), 0));
        this.soff($, NET_LISTS.L_END, $.l(S), this.hcli($, $.l(S), 1));
        this.soff($, NET_LISTS.L_DRAIN, $.l(S), this.hcli($, $.l(S), 4));
        $.if($.get(this.CT, C_TIMEOUTCB, $.l(Q)), () => this.soff($, NET_LISTS.L_TIMEOUT, $.l(S), this.hcli($, $.l(S), 6)));
        this.soff($, NET_LISTS.L_TIMEOUT, $.l(S), this.hcli($, $.l(S), 5));
        $.drop($.call(this.finishFn(), $.l(P)));
        this.excReturn($);
        $.run(this.freeParserFn(), $.l(P), $.l(Q), $.l(S));
        $.run(this.net.destroyHelper(), $.l(S), $.nul(this.deps.errType()));
        $.ret();
      });
      $.if(
        $.andThen(
          $.notNull($.l(INC)),
          $.both($.get(this.IT, I_COMPLETE, $.l(INC)), $.not($.call(this.statusIsInformationalFn(), $.get(this.IT, I_STATUS, $.l(INC))))),
        ),
        () => {
          this.soff($, NET_LISTS.L_DATA, $.l(S), this.hcli($, $.l(S), 0));
          this.soff($, NET_LISTS.L_END, $.l(S), this.hcli($, $.l(S), 1));
          this.soff($, NET_LISTS.L_DRAIN, $.l(S), this.hcli($, $.l(S), 4));
          $.run(this.freeParserFn(), $.l(P), $.l(Q), $.l(S));
        },
      );
    });
  },

  statusIsInformationalFn(): number {
    return this.fn("statusIsInformational", [I32], [I32], (f, $) => {
      $.do($.both($.both($.lt($.l(0), $.i(200)), $.ge($.l(0), $.i(100))), $.ne($.l(0), $.i(101))));
    });
  },

  /** socketOnEnd (the client's) */
  cliSocketOnEndFn(): number {
    return this.tick("cliSocketOnEnd", ($, e, f) => {
      const S = f.local(this.sockRef);
      const Q = f.local(this.creqRef());
      const P = f.local(EQ_REF);
      $.put(S, $.cast(this.sockT, $.l(e.a)));
      $.put(Q, this.sockReq($, $.l(S)));
      $.put(P, $.get(this.sockT, NET_SOCK_HTTP.S_PARSER, $.l(S)));
      $.if($.both($.isNull($.get(this.CT, C_RES, $.l(Q))), $.not($.get(this.sockT, NET_SOCK_HTTP.S_HADERR, $.get(this.OT, O_SOCKET, $.l(Q))))), () => {
        $.set(this.sockT, NET_SOCK_HTTP.S_HADERR, $.get(this.OT, O_SOCKET, $.l(Q)), $.i(1));
        this.emit($, HL.OUT_ERROR, $.l(Q), this.connReset($, "socket hang up"));
        this.excReturn($);
      });
      $.if($.notNull($.l(P)), () => {
        $.drop($.call(this.finishFn(), $.cast(this.PT, $.l(P))));
        this.excReturn($);
        $.run(this.freeParserFn(), $.cast(this.PT, $.l(P)), $.l(Q), $.l(S));
      });
      $.run(this.net.destroyHelper(), $.l(S), $.nul(this.deps.errType()));
    });
  },

  /** socketCloseListener (this = socket) */
  socketCloseListenerFn(): number {
    return this.tick("socketCloseListener", ($, e, f) => {
      const S = f.local(this.sockRef);
      const Q = f.local(this.creqRef());
      const P = f.local(EQ_REF);
      const RES = f.local(this.incRef());
      $.put(S, $.cast(this.sockT, $.l(e.a)));
      $.put(Q, this.sockReq($, $.l(S)));
      $.put(P, $.get(this.sockT, NET_SOCK_HTTP.S_PARSER, $.l(S)));
      $.put(RES, $.get(this.CT, C_RES, $.l(Q)));
      $.set(this.OT, O_DESTROYED, $.l(Q), $.i(1));
      $.if($.notNull($.l(RES)), () => {
        $.if($.not($.get(this.IT, I_COMPLETE, $.l(RES))), () => {
          $.run(this.incDestroyFn(), $.l(RES), this.connReset($, "aborted"));
          this.excReturn($);
        });
        $.set(this.OT, O_CLOSED, $.l(Q), $.i(1));
        this.emit($, HL.OUT_CLOSE, $.l(Q));
        this.excReturn($);
        $.if($.both($.not($.get(this.IT, I_ABORTED, $.l(RES))), $.call(this.incReadableFn(), $.l(RES))), () => {
          $.run(this.incPushNullFn(), $.l(RES));
        });
      }, () => {
        $.if($.not($.get(this.sockT, NET_SOCK_HTTP.S_HADERR, $.get(this.OT, O_SOCKET, $.l(Q)))), () => {
          $.set(this.sockT, NET_SOCK_HTTP.S_HADERR, $.get(this.OT, O_SOCKET, $.l(Q)), $.i(1));
          this.emit($, HL.OUT_ERROR, $.l(Q), this.connReset($, "socket hang up"));
          this.excReturn($);
        });
        $.set(this.OT, O_CLOSED, $.l(Q), $.i(1));
        this.emit($, HL.OUT_CLOSE, $.l(Q));
        this.excReturn($);
      });
      $.set(this.OT, O_OD, $.l(Q), $.nul(this.odArrT));
      $.set(this.OT, O_OD_N, $.l(Q), $.i(0));
      $.if($.notNull($.l(P)), () => {
        $.drop($.call(this.finishFn(), $.cast(this.PT, $.l(P))));
        this.excReturn($);
        $.run(this.freeParserFn(), $.cast(this.PT, $.l(P)), $.l(Q), $.l(S));
      });
    });
  },

  /** socketErrorListener(err) (this = socket) */
  socketErrorListenerFn(): number {
    return this.closFn("socketErrorListener", "err", ($, e, f, arg) => {
      const S = f.local(this.sockRef);
      const M = f.local(EQ_REF);
      const P = f.local(EQ_REF);
      $.put(S, $.cast(this.sockT, $.l(e.a)));
      $.put(M, $.get(this.sockT, NET_SOCK_HTTP.S_HTTPMSG, $.l(S)));
      $.if($.notNull($.l(M)), () => {
        $.set(this.sockT, NET_SOCK_HTTP.S_HADERR, $.l(S), $.i(1));
        this.emit($, HL.OUT_ERROR, $.cast(this.OT, $.l(M)), $.l(arg));
        this.excReturn($);
      });
      $.put(P, $.get(this.sockT, NET_SOCK_HTTP.S_PARSER, $.l(S)));
      $.if($.notNull($.l(P)), () => {
        $.drop($.call(this.finishFn(), $.cast(this.PT, $.l(P))));
        this.excReturn($);
        $.run(this.freeParserFn(), $.cast(this.PT, $.l(P)), $.l(M), $.l(S));
      });
      this.soff($, NET_LISTS.L_DATA, $.l(S), this.hcli($, $.l(S), 0));
      this.soff($, NET_LISTS.L_END, $.l(S), this.hcli($, $.l(S), 1));
      $.run(this.net.destroyHelper(), $.l(S), $.nul(this.deps.errType()));
    });
  },

  /** parserOnIncomingClient(res, shouldKeepAlive) (this = parser) */
  parserOnIncomingClientFn(): number {
    return this.fn("parserOnIncomingClient", [this.parserRef(), this.incRef(), I32], [I32], (f, $) => {
      const [P, RES, KEEP] = [0, 1, 2];
      const CT = this.CT;
      const IT = this.IT;
      const S = f.local(this.sockRef);
      const Q = f.local(this.creqRef());
      const R = f.local(I32);
      $.put(S, $.get(this.PT, P_SOCK, $.l(P)));
      $.put(Q, this.sockReq($, $.l(S)));
      $.if($.notNull($.get(CT, C_RES, $.l(Q))), () => {
        $.run(this.net.destroyHelper(), $.l(S), $.nul(this.deps.errType()));
        $.if($.notNull($.get(this.sockT, NET_SOCK_HTTP.S_PARSER, $.l(S))), () => {
          const sp = $.cast(this.PT, $.get(this.sockT, NET_SOCK_HTTP.S_PARSER, $.l(S)));
          $.set(this.PT, P_INCOMING, sp, $.get(CT, C_RES, $.l(Q)));
          $.set(IT, I_SKIP, $.get(CT, C_RES, $.l(Q)), $.i(1));
        });
        $.ret($.i(0));
      });
      $.set(CT, C_RES, $.l(Q), $.l(RES));
      $.if($.eq($.get(IT, I_UPGRADE, $.l(RES)), $.i(1)), () => $.ret($.i(2)));
      $.if(this.streq($, $.get(CT, C_METHOD, $.l(Q)), this.lit($, "CONNECT")), () => {
        $.set(IT, I_UPGRADE, $.l(RES), $.i(1));
        $.ret($.i(2));
      });
      $.if($.call(this.statusIsInformationalFn(), $.get(IT, I_STATUS, $.l(RES))), () => {
        // 'continue' / 'information': no listener can exist here.
        $.set(CT, C_RES, $.l(Q), $.nul(IT));
        $.ret($.i(1));
      });
      $.if($.both($.both($.get(this.OT, O_KEEPALIVE, $.l(Q)), $.not($.l(KEEP))), $.not($.get(CT, C_UPGRADEORCONNECT, $.l(Q)))), () =>
        $.set(this.OT, O_KEEPALIVE, $.l(Q), $.i(0)),
      );
      $.set(CT, C_RES, $.l(Q), $.l(RES));
      $.set(IT, I_REQ, $.l(RES), $.l(Q));
      this.on($, HL.INC_END, $.l(RES), this.clos($, this.responseOnEndFn(), "void", { a: $.l(RES) }));
      this.on($, HL.OUT_FINISH, $.l(Q), this.clos($, this.requestOnFinishFn(), "void", { a: $.l(Q) }));
      this.son($, NET_LISTS.L_TIMEOUT, $.l(S), this.hcli($, $.l(S), 5));
      $.if($.get(CT, C_ABORTED, $.l(Q)), () => $.run(this.incDumpFn(), $.l(RES)), () => {
        $.put(R, $.call(this.emitFn(HL.CREQ_RESPONSE), $.l(Q), $.l(RES)));
        this.excReturn($, $.i(0));
        $.if($.not($.l(R)), () => $.run(this.incDumpFn(), $.l(RES)));
      });
      $.if(this.streq($, $.get(CT, C_METHOD, $.l(Q)), this.lit($, "HEAD")), () => $.ret($.i(1)));
      $.if($.eq($.get(IT, I_STATUS, $.l(RES)), $.i(304)), () => {
        $.set(IT, I_COMPLETE, $.l(RES), $.i(1));
        $.ret($.i(1));
      });
      $.do($.i(0));
    });
  },

  /** responseOnEnd (this = res) */
  responseOnEndFn(): number {
    return this.tick("responseOnEnd", ($, e, f) => {
      const RES = f.local(this.incRef());
      const Q = f.local(this.creqRef());
      const S = f.local(this.sockRef);
      $.put(RES, $.cast(this.IT, $.l(e.a)));
      $.put(Q, $.cast(this.CT, $.get(this.IT, I_REQ, $.l(RES))));
      $.put(S, $.get(this.OT, O_SOCKET, $.l(Q)));
      $.if($.notNull($.l(S)), () => {
        $.if($.get(this.CT, C_TIMEOUTCB, $.l(Q)), () => this.soff($, NET_LISTS.L_TIMEOUT, $.l(S), this.hcli($, $.l(S), 6)));
        this.soff($, NET_LISTS.L_TIMEOUT, $.l(S), this.hcli($, $.l(S), 5));
      });
      $.set(this.CT, C_ENDED, $.l(Q), $.i(1));
      $.if($.not($.get(this.OT, O_KEEPALIVE, $.l(Q))), () => {
        $.if($.call(this.net.writableGetterHelper(), $.l(S)), () => $.run(this.net.destroySoonHelper(), $.l(S)));
      }, () => {
        $.if($.both($.call(this.outWritableFinishedFn(), $.l(Q)), $.not($.get(this.IT, I_ABORTED, $.l(RES)))), () => $.run(this.responseKeepAliveFn(), $.l(Q)));
      });
    });
  },

  /** requestOnFinish (this = req) */
  requestOnFinishFn(): number {
    return this.tick("requestOnFinish", ($, e) => {
      const q = $.cast(this.CT, $.l(e.a));
      $.if($.both($.both($.get(this.OT, O_KEEPALIVE, q), $.get(this.CT, C_ENDED, q)), $.not($.get(this.OT, O_DESTROYED, q))), () =>
        $.run(this.responseKeepAliveFn(), q),
      );
    });
  },

  /** responseKeepAlive(req) */
  responseKeepAliveFn(): number {
    return this.fn("responseKeepAlive", [this.creqRef()], [], (f, $) => {
      const Q = 0;
      const S = f.local(this.sockRef);
      $.put(S, $.get(this.OT, O_SOCKET, $.l(Q)));
      $.if($.get(this.CT, C_TIMEOUTCB, $.l(Q)), () => {
        // socket.setTimeout(0, req.timeoutCb)
        $.run(this.net.setTimeoutHelper(), $.l(S), $.d(0));
        this.soff($, NET_LISTS.L_TIMEOUT, $.l(S), this.hcli($, $.l(S), 6));
        $.set(this.CT, C_TIMEOUTCB, $.l(Q), $.i(0));
      });
      this.soff($, NET_LISTS.L_CLOSE, $.l(S), this.hcli($, $.l(S), 2));
      this.soff($, NET_LISTS.L_ERROR, $.l(S), this.hcli($, $.l(S), 3));
      this.soff($, NET_LISTS.L_DATA, $.l(S), this.hcli($, $.l(S), 0));
      this.soff($, NET_LISTS.L_END, $.l(S), this.hcli($, $.l(S), 1));
      this.nextTick($, this.tick("emitFreeNT", ($2, e) => {
        const q = $2.cast(this.CT, $2.l(e.a));
        $2.set(this.OT, O_CLOSED, q, $2.i(1));
        this.emit($2, HL.OUT_CLOSE, q);
        this.excReturn($2);
        $2.if($2.notNull($2.get(this.OT, O_SOCKET, q)), () => $2.drop(this.semit($2, NET_LISTS.L_FREE, $2.get(this.OT, O_SOCKET, q))));
      }), { a: $.l(Q) });
      $.set(this.OT, O_DESTROYED, $.l(Q), $.i(1));
      $.if($.notNull($.get(this.CT, C_RES, $.l(Q))), () => $.set(this.IT, I_SOCK, $.get(this.CT, C_RES, $.l(Q)), $.nul(this.sockT)));
    });
  },

  /** ClientRequest.prototype.destroy(err) */
  clientDestroyFn(): number {
    return this.fn("clientDestroy", [this.creqRef(), this.errRef], [], (f, $) => {
      const [Q, ERR] = [0, 1];
      $.if($.get(this.OT, O_DESTROYED, $.l(Q)), () => $.ret());
      $.set(this.OT, O_DESTROYED, $.l(Q), $.i(1));
      $.if($.notNull($.get(this.CT, C_RES, $.l(Q))), () => $.run(this.incDumpFn(), $.get(this.CT, C_RES, $.l(Q))));
      $.set(this.CT, C_ERROR, $.l(Q), $.l(ERR));
      $.if($.notNull($.get(this.OT, O_SOCKET, $.l(Q))), () => $.run(this.net.destroyHelper(), $.get(this.OT, O_SOCKET, $.l(Q)), $.l(ERR)));
    });
  },
} satisfies ThisType<HttpBuilder> & PartMethods;

declare module "../http.js" {
  interface HttpBuilder {
    sockReq: (typeof httpbClientSocketPart)["sockReq"];
    cliSocketOnDataFn: (typeof httpbClientSocketPart)["cliSocketOnDataFn"];
    statusIsInformationalFn: (typeof httpbClientSocketPart)["statusIsInformationalFn"];
    cliSocketOnEndFn: (typeof httpbClientSocketPart)["cliSocketOnEndFn"];
    socketCloseListenerFn: (typeof httpbClientSocketPart)["socketCloseListenerFn"];
    socketErrorListenerFn: (typeof httpbClientSocketPart)["socketErrorListenerFn"];
    parserOnIncomingClientFn: (typeof httpbClientSocketPart)["parserOnIncomingClientFn"];
    responseOnEndFn: (typeof httpbClientSocketPart)["responseOnEndFn"];
    requestOnFinishFn: (typeof httpbClientSocketPart)["requestOnFinishFn"];
    responseKeepAliveFn: (typeof httpbClientSocketPart)["responseKeepAliveFn"];
    clientDestroyFn: (typeof httpbClientSocketPart)["clientDestroyFn"];
  }
}
