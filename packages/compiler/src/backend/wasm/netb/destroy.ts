/* NetBuilder part: destroy (lib/internal/streams/destroy.js and
 * Socket._destroy): errorOrDestroy, the 'error' / 'close' ticks, the
 * closing and pending lists, and the handle's close.
 *
 * Installed on NetBuilder.prototype by installPart (net.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { OP_CLOSE } from "./abi.js";
import { kDestroyed, kErrored, kErrorEmitted, kCloseEmitted, kClosed } from "./bits.js";
import {
  EQ_HEAP,
  EQ_REF,
  S_H,
  S_RS,
  S_WS,
  S_RERR,
  S_WERR,
  S_CONNECTING,
  S_SERVER,
  S_READING,
  S_WPEND,
  S_SPEND,
  S_HAS_HANDLE,
  S_TMO,
  V_CONNS,
} from "./layout.js";
import { L_CLOSE, L_ERROR } from "./lists.js";
import type { NetBuilder } from "../net.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const netbDestroyPart = {
  /* ── destroy (lib/internal/streams/destroy.js + Socket._destroy) ──── */

  /** errorOrDestroy(stream, err, sync): autoDestroy is always on. */
  errorOrDestroyHelper(): number {
    return this.fn("errorOrDestroy", [this.sockRef(), this.errRef, I32], [], (f) => {
      const c = f.c;
      this.if_(c, () => this.destroyedEither(c, 0), () => c.return_());
      c.localGet(0);
      c.localGet(1);
      c.call(this.destroyHelper());
    });
  },

  /** destroy(err) */
  destroyHelper(): number {
    return this.fn("destroy", [this.sockRef(), this.errRef], [], (f) => {
      const c = f.c;
      const S = 0;
      const ERR = 1;
      this.if_(c, () => this.destroyedEither(c, S), () => c.return_());
      this.checkError(c, S, ERR);
      this.sbitSetBoth(c, S, kDestroyed);
      c.localGet(S);
      c.localGet(ERR);
      c.call(this.socketDestroyHelper());
    });
  },

  /** checkError(err, w, r) */
  checkError(c: Code, s: number, err: number): void {
    this.if_(c, () => {
      c.localGet(err);
      c.refIsNull();
      c.i32Eqz();
    }, () => {
      this.if_(c, () => {
        this.sbits(c, s, S_WS, kErrored);
        c.i32Eqz();
      }, () => {
        this.sset(c, s, S_WERR, () => c.localGet(err));
        this.sbitSet(c, s, S_WS, kErrored);
      });
      this.if_(c, () => {
        this.sbits(c, s, S_RS, kErrored);
        c.i32Eqz();
      }, () => {
        this.sset(c, s, S_RERR, () => c.localGet(err));
        this.sbitSet(c, s, S_RS, kErrored);
      });
    });
  },

  /** Socket.prototype._destroy(exception, cb), with destroy.js's
   * onDestroy as cb. */
  socketDestroyHelper(): number {
    return this.fn("_destroy", [this.sockRef(), this.errRef], [], (f) => {
      const c = f.c;
      const S = 0;
      const ERR = 1;
      const V = f.local(this.srvRef());
      this.sset(c, S, S_CONNECTING, () => c.i32Const(0));
      // INC-29 U2: clearTimeout(this[kTimeout])
      if (this.deps.http !== undefined) {
        this.if_(c, () => {
          this.sget(c, S, S_TMO);
          c.f64Const(0);
          c.f64Ne();
        }, () => {
          this.sget(c, S, S_TMO);
          c.call(this.deps.http!.clearTimer());
        });
      }
      this.if_(c, () => this.sget(c, S, S_HAS_HANDLE), () => {
        c.localGet(S);
        c.localGet(ERR);
        c.refIsNull();
        c.i32Eqz();
        c.call(this.closeSocketHandleHelper());
        this.sset(c, S, S_HAS_HANDLE, () => c.i32Const(0));
        c.localGet(S);
        c.localGet(ERR);
        c.call(this.onDestroyHelper());
      }, () => {
        c.localGet(S);
        c.localGet(ERR);
        c.call(this.onDestroyHelper());
        this.nextTick(c, this.netCloseTick(), { sock: () => c.localGet(S) });
      });
      this.sget(c, S, S_SERVER);
      c.localTee(V);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      this.vset(c, V, V_CONNS, () => {
        this.vget(c, V, V_CONNS);
        c.i32Const(1);
        c.i32Sub();
      });
      c.localGet(V);
      c.call(this.emitCloseIfDrainedHelper());
      c.end();
    });
  },

  /** onDestroy(err) */
  onDestroyHelper(): number {
    return this.fn("onDestroy", [this.sockRef(), this.errRef], [], (f) => {
      const c = f.c;
      const S = 0;
      const ERR = 1;
      this.checkError(c, S, ERR);
      this.sbitSetBoth(c, S, kClosed);
      this.if_(c, () => {
        c.localGet(ERR);
        c.refIsNull();
        c.i32Eqz();
      }, () => {
        this.nextTick(c, this.emitErrorCloseTick(), { sock: () => c.localGet(S), err: () => c.localGet(ERR) });
      }, () => {
        this.nextTick(c, this.emitCloseTick(), { sock: () => c.localGet(S) });
      });
    });
  },

  /** emitErrorCloseNT(self, err) */
  emitErrorCloseTick(): number {
    return this.tickFn("emitErrorCloseNT", (f, e) => {
      const c = f.c;
      const S = e.sock;
      this.if_(c, () => {
        this.sbits(c, S, S_WS, kErrorEmitted);
        this.sbits(c, S, S_RS, kErrorEmitted);
        c.i32Or();
        c.i32Eqz();
      }, () => {
        this.sbitSetBoth(c, S, kErrorEmitted);
        c.localGet(S);
        c.localGet(e.err);
        c.call(this.emitHelper(L_ERROR));
        c.drop();
        this.excReturn(c);
      });
      this.sbitSetBoth(c, S, kCloseEmitted);
    });
  },

  /** destroy.js's emitCloseNT: emitClose is false for a Socket. */
  emitCloseTick(): number {
    return this.tickFn("emitCloseNT", (f, e) => {
      this.sbitSetBoth(f.c, e.sock, kCloseEmitted);
    });
  },

  /** net.js's emitCloseNT for a socket destroyed without a handle. */
  netCloseTick(): number {
    return this.tickFn("netCloseNT", (f, e) => {
      const c = f.c;
      c.i32Const(0);
      c.globalSet(this.g().emitArg);
      c.localGet(e.sock);
      c.call(this.emitHelper(L_CLOSE));
      c.drop();
    });
  },

  /** Queue one closing-phase callback. */
  closingPushHelper(): number {
    return this.listPushHelper("closingPush", () => this.g().closing, () => this.g().closingN);
  },

  /** uv__io_feed: queue a socket on the pending queue (once — a watcher
   * already queued is not queued again). */
  pendingPushHelper(): number {
    return this.listPushHelper("pendingPush", () => this.g().pend, () => this.g().pendN);
  },

  /** Append to the growable list in globals (arr, n). */
  listPushHelper(name: string, arrG: () => number, nG: () => number): number {
    return this.fn(name, [EQ_REF], [], (f) => {
      const c = f.c;
      const NT = f.local(this.ref(this.tableT));
      const g = { closing: arrG(), closingN: nG() };
      this.if_(c, () => {
        c.globalGet(g.closing);
        c.refIsNull();
      }, () => {
        c.i32Const(4);
        c.arrayNewDefault(this.tableT);
        c.globalSet(g.closing);
      });
      this.if_(c, () => {
        c.globalGet(g.closingN);
        c.globalGet(g.closing);
        c.arrayLen();
        c.i32GeU();
      }, () => {
        c.globalGet(g.closing);
        c.arrayLen();
        c.i32Const(1);
        c.i32Shl();
        c.arrayNewDefault(this.tableT);
        c.localSet(NT);
        c.localGet(NT);
        c.i32Const(0);
        c.globalGet(g.closing);
        c.i32Const(0);
        c.globalGet(g.closingN);
        c.arrayCopy(this.tableT, this.tableT);
        c.localGet(NT);
        c.globalSet(g.closing);
      });
      c.globalGet(g.closing);
      c.globalGet(g.closingN);
      c.localGet(0);
      c.arraySet(this.tableT);
      c.globalGet(g.closingN);
      c.i32Const(1);
      c.i32Add();
      c.globalSet(g.closingN);
    });
  },

  /** CLOSE the host handle `h` (if any) and forget it. */
  hostClose(c: Code, pushH: () => void): void {
    pushH();
    c.ifVoid();
    c.i32Const(OP_CLOSE);
    c.i32Const(0);
    c.i32Const(0);
    pushH();
    c.i32Const(0);
    this.netCall(c);
    c.ifVoid();
    this.trap(c);
    c.end();
    pushH();
    c.refNull(EQ_HEAP);
    c.call(this.tableSetHelper());
    c.end();
  },

  /** closeSocketHandle(self, isException): handle.close(() => emit
   * 'close'), the callback in the closing phase. */
  closeSocketHandleHelper(): number {
    return this.fn("closeSocketHandle", [this.sockRef(), I32], [], (f) => {
      const c = f.c;
      const S = 0;
      this.hostClose(c, () => this.sget(c, S, S_H));
      this.sset(c, S, S_H, () => c.i32Const(0));
      this.sset(c, S, S_READING, () => c.i32Const(0));
      this.closure(c, this.closeCbTick(), { sock: () => c.localGet(S), n: () => c.localGet(1) });
      c.call(this.closingPushHelper());
    });
  },

  /** The closing-phase callback of a socket's handle: libuv first
   * completes a write and then a shutdown still pending on the handle
   * with ECANCELED (each its own callback scope), then runs the close
   * callback, which emits 'close' (isException). */
  closeCbTick(): number {
    return this.tickFn("closeCb", (f, e) => {
      const c = f.c;
      const S = e.sock;
      this.if_(c, () => this.sget(c, S, S_WPEND), () => {
        this.sset(c, S, S_WPEND, () => c.i32Const(0));
        c.localGet(S);
        this.deps.osErrnoNum(c, "ECANCELED");
        this.lit(c, "write");
        c.call(this.errnoExHelper());
        c.call(this.onwriteHelper());
        this.excReturn(c);
        this.deps.checkpoint(c);
      });
      this.if_(c, () => this.sget(c, S, S_SPEND), () => {
        this.sset(c, S, S_SPEND, () => c.i32Const(0));
        c.localGet(S);
        c.refNull(this.deps.errType());
        c.call(this.onFinishHelper());
        this.excReturn(c);
        this.deps.checkpoint(c);
      });
      c.localGet(e.n);
      c.globalSet(this.g().emitArg);
      c.localGet(S);
      c.call(this.emitHelper(L_CLOSE));
      c.drop();
    });
  },

  /** A closed listening handle holds the loop one more iteration and has
   * no callback (Server.close's handle.close() takes none). */
  noopCloseTick(): number {
    return this.tickFn("closeNoop", () => undefined);
  },
} satisfies ThisType<NetBuilder> & PartMethods;

declare module "../net.js" {
  interface NetBuilder {
    errorOrDestroyHelper: (typeof netbDestroyPart)["errorOrDestroyHelper"];
    destroyHelper: (typeof netbDestroyPart)["destroyHelper"];
    checkError: (typeof netbDestroyPart)["checkError"];
    socketDestroyHelper: (typeof netbDestroyPart)["socketDestroyHelper"];
    onDestroyHelper: (typeof netbDestroyPart)["onDestroyHelper"];
    emitErrorCloseTick: (typeof netbDestroyPart)["emitErrorCloseTick"];
    emitCloseTick: (typeof netbDestroyPart)["emitCloseTick"];
    netCloseTick: (typeof netbDestroyPart)["netCloseTick"];
    closingPushHelper: (typeof netbDestroyPart)["closingPushHelper"];
    pendingPushHelper: (typeof netbDestroyPart)["pendingPushHelper"];
    listPushHelper: (typeof netbDestroyPart)["listPushHelper"];
    hostClose: (typeof netbDestroyPart)["hostClose"];
    closeSocketHandleHelper: (typeof netbDestroyPart)["closeSocketHandleHelper"];
    closeCbTick: (typeof netbDestroyPart)["closeCbTick"];
    noopCloseTick: (typeof netbDestroyPart)["noopCloseTick"];
  }
}
