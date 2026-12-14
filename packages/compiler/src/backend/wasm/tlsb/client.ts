/* TlsBuilder part: the client side: onConnectSecure, the held write and
 * its release, onConnectEnd, _start, tls.connect and the https Agent's
 * dial, and the TLSSocket members authorized and authorizationError.
 *
 * Installed on TlsBuilder.prototype by installPart (tls.ts). */
import { A, type X } from "../asm.js";
import { F64, I32 } from "../module.js";
import { NET_LISTS } from "../netb/lists.js";
import { NET_SOCK_HTTP } from "../netb/layout.js";
import { OP_CTX_ADD_CA, OP_SYSTEM_CA } from "./abi.js";
import { VERIFY } from "./verify.js";
import {
  EQ_HEAP,
  K_BOOL,
  K_NUM,
  K_STR,
  K_OBJ,
  K_UNDEF,
  K_FUNC,
  X_CTRL,
  X_AUTH,
  X_AUTHERR,
  X_HOSTID,
  X_REJECT,
  X_PEER,
  X_HADERR,
  X_SOCK,
  X_ENDCB,
  X_REL,
  X_HELD,
  TO_REJECT,
  TO_CA,
} from "./layout.js";
import type { TlsBuilder } from "../tls.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const tlsClientPart = {
  /* ── the client ───────────────────────────────────────────────────── */

  /** onConnectSecure(verifyCode) */
  onConnectSecureFn(): number {
    return this.fn("onConnectSecure", [this.xRef, I32], [], (f, $) => {
      const [X_, VER] = [0, 1];
      const S = f.local(this.sockRef);
      const ERR = f.local(this.errRef);
      const CODE = f.local(this.strRef);
      const MSG = f.local(this.strRef);
      const SYS = f.local(I32);
      $.put(S, $.get(this.xT(), X_SOCK, $.l(X_)));
      $.if($.ne($.l(VER), $.i(0)), () => {
        $.put(CODE, this.lit($, "UNSPECIFIED"));
        $.put(MSG, this.lit($, "unknown certificate verification error"));
        for (const [n, code, text] of VERIFY) {
          $.if($.eq($.l(VER), $.i(n)), () => {
            $.put(CODE, this.lit($, code));
            // crypto_common.cc GetValidationErrorReason: Node suggests
            // --use-system-ca for UNABLE_TO_VERIFY_LEAF_SIGNATURE (21) and
            // DEPTH_ZERO_SELF_SIGNED_CERT (18) always, and for
            // UNABLE_TO_GET_ISSUER_CERT (2) unless the system store is in
            // use (--use-system-ca / NODE_USE_SYSTEM_CA=1): the host's
            // SYSTEM_CA answer (abi.ts tlsCall op 8)
            const hinted = `${text}; if the root CA is installed locally, try running Node.js with --use-system-ca`;
            if (n === 2) {
              $.put(SYS, this.tlsCall($, OP_SYSTEM_CA, $.i(0), $.i(0), $.i(0), $.i(0)));
              $.if($.either($.lt($.l(SYS), $.i(0)), $.gt($.l(SYS), $.i(1))), () => this.trap($));
              $.put(MSG, $.sel(this.strRef, $.l(SYS), this.lit($, text), this.lit($, hinted)));
            } else $.put(MSG, this.lit($, n === 18 || n === 21 ? hinted : text));
          });
        }
        $.put(ERR, () => this.deps.newError(f.c, "%Error", "Error", (c) => c.localGet(MSG), (c) => c.localGet(CODE)));
      }, () => {
        // checkServerIdentity(getSessionServerIdentity(options), cert)
        $.put(ERR, $.call(this.checkIdentityFn(), $.get(this.xT(), X_HOSTID, $.l(X_)), $.get(this.xT(), X_PEER, $.l(X_))));
        this.excReturn($);
      });
      $.if($.notNull($.l(ERR)), () => {
        $.set(this.xT(), X_AUTH, $.l(X_), $.i(0));
        // verifyError.code || verifyError.message
        $.set(this.xT(), X_AUTHERR, $.l(X_), $.sel(this.strRef, $.notNull($.get(this.deps.errType(), 3, $.l(ERR))), $.get(this.deps.errType(), 3, $.l(ERR)), $.get(this.deps.errType(), 2, $.l(ERR))));
        $.if($.get(this.xT(), X_REJECT, $.l(X_)), () => {
          $.run(this.net.destroyHelper(), $.l(S), $.l(ERR));
          $.ret();
        });
      }, () => $.set(this.xT(), X_AUTH, $.l(X_), $.i(1)));
      // the verdict is in: a write held until now goes to the host, and
      // the socket is established BEFORE 'secureConnect' runs (Node's
      // _finishInit sets _secureEstablished, then emits 'secure'), so a
      // write in the listener goes straight to the host — a destroy() in
      // the same listener leaves it sent, as under Node
      $.run(this.releaseFn(), $.l(X_));
      this.excReturn($);
      $.drop($.call(this.net.emitHelper(this.tf.L_SECURE), $.l(S)));
      this.excReturn($);
      $.run(this.net.removeHelper(NET_LISTS.L_END), $.l(S), $.get(this.xT(), X_ENDCB, $.l(X_)));
    });
  },

  /** netb/deps.ts's hold hook: `(sock, bytes) -> i32`. */
  holdFn(): number {
    return this.fn("hold", [this.sockRef, this.bytesRef], [I32], (f, $) => {
      const [S, B] = [0, 1];
      const X_ = f.local(this.xRef);
      $.if($.isNull($.get(this.sockT, this.tf.S_TLS, $.l(S))), () => $.ret($.i(0)));
      $.put(X_, $.cast(this.xT(), $.get(this.sockT, this.tf.S_TLS, $.l(S))));
      $.if($.get(this.xT(), X_REL, $.l(X_)), () => $.ret($.i(0)));
      $.set(this.xT(), X_HELD, $.l(X_), $.l(B));
      $.do($.i(1));
    });
  },

  /** The module accepted the handshake: a held write goes to the host. */
  releaseFn(): number {
    return this.fn("release", [this.xRef], [], (f, $) => {
      const X_ = 0;
      const S = f.local(this.sockRef);
      const B = f.local(this.bytesRef);
      $.set(this.xT(), X_REL, $.l(X_), $.i(1));
      $.put(S, $.get(this.xT(), X_SOCK, $.l(X_)));
      $.put(B, $.get(this.xT(), X_HELD, $.l(X_)));
      $.if($.isNull($.l(B)), () => $.ret());
      $.set(this.xT(), X_HELD, $.l(X_), $.nul(this.BT));
      $.if($.either($.not($.get(this.sockT, NET_SOCK_HTTP.S_HAS_HANDLE, $.l(S))), $.call(this.net.destroyedHelper(), $.l(S))), () => $.ret());
      $.run(this.net.issueHeldHelper(), $.l(S), $.l(B));
    });
  },

  /** onConnectEnd (a prepended 'end' listener, env a = $tls) */
  onConnectEndFn(): number {
    return this.closFn("onConnectEnd", "void", ($, e, f) => {
      const X_ = f.local(this.xRef);
      $.put(X_, $.cast(this.xT(), $.l(e.a)));
      $.if($.get(this.xT(), X_HADERR, $.l(X_)), () => $.ret());
      $.set(this.xT(), X_HADERR, $.l(X_), $.i(1));
      $.run(this.net.destroyHelper(), $.get(this.xT(), X_SOCK, $.l(X_)), this.err($, "%Error", this.lit($, "Client network socket disconnected before secure TLS connection was established"), "ECONNRESET"));
    });
  },

  /** TLSSocket.prototype._start (the 'connect' listener, env a = $tls) */
  startFn(): number {
    return this.closFn("start", "void", ($, e) => {
      $.run(this.secureFn(), $.cast(this.xT(), $.l(e.a)));
    });
  },

  /** The client socket after its connect began: S_TLS, the 'end' guard.
   * -> the socket */
  clientAttachFn(): number {
    return this.fn("clientAttach", [this.sockRef, this.xRef], [this.sockRef], (f, $) => {
      const [S, X_] = [0, 1];
      $.set(this.xT(), X_SOCK, $.l(X_), $.l(S));
      $.set(this.sockT, this.tf.S_TLS, $.l(S), $.l(X_));
      $.set(this.xT(), X_CTRL, $.l(X_), $.i(1)); // tlssock._releaseControl()
      $.set(this.xT(), X_ENDCB, $.l(X_), this.clos($, this.onConnectEndFn(), "void", { a: $.l(X_) }));
      this.son($, NET_LISTS.L_END, $.l(S), $.cast(this.deps.voidClos().clos, $.get(this.xT(), X_ENDCB, $.l(X_))), false, true);
      $.do($.l(S));
    });
  },

  /** A fresh client $tls. */
  xNew($: A, ctx: X, hostId: X, sni: X, reject: X): X {
    return () => {
      const c = $.c;
      c.i32Const(1); // X_MODE
      ctx(); // X_CTX
      c.i32Const(0);
      c.i32Const(0);
      c.i32Const(0);
      c.refNull(this.S); // X_AUTHERR
      hostId();
      sni();
      reject();
      c.refNull(this.BT);
      c.i32Const(0);
      c.refNull(this.sockT);
      c.refNull(this.srvT);
      c.refNull(EQ_HEAP);
      c.i32Const(0); // X_REL
      c.refNull(this.BT); // X_HELD
      c.structNew(this.xT());
    };
  },

  /** tls.connect(port, host, options[, cb]): port -1 / host "" are
   * absent. -> the socket, or null with the error pending. */
  connectFn(): number {
    return this.fn("connect", [F64, this.strRef, this.dynRef, this.ref(this.deps.voidClos().clos)], [this.sockRef], (f, $) => {
      const [PORT0, HOST0, OPTS, CB] = [0, 1, 2, 3];
      const O = f.local(this.ref(this.deps.objT()));
      const V = f.local(this.dynRef);
      const PORT = f.local(F64);
      const HOST = f.local(this.strRef);
      const SNI = f.local(this.strRef);
      const CTX = f.local(I32);
      const X_ = f.local(this.xRef);
      const S = f.local(this.sockRef);
      const REJ = f.local(I32);
      const has = (key: string): X => $.andThen($.notNull($.l(O)), $.notNull($.call(this.deps.objGet(), $.l(O), this.lit($, key))));
      const get = (key: string): X => $.sel(this.dynRef, $.isNull($.l(O)), $.nul(this.DT), $.call(this.deps.objGet(), $.l(O), this.lit($, key)));
      const fail = (): void => $.ret($.nul(this.sockT));
      const fenceKey = (key: string): void => {
        this.fence($, this.lit($, `tls.connect option '${key}'`));
        fail();
      };
      $.if($.eq(this.kind($, $.l(OPTS)), $.i(K_OBJ)), () => $.put(O, $.cast(this.deps.objT(), $.get(this.DT, 2, $.l(OPTS)))));
      // { rejectUnauthorized: true, ciphers, checkServerIdentity, minDHSize: 1024, ...options }
      $.if(has("checkServerIdentity"), () => {
        $.put(V, get("checkServerIdentity"));
        $.if($.ne(this.kind($, $.l(V)), $.i(K_FUNC)), () => {
          this.argType($, "options.checkServerIdentity", "of type function", $.l(V));
          fail();
        });
        fenceKey("checkServerIdentity");
      });
      $.if(has("minDHSize"), () => {
        $.put(V, get("minDHSize"));
        $.if($.ne(this.kind($, $.l(V)), $.i(K_NUM)), () => {
          this.argType($, "options.minDHSize", "of type number", $.l(V));
          fail();
        });
        $.if($.dlt($.get(this.DT, 1, $.l(V)), $.d(1)), () => {
          this.throwErr($, "%RangeError", this.cat($, this.lit($, 'The value of "options.minDHSize" is out of range. It must be >= 1. Received '), $.call(this.deps.numReceived(), $.get(this.DT, 1, $.l(V)))), "ERR_OUT_OF_RANGE");
          fail();
        });
      });
      $.if(this.truthy($, get("secureContext")), () => fenceKey("secureContext"));
      // createSecureContext(options)
      $.put(CTX, $.call(this.ctxFromDynFn(false), $.l(OPTS), $.i(0), this.lit($, "tls.connect")));
      $.if($.eq($.l(CTX), $.i(0)), fail);
      $.if($.not(this.nullish($, get("session"))), () => fenceKey("session"));
      // new TLSSocket(options.socket, { ... })
      for (const k of ["socket", "allowHalfOpen", "path", "ALPNProtocols", "requestOCSP", "pskCallback", "onread", "signal", "noDelay", "lookup", "timeout"]) {
        $.if(this.truthy($, get(k)), () => fenceKey(k));
      }
      for (const k of ["enableTrace", "highWaterMark", "keepAlive", "keepAliveInitialDelay", "family", "hints", "localAddress", "localPort", "autoSelectFamily", "autoSelectFamilyAttemptTimeout", "fd", "readable", "writable"]) {
        $.if($.not(this.nullish($, get(k))), () => fenceKey(k));
      }
      // the merged port / host (options members override the arguments)
      $.put(PORT, $.l(PORT0));
      $.if(has("port"), () => {
        $.put(V, get("port"));
        $.if($.eq(this.kind($, $.l(V)), $.i(K_NUM)), () => $.put(PORT, $.get(this.DT, 1, $.l(V))), () => {
          $.if($.eq(this.kind($, $.l(V)), $.i(K_UNDEF)), () => $.put(PORT, $.d(-1)), () => {
            $.if($.eq(this.kind($, $.l(V)), $.i(K_STR)), () => fenceKey("port"));
            this.argType($, "options.port", "one of type number or string", $.l(V));
            fail();
          });
        });
      });
      $.put(HOST, $.l(HOST0));
      $.if(has("host"), () => {
        $.put(V, get("host"));
        $.if($.eq(this.kind($, $.l(V)), $.i(K_STR)), () => $.put(HOST, this.dstr($, $.l(V))), () => {
          $.if(this.nullish($, $.l(V)), () => $.put(HOST, this.lit($, "")), () => {
            this.argType($, "options.host", "of type string", $.l(V));
            fail();
          });
        });
      });
      $.if($.dlt($.l(PORT), $.d(0)), () => {
        this.throwErr($, "%TypeError", this.lit($, 'The "options" or "port" or "path" argument must be specified'), "ERR_MISSING_ARGS");
        fail();
      });
      // servername: a string (an IP warns DEP0123 in Node: not modelled)
      $.put(V, get("servername"));
      $.if(this.truthy($, $.l(V)), () => {
        $.if($.ne(this.kind($, $.l(V)), $.i(K_STR)), () => fenceKey("servername"));
        $.put(SNI, this.dstr($, $.l(V)));
        $.if($.call(this.net.isIPHelper(), $.l(SNI)), () => fenceKey("servername"));
      });
      // rejectUnauthorized !== false
      $.put(V, get("rejectUnauthorized"));
      $.put(REJ, $.not($.andThen(this.isKind($, $.l(V), K_BOOL), $.deq($.get(this.DT, 1, $.l(V)), $.d(0)))));
      $.put(X_, this.xNew($, $.l(CTX), $.sel(this.strRef, $.notNull($.l(SNI)), $.l(SNI), $.sel(this.strRef, $.gt($.alen($.l(HOST)), $.i(0)), $.l(HOST), this.lit($, "localhost"))), $.l(SNI), $.l(REJ)));
      // tlssock.connect(options, tlssock._start)
      $.put(S, $.call(this.net.connectHelper(), $.l(PORT), $.l(HOST), $.cast(this.deps.voidClos().clos, this.clos($, this.startFn(), "void", { a: $.l(X_) })), $.nul(this.DT)));
      this.excReturn($, $.nul(this.sockT));
      $.drop($.call(this.clientAttachFn(), $.l(S), $.l(X_)));
      // if (cb) tlssock.once('secureConnect', cb)
      $.if($.notNull($.l(CB)), () => this.son($, this.tf.L_SECURE, $.l(S), $.l(CB), true));
      $.do($.l(S));
    });
  },

  /** The https Agent's createConnection: tls.connect over the request's
   * options -> the socket, or null with the error pending.
   * `(port, host, noDelay, timeout, tlso, servername)` */
  agentConnectFn(): number {
    return this.fn("agentConnect", [F64, this.strRef, I32, F64, this.tlsoRef(), this.strRef], [this.sockRef], (f, $) => {
      const [PORT, HOST, NODELAY, TMO, TO, SN] = [0, 1, 2, 3, 4, 5];
      const CTX = f.local(I32);
      const X_ = f.local(this.xRef);
      const S = f.local(this.sockRef);
      const SNI = f.local(this.strRef);
      $.put(CTX, $.call(this.ctxNewFn(), $.i(0)));
      $.if($.notNull($.get(this.tlsoT(), TO_CA, $.l(TO))), () => {
        $.if($.not($.call(this.ctxPutFn(), $.i(OP_CTX_ADD_CA), $.l(CTX), $.get(this.tlsoT(), TO_CA, $.l(TO)))), () => $.ret($.nul(this.sockT)));
      }, () => {
        $.if($.not($.call(this.ctxRootsFn(), $.l(CTX))), () => $.ret($.nul(this.sockT)));
      });
      $.if($.gt($.alen($.l(SN)), $.i(0)), () => $.put(SNI, $.l(SN)));
      $.put(X_, this.xNew($, $.l(CTX), $.sel(this.strRef, $.gt($.alen($.l(SN)), $.i(0)), $.l(SN), $.sel(this.strRef, $.gt($.alen($.l(HOST)), $.i(0)), $.l(HOST), this.lit($, "localhost"))), $.l(SNI), $.get(this.tlsoT(), TO_REJECT, $.l(TO))));
      $.put(S, $.call(this.net.connectExCbHelper(), $.l(PORT), $.l(HOST), $.l(NODELAY), $.l(TMO), $.cast(this.deps.voidClos().clos, this.clos($, this.startFn(), "void", { a: $.l(X_) }))));
      this.excReturn($, $.nul(this.sockT));
      $.do($.call(this.clientAttachFn(), $.l(S), $.l(X_)));
    });
  },

  /** `(reject, ca bytes | null, caName) -> $tlso` */
  tlsoNewFn(): number {
    return this.fn("tlsoNew", [I32, this.bytesRef, this.strRef], [this.tlsoRef()], (f, $) => $.do($.new_(this.tlsoT(), $.l(0), $.l(1), $.l(2))));
  },

  /* ── TLSSocket members ────────────────────────────────────────────── */

  /** socket.authorized (false on a plain socket — Node's is undefined
   * there, which the lowering reads as its boolean) */
  authorizedFn(): number {
    return this.fn("authorized", [this.sockRef], [I32], (f, $) => {
      $.if($.isNull($.get(this.sockT, this.tf.S_TLS, $.l(0))), () => $.ret($.i(0)));
      $.do($.get(this.xT(), X_AUTH, $.cast(this.xT(), $.get(this.sockT, this.tf.S_TLS, $.l(0)))));
    });
  },

  /** socket.authorizationError: the string, or null */
  authErrorFn(): number {
    return this.fn("authError", [this.sockRef], [this.strRef], (f, $) => {
      $.if($.isNull($.get(this.sockT, this.tf.S_TLS, $.l(0))), () => $.ret($.nul(this.S)));
      $.do($.get(this.xT(), X_AUTHERR, $.cast(this.xT(), $.get(this.sockT, this.tf.S_TLS, $.l(0)))));
    });
  },
} satisfies ThisType<TlsBuilder> & PartMethods;

declare module "../tls.js" {
  interface TlsBuilder {
    onConnectSecureFn: (typeof tlsClientPart)["onConnectSecureFn"];
    holdFn: (typeof tlsClientPart)["holdFn"];
    releaseFn: (typeof tlsClientPart)["releaseFn"];
    onConnectEndFn: (typeof tlsClientPart)["onConnectEndFn"];
    startFn: (typeof tlsClientPart)["startFn"];
    clientAttachFn: (typeof tlsClientPart)["clientAttachFn"];
    xNew: (typeof tlsClientPart)["xNew"];
    connectFn: (typeof tlsClientPart)["connectFn"];
    agentConnectFn: (typeof tlsClientPart)["agentConnectFn"];
    tlsoNewFn: (typeof tlsClientPart)["tlsoNewFn"];
    authorizedFn: (typeof tlsClientPart)["authorizedFn"];
    authErrorFn: (typeof tlsClientPart)["authErrorFn"];
  }
}
