/* HttpBuilder part: http.Server (lib/_http_server.js): the constructor,
 * the 'request' listener, the connections tracking and its checks,
 * and close / closeIdleConnections / closeAllConnections.
 *
 * Installed on HttpBuilder.prototype by installPart (http.ts). */
import { A, type X } from "../asm.js";
import { F64, I32 } from "../module.js";
import { NET_LISTS } from "../netb/lists.js";
import { NET_SOCK_HTTP, NET_SRV_HTTP } from "../netb/layout.js";
import {
  EQ_REF,
  O_FINISHED,
  H_REQTIMEOUT,
  H_HDRTIMEOUT,
  H_CHECKINTERVAL,
  H_CHECKID,
  H_CONNS,
  H_CONNS_N,
  P_HDRSDONE,
  P_LASTSTART,
  P_INALL,
  P_INACTIVE,
  P_SOCK,
  P_SEQ,
} from "./layout.js";
import { HL } from "./lists.js";
import type { HttpBuilder } from "../http.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const httpbServerPart = {
  /* ── http.Server (lib/_http_server.js) ───────────────────────────── */
  /** new Server([requestListener]) — storeHTTPOptions over no options, the
   * net.Server ({ allowHalfOpen: true, noDelay: true }), the 'request'
   * listener, and the 'connection' / 'listening' listeners. */
  serverNewFn(): number {
    return this.serverNewImpl(false);
  },

  /** INC-29 U4: https.Server — the http server over a tls.Server: the
   * connection listener runs on 'secureConnection', allowHalfOpen is
   * net.Server's false and noDelay https's true. */
  serverNewSecureFn(): number {
    return this.serverNewImpl(true);
  },

  serverNewImpl(secure: boolean): number {
    return this.fn(secure ? "serverNewSecure" : "serverNew", [EQ_REF], [this.srvRef], (f, $) => {
      const CB = 0;
      const V = f.local(this.srvRef);
      const H = f.local(this.hsrvRef());
      const c = f.c;
      $.put(V, $.call(this.net.srvNewHelper()));
      // storeHTTPOptions
      c.refNull(this.entArrT);
      c.i32Const(0);
      c.f64Const(0); // H_TIMEOUT (this.timeout = 0)
      c.f64Const(5000); // H_KATIMEOUT
      c.f64Const(1000); // H_KABUFFER
      c.f64Const(300000); // H_REQTIMEOUT
      c.f64Const(60000); // H_HDRTIMEOUT
      c.f64Const(30000); // H_CHECKINTERVAL
      c.f64Const(0); // H_CHECKID
      c.i32Const(1); // H_REQUIREHOST
      c.i32Const(-1); // H_JOINDUP
      c.i32Const(-1); // H_MAXHEADERS (null)
      c.f64Const(0); // H_MAXREQPERSOCK
      c.i32Const(0); // H_HALFOPEN (httpAllowHalfOpen)
      c.refNull(this.eqArrT); // H_CONNS
      c.i32Const(0);
      c.i32Const(0); // H_REJECTNONSTD
      c.localGet(V); // H_SRV
      c.i32Const(0); // H_SEQ
      c.structNew(this.HT);
      c.localSet(H);
      $.set(this.srvT, NET_SRV_HTTP.V_HTTP, $.l(V), $.l(H));
      $.set(this.srvT, NET_SRV_HTTP.V_HALFOPEN, $.l(V), $.i(secure ? 0 : 1));
      $.set(this.srvT, NET_SRV_HTTP.V_NODELAY, $.l(V), $.i(1));
      $.if($.notNull($.l(CB)), () => this.on($, HL.SRV_REQUEST, $.l(H), $.l(CB)));
      this.son($, secure ? this.net.tlsFields().LV_SECCONN : NET_LISTS.LV_CONN, $.l(V), this.clos($, this.connectionListenerFn(), "sock", { a: $.l(V) }));
      this.son($, NET_LISTS.LV_LISTENING, $.l(V), this.clos($, this.setupConnectionsTrackingFn(), "void", { a: $.l(V) }));
      $.do($.l(V));
    });
  },

  /** The http state of an http server (null for a plain net.Server). */
  hsrvOf($: A, srv: X): X {
    return $.cast(this.HT, $.get(this.srvT, NET_SRV_HTTP.V_HTTP, srv));
  },

  /** server.on('request', listener) */
  serverOnRequest($: A, srv: X, clos: X, once: boolean): void {
    $.if($.notNull($.get(this.srvT, NET_SRV_HTTP.V_HTTP, srv)), () => this.on($, HL.SRV_REQUEST, this.hsrvOf($, srv), clos, once));
  },

  /** setupConnectionsTracking (a 'listening' listener, this = server). */
  setupConnectionsTrackingFn(): number {
    return this.tick("setupConnectionsTracking", ($, e, f) => {
      const V = f.local(this.srvRef);
      const H = f.local(this.hsrvRef());
      $.put(V, $.cast(this.srvT, $.l(e.a)));
      $.put(H, this.hsrvOf($, $.l(V)));
      $.if($.isNull($.get(this.HT, H_CONNS, $.l(H))), () => $.set(this.HT, H_CONNS, $.l(H), $.anew(this.eqArrT, $.i(4))));
      $.if($.dne($.get(this.HT, H_CHECKID, $.l(H)), $.d(0)), () => $.run(this.deps.clearTimer(), $.get(this.HT, H_CHECKID, $.l(H))));
      $.set(this.HT, H_CHECKID, $.l(H), $.call(
        this.deps.unrefTimer(),
        $.call(this.deps.setInterval(), $.cast(this.deps.voidClos().clos, this.clos($, this.checkConnectionsFn(), "void", { a: $.l(H) })), $.get(this.HT, H_CHECKINTERVAL, $.l(H))),
      ));
    });
  },

  /** checkConnections (this = server) */
  checkConnectionsFn(): number {
    return this.tick("checkConnections", ($, e, f) => {
      const H = f.local(this.hsrvRef());
      const HT = this.HT;
      const NOW = f.local(F64);
      const HD = f.local(F64);
      const RD = f.local(F64);
      const HTO = f.local(F64);
      const RTO = f.local(F64);
      const SNAP = f.local(this.ref(this.eqArrT));
      const N = f.local(I32);
      const I = f.local(I32);
      const P = f.local(this.parserRef());
      const T = f.local(F64);
      $.put(H, $.cast(HT, $.l(e.a)));
      $.put(HTO, $.get(HT, H_HDRTIMEOUT, $.l(H)));
      $.put(RTO, $.get(HT, H_REQTIMEOUT, $.l(H)));
      $.if($.both($.deq($.l(HTO), $.d(0)), $.deq($.l(RTO), $.d(0))), () => $.ret());
      // ConnectionsList::Expired
      $.if($.both($.dgt($.l(RTO), $.d(0)), $.dgt($.l(HTO), $.l(RTO))), () => {
        $.put(T, $.l(HTO));
        $.put(HTO, $.l(RTO));
        $.put(RTO, $.l(T));
      });
      $.put(NOW, $.call(this.deps.now()));
      $.put(HD, $.sel(F64, $.both($.dgt($.l(HTO), $.d(0)), $.dgt($.l(NOW), $.l(HTO))), $.dsub($.l(NOW), $.l(HTO)), $.d(0)));
      $.put(RD, $.sel(F64, $.both($.dgt($.l(RTO), $.d(0)), $.dgt($.l(NOW), $.l(RTO))), $.dsub($.l(NOW), $.l(RTO)), $.d(0)));
      $.if($.both($.deq($.l(HD), $.d(0)), $.deq($.l(RD), $.d(0))), () => $.ret());
      // Active connections in comparator order (start time, then order).
      $.put(SNAP, $.call(this.connsSortedFn(), $.l(H), $.i(1)));
      $.put(N, $.alen($.l(SNAP)));
      $.for(I, $.i(0), $.l(N), () => {
        $.put(P, $.cast(this.PT, $.aget(this.eqArrT, $.l(SNAP), $.l(I))));
        const start = $.get(this.PT, P_LASTSTART, $.l(P));
        $.if(
          $.or(
            $.both($.both($.not($.get(this.PT, P_HDRSDONE, $.l(P))), $.dgt($.l(HD), $.d(0))), $.dlt(start, $.l(HD))),
            $.both($.dgt($.l(RD), $.d(0)), $.dlt(start, $.l(RD))),
          ),
          () => {
            $.set(this.PT, P_INACTIVE, $.l(P), $.i(0));
            $.if($.notNull($.get(this.PT, P_SOCK, $.l(P))), () => {
              // onRequestTimeout(socket)
              $.run(this.socketOnErrorFn(), $.get(this.PT, P_SOCK, $.l(P)), this.err($, "%Error", this.lit($, "Request timeout"), "ERR_HTTP_REQUEST_TIMEOUT"));
              this.excReturn($);
            });
          },
        );
      });
    });
  },

  /** The server's connections in std::set order: idle ones (start 0)
   * first in creation order, then by start time. `active` 1 = only the
   * active set, 0 = all, 2 = only the idle ones. */
  connsSortedFn(): number {
    return this.fn("connsSorted", [this.hsrvRef(), I32], [this.ref(this.eqArrT)], (f, $) => {
      const [H, MODE] = [0, 1];
      const HT = this.HT;
      const OUT = f.local(this.ref(this.eqArrT));
      const N = f.local(I32);
      const I = f.local(I32);
      const J = f.local(I32);
      const P = f.local(this.parserRef());
      const Q = f.local(this.parserRef());
      const T = f.local(EQ_REF);
      const arr = $.get(HT, H_CONNS, $.l(H));
      $.if($.isNull(arr), () => $.ret($.anew(this.eqArrT, $.i(0))));
      $.put(OUT, $.anew(this.eqArrT, $.get(HT, H_CONNS_N, $.l(H))));
      $.for(I, $.i(0), $.get(HT, H_CONNS_N, $.l(H)), () => {
        $.put(P, $.cast(this.PT, $.aget(this.eqArrT, arr, $.l(I))));
        const inAll = $.get(this.PT, P_INALL, $.l(P));
        const idle = $.deq($.get(this.PT, P_LASTSTART, $.l(P)), $.d(0));
        $.if(
          $.sel(I32, $.eq($.l(MODE), $.i(1)), $.get(this.PT, P_INACTIVE, $.l(P)), $.sel(I32, $.eq($.l(MODE), $.i(2)), $.both(inAll, idle), inAll)),
          () => {
            $.aset(this.eqArrT, $.l(OUT), $.l(N), $.l(P));
            $.put(N, $.add($.l(N), $.i(1)));
          },
        );
      });
      // insertion sort by (idle first by order, then start time, order)
      $.for(I, $.i(1), $.l(N), () => {
        $.put(J, $.l(I));
        $.while($.gt($.l(J), $.i(0)), () => {
          $.put(P, $.cast(this.PT, $.aget(this.eqArrT, $.l(OUT), $.sub($.l(J), $.i(1)))));
          $.put(Q, $.cast(this.PT, $.aget(this.eqArrT, $.l(OUT), $.l(J))));
          const ps = $.get(this.PT, P_LASTSTART, $.l(P));
          const qs = $.get(this.PT, P_LASTSTART, $.l(Q));
          // Q < P ?
          const less = $.sel(
            I32,
            $.both($.deq(qs, $.d(0)), $.deq(ps, $.d(0))),
            $.lt($.get(this.PT, P_SEQ, $.l(Q)), $.get(this.PT, P_SEQ, $.l(P))),
            $.sel(I32, $.deq(qs, $.d(0)), $.i(1), $.sel(I32, $.deq(ps, $.d(0)), $.i(0), $.dlt(qs, ps))),
          );
          $.if($.not(less), () => $.put(J, $.i(0)), () => {
            $.put(T, $.aget(this.eqArrT, $.l(OUT), $.l(J)));
            $.aset(this.eqArrT, $.l(OUT), $.l(J), $.aget(this.eqArrT, $.l(OUT), $.sub($.l(J), $.i(1))));
            $.aset(this.eqArrT, $.l(OUT), $.sub($.l(J), $.i(1)), $.l(T));
            $.put(J, $.sub($.l(J), $.i(1)));
          });
        });
      });
      // Trim to n.
      $.put(T, $.l(OUT));
      $.put(OUT, $.anew(this.eqArrT, $.l(N)));
      $.do($.l(OUT), $.i(0), $.cast(this.eqArrT, $.l(T)), $.i(0), $.l(N));
      f.c.arrayCopy(this.eqArrT, this.eqArrT);
      $.do($.l(OUT));
    });
  },

  /** httpServerPreClose(server): closeIdleConnections, clearInterval. */
  preCloseFn(): number {
    return this.fn("httpServerPreClose", [this.srvRef], [], (f, $) => {
      const V = 0;
      const H = f.local(this.hsrvRef());
      $.put(H, this.hsrvOf($, $.l(V)));
      $.run(this.closeIdleConnectionsFn(), $.l(H));
      $.if($.dne($.get(this.HT, H_CHECKID, $.l(H)), $.d(0)), () => $.run(this.deps.clearTimer(), $.get(this.HT, H_CHECKID, $.l(H))));
    });
  },

  /** Server.prototype.closeIdleConnections */
  closeIdleConnectionsFn(): number {
    return this.fn("closeIdleConnections", [this.hsrvRef()], [], (f, $) => {
      const H = 0;
      const SNAP = f.local(this.ref(this.eqArrT));
      const I = f.local(I32);
      const S = f.local(this.sockRef);
      const M = f.local(EQ_REF);
      $.if($.isNull($.get(this.HT, H_CONNS, $.l(H))), () => $.ret());
      $.put(SNAP, $.call(this.connsSortedFn(), $.l(H), $.i(2)));
      $.for(I, $.i(0), $.alen($.l(SNAP)), () => {
        $.put(S, $.get(this.PT, P_SOCK, $.cast(this.PT, $.aget(this.eqArrT, $.l(SNAP), $.l(I)))));
        $.if($.notNull($.l(S)), () => {
          $.put(M, $.get(this.sockT, NET_SOCK_HTTP.S_HTTPMSG, $.l(S)));
          $.if($.andThen($.notNull($.l(M)), $.not($.get(this.OT, O_FINISHED, $.cast(this.OT, $.l(M))))), () => {}, () => {
            $.run(this.net.destroyHelper(), $.l(S), $.nul(this.deps.errType()));
          });
        });
      });
    });
  },

  /** Server.prototype.closeAllConnections */
  closeAllConnectionsFn(): number {
    return this.fn("closeAllConnections", [this.hsrvRef()], [], (f, $) => {
      const H = 0;
      const SNAP = f.local(this.ref(this.eqArrT));
      const I = f.local(I32);
      const S = f.local(this.sockRef);
      $.if($.isNull($.get(this.HT, H_CONNS, $.l(H))), () => $.ret());
      $.put(SNAP, $.call(this.connsSortedFn(), $.l(H), $.i(0)));
      $.for(I, $.i(0), $.alen($.l(SNAP)), () => {
        $.put(S, $.get(this.PT, P_SOCK, $.cast(this.PT, $.aget(this.eqArrT, $.l(SNAP), $.l(I)))));
        $.if($.notNull($.l(S)), () => $.run(this.net.destroyHelper(), $.l(S), $.nul(this.deps.errType())));
      });
    });
  },
} satisfies ThisType<HttpBuilder> & PartMethods;

declare module "../http.js" {
  interface HttpBuilder {
    serverNewFn: (typeof httpbServerPart)["serverNewFn"];
    serverNewSecureFn: (typeof httpbServerPart)["serverNewSecureFn"];
    serverNewImpl: (typeof httpbServerPart)["serverNewImpl"];
    hsrvOf: (typeof httpbServerPart)["hsrvOf"];
    serverOnRequest: (typeof httpbServerPart)["serverOnRequest"];
    setupConnectionsTrackingFn: (typeof httpbServerPart)["setupConnectionsTrackingFn"];
    checkConnectionsFn: (typeof httpbServerPart)["checkConnectionsFn"];
    connsSortedFn: (typeof httpbServerPart)["connsSortedFn"];
    preCloseFn: (typeof httpbServerPart)["preCloseFn"];
    closeIdleConnectionsFn: (typeof httpbServerPart)["closeIdleConnectionsFn"];
    closeAllConnectionsFn: (typeof httpbServerPart)["closeAllConnectionsFn"];
  }
}
