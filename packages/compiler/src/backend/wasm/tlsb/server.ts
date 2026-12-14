/* TlsBuilder part: the server side: a tls.Server's setup and connection
 * listener, securing a socket, the handshake's events, and
 * onServerSocketSecure.
 *
 * Installed on TlsBuilder.prototype by installPart (tls.ts). */
import { I32 } from "../module.js";
import { EV_SECURE } from "../netb/abi.js";
import { NET_LISTS } from "../netb/lists.js";
import { NET_SOCK_HTTP } from "../netb/layout.js";
import { OP_SECURE } from "./abi.js";
import { X_MODE, X_CTX, X_SECURE, X_CTRL, X_SNI, X_PEER, X_HADERR, X_SOCK, X_SRV, TS_CTX } from "./layout.js";
import type { TlsBuilder } from "../tls.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const tlsServerPart = {
  /* ── the server ───────────────────────────────────────────────────── */

  /** A server becomes a tls.Server: its context, and tlsConnectionListener
   * on 'connection'. */
  serverSetupFn(): number {
    return this.fn("serverSetup", [this.srvRef, I32, I32], [], (f, $) => {
      const [V, CTX, HTTPS] = [0, 1, 2];
      $.set(this.srvT, this.tf.V_TLS, $.l(V), $.new_(this.tsT(), $.l(CTX), $.l(HTTPS)));
      this.son($, NET_LISTS.LV_CONN, $.l(V), this.clos($, this.connListenerFn(), "sock", { a: $.l(V) }));
    });
  },

  /** server.on('connection', ...) on a tls.Server: this tier keeps one
   * socket for the raw and the TLS sides, so it is a named fence. */
  connGuardFn(): number {
    return this.fn("connGuard", [this.srvRef], [I32], (f, $) => {
      $.if($.notNull($.get(this.srvT, this.tf.V_TLS, $.l(0))), () => {
        this.fence($, this.lit($, "a 'connection' listener on a tls.Server"));
        $.ret($.i(0));
      });
      $.do($.i(1));
    });
  },

  /** tlsConnectionListener(rawSocket) */
  connListenerFn(): number {
    return this.closFn("tlsConnectionListener", "sock", ($, e, f, arg) => {
      const V = f.local(this.srvRef);
      const X_ = f.local(this.xRef);
      $.put(V, $.cast(this.srvT, $.l(e.a)));
      $.put(X_, $.raw((c) => c.structNewDefault(this.xT())));
      $.set(this.xT(), X_MODE, $.l(X_), $.i(2));
      $.set(this.xT(), X_CTX, $.l(X_), $.get(this.tsT(), TS_CTX, $.cast(this.tsT(), $.get(this.srvT, this.tf.V_TLS, $.l(V)))));
      $.set(this.xT(), X_SOCK, $.l(X_), $.l(arg));
      $.set(this.xT(), X_SRV, $.l(X_), $.l(V));
      $.set(this.sockT, this.tf.S_TLS, $.l(arg), $.l(X_));
      // this.on('error', this._tlsError) and socket.on('error',
      // onSocketTLSError): the TLS server socket's internal 'error'
      // listeners (no tlsClientError listener reaches here).
      this.son($, NET_LISTS.L_ERROR, $.l(arg), this.clos($, this.nopErrFn(), "err", {}));
      $.run(this.secureFn(), $.l(X_));
    });
  },

  nopErrFn(): number {
    return this.closFn("onSocketTLSError", "err", () => {});
  },

  /** The SECURE op for a socket (handle.start() / the server wrap). */
  secureFn(): number {
    return this.fn("secure", [this.xRef], [], (f, $) => {
      const X_ = 0;
      const S = f.local(this.sockRef);
      const BASE = f.local(I32);
      const P = f.local(I32);
      $.put(S, $.get(this.xT(), X_SOCK, $.l(X_)));
      // Socket was destroyed before the connection was established
      $.if($.not($.get(this.sockT, NET_SOCK_HTTP.S_HAS_HANDLE, $.l(S))), () => $.ret());
      this.deps.ensureCapacity(f.c, () => {
        $.do($.add($.mul($.sel(I32, $.isNull($.get(this.xT(), X_SNI, $.l(X_))), $.i(0), $.alen($.get(this.xT(), X_SNI, $.l(X_)))), $.i(2)), $.i(32)));
      });
      this.base($, BASE);
      this.storeU32($, $.l(BASE), $.get(this.xT(), X_CTX, $.l(X_)));
      this.storeU32($, $.add($.l(BASE), $.i(4)), $.sub($.get(this.xT(), X_MODE, $.l(X_)), $.i(1)));
      $.put(P, $.call(this.stageRunFn(), $.add($.l(BASE), $.i(8)), $.get(this.xT(), X_SNI, $.l(X_))));
      $.if($.ne(this.tlsCall($, OP_SECURE, $.l(BASE), $.sub($.l(P), $.l(BASE)), $.get(this.sockT, 0, $.l(S)), $.i(0)), $.i(0)), () => this.trap($));
    });
  },

  /** A TLS event on a socket (netb/deps.ts's hook): `(sock, kind, a, ptr, len)`. */
  eventFn(): number {
    return this.fn("event", [this.sockRef, I32, I32, I32, I32], [], (f, $) => {
      const [S, KIND, A_, PTR] = [0, 1, 2, 3];
      const X_ = f.local(this.xRef);
      const N = f.local(I32);
      const VER = f.local(I32);
      const ERR = f.local(this.errRef);
      $.if($.isNull($.get(this.sockT, this.tf.S_TLS, $.l(S))), () => this.trap($));
      $.put(X_, $.cast(this.xT(), $.get(this.sockT, this.tf.S_TLS, $.l(S))));
      $.if($.eq($.l(KIND), $.i(EV_SECURE)), () => {
        $.if($.ne($.l(A_), $.i(0)), () => this.trap($));
        $.put(VER, this.loadU32($, $.l(PTR)));
        $.put(N, this.loadU32($, $.add($.l(PTR), $.i(4))));
        $.set(this.xT(), X_PEER, $.l(X_), $.call(this.net.bytesAtHelper(), $.add($.l(PTR), $.i(8)), $.l(N)));
        // _finishInit: guard against onhandshakedone after destroy()
        $.if($.not($.get(this.sockT, NET_SOCK_HTTP.S_HAS_HANDLE, $.l(S))), () => $.ret());
        $.set(this.xT(), X_SECURE, $.l(X_), $.i(1));
        // emit('secure')
        $.if($.eq($.get(this.xT(), X_MODE, $.l(X_)), $.i(1)), () => $.run(this.onConnectSecureFn(), $.l(X_), $.l(VER)), () => $.run(this.onServerSecureFn(), $.l(X_)));
        $.ret();
      });
      // TLS_ERROR: ssl.onerror
      $.put(ERR, $.call(this.hostErrFn(), $.l(PTR)));
      $.if($.get(this.xT(), X_HADERR, $.l(X_)), () => $.ret());
      $.set(this.xT(), X_HADERR, $.l(X_), $.i(1));
      // before the handshake: destroy(err); after it, _emitTLSError —
      // and this tier destroys too (SEMANTICS.md S090).
      $.run(this.net.destroyHelper(), $.l(S), $.l(ERR));
    });
  },

  /** onServerSocketSecure */
  onServerSecureFn(): number {
    return this.fn("onServerSecure", [this.xRef], [], (f, $) => {
      const X_ = 0;
      const S = f.local(this.sockRef);
      $.put(S, $.get(this.xT(), X_SOCK, $.l(X_)));
      $.run(this.releaseFn(), $.l(X_));
      $.if($.both($.not($.call(this.net.destroyedHelper(), $.l(S))), $.not($.get(this.xT(), X_CTRL, $.l(X_)))), () => {
        $.set(this.xT(), X_CTRL, $.l(X_), $.i(1));
        $.drop($.call(this.net.emitHelper(this.tf.LV_SECCONN), $.get(this.xT(), X_SRV, $.l(X_)), $.l(S)));
      });
    });
  },
} satisfies ThisType<TlsBuilder> & PartMethods;

declare module "../tls.js" {
  interface TlsBuilder {
    serverSetupFn: (typeof tlsServerPart)["serverSetupFn"];
    connGuardFn: (typeof tlsServerPart)["connGuardFn"];
    connListenerFn: (typeof tlsServerPart)["connListenerFn"];
    nopErrFn: (typeof tlsServerPart)["nopErrFn"];
    secureFn: (typeof tlsServerPart)["secureFn"];
    eventFn: (typeof tlsServerPart)["eventFn"];
    onServerSecureFn: (typeof tlsServerPart)["onServerSecureFn"];
  }
}
