/* NetBuilder part: net.Server: the constructor, listen (and its
 * lookup), setupListenHandle, close, address and listening, and the
 * accepted connection.
 *
 * Installed on NetBuilder.prototype by installPart (net.ts). */
import { emitFlatCast } from "../stringsb/flat.js";
import { F64, I32 } from "../module.js";
import { OP_NODELAY } from "./abi.js";
import {
  EQ_HEAP,
  S_H,
  S_SERVER,
  S_NODELAY,
  S_HAS_HANDLE,
  S_HALFOPEN,
  V_H,
  V_CONNS,
  V_LID,
  V_PORT,
  V_ADDR,
  V_OVERRIDE,
  V_LOOKUP_PORT,
  V_LOOKUP_LID,
  V_LOOKUP,
  V_FLAGS,
  V_HTTP,
  V_HALFOPEN,
  V_NODELAY,
} from "./layout.js";
import { LV_CONN, LV_LISTENING, LV_CLOSE, LV_ERROR } from "./lists.js";
import type { NetBuilder } from "../net.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const netbServerPart = {
  /* ── net.Server ────────────────────────────────────────────────────── */

  srvNewHelper(): number {
    return this.fn("srvNew", [], [this.srvRef()], (f) => {
      const c = f.c;
      c.i32Const(0); // V_H
      c.i32Const(0); // V_CONNS
      c.i32Const(1); // V_LID (Node's _listeningId starts at 1)
      c.i32Const(0); // V_PORT
      c.i32Const(0); // V_FAMILY
      c.refNull(this.deps.strType());
      c.refNull(EQ_HEAP);
      for (let i = 0; i < 4; i++) {
        c.refNull(this.entArrT);
        c.i32Const(0);
      }
      c.i32Const(0);
      c.i32Const(0);
      c.i32Const(0);
      c.i32Const(0);
      if (this.deps.http !== undefined) {
        c.refNull(EQ_HEAP); // V_HTTP
        c.i32Const(0); // V_HALFOPEN
        c.i32Const(0); // V_NODELAY
      }
      if (this.deps.tls !== undefined) {
        c.refNull(EQ_HEAP); // V_TLS
        c.refNull(this.entArrT);
        c.i32Const(0);
      }
      c.structNew(this.srvType());
    });
  },

  /** Server.prototype.listen(port[, host][, cb]) -> 1, or 0 with the
   * error pending (ERR_SERVER_ALREADY_LISTEN, ERR_SOCKET_BAD_PORT). `host`
   * "" is no host; `cb` null is none. */
  listenHelper(): number {
    return this.fn("listen", [this.srvRef(), F64, this.strRef, I32, this.ref(this.deps.voidClos().clos)], [I32], (f) => {
      const c = f.c;
      const V = 0;
      const PORT = 1;
      const HOST = 2;
      const FLAGS = 3;
      const CB = 4;
      const FAM = f.local(I32);
      this.if_(c, () => this.vget(c, V, V_H), () => {
        this.throwNew(c, "%Error", "Error", (c2) => this.lit(c2, "Listen method has been called more than once without closing."), "ERR_SERVER_ALREADY_LISTEN");
        c.i32Const(0);
        c.return_();
      });
      this.if_(c, () => {
        c.localGet(CB);
        c.refIsNull();
        c.i32Eqz();
      }, () => {
        c.localGet(V);
        c.localGet(CB);
        c.i32Const(1);
        c.i32Const(0);
        c.call(this.addHelper(LV_LISTENING));
      });
      this.vset(c, V, V_LID, () => {
        this.vget(c, V, V_LID);
        c.i32Const(1);
        c.i32Add();
      });
      c.localGet(PORT);
      c.call(this.validatePortHelper("options.port"));
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      this.vset(c, V, V_FLAGS, () => c.localGet(FLAGS));
      this.if_(c, () => {
        c.localGet(HOST);
        c.arrayLen();
      }, () => {
        // lookupAndListen: dns.lookup(address, { all: true }, ...).
        this.vset(c, V, V_LOOKUP_PORT, () => {
          c.localGet(PORT);
          c.i32TruncF64S();
        });
        this.vset(c, V, V_LOOKUP_LID, () => this.vget(c, V, V_LID));
        this.vset(c, V, V_ADDR, () => c.localGet(HOST));
        c.localGet(HOST);
        c.call(this.isIPHelper());
        c.localTee(FAM);
        c.ifVoid();
        // An IP literal: dns.lookup answers on a nextTick.
        this.nextTick(c, this.listenLookupIpTick(), { srv: () => c.localGet(V), x: () => c.localGet(HOST), n: () => c.localGet(FAM) });
        c.else_();
        this.vset(c, V, V_LOOKUP, () => {
          c.localGet(V);
          c.localGet(HOST);
          c.i32Const(0);
          c.i32Const(0);
          c.call(this.resolveOpHelper());
        });
        c.end();
      }, () => {
        c.localGet(V);
        c.refNull(this.deps.strType());
        c.localGet(PORT);
        c.i32TruncF64S();
        c.i32Const(4);
        c.localGet(FLAGS);
        c.call(this.setupListenHelper());
      });
      c.i32Const(1);
    });
  },

  listenLookupIpTick(): number {
    return this.tickFn("listenLookupIp", (f, e) => {
      const c = f.c;
      c.localGet(e.srv);
      c.refNull(this.deps.errType());
      c.localGet(e.x);
      emitFlatCast(c, this.deps.strType());
      c.localGet(e.n);
      c.call(this.listenLookupDoneHelper());
    });
  },

  /** lookupAndListen's dns.lookup callback. */
  listenLookupDoneHelper(): number {
    return this.fn("listenLookupDone", [this.srvRef(), this.errRef, this.strRef, I32], [], (f) => {
      const c = f.c;
      const V = 0;
      this.if_(c, () => {
        this.vget(c, V, V_LOOKUP_LID);
        this.vget(c, V, V_LID);
        c.i32Ne();
      }, () => c.return_());
      this.if_(c, () => {
        c.localGet(1);
        c.refIsNull();
        c.i32Eqz();
      }, () => {
        c.localGet(V);
        c.localGet(1);
        c.call(this.emitHelper(LV_ERROR));
        c.drop();
        c.return_();
      });
      c.localGet(V);
      c.localGet(2);
      this.vget(c, V, V_LOOKUP_PORT);
      c.localGet(3);
      this.vget(c, V, V_FLAGS);
      c.call(this.setupListenHelper());
    });
  },

  /** setupListenHandle(address, port, addressType, backlog, fd, flags) —
   * `addr` null: '::', falling back to '0.0.0.0' when that bind fails. */
  setupListenHelper(): number {
    return this.fn("setupListen", [this.srvRef(), this.strRef, I32, I32, I32], [], (f) => {
      const c = f.c;
      const V = 0;
      const ADDR = 1;
      const P = 2;
      const FAM = 3;
      const FLAGS = 4;
      const R = f.local(I32);
      const ERR = f.local(this.errRef);
      const g = this.g();
      const op = (): void => {
        c.localGet(V);
        c.localGet(ADDR);
        c.localGet(P);
        c.localGet(FAM);
        c.localGet(FLAGS);
        c.call(this.listenOpHelper());
        c.localSet(R);
      };
      this.if_(c, () => {
        c.localGet(ADDR);
        c.refIsNull();
      }, () => {
        this.lit(c, "::");
        c.localSet(ADDR);
        c.i32Const(6);
        c.localSet(FAM);
        op();
        this.if_(c, () => {
          c.localGet(R);
          c.i32Const(0);
          c.i32LtS();
          c.globalGet(g.stage);
          c.i32Const(1);
          c.i32Eq();
          c.i32And();
        }, () => {
          this.lit(c, "0.0.0.0");
          c.localSet(ADDR);
          c.i32Const(4);
          c.localSet(FAM);
          op();
        });
      }, op);
      this.if_(c, () => {
        c.localGet(R);
        c.i32Const(0);
        c.i32LtS();
      }, () => {
        c.localGet(R);
        this.lit(c, "listen");
        c.localGet(ADDR);
        c.localGet(P);
        c.call(this.uvHostPortExHelper());
        c.localSet(ERR);
        this.nextTick(c, this.srvEmitErrorTick(), { srv: () => c.localGet(V), err: () => c.localGet(ERR) });
        c.return_();
      });
      this.vset(c, V, V_H, () => c.localGet(R));
      c.localGet(R);
      c.localGet(V);
      c.call(this.tableSetHelper());
      this.nextTick(c, this.emitListeningTick(), { srv: () => c.localGet(V) });
    });
  },

  emitListeningTick(): number {
    return this.tickFn("emitListeningNT", (f, e) => {
      const c = f.c;
      this.if_(c, () => this.vget(c, e.srv, V_H), () => {
        c.localGet(e.srv);
        c.call(this.emitHelper(LV_LISTENING));
        c.drop();
      });
    });
  },

  srvEmitErrorTick(): number {
    return this.tickFn("srvEmitErrorNT", (f, e) => {
      f.c.localGet(e.srv);
      f.c.localGet(e.err);
      f.c.call(this.emitHelper(LV_ERROR));
      f.c.drop();
    });
  },

  /** Server.prototype.close(cb) — the real one (`cb` null is none). */
  srvCloseHelper(): number {
    return this.fn("srvClose", [this.srvRef(), this.ref(this.deps.voidClos().clos)], [], (f) => {
      const c = f.c;
      const V = 0;
      // INC-29 U2: http.Server.prototype.close runs httpServerPreClose first.
      if (this.deps.http !== undefined) {
        this.if_(c, () => {
          this.vget(c, V, V_HTTP);
          c.refIsNull();
          c.i32Eqz();
        }, () => {
          c.localGet(V);
          c.call(this.deps.http!.preClose());
        });
      }
      this.vset(c, V, V_LID, () => {
        this.vget(c, V, V_LID);
        c.i32Const(1);
        c.i32Add();
      });
      this.if_(c, () => {
        c.localGet(1);
        c.refIsNull();
        c.i32Eqz();
      }, () => {
        c.localGet(V);
        c.localGet(1);
        c.i32Const(1);
        c.i32Const(0);
        c.call(this.addHelper(LV_CLOSE));
      });
      this.if_(c, () => this.vget(c, V, V_H), () => {
        this.hostClose(c, () => this.vget(c, V, V_H));
        this.vset(c, V, V_H, () => c.i32Const(0));
        this.closure(c, this.noopCloseTick(), {});
        c.call(this.closingPushHelper());
      });
      c.localGet(V);
      c.call(this.emitCloseIfDrainedHelper());
    });
  },

  /** Server.prototype._emitCloseIfDrained */
  emitCloseIfDrainedHelper(): number {
    return this.fn("emitCloseIfDrained", [this.srvRef()], [], (f) => {
      const c = f.c;
      const V = 0;
      this.if_(c, () => {
        this.vget(c, V, V_H);
        this.vget(c, V, V_CONNS);
        c.i32Or();
      }, () => c.return_());
      this.nextTick(c, this.srvEmitCloseTick(), { srv: () => c.localGet(V) });
    });
  },

  srvEmitCloseTick(): number {
    return this.tickFn("srvEmitCloseNT", (f, e) => {
      f.c.localGet(e.srv);
      f.c.call(this.emitHelper(LV_CLOSE));
      f.c.drop();
    });
  },

  /** server.address().port — null.port's TypeError before a listen. */
  srvPortHelper(): number {
    return this.fn("srvPort", [this.srvRef()], [F64], (f) => {
      const c = f.c;
      this.if_(c, () => {
        this.vget(c, 0, V_H);
        c.i32Eqz();
      }, () => {
        this.deps.newError(c, "%TypeError", "TypeError", (c2) => this.lit(c2, "Cannot read properties of null (reading 'port')"), (c2) => c2.refNull(this.deps.strType()));
        this.deps.throwStack(c);
        c.f64Const(0);
        c.return_();
      });
      this.vget(c, 0, V_PORT);
      c.f64ConvertI32S();
    });
  },

  /** server.listening */
  srvListeningHelper(): number {
    return this.fn("srvListening", [this.srvRef()], [I32], (f) => {
      this.vget(f.c, 0, V_H);
      f.c.i32Const(0);
      f.c.i32Ne();
    });
  },

  /** The server's own `close` override slot (`server.close = fn`). */
  srvOverrideField(): number {
    return V_OVERRIDE;
  },

  /** onconnection(err, clientHandle) */
  acceptHelper(): number {
    return this.fn("accept", [this.srvRef(), I32, I32], [], (f) => {
      const c = f.c;
      const V = 0;
      const NH = 1;
      const P = 2;
      const S = f.local(this.sockRef());
      this.if_(c, () => {
        this.vget(c, V, V_H);
        c.i32Eqz();
      }, () => this.trap(c));
      c.call(this.sockNewHelper());
      c.localSet(S);
      // INC-29 U2: allowHalfOpen: self.allowHalfOpen (an http server's).
      if (this.deps.http !== undefined) this.sset(c, S, S_HALFOPEN, () => this.vget(c, V, V_HALFOPEN));
      this.sset(c, S, S_H, () => c.localGet(NH));
      this.sset(c, S, S_HAS_HANDLE, () => c.i32Const(1));
      c.localGet(NH);
      c.localGet(S);
      c.call(this.tableSetHelper());
      this.setPeer(c, S, P);
      // The constructor's this.read(0): the handle starts reading.
      c.localGet(S);
      c.f64Const(0);
      c.call(this.readHelper());
      c.drop();
      this.excReturn(c);
      // INC-29 U2: if (self.noDelay) setNoDelay(true) on the handle.
      if (this.deps.http !== undefined) {
        this.if_(c, () => this.vget(c, V, V_NODELAY), () => {
          this.sset(c, S, S_NODELAY, () => c.i32Const(1));
          c.i32Const(OP_NODELAY);
          c.i32Const(0);
          c.i32Const(0);
          this.sget(c, S, S_H);
          c.i32Const(1);
          this.netCall(c);
          c.drop();
        });
      }
      this.vset(c, V, V_CONNS, () => {
        this.vget(c, V, V_CONNS);
        c.i32Const(1);
        c.i32Add();
      });
      this.sset(c, S, S_SERVER, () => c.localGet(V));
      c.localGet(V);
      c.localGet(S);
      c.call(this.emitHelper(LV_CONN));
      c.drop();
    });
  },
} satisfies ThisType<NetBuilder> & PartMethods;

declare module "../net.js" {
  interface NetBuilder {
    srvNewHelper: (typeof netbServerPart)["srvNewHelper"];
    listenHelper: (typeof netbServerPart)["listenHelper"];
    listenLookupIpTick: (typeof netbServerPart)["listenLookupIpTick"];
    listenLookupDoneHelper: (typeof netbServerPart)["listenLookupDoneHelper"];
    setupListenHelper: (typeof netbServerPart)["setupListenHelper"];
    emitListeningTick: (typeof netbServerPart)["emitListeningTick"];
    srvEmitErrorTick: (typeof netbServerPart)["srvEmitErrorTick"];
    srvCloseHelper: (typeof netbServerPart)["srvCloseHelper"];
    emitCloseIfDrainedHelper: (typeof netbServerPart)["emitCloseIfDrainedHelper"];
    srvEmitCloseTick: (typeof netbServerPart)["srvEmitCloseTick"];
    srvPortHelper: (typeof netbServerPart)["srvPortHelper"];
    srvListeningHelper: (typeof netbServerPart)["srvListeningHelper"];
    srvOverrideField: (typeof netbServerPart)["srvOverrideField"];
    acceptHelper: (typeof netbServerPart)["acceptHelper"];
  }
}
