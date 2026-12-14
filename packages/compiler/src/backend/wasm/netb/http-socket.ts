/* NetBuilder part: what an http module adds to a Socket (INC-29 U2):
 * cork / uncork and the Writable's length getters, the socket
 * timeout, the handle's read start / stop, ref, setKeepAlive and the
 * connect exception.
 *
 * Installed on NetBuilder.prototype by installPart (net.ts). */
import { F64, I32 } from "../module.js";
import { OP_READ_STOP } from "./abi.js";
import { wWriting, wNeedDrain, wCorked } from "./bits.js";
import {
  S_H,
  S_WS,
  S_RLEN,
  S_WLEN,
  S_READING,
  S_WPEND,
  S_HAS_HANDLE,
  S_CORKED,
  S_UNREF,
  S_TMO,
  S_TIMEOUT,
  S_KEEPALIVE,
  S_LWQS,
} from "./layout.js";
import { L_TIMEOUT } from "./lists.js";
import type { NetBuilder } from "../net.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const netbHttpSocketPart = {
  /* ── INC-29 U2: what an http module adds to a Socket ──────────────── */

  /** Writable.prototype.cork */
  corkHelper(): number {
    return this.fn("cork", [this.sockRef()], [], (f) => {
      const c = f.c;
      this.sbitSet(c, 0, S_WS, wCorked);
      this.sset(c, 0, S_CORKED, () => {
        this.sget(c, 0, S_CORKED);
        c.i32Const(1);
        c.i32Add();
      });
    });
  },

  /** Writable.prototype.uncork */
  uncorkHelper(): number {
    return this.fn("uncork", [this.sockRef()], [], (f) => {
      const c = f.c;
      const S = 0;
      this.if_(c, () => this.sget(c, S, S_CORKED), () => {
        this.sset(c, S, S_CORKED, () => {
          this.sget(c, S, S_CORKED);
          c.i32Const(1);
          c.i32Sub();
        });
        this.if_(c, () => {
          this.sget(c, S, S_CORKED);
          c.i32Eqz();
        }, () => this.sbitClr(c, S, S_WS, wCorked));
        this.if_(c, () => {
          this.sbits(c, S, S_WS, wWriting);
          c.i32Eqz();
        }, () => {
          c.localGet(S);
          c.call(this.clearBufferHelper());
        });
      });
    });
  },

  /** `socket._writableState.corked = 1` (OutgoingMessage.end's own
   * assignment: the counter only, not the kCorked bit). */
  corkedOneHelper(): number {
    return this.fn("corkedOne", [this.sockRef()], [], (f) => {
      this.sset(f.c, 0, S_CORKED, () => f.c.i32Const(1));
    });
  },

  /** writableLength / writableCorked / writableFinished readers. */
  wlenHelper(): number {
    return this.fn("wlen", [this.sockRef()], [I32], (f) => this.sget(f.c, 0, S_WLEN));
  },

  writableCorkedHelper(): number {
    return this.fn("wcorked", [this.sockRef()], [I32], (f) => this.sget(f.c, 0, S_CORKED));
  },

  /** Readable.readableLength */
  rlenHelper(): number {
    return this.fn("rlen", [this.sockRef()], [I32], (f) => this.sget(f.c, 0, S_RLEN));
  },

  /** Writable.needDrain */
  needDrainHelper(): number {
    return this.fn("needDrain", [this.sockRef()], [I32], (f) => this.sbits(f.c, 0, S_WS, wNeedDrain));
  },

  /** Socket.prototype._unrefTimer: refresh this[kTimeout]. */
  unrefTimerHelper(): number {
    const http = this.deps.http!;
    return this.fn("_unrefTimer", [this.sockRef()], [], (f) => {
      const c = f.c;
      this.if_(c, () => {
        this.sget(c, 0, S_TMO);
        c.f64Const(0);
        c.f64Ne();
      }, () => {
        this.sget(c, 0, S_TMO);
        c.call(http.refreshTimer());
        c.drop();
      });
    });
  },

  /** setStreamTimeout(msecs) for an msecs already a valid duration. */
  setTimeoutHelper(): number {
    const http = this.deps.http!;
    return this.fn("setTimeout", [this.sockRef(), F64], [], (f) => {
      const c = f.c;
      const S = 0;
      const MS = 1;
      this.if_(c, () => {
        c.localGet(S);
        c.call(this.destroyedHelper());
      }, () => c.return_());
      this.sset(c, S, S_TIMEOUT, () => c.localGet(MS));
      this.if_(c, () => {
        this.sget(c, S, S_TMO);
        c.f64Const(0);
        c.f64Ne();
      }, () => {
        this.sget(c, S, S_TMO);
        c.call(http.clearTimer());
        this.sset(c, S, S_TMO, () => c.f64Const(0));
      });
      this.if_(c, () => {
        c.localGet(MS);
        c.f64Const(0);
        c.f64Ne();
      }, () => {
        // setUnrefTimeout(this._onTimeout.bind(this), msecs)
        this.sset(c, S, S_TMO, () => {
          this.closure(c, this.onTimeoutTick(), { sock: () => c.localGet(S) });
          c.localGet(MS);
          c.call(http.setTimeoutHandle());
          c.call(http.unrefTimer());
        });
      });
    });
  },

  /** Socket.prototype._onTimeout. The handle's writeQueueSize is the
   * bytes of the write the host still holds (S_LWQS while one is
   * outstanding, else 0: SEMANTICS.md S088 (j)). */
  onTimeoutTick(): number {
    return this.tickFn("_onTimeout", (f, e) => {
      const c = f.c;
      const S = e.sock;
      // this[kTimeout] still names the timer (a fired one-shot can be
      // refreshed while its callback runs: timers.ts's firing flag).
      this.if_(c, () => {
        this.sget(c, S, S_LWQS);
        c.i32Const(0);
        c.i32GtS();
        this.sget(c, S, S_HAS_HANDLE);
        c.i32And();
        this.sget(c, S, S_WPEND);
        c.i32Eqz();
        c.i32And();
      }, () => {
        this.sset(c, S, S_LWQS, () => c.i32Const(0));
        c.localGet(S);
        c.call(this.unrefTimerHelper());
        c.return_();
      });
      c.localGet(S);
      c.call(this.emitHelper(L_TIMEOUT));
      c.drop();
    });
  },

  /** handle.reading = true; handle.readStart() (an error destroys). */
  readStartHandleHelper(): number {
    return this.fn("handleReadStart", [this.sockRef()], [], (f) => {
      f.c.localGet(0);
      f.c.call(this.tryReadStartHelper());
    });
  },

  /** handle.reading = false; handle.readStop() */
  readStopHandleHelper(): number {
    return this.fn("handleReadStop", [this.sockRef()], [], (f) => {
      const c = f.c;
      const R = f.local(I32);
      this.sset(c, 0, S_READING, () => c.i32Const(0));
      c.i32Const(OP_READ_STOP);
      c.i32Const(0);
      c.i32Const(0);
      this.sget(c, 0, S_H);
      c.i32Const(0);
      this.netCall(c);
      c.localSet(R);
      this.if_(c, () => {
        c.localGet(R);
        c.i32Const(0);
        c.i32GtS();
      }, () => this.trap(c));
    });
  },

  /** Socket.prototype.ref / unref (the handle exists: the http module only
   * calls them on connected sockets). */
  refHelper(on: boolean): number {
    return this.fn(on ? "ref" : "unref", [this.sockRef()], [], (f) => {
      this.sset(f.c, 0, S_UNREF, () => f.c.i32Const(on ? 0 : 1));
    });
  },

  /** Socket.prototype.setKeepAlive(enable): recorded, not applied
   * (SEMANTICS.md S088 (c)). */
  setKeepAliveHelper(): number {
    return this.fn("setKeepAlive", [this.sockRef(), I32], [], (f) => {
      this.sset(f.c, 0, S_KEEPALIVE, () => f.c.localGet(1));
    });
  },

  /** Socket.prototype.connect for net.createConnection(options) with the
   * agent's options: kSetNoDelay from options.noDelay, then
   * socket.setTimeout(options.timeout) when it is truthy, then the
   * connect — the same as connectHelper's otherwise. */
  connectExHelper(): number {
    return this.fn("connectEx", [F64, this.strRef, I32, F64], [this.sockRef()], (f) => {
      const CB = f.local(this.ref(this.deps.voidClos().clos));
      const ATTEMPT = f.local(this.deps.dynRef());
      this.connectBody(f, CB, ATTEMPT, { noDelay: 2, timeout: 3 });
    });
  },

  /** INC-29 U4: connectExHelper with a 'connect' callback (tls.connect's
   * `tlssock.connect(options, tlssock._start)` through the https Agent). */
  connectExCbHelper(): number {
    return this.fn("connectExCb", [F64, this.strRef, I32, F64, this.ref(this.deps.voidClos().clos)], [this.sockRef()], (f) => {
      const ATTEMPT = f.local(this.deps.dynRef());
      this.connectBody(f, 4, ATTEMPT, { noDelay: 2, timeout: 3 });
    });
  },
} satisfies ThisType<NetBuilder> & PartMethods;

declare module "../net.js" {
  interface NetBuilder {
    corkHelper: (typeof netbHttpSocketPart)["corkHelper"];
    uncorkHelper: (typeof netbHttpSocketPart)["uncorkHelper"];
    corkedOneHelper: (typeof netbHttpSocketPart)["corkedOneHelper"];
    wlenHelper: (typeof netbHttpSocketPart)["wlenHelper"];
    writableCorkedHelper: (typeof netbHttpSocketPart)["writableCorkedHelper"];
    rlenHelper: (typeof netbHttpSocketPart)["rlenHelper"];
    needDrainHelper: (typeof netbHttpSocketPart)["needDrainHelper"];
    unrefTimerHelper: (typeof netbHttpSocketPart)["unrefTimerHelper"];
    setTimeoutHelper: (typeof netbHttpSocketPart)["setTimeoutHelper"];
    onTimeoutTick: (typeof netbHttpSocketPart)["onTimeoutTick"];
    readStartHandleHelper: (typeof netbHttpSocketPart)["readStartHandleHelper"];
    readStopHandleHelper: (typeof netbHttpSocketPart)["readStopHandleHelper"];
    refHelper: (typeof netbHttpSocketPart)["refHelper"];
    setKeepAliveHelper: (typeof netbHttpSocketPart)["setKeepAliveHelper"];
    connectExHelper: (typeof netbHttpSocketPart)["connectExHelper"];
    connectExCbHelper: (typeof netbHttpSocketPart)["connectExCbHelper"];
  }
}
