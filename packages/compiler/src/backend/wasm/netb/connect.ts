/* NetBuilder part: net.connect: connect, internalConnect and
 * internalConnectMultiple (autoSelectFamily's attempts), and
 * afterConnect.
 *
 * Installed on NetBuilder.prototype by installPart (net.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import { OP_NODELAY } from "./abi.js";
import {
  S_H,
  S_CONNECTING,
  S_NODELAY,
  S_HOST,
  S_PORT,
  S_ADDRS,
  S_FAMS,
  S_ADDR_N,
  S_ADDR_CUR,
  S_ERR_FIRST,
  S_ERR_N,
  S_ATT_ADDR,
  S_ATT_FAMILY,
  S_HAS_HANDLE,
  S_LOOKUP,
} from "./layout.js";
import { L_CONNECT } from "./lists.js";
import { Fn } from "./fn.js";
import type { NetBuilder } from "../net.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const netbConnectPart = {
  /* ── net.connect ───────────────────────────────────────────────────── */

  /** net.connect(port, host[, cb]) -> the socket, or null with the error
   * pending (lookupAndConnect's synchronous validation). `host` "" is
   * 'localhost'; `cb` null is none. */
  connectHelper(): number {
    return this.fn("connect", [F64, this.strRef, this.ref(this.deps.voidClos().clos), this.deps.dynRef()], [this.sockRef()], (f) =>
      this.connectBody(f, 2, 3, null),
    );
  },

  /** connectHelper's body; `ex` (INC-29 U2, connectExHelper) adds the
   * Socket constructor's kSetNoDelay and connect()'s setTimeout. */
  connectBody(f: Fn, CB: number, ATTEMPT: number, ex: { noDelay: number; timeout: number } | null): void {
      const c = f.c;
      const PORT = 0;
      const HOST = 1;
      const S = f.local(this.sockRef());
      const H2 = f.local(this.strRef);
      const I = f.local(I32);
      const FAM = f.local(I32);
      c.call(this.sockNewHelper());
      c.localSet(S);
      if (ex !== null) {
        this.sset(c, S, S_NODELAY, () => c.localGet(ex.noDelay));
        this.if_(c, () => {
          c.localGet(ex.timeout);
          c.f64Const(0);
          c.f64Ne();
        }, () => {
          c.localGet(S);
          c.localGet(ex.timeout);
          c.call(this.setTimeoutHelper());
        });
      }
      this.if_(c, () => {
        c.localGet(CB);
        c.refIsNull();
        c.i32Eqz();
      }, () => {
        c.localGet(S);
        c.localGet(CB);
        c.i32Const(1);
        c.i32Const(0);
        c.call(this.addHelper(L_CONNECT));
      });
      this.sset(c, S, S_HAS_HANDLE, () => c.i32Const(1));
      this.sset(c, S, S_CONNECTING, () => c.i32Const(1));
      // lookupAndConnect: options.host || 'localhost'.
      c.localGet(HOST);
      c.arrayLen();
      c.ifResult(this.strRef);
      c.localGet(HOST);
      c.else_();
      this.lit(c, "localhost");
      c.end();
      c.localSet(H2);
      // validateStringWithoutNullBytes(host, 'options.host')
      this.while_(c, () => {
        c.localGet(I);
        c.localGet(H2);
        c.arrayLen();
        c.i32LtU();
      }, () => {
        this.if_(c, () => {
          c.localGet(H2);
          c.localGet(I);
          c.arrayGetU(this.deps.strType());
          c.i32Eqz();
        }, () => {
          this.throwNew(c, "%TypeError", "TypeError", (c2) => {
            this.lit(c2, "The property 'options.host' must be a string without null bytes. Received ");
            c2.localGet(H2);
            c2.call(this.deps.inspectStr());
            this.concat(c2);
          }, "ERR_INVALID_ARG_VALUE");
          c.refNull(this.sockType());
          c.return_();
        });
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
      });
      c.localGet(PORT);
      c.call(this.validatePortHelper("Port"));
      c.i32Eqz();
      c.ifVoid();
      c.refNull(this.sockType());
      c.return_();
      c.end();
      // autoSelectFamily is the default (true); the attempt budget is
      // validated, then has nothing to time (SEMANTICS.md S087).
      c.localGet(ATTEMPT);
      c.call(this.deps.attemptCheck());
      c.i32Eqz();
      c.ifVoid();
      c.refNull(this.sockType());
      c.return_();
      c.end();
      this.sset(c, S, S_HOST, () => c.localGet(H2));
      this.sset(c, S, S_PORT, () => {
        c.localGet(PORT);
        c.i32TruncF64S();
      });
      c.localGet(H2);
      c.call(this.isIPHelper());
      c.localTee(FAM);
      c.ifVoid();
      this.nextTick(c, this.ipConnectTick(), { sock: () => c.localGet(S), n: () => c.localGet(FAM) });
      c.else_();
      // dns.lookup(host, { family: 0, hints: ADDRCONFIG (32), all: true })
      this.sset(c, S, S_LOOKUP, () => {
        c.localGet(S);
        c.localGet(H2);
        c.i32Const(0);
        c.i32Const(32);
        c.call(this.resolveOpHelper());
      });
      c.end();
      c.localGet(S);
  },

  /** lookupAndConnect's nextTick for an IP host. */
  ipConnectTick(): number {
    return this.tickFn("ipConnect", (f, e) => {
      const c = f.c;
      this.if_(c, () => this.sget(c, e.sock, S_CONNECTING), () => {
        c.localGet(e.sock);
        this.sget(c, e.sock, S_HOST);
        this.sget(c, e.sock, S_PORT);
        c.localGet(e.n);
        c.call(this.internalConnectHelper());
      });
    });
  },

  /** internalConnect(self, address, port, addressType) */
  internalConnectHelper(): number {
    return this.fn("internalConnect", [this.sockRef(), this.strRef, I32, I32], [], (f) => {
      const c = f.c;
      const S = 0;
      const R = f.local(I32);
      c.localGet(1);
      c.localGet(2);
      c.localGet(3);
      c.call(this.connectOpHelper());
      c.localSet(R);
      this.sset(c, S, S_ATT_ADDR, () => c.localGet(1));
      this.sset(c, S, S_ATT_FAMILY, () => c.localGet(3));
      this.if_(c, () => {
        c.localGet(R);
        c.i32Const(0);
        c.i32LtS();
      }, () => {
        c.localGet(S);
        c.localGet(R);
        this.lit(c, "connect");
        c.localGet(1);
        c.localGet(2);
        c.call(this.hostPortExHelper());
        c.call(this.destroyHelper());
        c.return_();
      });
      this.sset(c, S, S_H, () => c.localGet(R));
      c.localGet(R);
      c.localGet(S);
      c.call(this.tableSetHelper());
    });
  },

  /** context.errors.push(ex) — the first is kept for the aggregate's
   * code. */
  pushAttemptErr(c: Code, s: number, pushErr: () => void): void {
    this.if_(c, () => {
      this.sget(c, s, S_ERR_N);
      c.i32Eqz();
    }, () => this.sset(c, s, S_ERR_FIRST, pushErr));
    this.sset(c, s, S_ERR_N, () => {
      this.sget(c, s, S_ERR_N);
      c.i32Const(1);
      c.i32Add();
    });
  },

  /** internalConnectMultiple(context) — the addresses one after another
   * (no attempt timer: SEMANTICS.md S087). */
  internalConnectMultipleHelper(): number {
    return this.fn("internalConnectMultiple", [this.sockRef()], [], (f) => {
      const c = f.c;
      const S = 0;
      const CUR = f.local(I32);
      const ADDR = f.local(this.strRef);
      const FAM = f.local(I32);
      const R = f.local(I32);
      const ERR = f.local(this.errRef);
      c.block();
      c.loop();
      this.if_(c, () => {
        this.sget(c, S, S_ADDR_CUR);
        this.sget(c, S, S_ADDR_N);
        c.i32Eq();
      }, () => {
        c.localGet(S);
        this.sget(c, S, S_ERR_N);
        c.ifResult(this.errRef);
        this.deps.newError(c, "%Error", "AggregateError", (c2) => this.lit(c2, ""), (c2) => {
          this.sget(c2, S, S_ERR_FIRST);
          c2.structGet(this.deps.errType(), 3);
        });
        c.else_();
        this.nodeErr(c, "Socket connection timeout", "ERR_SOCKET_CONNECTION_TIMEOUT");
        c.end();
        c.call(this.destroyHelper());
        c.return_();
      });
      this.sget(c, S, S_ADDR_CUR);
      c.localSet(CUR);
      this.sset(c, S, S_ADDR_CUR, () => {
        c.localGet(CUR);
        c.i32Const(1);
        c.i32Add();
      });
      // A later attempt reinitializes the handle: the old one closes.
      this.if_(c, () => {
        c.localGet(CUR);
        c.i32Const(0);
        c.i32GtS();
        this.sget(c, S, S_H);
        c.i32Const(0);
        c.i32Ne();
        c.i32And();
      }, () => {
        this.hostClose(c, () => this.sget(c, S, S_H));
        this.sset(c, S, S_H, () => c.i32Const(0));
        this.closure(c, this.noopCloseTick(), {});
        c.call(this.closingPushHelper());
      });
      this.sget(c, S, S_ADDRS);
      c.localGet(CUR);
      c.arrayGet(this.strArrT);
      c.localSet(ADDR);
      this.sget(c, S, S_FAMS);
      c.localGet(CUR);
      c.arrayGet(this.i32ArrT);
      c.localSet(FAM);
      c.localGet(ADDR);
      this.sget(c, S, S_PORT);
      c.localGet(FAM);
      c.call(this.connectOpHelper());
      c.localSet(R);
      this.sset(c, S, S_ATT_ADDR, () => c.localGet(ADDR));
      this.sset(c, S, S_ATT_FAMILY, () => c.localGet(FAM));
      this.if_(c, () => {
        c.localGet(R);
        c.i32Const(0);
        c.i32GtS();
      }, () => {
        this.sset(c, S, S_H, () => c.localGet(R));
        c.localGet(R);
        c.localGet(S);
        c.call(this.tableSetHelper());
        c.br(2);
      });
      c.localGet(R);
      this.lit(c, "connect");
      c.localGet(ADDR);
      this.sget(c, S, S_PORT);
      c.call(this.hostPortExHelper());
      c.localSet(ERR);
      this.pushAttemptErr(c, S, () => c.localGet(ERR));
      c.br(0);
      c.end();
      c.end();
    });
  },

  /** afterConnect(status, handle, req, readable, writable) */
  afterConnectHelper(): number {
    return this.fn("afterConnect", [this.sockRef(), I32, I32], [], (f) => {
      const c = f.c;
      const S = 0;
      const ST = 1;
      const P = 2;
      this.if_(c, () => {
        c.localGet(S);
        c.call(this.destroyedHelper());
      }, () => c.return_());
      this.sset(c, S, S_CONNECTING, () => c.i32Const(0));
      this.if_(c, () => {
        c.localGet(ST);
        c.i32Eqz();
      }, () => {
        this.setPeer(c, S, P);
        // INC-29 U2: self._unrefTimer()
        if (this.deps.http !== undefined) {
          c.localGet(S);
          c.call(this.unrefTimerHelper());
        }
        this.if_(c, () => this.sget(c, S, S_NODELAY), () => {
          c.i32Const(OP_NODELAY);
          c.i32Const(0);
          c.i32Const(0);
          this.sget(c, S, S_H);
          c.i32Const(1);
          this.netCall(c);
          c.drop();
        });
        c.localGet(S);
        c.call(this.emitHelper(L_CONNECT));
        c.drop();
        this.excReturn(c);
        this.if_(c, () => {
          c.localGet(S);
          c.call(this.isPausedHelper());
          c.i32Eqz();
        }, () => {
          c.localGet(S);
          c.f64Const(0);
          c.call(this.readHelper());
          c.drop();
        });
      }, () => {
        c.localGet(S);
        c.localGet(ST);
        this.lit(c, "connect");
        this.sget(c, S, S_ATT_ADDR);
        this.sget(c, S, S_PORT);
        c.call(this.hostPortExHelper());
        c.call(this.destroyHelper());
      });
    });
  },

  connectErrorTick(): number {
    return this.tickFn("connectErrorNT", (f, e) => {
      f.c.localGet(e.sock);
      f.c.localGet(e.err);
      f.c.call(this.destroyHelper());
    });
  },
} satisfies ThisType<NetBuilder> & PartMethods;

declare module "../net.js" {
  interface NetBuilder {
    connectHelper: (typeof netbConnectPart)["connectHelper"];
    connectBody: (typeof netbConnectPart)["connectBody"];
    ipConnectTick: (typeof netbConnectPart)["ipConnectTick"];
    internalConnectHelper: (typeof netbConnectPart)["internalConnectHelper"];
    pushAttemptErr: (typeof netbConnectPart)["pushAttemptErr"];
    internalConnectMultipleHelper: (typeof netbConnectPart)["internalConnectMultipleHelper"];
    afterConnectHelper: (typeof netbConnectPart)["afterConnectHelper"];
    connectErrorTick: (typeof netbConnectPart)["connectErrorTick"];
  }
}
