/* HttpBuilder part: an http.Agent's sockets: addRequest and
 * createSocket, the 'free' / 'close' / 'timeout' / 'agentRemove'
 * listeners, keepSocketAlive, removeSocket and destroy.
 *
 * Installed on HttpBuilder.prototype by installPart (http.ts). */
import { F64, I32 } from "../module.js";
import { NET_LISTS } from "../netb/lists.js";
import { NET_SOCK_HTTP } from "../netb/layout.js";
import {
  EQ_HEAP,
  EQ_REF,
  O_KEEPALIVE,
  C_HOST,
  C_RES,
  C_REUSED,
  C_TIMEOUT,
  C_PORT,
  C_TLSO,
  A_KEEPALIVE,
  A_MAXSOCKETS,
  A_MAXFREE,
  A_MAXTOTAL,
  A_TOTAL,
  A_FIFO,
  A_TIMEOUT,
  A_NODELAY,
  A_KABUFFER,
  A_REQUESTS,
  A_REQUESTS_N,
  A_SOCKETS,
  A_FREE,
  A_FREE_N,
  A_OPTPORT,
  A_HASOPTPORT,
  M_NAME,
  M_ARR,
  M_N,
} from "./layout.js";
import type { HttpBuilder } from "../http.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const httpbAgentSocketsPart = {
  /** Agent.prototype.addRequest(req, options) */
  agentAddRequestFn(): number {
    return this.fn("addRequest", [this.agentRef(), this.creqRef()], [], (f, $) => {
      const [AG, Q] = [0, 1];
      const AT = this.AT;
      const NAME = f.local(this.strRef);
      const FREE = f.local(this.ref(this.amapT));
      const S = f.local(this.sockRef);
      const FREELEN = f.local(I32);
      const SOCKLEN = f.local(I32);
      $.put(NAME, $.call(this.agentNameFn(), $.l(AG), $.l(Q)));
      $.drop($.call(this.amapEnsureFn(A_SOCKETS), $.l(AG), $.l(NAME)));
      $.put(FREE, $.call(this.amapGetFn(A_FREE), $.l(AG), $.l(NAME)));
      $.if($.notNull($.l(FREE)), () => {
        $.while(
          $.andThen($.gt($.get(this.amapT, M_N, $.l(FREE)), $.i(0)), $.call(this.net.destroyedHelper(), $.cast(this.sockT, $.aget(this.eqArrT, $.get(this.amapT, M_ARR, $.l(FREE)), $.i(0))))),
          () => $.drop($.call(this.amapRemoveAtFn(), $.l(FREE), $.i(0))),
        );
        $.if($.gt($.get(this.amapT, M_N, $.l(FREE)), $.i(0)), () => {
          $.put(S, $.cast(this.sockT, $.call(this.amapRemoveAtFn(), $.l(FREE), $.sel(I32, $.get(AT, A_FIFO, $.l(AG)), $.i(0), $.sub($.get(this.amapT, M_N, $.l(FREE)), $.i(1))))));
        });
        $.if($.eq($.get(this.amapT, M_N, $.l(FREE)), $.i(0)), () => $.run(this.amapDeleteFn(A_FREE), $.l(AG), $.l(NAME)));
      });
      $.put(FREELEN, this.amapLen($, $.l(FREE)));
      $.put(SOCKLEN, $.add($.l(FREELEN), $.get(this.amapT, M_N, $.call(this.amapGetFn(A_SOCKETS), $.l(AG), $.l(NAME)))));
      $.if($.notNull($.l(S)), () => {
        // reuseSocket, setRequestSocket, sockets[name].push(socket)
        this.soff($, NET_LISTS.L_ERROR, $.l(S), this.hcli($, $.l(S), 11));
        $.set(this.sockT, NET_SOCK_HTTP.S_FREEGUARD, $.l(S), $.i(0));
        $.set(this.CT, C_REUSED, $.l(Q), $.i(1));
        $.run(this.net.refHelper(true), $.l(S));
        $.run(this.setRequestSocketFn(), $.l(AG), $.l(Q), $.l(S));
        $.run(this.amapPushFn(), $.call(this.amapGetFn(A_SOCKETS), $.l(AG), $.l(NAME)), $.l(S));
        $.ret();
      });
      $.if($.both($.dlt($.i2d($.l(SOCKLEN)), $.get(AT, A_MAXSOCKETS, $.l(AG))), $.dlt($.get(AT, A_TOTAL, $.l(AG)), $.get(AT, A_MAXTOTAL, $.l(AG)))), () => {
        $.put(S, $.call(this.agentCreateSocketFn(), $.l(AG), $.l(Q)));
        this.excReturn($);
        $.run(this.setRequestSocketFn(), $.l(AG), $.l(Q), $.l(S));
        $.ret();
      });
      // wait for a socket
      $.run(this.amapPushFn(), $.call(this.amapEnsureFn(A_REQUESTS), $.l(AG), $.l(NAME)), $.l(Q));
    });
  },

  /** Agent.prototype.createSocket(req, options, cb) -> the socket (the
   * callback's work, which oncreate does synchronously, is done here). */
  agentCreateSocketFn(): number {
    return this.fn("createSocket", [this.agentRef(), this.creqRef()], [this.sockRef], (f, $) => {
      const [AG, Q] = [0, 1];
      const AT = this.AT;
      const NAME = f.local(this.strRef);
      const S = f.local(this.sockRef);
      const TMO = f.local(F64);
      const PORT = f.local(F64);
      const H = f.local(this.ref(this.hcliT));
      // timeout = req.timeout || this.options.timeout || undefined
      // (C_TIMEOUT is -1 for undefined; A_TIMEOUT is `|| 0` already)
      $.put(TMO, $.get(this.CT, C_TIMEOUT, $.l(Q)));
      $.if($.not($.dgt($.l(TMO), $.d(0))), () => $.put(TMO, $.get(AT, A_TIMEOUT, $.l(AG))));
      $.put(NAME, $.call(this.agentNameFn(), $.l(AG), $.l(Q)));
      $.put(PORT, $.sel(F64, $.get(AT, A_HASOPTPORT, $.l(AG)), $.get(AT, A_OPTPORT, $.l(AG)), $.get(this.CT, C_PORT, $.l(Q))));
      // net.createConnection: `if (options.timeout) socket.setTimeout(options.timeout)`
      // validates it (getTimerDuration 'msecs') before the connect.
      $.if($.dne($.l(TMO), $.d(0)), () => {
        $.if($.not($.call(this.timerDurationFn("msecs"), $.l(TMO))), () => $.ret($.nul(this.sockT)));
      });
      // this.createConnection(options, oncreate) = net.createConnection
      // (INC-29 U4: https's createConnection = tls.connect)
      if (this.deps.tls !== undefined) {
        const TT = this.deps.tls.tlsoT();
        $.if($.notNull($.get(this.CT, C_TLSO, $.l(Q))), () => {
          $.put(S, $.call(this.deps.tls!.agentConnect(), $.l(PORT), $.get(this.CT, C_HOST, $.l(Q)), $.get(AT, A_NODELAY, $.l(AG)), $.l(TMO), $.cast(TT, $.get(this.CT, C_TLSO, $.l(Q))), $.call(this.serverNameFn(), $.l(Q))));
        }, () => $.put(S, $.call(this.net.connectExHelper(), $.l(PORT), $.get(this.CT, C_HOST, $.l(Q)), $.get(AT, A_NODELAY, $.l(AG)), $.l(TMO))));
      } else {
        $.put(S, $.call(this.net.connectExHelper(), $.l(PORT), $.get(this.CT, C_HOST, $.l(Q)), $.get(AT, A_NODELAY, $.l(AG)), $.l(TMO)));
      }
      this.excReturn($, $.nul(this.sockT));
      $.if($.get(AT, A_KEEPALIVE, $.l(AG)), () => $.run(this.net.setKeepAliveHelper(), $.l(S), $.i(1)));
      // oncreate(null, s)
      $.run(this.amapPushFn(), $.call(this.amapEnsureFn(A_SOCKETS), $.l(AG), $.l(NAME)), $.l(S));
      $.set(AT, A_TOTAL, $.l(AG), $.dadd($.get(AT, A_TOTAL, $.l(AG)), $.d(1)));
      // installListeners(agent, s, options)
      $.put(H, $.call(this.hcliFn(), $.l(S)));
      $.set(this.hcliT, 7, $.l(H), this.clos($, this.agentOnFreeFn(), "void", { a: $.l(AG), b: $.l(S), c: $.l(NAME) }));
      $.set(this.hcliT, 8, $.l(H), this.clos($, this.agentOnCloseFn(), "void", { a: $.l(AG), b: $.l(S), c: $.l(NAME) }));
      $.set(this.hcliT, 9, $.l(H), this.clos($, this.agentOnTimeoutFn(), "void", { a: $.l(AG), b: $.l(S) }));
      $.set(this.hcliT, 10, $.l(H), this.clos($, this.agentOnRemoveFn(), "void", { a: $.l(AG), b: $.l(S), c: $.l(NAME) }));
      this.son($, NET_LISTS.L_FREE, $.l(S), $.get(this.hcliT, 7, $.l(H)));
      this.son($, NET_LISTS.L_CLOSE, $.l(S), $.get(this.hcliT, 8, $.l(H)));
      this.son($, NET_LISTS.L_TIMEOUT, $.l(S), $.get(this.hcliT, 9, $.l(H)));
      this.son($, NET_LISTS.L_AGENTRM, $.l(S), $.get(this.hcliT, 10, $.l(H)));
      $.do($.l(S));
    });
  },

  /** setRequestSocket(agent, req, socket) */
  setRequestSocketFn(): number {
    return this.fn("setRequestSocket", [this.agentRef(), this.creqRef(), this.sockRef], [], (f, $) => {
      const [AG, Q, S] = [0, 1, 2];
      const AGT = f.local(F64);
      $.run(this.onSocketFn(), $.l(Q), $.l(S));
      $.put(AGT, $.get(this.AT, A_TIMEOUT, $.l(AG))); // agent.options.timeout || 0
      $.if($.or($.dlt($.get(this.CT, C_TIMEOUT, $.l(Q)), $.d(0)), $.deq($.get(this.CT, C_TIMEOUT, $.l(Q)), $.l(AGT))), () => $.ret());
      $.run(this.net.setTimeoutHelper(), $.l(S), $.get(this.CT, C_TIMEOUT, $.l(Q)));
    });
  },

  /** onFree: agent.emit('free', s, options) -> the Agent constructor's
   * 'free' listener. */
  agentOnFreeFn(): number {
    return this.tick("agentOnFree", ($, e, f) => {
      const AG = f.local(this.agentRef());
      const S = f.local(this.sockRef);
      const NAME = f.local(this.strRef);
      const REQS = f.local(this.ref(this.amapT));
      const Q = f.local(this.creqRef());
      const M = f.local(EQ_REF);
      const FREE = f.local(this.ref(this.amapT));
      const FREELEN = f.local(I32);
      const COUNT = f.local(I32);
      const AT = this.AT;
      $.put(AG, $.cast(AT, $.l(e.a)));
      $.put(S, $.cast(this.sockT, $.l(e.b)));
      $.put(NAME, $.flatCast(this.strT, $.l(e.c)));
      $.if($.not($.call(this.net.writableGetterHelper(), $.l(S))), () => {
        $.run(this.net.destroyHelper(), $.l(S), $.nul(this.deps.errType()));
        $.ret();
      });
      $.put(REQS, $.call(this.amapGetFn(A_REQUESTS), $.l(AG), $.l(NAME)));
      $.if($.andThen($.notNull($.l(REQS)), $.gt($.get(this.amapT, M_N, $.l(REQS)), $.i(0))), () => {
        $.put(Q, $.cast(this.CT, $.call(this.amapRemoveAtFn(), $.l(REQS), $.i(0))));
        $.run(this.setRequestSocketFn(), $.l(AG), $.l(Q), $.l(S));
        $.if($.eq($.get(this.amapT, M_N, $.l(REQS)), $.i(0)), () => $.run(this.amapDeleteFn(A_REQUESTS), $.l(AG), $.l(NAME)));
        $.ret();
      });
      $.put(M, $.get(this.sockT, NET_SOCK_HTTP.S_HTTPMSG, $.l(S)));
      $.if(
        $.orElse($.isNull($.l(M)), $.orElse($.not($.get(this.OT, O_KEEPALIVE, $.cast(this.OT, $.l(M)))), $.not($.get(AT, A_KEEPALIVE, $.l(AG))))),
        () => {
          $.run(this.net.destroyHelper(), $.l(S), $.nul(this.deps.errType()));
          $.ret();
        },
      );
      $.put(FREE, $.call(this.amapGetFn(A_FREE), $.l(AG), $.l(NAME)));
      $.put(FREELEN, this.amapLen($, $.l(FREE)));
      $.put(COUNT, $.add($.l(FREELEN), this.amapLen($, $.call(this.amapGetFn(A_SOCKETS), $.l(AG), $.l(NAME)))));
      $.if(
        $.orElse(
          $.or($.dgt($.get(AT, A_TOTAL, $.l(AG)), $.get(AT, A_MAXTOTAL, $.l(AG))), $.dgt($.i2d($.l(COUNT)), $.get(AT, A_MAXSOCKETS, $.l(AG)))),
          $.orElse($.dge($.i2d($.l(FREELEN)), $.get(AT, A_MAXFREE, $.l(AG))), $.not($.call(this.keepSocketAliveFn(), $.l(AG), $.l(S)))),
        ),
        () => {
          $.run(this.net.destroyHelper(), $.l(S), $.nul(this.deps.errType()));
          $.ret();
        },
      );
      // this.freeSockets[name] = freeSockets (the key now, before removeSocket)
      $.put(FREE, $.call(this.amapEnsureFn(A_FREE), $.l(AG), $.l(NAME)));
      $.set(this.sockT, NET_SOCK_HTTP.S_HTTPMSG, $.l(S), $.nul(EQ_HEAP));
      $.run(this.agentRemoveSocketFn(), $.l(AG), $.l(S), $.l(NAME));
      this.excReturn($);
      this.son($, NET_LISTS.L_ERROR, $.l(S), this.hcli($, $.l(S), 11), true);
      // installFreeSocketDataGuard(socket)
      $.if($.gt($.call(this.net.rlenHelper(), $.l(S)), $.i(0)), () => $.run(this.net.destroyHelper(), $.l(S), $.nul(this.deps.errType())), () => {
        $.set(this.sockT, NET_SOCK_HTTP.S_FREEGUARD, $.l(S), $.i(1));
        $.if($.both($.get(this.sockT, NET_SOCK_HTTP.S_HAS_HANDLE, $.l(S)), $.not($.get(this.sockT, NET_SOCK_HTTP.S_READING, $.l(S)))), () => {
          $.run(this.net.readStartHandleHelper(), $.l(S));
        });
      });
      $.run(this.amapPushFn(), $.l(FREE), $.l(S));
    });
  },

  /** keepSocketAlive(socket) */
  keepSocketAliveFn(): number {
    return this.fn("keepSocketAlive", [this.agentRef(), this.sockRef], [I32], (f, $) => {
      const [AG, S] = [0, 1];
      const AT = this.AT;
      const AGT = f.local(F64);
      const CAN = f.local(I32);
      const M = f.local(EQ_REF);
      const HINT = f.local(this.strRef);
      const I = f.local(I32);
      const V = f.local(F64);
      const CH = f.local(I32);
      const HT = f.local(F64);
      $.run(this.net.setKeepAliveHelper(), $.l(S), $.i(1));
      $.run(this.net.refHelper(false), $.l(S));
      $.put(AGT, $.get(AT, A_TIMEOUT, $.l(AG))); // this.options.timeout || 0
      $.put(CAN, $.i(1));
      $.put(M, $.get(this.sockT, NET_SOCK_HTTP.S_HTTPMSG, $.l(S)));
      $.if($.andThen($.andThen($.notNull($.l(M)), $.test(this.CT, $.l(M))), $.notNull($.get(this.CT, C_RES, $.cast(this.CT, $.l(M))))), () => {
        $.put(HINT, $.call(this.incHeaderFn(), $.get(this.CT, C_RES, $.cast(this.CT, $.l(M))), this.lit($, "keep-alive")));
        $.if($.andThen($.notNull($.l(HINT)), $.gt($.alen($.l(HINT)), $.i(0))), () => {
          // /^timeout=(\d+)/
          $.if($.call(this.startsWithFn(), $.l(HINT), this.lit($, "timeout=")), () => {
            $.put(I, $.i(8));
            $.put(V, $.d(0));
            $.while($.andThen($.lt($.l(I), $.alen($.l(HINT))), $.raw((c) => {
              c.localGet(HINT);
              c.localGet(I);
              c.arrayGetU(this.strT);
              c.localTee(CH);
              c.i32Const(48);
              c.i32GeS();
              c.localGet(CH);
              c.i32Const(57);
              c.i32LeS();
              c.i32And();
            })), () => {
              $.put(V, $.dadd($.raw((c) => {
                c.localGet(V);
                c.f64Const(10);
                c.f64Mul();
              }), $.i2d($.sub($.l(CH), $.i(48)))));
              $.put(I, $.add($.l(I), $.i(1)));
            });
            $.if($.gt($.l(I), $.i(8)), () => {
              $.put(HT, $.dsub($.raw((c) => {
                c.localGet(V);
                c.f64Const(1000);
                c.f64Mul();
              }), $.get(AT, A_KABUFFER, $.l(AG))));
              $.if($.not($.dgt($.l(HT), $.d(0))), () => $.put(HT, $.d(0)));
              $.if($.deq($.l(HT), $.d(0)), () => $.put(CAN, $.i(0)), () => {
                $.if($.dlt($.l(HT), $.l(AGT)), () => $.put(AGT, $.l(HT)));
              });
            });
          });
        });
      });
      $.if($.dne($.get(this.sockT, NET_SOCK_HTTP.S_TIMEOUT, $.l(S)), $.l(AGT)), () => $.run(this.net.setTimeoutHelper(), $.l(S), $.l(AGT)));
      $.do($.l(CAN));
    });
  },

  startsWithFn(): number {
    return this.fn("startsWith", [this.strRef, this.strRef], [I32], (f, $) => {
      const I = f.local(I32);
      $.if($.lt($.alen($.l(0)), $.alen($.l(1))), () => $.ret($.i(0)));
      $.for(I, $.i(0), $.alen($.l(1)), () => {
        $.if($.ne($.agetU(this.strT, $.l(0), $.l(I)), $.agetU(this.strT, $.l(1), $.l(I))), () => $.ret($.i(0)));
      });
      $.do($.i(1));
    });
  },

  /** onClose: totalSocketCount--, removeSocket(s, options). */
  agentOnCloseFn(): number {
    return this.tick("agentOnClose", ($, e) => {
      const ag = $.cast(this.AT, $.l(e.a));
      $.set(this.AT, A_TOTAL, ag, $.dsub($.get(this.AT, A_TOTAL, ag), $.d(1)));
      $.run(this.agentRemoveSocketFn(), ag, $.cast(this.sockT, $.l(e.b)), $.flatCast(this.strT, $.l(e.c)));
    });
  },

  /** onTimeout: a socket in any freeSockets list is destroyed. */
  agentOnTimeoutFn(): number {
    return this.tick("agentOnTimeout", ($, e, f) => {
      const AG = f.local(this.agentRef());
      const I = f.local(I32);
      $.put(AG, $.cast(this.AT, $.l(e.a)));
      $.for(I, $.i(0), $.get(this.AT, A_FREE_N, $.l(AG)), () => {
        $.if($.ge($.call(this.amapIndexOfFn(), $.aget(this.amapArrT, $.get(this.AT, A_FREE, $.l(AG)), $.l(I)), $.l(e.b)), $.i(0)), () => {
          $.run(this.net.destroyHelper(), $.cast(this.sockT, $.l(e.b)), $.nul(this.deps.errType()));
          $.ret();
        });
      });
    });
  },

  /** onRemove */
  agentOnRemoveFn(): number {
    return this.tick("agentOnRemove", ($, e, f) => {
      const AG = f.local(this.agentRef());
      const S = f.local(this.sockRef);
      const H = f.local(this.ref(this.hcliT));
      $.put(AG, $.cast(this.AT, $.l(e.a)));
      $.put(S, $.cast(this.sockT, $.l(e.b)));
      $.set(this.AT, A_TOTAL, $.l(AG), $.dsub($.get(this.AT, A_TOTAL, $.l(AG)), $.d(1)));
      $.run(this.agentRemoveSocketFn(), $.l(AG), $.l(S), $.flatCast(this.strT, $.l(e.c)));
      $.put(H, $.call(this.hcliFn(), $.l(S)));
      this.soff($, NET_LISTS.L_CLOSE, $.l(S), $.get(this.hcliT, 8, $.l(H)));
      this.soff($, NET_LISTS.L_FREE, $.l(S), $.get(this.hcliT, 7, $.l(H)));
      this.soff($, NET_LISTS.L_TIMEOUT, $.l(S), $.get(this.hcliT, 9, $.l(H)));
      this.soff($, NET_LISTS.L_AGENTRM, $.l(S), $.get(this.hcliT, 10, $.l(H)));
    });
  },

  /** freeSocketErrorListener (this = socket) */
  freeSocketErrorListenerFn(): number {
    return this.closFn("freeSocketErrorListener", "err", ($, e) => {
      const s = $.cast(this.sockT, $.l(e.a));
      $.run(this.net.destroyHelper(), s, $.nul(this.deps.errType()));
      $.drop(this.semit($, NET_LISTS.L_AGENTRM, s));
    });
  },

  /** Agent.prototype.removeSocket(s, options) */
  agentRemoveSocketFn(): number {
    return this.fn("removeSocket", [this.agentRef(), this.sockRef, this.strRef], [], (f, $) => {
      const [AG, S, NAME] = [0, 1, 2];
      const AT = this.AT;
      const E = f.local(this.ref(this.amapT));
      const IDX = f.local(I32);
      const Q = f.local(this.creqRef());
      const RN = f.local(this.ref(this.amapT));
      const I = f.local(I32);
      const STOP = f.local(I32);
      const NS = f.local(this.sockRef);
      const removeFrom = (field: number): void => {
        $.put(E, $.call(this.amapGetFn(field), $.l(AG), $.l(NAME)));
        $.if($.notNull($.l(E)), () => {
          $.put(IDX, $.call(this.amapIndexOfFn(), $.l(E), $.l(S)));
          $.if($.ne($.l(IDX), $.i(-1)), () => {
            $.drop($.call(this.amapRemoveAtFn(), $.l(E), $.l(IDX)));
            $.if($.eq($.get(this.amapT, M_N, $.l(E)), $.i(0)), () => $.run(this.amapDeleteFn(field), $.l(AG), $.l(NAME)));
          });
        });
      };
      removeFrom(A_SOCKETS);
      $.if($.not($.call(this.net.writableGetterHelper(), $.l(S))), () => removeFrom(A_FREE));
      $.put(E, $.call(this.amapGetFn(A_REQUESTS), $.l(AG), $.l(NAME)));
      $.if($.andThen($.notNull($.l(E)), $.gt($.get(this.amapT, M_N, $.l(E)), $.i(0))), () => {
        $.put(Q, $.cast(this.CT, $.aget(this.eqArrT, $.get(this.amapT, M_ARR, $.l(E)), $.i(0))));
      }, () => {
        $.for(I, $.i(0), $.get(AT, A_REQUESTS_N, $.l(AG)), () => {
          $.if($.not($.l(STOP)), () => {
            $.put(RN, $.aget(this.amapArrT, $.get(AT, A_REQUESTS, $.l(AG)), $.l(I)));
            $.if($.gt(this.amapLen($, $.call(this.amapGetFn(A_SOCKETS), $.l(AG), $.get(this.amapT, M_NAME, $.l(RN)))), $.i(0)), () => $.put(STOP, $.i(1)), () => {
              $.put(Q, $.cast(this.CT, $.aget(this.eqArrT, $.get(this.amapT, M_ARR, $.l(RN)), $.i(0))));
              $.put(STOP, $.i(1));
            });
          });
        });
      });
      $.if($.notNull($.l(Q)), () => {
        // createSocket(req, options, (err, socket) => socket.emit('free'))
        $.put(NS, $.call(this.agentCreateSocketFn(), $.l(AG), $.l(Q)));
        this.excReturn($);
        $.drop(this.semit($, NET_LISTS.L_FREE, $.l(NS)));
      });
    });
  },

  /** Agent.prototype.destroy() */
  agentDestroyFn(): number {
    return this.fn("agentDestroy", [this.agentRef()], [], (f, $) => {
      const AG = 0;
      const I = f.local(I32);
      const J = f.local(I32);
      const E = f.local(this.ref(this.amapT));
      const SNAP = f.local(this.ref(this.eqArrT));
      const N = f.local(I32);
      for (const field of [A_FREE, A_SOCKETS]) {
        $.for(I, $.i(0), $.get(this.AT, field + 1, $.l(AG)), () => {
          $.put(E, $.aget(this.amapArrT, $.get(this.AT, field, $.l(AG)), $.l(I)));
          // for (let n = 0; n < setName.length; n++): the live list
          $.put(J, $.i(0));
          $.while($.lt($.l(J), $.get(this.amapT, M_N, $.l(E))), () => {
            $.run(this.net.destroyHelper(), $.cast(this.sockT, $.aget(this.eqArrT, $.get(this.amapT, M_ARR, $.l(E)), $.l(J))), $.nul(this.deps.errType()));
            $.put(J, $.add($.l(J), $.i(1)));
          });
        });
      }
      void SNAP;
      void N;
    });
  },
} satisfies ThisType<HttpBuilder> & PartMethods;

declare module "../http.js" {
  interface HttpBuilder {
    agentAddRequestFn: (typeof httpbAgentSocketsPart)["agentAddRequestFn"];
    agentCreateSocketFn: (typeof httpbAgentSocketsPart)["agentCreateSocketFn"];
    setRequestSocketFn: (typeof httpbAgentSocketsPart)["setRequestSocketFn"];
    agentOnFreeFn: (typeof httpbAgentSocketsPart)["agentOnFreeFn"];
    keepSocketAliveFn: (typeof httpbAgentSocketsPart)["keepSocketAliveFn"];
    startsWithFn: (typeof httpbAgentSocketsPart)["startsWithFn"];
    agentOnCloseFn: (typeof httpbAgentSocketsPart)["agentOnCloseFn"];
    agentOnTimeoutFn: (typeof httpbAgentSocketsPart)["agentOnTimeoutFn"];
    agentOnRemoveFn: (typeof httpbAgentSocketsPart)["agentOnRemoveFn"];
    freeSocketErrorListenerFn: (typeof httpbAgentSocketsPart)["freeSocketErrorListenerFn"];
    agentRemoveSocketFn: (typeof httpbAgentSocketsPart)["agentRemoveSocketFn"];
    agentDestroyFn: (typeof httpbAgentSocketsPart)["agentDestroyFn"];
  }
}
