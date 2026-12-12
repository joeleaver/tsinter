/* HttpBuilder part: ClientRequest (lib/_http_client.js): the socket's
 * client listeners, the url and the constructor, onSocket and
 * tickOnSocket, and the request's timeouts and 'drain'.
 *
 * Installed on HttpBuilder.prototype by installPart (http.ts). */
import { A, type X } from "../asm.js";
import { F64, I32 } from "../module.js";
import { NET_LISTS } from "../netb/lists.js";
import { NET_SOCK_HTTP } from "../netb/layout.js";
import { HTTP_RESPONSE } from "../llhttpb/constants.js";
import {
  EQ_HEAP,
  EQ_REF,
  O_DESTROYED,
  O_LAST,
  O_KEEPALIVE,
  O_CHUNKDEFAULT,
  O_NEEDDRAIN,
  O_FINISHED,
  O_CLOSED,
  O_SOCKET,
  O_HDRS,
  O_HDRS_N,
  C_AGENT,
  C_PATH,
  C_ABORTED,
  C_TIMEOUTCB,
  C_PARSER,
  C_MAXHEADERS,
  C_TIMEOUT,
  C_ERROR,
  P_SOCK,
  P_OUTGOING,
  P_MAXPAIRS,
  A_KEEPALIVE,
  A_MAXSOCKETS,
  A_TIMEOUT,
  A_DEFPORT,
  A_PROTOCOL,
  A_SECURE,
} from "./layout.js";
import { HL } from "./lists.js";
import type { HttpBuilder } from "../http.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const httpbClientRequestPart = {
  /* ── ClientRequest (lib/_http_client.js) ─────────────────────────── */
  /** The socket's $hcli, made on first use. */
  hcliFn(): number {
    return this.fn("hcli", [this.sockRef], [this.ref(this.hcliT)], (f, $) => {
      const S = 0;
      const H = f.local(this.ref(this.hcliT));
      const s = $.l(S);
      $.if($.notNull($.get(this.sockT, NET_SOCK_HTTP.S_HCLI, s)), () => $.ret($.cast(this.hcliT, $.get(this.sockT, NET_SOCK_HTTP.S_HCLI, s))));
      $.put(
        H,
        $.new_(
          this.hcliT,
          this.clos($, this.cliSocketOnDataFn(), "data", { a: s }),
          this.clos($, this.cliSocketOnEndFn(), "void", { a: s }),
          this.clos($, this.socketCloseListenerFn(), "void", { a: s }),
          this.clos($, this.socketErrorListenerFn(), "err", { a: s }),
          this.clos($, this.cliOnDrainFn(), "void", { a: s }),
          this.clos($, this.responseOnTimeoutFn(), "void", { a: s }),
          this.clos($, this.emitRequestTimeoutFn(), "void", { a: s }),
          $.nul(EQ_HEAP),
          $.nul(EQ_HEAP),
          $.nul(EQ_HEAP),
          $.nul(EQ_HEAP),
          this.clos($, this.freeSocketErrorListenerFn(), "err", { a: s }),
          $.j(0n),
        ),
      );
      $.set(this.sockT, NET_SOCK_HTTP.S_HCLI, s, $.l(H));
      $.do($.l(H));
    });
  },

  hcli($: A, sock: X, i: number): X {
    return $.get(this.hcliT, i, $.call(this.hcliFn(), sock));
  },

  /** new ClientRequest(options[, cb]) from the lowered options: host,
   * port (<= 0 = none), path, method, the timeout option (TMO when TMOHAS;
   * TMOERR, when not null, is the ERR_INVALID_ARG_TYPE text for a
   * non-number value), the headers as
   * flat [name, value, ...] pairs (set in order), the agent (null = the
   * global agent; `oneShot` = `agent: false`'s own fresh Agent), and the
   * 'response' callback (null = none). */
  /** INC-29 U3: new ClientRequest(urlToHttpOptions(url)[, cb]) — the
   * URL's hostname (brackets stripped), its port (<= 0 = none), path
   * (pathname + search) and the method; `auth` (null = none) is the
   * decoded "user:password" whose Authorization header Node sets right
   * after the Host header. */
  clientRequestUrlFn(): number {
    const tls = this.deps.tls !== undefined;
    return this.fn(
      "clientRequestUrl",
      [this.strRef, F64, this.strRef, this.strRef, EQ_REF, this.strRef, ...(tls ? [EQ_REF] : [])],
      [this.creqRef()],
      (f, $) => {
        const [HOST, PORT, PATH, METHOD, CB, AUTH, TLSO] = [0, 1, 2, 3, 4, 5, 6];
        const Q = f.local(this.creqRef());
        // INC-29 U4: an https URL's request: its options, the https global agent
        $.put(Q, $.call(this.clientRequestNewFn(), $.l(HOST), $.l(PORT), $.l(PATH), $.l(METHOD), $.d(0), $.i(0), $.nul(this.strT), $.anew(this.strArrT, $.i(0)), $.i(0), tls ? $.sel(this.agentRef(), $.isNull($.l(TLSO)), $.nul(this.agentT()), $.call(this.httpsGlobalAgentFn())) : $.nul(this.agentT()), $.i(0), $.l(CB), ...(tls ? [$.l(TLSO)] : [])));
        this.excReturn($, $.nul(this.CT));
        $.if($.notNull($.l(AUTH)), () => {
          $.run(this.setHeaderFn(), $.l(Q), this.lit($, "Authorization"), this.hvStrNew($, this.cat($, this.lit($, "Basic "), $.l(AUTH))));
          this.excReturn($, $.nul(this.CT));
        });
        $.do($.l(Q));
      },
    );
  },

  clientRequestNewFn(): number {
    const tls = this.deps.tls !== undefined;
    return this.fn(
      "clientRequestNew",
      [this.strRef, F64, this.strRef, this.strRef, F64, I32, this.strRef, this.ref(this.strArrT), I32, this.agentRef(), I32, EQ_REF, ...(tls ? [EQ_REF] : [])],
      [this.creqRef()],
      (f, $) => {
        const [HOST0, PORT0, PATH0, METHOD0, TMO, TMOHAS, TMOERR, HDRS, NHDRS, AGENT0, ONESHOT, CB, TLSO] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
        const TIMEOUT = f.local(F64);
        const CT = this.CT;
        const OT = this.OT;
        const AT = this.agentT();
        const Q = f.local(this.creqRef());
        const AG = f.local(this.agentRef());
        const PORT = f.local(F64);
        const DEFPORT = f.local(F64);
        const HOST = f.local(this.strRef);
        const METHOD = f.local(this.strRef);
        const PATH = f.local(this.strRef);
        const I = f.local(I32);
        const HH = f.local(this.strRef);
        const PC = f.local(I32);
        const c = f.c;
        // agent: false -> new defaultAgent.constructor(); absent -> the global agent.
        $.if($.l(ONESHOT), () => $.put(AG, $.call(this.agentNewFn(), $.i(0), $.d(0), $.d(0), $.d(0), $.d(0), $.d(0), tls ? $.notNull($.l(TLSO)) : $.i(0), $.i(0), this.lit($, ""))), () => {
          $.put(AG, $.sel(this.agentRef(), $.isNull($.l(AGENT0)), $.call(this.globalAgentFn()), $.l(AGENT0)));
        });
        // The path check: /[^!-ÿ]/
        $.put(PATH, $.l(PATH0));
        $.if($.gt($.alen($.l(PATH)), $.i(0)), () => {
          $.for(I, $.i(0), $.alen($.l(PATH)), () => {
            const ch = $.agetU(this.strT, $.l(PATH), $.l(I));
            $.if($.or($.lt(ch, $.i(0x21)), $.gt(ch, $.i(0xff))), () => {
              this.throwErr($, "%TypeError", this.lit($, "Request path contains unescaped characters"), "ERR_UNESCAPED_CHARACTERS");
              $.ret($.nul(CT));
            });
          });
        });
        // INC-29 U4: protocol !== expectedProtocol (the agent's)
        if (tls) {
          $.if($.ne($.get(AT, A_SECURE, $.l(AG)), $.notNull($.l(TLSO))), () => {
            this.throwErr($, "%TypeError", this.cat($, this.lit($, 'Protocol "'), $.sel(this.strRef, $.isNull($.l(TLSO)), this.lit($, "http:"), this.lit($, "https:")), this.lit($, '" not supported. Expected "'), $.get(AT, A_PROTOCOL, $.l(AG)), this.lit($, '"')), "ERR_INVALID_PROTOCOL");
            $.ret($.nul(CT));
          });
        }
        // defaultPort = options.defaultPort || this.agent?.defaultPort
        $.put(DEFPORT, $.get(AT, A_DEFPORT, $.l(AG)));
        // port = options.port || defaultPort || 80
        $.put(PORT, $.l(PORT0));
        $.if($.not($.dgt($.l(PORT), $.d(0))), () => {
          $.put(PORT, $.l(DEFPORT));
          $.if($.not($.dgt($.l(PORT), $.d(0))), () => $.put(PORT, $.d(80)));
        });
        $.put(HOST, $.sel(this.strRef, $.gt($.alen($.l(HOST0)), $.i(0)), $.l(HOST0), this.lit($, "localhost")));
        // if (options.timeout !== undefined) this.timeout = getTimerDuration(options.timeout, 'timeout')
        $.put(TIMEOUT, $.d(-1));
        $.if($.notNull($.l(TMOERR)), () => {
          this.throwErr($, "%TypeError", $.l(TMOERR), "ERR_INVALID_ARG_TYPE");
          $.ret($.nul(CT));
        });
        $.if($.l(TMOHAS), () => {
          $.if($.not($.call(this.timerDurationFn("timeout"), $.l(TMO))), () => $.ret($.nul(CT)));
          $.put(TIMEOUT, $.l(TMO));
        });
        // method: checkIsHttpToken, toUpperCase
        $.if($.gt($.alen($.l(METHOD0)), $.i(0)), () => {
          $.if($.not($.call(this.checkIsHttpTokenFn(), $.l(METHOD0))), () => {
            this.throwErr($, "%TypeError", this.cat($, this.lit($, 'Method must be a valid HTTP token ["'), $.l(METHOD0), this.lit($, '"]')), "ERR_INVALID_HTTP_TOKEN");
            $.ret($.nul(CT));
          });
          $.put(METHOD, $.call(this.asciiUpperFn(), $.l(METHOD0)));
        }, () => $.put(METHOD, this.lit($, "GET")));
        // OutgoingMessage.call(this), then the request's own fields.
        this.pushOutInit(c, 2, $.call(this.net.defaultHwmFn()));
        c.localGet(AG); // C_AGENT
        c.localGet(METHOD); // C_METHOD
        $.do($.sel(this.strRef, $.gt($.alen($.l(PATH)), $.i(0)), $.l(PATH), this.lit($, "/"))); // C_PATH (this[kPath])
        c.localGet(HOST); // C_HOST
        if (tls) $.do($.sel(this.strRef, $.isNull($.l(TLSO)), this.lit($, "http:"), this.lit($, "https:"))); // C_PROTOCOL
        else this.deps.pushStrLit(c, "http:"); // C_PROTOCOL
        c.i32Const(0); // C_ENDED
        c.refNull(this.IT); // C_RES
        c.i32Const(0); // C_ABORTED
        c.i32Const(0); // C_TIMEOUTCB
        c.i32Const(0); // C_UPGRADEORCONNECT
        c.refNull(this.PT); // C_PARSER
        c.i32Const(-1); // C_MAXHEADERS
        c.i32Const(0); // C_REUSED
        c.localGet(TIMEOUT); // C_TIMEOUT (-1 = undefined)
        c.refNull(this.deps.errType()); // C_ERROR
        c.localGet(PORT); // C_PORT
        c.refNull(this.entArrT);
        c.i32Const(0);
        c.refNull(EQ_HEAP);
        c.refNull(EQ_HEAP);
        if (tls) c.localGet(TLSO); // C_TLSO
        c.structNew(CT);
        c.localSet(Q);
        $.if($.notNull($.l(CB)), () => this.on($, HL.CREQ_RESPONSE, $.l(Q), $.l(CB), true));
        // useChunkedEncodingByDefault
        $.if(
          $.or(
            $.or($.or(this.streq($, $.l(METHOD), this.lit($, "GET")), this.streq($, $.l(METHOD), this.lit($, "HEAD"))), this.streq($, $.l(METHOD), this.lit($, "DELETE"))),
            $.or($.or(this.streq($, $.l(METHOD), this.lit($, "OPTIONS")), this.streq($, $.l(METHOD), this.lit($, "TRACE"))), this.streq($, $.l(METHOD), this.lit($, "CONNECT"))),
          ),
          () => $.set(OT, O_CHUNKDEFAULT, $.l(Q), $.i(0)),
        );
        // if (!agent.keepAlive && !isFinite(agent.maxSockets)) close-after
        $.if($.both($.not($.get(AT, A_KEEPALIVE, $.l(AG))), $.deq($.get(AT, A_MAXSOCKETS, $.l(AG)), $.d(Infinity))), () => {
          $.set(OT, O_LAST, $.l(Q), $.i(1));
          $.set(OT, O_KEEPALIVE, $.l(Q), $.i(0));
        }, () => {
          $.set(OT, O_LAST, $.l(Q), $.i(0));
          $.set(OT, O_KEEPALIVE, $.l(Q), $.i(1));
        });
        // the headers object, in order
        $.for(I, $.i(0), $.l(NHDRS), () => {
          $.run(this.setHeaderFn(), $.l(Q), $.aget(this.strArrT, $.l(HDRS), $.l(I)), this.hvStrNew($, $.aget(this.strArrT, $.l(HDRS), $.add($.l(I), $.i(1)))));
          this.excReturn($, $.nul(CT));
          $.put(I, $.add($.l(I), $.i(1)));
        });
        // the Host header
        $.if($.isNull($.call(this.getHeaderFn(), $.l(Q), this.lit($, "host"))), () => {
          $.put(HH, $.l(HOST));
          $.put(PC, $.call(this.indexOfFn(), $.l(HH), $.i(58), $.i(0)));
          $.if($.ne($.l(PC), $.i(-1)), () => {
            $.if($.both($.ne($.call(this.indexOfFn(), $.l(HH), $.i(58), $.add($.l(PC), $.i(1))), $.i(-1)), $.ne($.agetU(this.strT, $.l(HH), $.i(0)), $.i(91))), () => {
              $.put(HH, this.cat($, this.lit($, "["), $.l(HH), this.lit($, "]")));
            });
          });
          $.if($.dne($.l(PORT), $.l(DEFPORT)), () => $.put(HH, this.cat($, $.l(HH), this.lit($, ":"), this.num2str($, $.l(PORT)))));
          $.run(this.setHeaderFn(), $.l(Q), this.lit($, "Host"), this.hvStrNew($, $.l(HH)));
          this.excReturn($, $.nul(CT));
        });
        $.if($.notNull($.call(this.getHeaderFn(), $.l(Q), this.lit($, "expect"))), () => {
          $.run(this.storeHeaderFn(), $.l(Q), this.cat($, $.l(METHOD), this.lit($, " "), $.get(CT, C_PATH, $.l(Q)), this.lit($, " HTTP/1.1\r\n")), $.get(OT, O_HDRS, $.l(Q)), $.get(OT, O_HDRS_N, $.l(Q)), $.i(0));
          this.excReturn($, $.nul(CT));
        });
        $.run(this.agentAddRequestFn(), $.l(AG), $.l(Q));
        this.excReturn($, $.nul(CT));
        $.do($.l(Q));
      },
    );
  },

  /** `(string) -> string` ASCII upper-casing (a token's toUpperCase). */
  asciiUpperFn(): number {
    return this.fn("asciiUpper", [this.strRef], [this.strRef], (f, $) => {
      const S = 0;
      const O = f.local(this.strRef);
      const I = f.local(I32);
      const CH = f.local(I32);
      $.put(O, $.anew(this.strT, $.alen($.l(S))));
      $.for(I, $.i(0), $.alen($.l(S)), () => {
        $.put(CH, $.agetU(this.strT, $.l(S), $.l(I)));
        $.if($.both($.ge($.l(CH), $.i(97)), $.le($.l(CH), $.i(122))), () => $.put(CH, $.sub($.l(CH), $.i(32))));
        $.aset(this.strT, $.l(O), $.l(I), $.l(CH));
      });
      $.do($.l(O));
    });
  },

  /** req.onSocket(socket[, err]) */
  onSocketFn(): number {
    return this.fn("onSocket", [this.creqRef(), this.sockRef], [], (f, $) => {
      const [Q, S] = [0, 1];
      $.if($.notNull($.l(S)), () => {
        $.set(this.sockT, NET_SOCK_HTTP.S_HTTPMSG, $.l(S), $.l(Q));
        this.son($, NET_LISTS.L_ERROR, $.l(S), this.hcli($, $.l(S), 3));
      });
      this.nextTick($, this.onSocketNTFn(), { a: $.l(Q), b: $.l(S) });
    });
  },

  /** onSocketNT(req, socket, err) */
  onSocketNTFn(): number {
    return this.tick("onSocketNT", ($, e, f) => {
      const Q = f.local(this.creqRef());
      const S = f.local(this.sockRef);
      $.put(Q, $.cast(this.CT, $.l(e.a)));
      $.put(S, $.cast(this.sockT, $.l(e.b)));
      $.if($.get(this.OT, O_DESTROYED, $.l(Q)), () => {
        // req.destroyed (no error): the socket goes back to the agent, or
        // is destroyed; then 'socket hang up' and 'close'.
        $.if($.both($.notNull($.get(this.CT, C_AGENT, $.l(Q))), $.not($.call(this.net.destroyedHelper(), $.l(S)))), () => {
          $.drop(this.semit($, NET_LISTS.L_FREE, $.l(S)));
          this.excReturn($);
          this.soff($, NET_LISTS.L_ERROR, $.l(S), this.hcli($, $.l(S), 3));
          $.run(this.reqDestroyedNoSocketFn(), $.l(Q), $.l(S), $.get(this.CT, C_ERROR, $.l(Q)));
        }, () => {
          // finished(socket.destroy(err || req[kError]), ...): the error on
          // 'close' (SEMANTICS.md S088 (k): this tier waits for the socket's close).
          $.run(this.net.destroyHelper(), $.l(S), $.get(this.CT, C_ERROR, $.l(Q)));
          this.son($, NET_LISTS.L_CLOSE, $.l(S), this.clos($, this.tick("onSocketNTClose", ($2, e2) => {
            $2.run(this.reqDestroyedNoSocketFn(), $2.cast(this.CT, $2.l(e2.a)), $2.cast(this.sockT, $2.l(e2.b)), $2.get(this.CT, C_ERROR, $2.cast(this.CT, $2.l(e2.a))));
          }), "void", { a: $.l(Q), b: $.l(S) }), true);
        });
        $.ret();
      });
      $.run(this.tickOnSocketFn(), $.l(Q), $.l(S));
      this.excReturn($);
      $.run(this.outFlushFn(), $.l(Q));
    });
  },

  /** onSocketNT's _destroy(req, err) */
  reqDestroyedNoSocketFn(): number {
    return this.fn("reqDestroyed", [this.creqRef(), this.sockRef, this.errRef], [], (f, $) => {
      const [Q, S, ERR0] = [0, 1, 2];
      const ERR = f.local(this.errRef);
      $.put(ERR, $.l(ERR0));
      $.if($.both($.not($.get(this.CT, C_ABORTED, $.l(Q))), $.isNull($.l(ERR))), () => $.put(ERR, this.connReset($, "socket hang up")));
      $.if($.both($.notNull($.l(ERR)), $.orElse($.isNull($.l(S)), $.not($.get(this.sockT, NET_SOCK_HTTP.S_HADERR, $.l(S))))), () => {
        this.emit($, HL.OUT_ERROR, $.l(Q), $.l(ERR));
        this.excReturn($);
      });
      $.set(this.OT, O_CLOSED, $.l(Q), $.i(1));
      this.emit($, HL.OUT_CLOSE, $.l(Q));
    });
  },

  /** tickOnSocket(req, socket) */
  tickOnSocketFn(): number {
    return this.fn("tickOnSocket", [this.creqRef(), this.sockRef], [], (f, $) => {
      const [Q, S] = [0, 1];
      const P = f.local(this.parserRef());
      const CT = this.CT;
      $.put(P, $.call(this.parserNewFn()));
      this.outSetSocket($, $.l(Q), $.l(S));
      $.run(this.parserInitFn(), $.l(P), $.i(HTTP_RESPONSE), $.nul(EQ_HEAP));
      $.set(this.PT, P_SOCK, $.l(P), $.l(S));
      $.set(this.PT, P_OUTGOING, $.l(P), $.l(Q));
      $.set(CT, C_PARSER, $.l(Q), $.l(P));
      $.set(this.sockT, NET_SOCK_HTTP.S_PARSER, $.l(S), $.l(P));
      $.set(this.sockT, NET_SOCK_HTTP.S_HTTPMSG, $.l(S), $.l(Q));
      $.if($.ge($.get(CT, C_MAXHEADERS, $.l(Q)), $.i(0)), () => $.set(this.PT, P_MAXPAIRS, $.l(P), $.shl($.get(CT, C_MAXHEADERS, $.l(Q)), $.i(1))));
      // parser.joinDuplicateHeaders = req.joinDuplicateHeaders (undefined here)
      this.son($, NET_LISTS.L_DATA, $.l(S), this.hcli($, $.l(S), 0));
      $.run(this.net.dataAddedHelper(), $.l(S));
      this.son($, NET_LISTS.L_END, $.l(S), this.hcli($, $.l(S), 1));
      this.son($, NET_LISTS.L_CLOSE, $.l(S), this.hcli($, $.l(S), 2));
      this.son($, NET_LISTS.L_DRAIN, $.l(S), this.hcli($, $.l(S), 4));
      $.if($.or($.dge($.get(CT, C_TIMEOUT, $.l(Q)), $.d(0)), $.dne($.get(this.agentT(), A_TIMEOUT, $.get(CT, C_AGENT, $.l(Q))), $.d(0))), () => {
        $.run(this.listenSocketTimeoutFn(), $.l(Q));
      });
      // req.emit('socket', socket): no listener can exist here.
    });
  },

  /** listenSocketTimeout(req) — the socket is assigned here. */
  listenSocketTimeoutFn(): number {
    return this.fn("listenSocketTimeout", [this.creqRef()], [], (f, $) => {
      const Q = 0;
      $.if($.get(this.CT, C_TIMEOUTCB, $.l(Q)), () => $.ret());
      $.set(this.CT, C_TIMEOUTCB, $.l(Q), $.i(1));
      const s = $.get(this.OT, O_SOCKET, $.l(Q));
      $.if($.notNull(s), () => this.son($, NET_LISTS.L_TIMEOUT, s, this.hcli($, s, 6), true));
    });
  },

  /** emitRequestTimeout (this = socket) */
  emitRequestTimeoutFn(): number {
    return this.tick("emitRequestTimeout", ($, e) => {
      const m = $.get(this.sockT, NET_SOCK_HTTP.S_HTTPMSG, $.cast(this.sockT, $.l(e.a)));
      $.if($.andThen($.notNull(m), $.test(this.CT, m)), () => this.emit($, HL.OUT_TIMEOUT, $.cast(this.OT, m)));
    });
  },

  /** responseOnTimeout (this = socket): res.emit('timeout') — no listener
   * can exist on a response's 'timeout' here. */
  responseOnTimeoutFn(): number {
    return this.tick("responseOnTimeout", () => {});
  },

  /** ondrain (this = socket) */
  cliOnDrainFn(): number {
    return this.tick("ondrain", ($, e) => {
      const m = $.get(this.sockT, NET_SOCK_HTTP.S_HTTPMSG, $.cast(this.sockT, $.l(e.a)));
      $.if($.andThen($.notNull(m), $.both($.not($.get(this.OT, O_FINISHED, $.cast(this.OT, m))), $.get(this.OT, O_NEEDDRAIN, $.cast(this.OT, m)))), () => {
        $.set(this.OT, O_NEEDDRAIN, $.cast(this.OT, m), $.i(0));
        this.emit($, HL.OUT_DRAIN, $.cast(this.OT, m));
      });
    });
  },
} satisfies ThisType<HttpBuilder> & PartMethods;

declare module "../http.js" {
  interface HttpBuilder {
    hcliFn: (typeof httpbClientRequestPart)["hcliFn"];
    hcli: (typeof httpbClientRequestPart)["hcli"];
    clientRequestUrlFn: (typeof httpbClientRequestPart)["clientRequestUrlFn"];
    clientRequestNewFn: (typeof httpbClientRequestPart)["clientRequestNewFn"];
    asciiUpperFn: (typeof httpbClientRequestPart)["asciiUpperFn"];
    onSocketFn: (typeof httpbClientRequestPart)["onSocketFn"];
    onSocketNTFn: (typeof httpbClientRequestPart)["onSocketNTFn"];
    reqDestroyedNoSocketFn: (typeof httpbClientRequestPart)["reqDestroyedNoSocketFn"];
    tickOnSocketFn: (typeof httpbClientRequestPart)["tickOnSocketFn"];
    listenSocketTimeoutFn: (typeof httpbClientRequestPart)["listenSocketTimeoutFn"];
    emitRequestTimeoutFn: (typeof httpbClientRequestPart)["emitRequestTimeoutFn"];
    responseOnTimeoutFn: (typeof httpbClientRequestPart)["responseOnTimeoutFn"];
    cliOnDrainFn: (typeof httpbClientRequestPart)["cliOnDrainFn"];
  }
}
