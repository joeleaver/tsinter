/* NetBuilder part: net.Socket: the constructor, write and end,
 * destroySoon, setNoDelay, bytesWritten, the peer's address, and
 * port validation.
 *
 * Installed on NetBuilder.prototype by installPart (net.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import { OP_NODELAY } from "./abi.js";
import { kSync, wEnding, wFinished, wSync, wAllNoop } from "./bits.js";
import {
  EQ_HEAP,
  S_H,
  S_WS,
  S_WBUF,
  S_WBUFIDX,
  S_WBUFN,
  S_CONNECTING,
  S_WAF,
  S_PEND,
  S_DISPATCHED,
  S_NODELAY,
  S_PEER_ADDR,
  S_PEER_PORT,
  S_PEER_FAMILY,
  S_PEER_CACHED,
  S_HAS_HANDLE,
  S_HALFOPEN,
} from "./layout.js";
import { L_END, L_FINISH } from "./lists.js";
import type { NetBuilder } from "../net.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const netbSocketPart = {
  /* ── net.Socket ────────────────────────────────────────────────────── */

  /** A fresh Socket's state: Readable's kSync, Writable's kSync and
   * kAllNoop (resetBuffer), and the constructor's own
   * this.on('end', onReadableStreamEnd). */
  sockNewHelper(): number {
    return this.fn("sockNew", [], [this.sockRef()], (f) => {
      const c = f.c;
      const S = f.local(this.sockRef());
      const T = this.sockType();
      c.i32Const(0); // S_H
      c.i32Const(kSync); // S_RS
      c.i32Const(wSync | wAllNoop); // S_WS
      c.i32Const(0); // S_RLEN
      c.refNull(this.chunkArrT);
      c.i32Const(0);
      c.i32Const(0);
      c.i32Const(0); // S_WLEN
      c.i32Const(0); // S_WRITELEN
      c.refNull(this.deps.errClos().clos);
      c.i32Const(0); // S_PENDINGCB
      c.refNull(this.wreqArrT);
      c.i32Const(0);
      c.i32Const(0);
      c.refNull(this.atiT);
      c.refNull(this.ecArrT);
      c.i32Const(0);
      c.refNull(this.deps.errType());
      c.refNull(this.deps.errType());
      c.i32Const(0); // S_CONNECTING
      c.refNull(this.srvType());
      c.i32Const(0); // S_WAF
      c.refNull(this.deps.bytesType());
      c.f64Const(0); // S_DISPATCHED
      c.i32Const(0); // S_NODELAY
      c.refNull(this.deps.strType());
      c.i32Const(0);
      c.i32Const(0);
      c.i32Const(0); // S_PEER_CACHED
      c.i32Const(0); // S_READING
      c.refNull(this.deps.strType()); // S_HOST
      c.i32Const(0);
      c.refNull(this.strArrT);
      c.refNull(this.i32ArrT);
      c.i32Const(0);
      c.i32Const(0);
      c.refNull(this.deps.errType());
      c.i32Const(0);
      c.refNull(this.deps.strType());
      c.i32Const(0);
      c.i32Const(0); // S_WPEND
      c.i32Const(0); // S_SPEND
      c.i32Const(0); // S_HAS_HANDLE
      c.i32Const(0); // S_MULTI
      for (let i = 0; i < 6; i++) {
        c.refNull(this.entArrT);
        c.i32Const(0);
      }
      c.i32Const(0); // S_LOOKUP
      if (this.deps.http !== undefined) {
        c.i32Const(0); // S_CORKED
        c.i32Const(0); // S_UNREF
        c.f64Const(0); // S_TMO
        c.f64Const(-1); // S_TIMEOUT
        c.refNull(EQ_HEAP); // S_HTTPMSG
        c.refNull(EQ_HEAP); // S_PARSER
        c.i32Const(0); // S_CONSUMED
        c.i32Const(0); // S_HPAUSED
        c.i32Const(0); // S_HADERR
        c.i32Const(0); // S_HALFOPEN
        c.i32Const(0); // S_KEEPALIVE
        c.i32Const(0); // S_LWQS
        for (let i = 0; i < 6; i++) {
          c.refNull(this.entArrT);
          c.i32Const(0);
        }
        c.refNull(EQ_HEAP); // S_HCLI
        c.i32Const(0); // S_FREEGUARD
      }
      if (this.deps.tls !== undefined) {
        c.refNull(EQ_HEAP); // S_TLS
        c.refNull(this.entArrT);
        c.i32Const(0);
      }
      c.structNew(T);
      c.localSet(S);
      c.localGet(S);
      this.closure(c, this.onReadableStreamEndTick(), { sock: () => c.localGet(S) });
      c.i32Const(0);
      c.i32Const(0);
      c.call(this.addHelper(L_END));
      c.localGet(S);
    });
  },

  /** onReadableStreamEnd: write becomes writeAfterFIN (allowHalfOpen is
   * false). */
  onReadableStreamEndTick(): number {
    return this.tickFn("onReadableStreamEnd", (f, e) => {
      if (this.deps.http !== undefined) {
        // INC-29 U2: if (!this.allowHalfOpen)
        this.if_(f.c, () => {
          this.sget(f.c, e.sock, S_HALFOPEN);
          f.c.i32Eqz();
        }, () => this.sset(f.c, e.sock, S_WAF, () => f.c.i32Const(1)));
        return;
      }
      this.sset(f.c, e.sock, S_WAF, () => f.c.i32Const(1));
    });
  },

  /** socket.write(chunk[, cb]) for a chunk already in bytes: Socket's
   * write, or writeAfterFIN once the peer ended and the writable side has
   * ended too -> write()'s boolean. */
  sockWriteHelper(): number {
    return this.fn("sockWrite", [this.sockRef(), this.bytesRef, I32, this.eclosRef()], [I32], (f) => {
      const c = f.c;
      const S = 0;
      const ER = f.local(this.errRef);
      this.if_(c, () => {
        this.sget(c, S, S_WAF);
        this.sbits(c, S, S_WS, wEnding);
        c.i32And();
      }, () => {
        this.deps.newError(c, "%Error", "Error", (c2) => this.lit(c2, "This socket has been ended by the other party"), (c2) => this.lit(c2, "EPIPE"));
        c.localSet(ER);
        this.if_(c, () => {
          c.localGet(3);
          c.refIsNull();
          c.i32Eqz();
        }, () => {
          this.nextTick(c, this.cbTick(), { err: () => c.localGet(ER), x: () => c.localGet(3) });
        });
        c.localGet(S);
        c.localGet(ER);
        c.call(this.destroyHelper());
        c.i32Const(0);
        c.return_();
      });
      c.localGet(S);
      c.localGet(1);
      c.localGet(2);
      c.localGet(3);
      c.call(this.writeHelper());
      c.i32Const(1);
      c.i32Eq();
    });
  },

  /** socket.end([chunk][, cb]) */
  sockEndHelper(): number {
    return this.fn("sockEnd", [this.sockRef(), this.bytesRef, I32, this.eclosRef()], [], (f) => {
      const c = f.c;
      c.localGet(0);
      c.localGet(1);
      c.localGet(2);
      c.localGet(3);
      c.call(this.endHelper());
    });
  },

  /** Socket.prototype.destroySoon */
  destroySoonHelper(): number {
    return this.fn("destroySoon", [this.sockRef()], [], (f) => {
      const c = f.c;
      const S = 0;
      this.if_(c, () => {
        c.localGet(S);
        c.call(this.writableHelper());
      }, () => {
        c.localGet(S);
        c.refNull(this.deps.bytesType());
        c.i32Const(0);
        c.refNull(this.deps.errClos().clos);
        c.call(this.endHelper());
      });
      this.if_(c, () => this.sbits(c, S, S_WS, wFinished), () => {
        c.localGet(S);
        c.refNull(this.deps.errType());
        c.call(this.destroyHelper());
      }, () => {
        c.localGet(S);
        this.closure(c, this.destroyOnFinishTick(), { sock: () => c.localGet(S) });
        c.i32Const(1);
        c.i32Const(0);
        c.call(this.addHelper(L_FINISH));
      });
    });
  },

  /** this.once('finish', this.destroy) */
  destroyOnFinishTick(): number {
    return this.tickFn("destroyOnFinish", (f, e) => {
      f.c.localGet(e.sock);
      f.c.refNull(this.deps.errType());
      f.c.call(this.destroyHelper());
    });
  },

  /** Socket.prototype.setNoDelay(enable) */
  setNoDelayHelper(): number {
    return this.fn("setNoDelay", [this.sockRef(), I32], [], (f) => {
      const c = f.c;
      const S = 0;
      const EN = 1;
      this.if_(c, () => {
        this.sget(c, S, S_HAS_HANDLE);
        c.i32Eqz();
      }, () => {
        this.sset(c, S, S_NODELAY, () => c.localGet(EN));
        c.return_();
      });
      this.if_(c, () => {
        c.localGet(EN);
        this.sget(c, S, S_NODELAY);
        c.i32Ne();
      }, () => {
        this.sset(c, S, S_NODELAY, () => c.localGet(EN));
        // A handle still waiting for its host socket (a lookup) applies
        // it at connect (afterConnect's own kSetNoDelay).
        this.if_(c, () => this.sget(c, S, S_H), () => {
          c.i32Const(OP_NODELAY);
          c.i32Const(0);
          c.i32Const(0);
          this.sget(c, S, S_H);
          c.localGet(EN);
          this.netCall(c);
          c.drop();
        });
      });
    });
  },

  /** bytesWritten: the handle's bytes plus every byte still buffered or
   * pending a connect. */
  bytesWrittenHelper(): number {
    return this.fn("bytesWritten", [this.sockRef()], [F64], (f) => {
      const c = f.c;
      const S = 0;
      const I = f.local(I32);
      const T = f.local(F64);
      const bt = this.deps.bytesType();
      this.sget(c, S, S_DISPATCHED);
      c.localSet(T);
      this.sget(c, S, S_WBUFIDX);
      c.localSet(I);
      this.if_(c, () => {
        this.sget(c, S, S_WBUF);
        c.refIsNull();
        c.i32Eqz();
      }, () => {
        this.while_(c, () => {
          c.localGet(I);
          this.sget(c, S, S_WBUFN);
          c.i32LtS();
        }, () => {
          c.localGet(T);
          this.sget(c, S, S_WBUF);
          c.localGet(I);
          c.arrayGet(this.wreqArrT);
          c.structGet(this.wreqT, 0);
          c.structGet(bt, 2);
          c.f64ConvertI32S();
          c.f64Add();
          c.localSet(T);
          c.localGet(I);
          c.i32Const(1);
          c.i32Add();
          c.localSet(I);
        });
      });
      this.if_(c, () => {
        this.sget(c, S, S_PEND);
        c.refIsNull();
        c.i32Eqz();
      }, () => {
        c.localGet(T);
        this.sget(c, S, S_PEND);
        c.structGet(bt, 2);
        c.f64ConvertI32S();
        c.f64Add();
        c.localSet(T);
      });
      c.localGet(T);
    });
  },

  /** remoteAddress: _getpeername().address — null for undefined. */
  remoteAddressHelper(): number {
    return this.fn("remoteAddress", [this.sockRef()], [this.strRef], (f) => {
      const c = f.c;
      const S = 0;
      this.if_(c, () => {
        this.sget(c, S, S_HAS_HANDLE);
        c.i32Eqz();
        this.sget(c, S, S_CONNECTING);
        c.i32Or();
        this.sget(c, S, S_H);
        c.i32Eqz();
        c.i32Or();
      }, () => {
        this.sget(c, S, S_PEER_CACHED);
        c.ifResult(this.strRef);
        this.sget(c, S, S_PEER_ADDR);
        c.else_();
        c.refNull(this.deps.strType());
        c.end();
        c.return_();
      });
      this.sset(c, S, S_PEER_CACHED, () => c.i32Const(1));
      this.sget(c, S, S_PEER_ADDR);
    });
  },

  /** Record a peer from an event payload at `p`: u32 family, u32 port, the
   * address run. */
  setPeer(c: Code, s: number, p: number): void {
    this.sset(c, s, S_PEER_FAMILY, () => this.loadU32(c, p, 0));
    this.sset(c, s, S_PEER_PORT, () => this.loadU32(c, p, 4));
    this.sset(c, s, S_PEER_ADDR, () => {
      c.localGet(p);
      c.i32Const(8);
      c.i32Add();
      c.call(this.readRunHelper());
    });
  },

  /** validatePort(port, name) — ERR_SOCKET_BAD_PORT. Answers 1, or 0 with
   * the error pending. */
  validatePortHelper(name: string): number {
    return this.fn(`validatePort.${name}`, [F64], [I32], (f) => {
      const c = f.c;
      const P = 0;
      this.if_(c, () => {
        c.localGet(P);
        c.f64Const(0);
        c.f64Ge();
        c.localGet(P);
        c.f64Const(65535);
        c.f64Le();
        c.i32And();
        c.localGet(P);
        c.f64Trunc();
        c.localGet(P);
        c.f64Eq();
        c.i32And();
      }, () => {
        c.i32Const(1);
        c.return_();
      });
      this.throwNew(c, "%RangeError", "RangeError", (c2) => {
        this.lit(c2, `${name} should be >= 0 and < 65536. Received type number (`);
        c2.localGet(P);
        c2.call(this.deps.f64ToStr());
        this.concat(c2);
        this.lit(c2, ").");
        this.concat(c2);
      }, "ERR_SOCKET_BAD_PORT");
      c.i32Const(0);
    });
  },

  /** Throw a fresh error now (fills the pending cell). */
  throwNew(c: Code, className: string, name: string, pushMessage: (c: Code) => void, code: string): void {
    this.deps.newError(c, className, name, pushMessage, (c2) => this.lit(c2, code));
    this.deps.throwStack(c);
  },
} satisfies ThisType<NetBuilder> & PartMethods;

declare module "../net.js" {
  interface NetBuilder {
    sockNewHelper: (typeof netbSocketPart)["sockNewHelper"];
    onReadableStreamEndTick: (typeof netbSocketPart)["onReadableStreamEndTick"];
    sockWriteHelper: (typeof netbSocketPart)["sockWriteHelper"];
    sockEndHelper: (typeof netbSocketPart)["sockEndHelper"];
    destroySoonHelper: (typeof netbSocketPart)["destroySoonHelper"];
    destroyOnFinishTick: (typeof netbSocketPart)["destroyOnFinishTick"];
    setNoDelayHelper: (typeof netbSocketPart)["setNoDelayHelper"];
    bytesWrittenHelper: (typeof netbSocketPart)["bytesWrittenHelper"];
    remoteAddressHelper: (typeof netbSocketPart)["remoteAddressHelper"];
    setPeer: (typeof netbSocketPart)["setPeer"];
    validatePortHelper: (typeof netbSocketPart)["validatePortHelper"];
    throwNew: (typeof netbSocketPart)["throwNew"];
  }
}
