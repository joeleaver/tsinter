/* NetBuilder part: the Readable side's end and flow control:
 * endReadable, resume and pause, a 'data' listener's start, and the
 * handle's read start (Socket._read, tryReadStart).
 *
 * Installed on NetBuilder.prototype by installPart (net.ts). */
import { I32 } from "../module.js";
import { OP_READ_START } from "./abi.js";
import {
  kFlowing,
  kHasFlowing,
  kPaused,
  kHasPaused,
  kReading,
  kEnded,
  kEndEmitted,
  kResumeScheduled,
  kDataListening,
  kErrored,
  kCloseEmitted,
  wEnding,
  wFinished,
} from "./bits.js";
import { S_H, S_RS, S_WS, S_RLEN, S_CONNECTING, S_READING, S_HAS_HANDLE, S_HALFOPEN } from "./layout.js";
import { L_END, L_CONNECT, L_PAUSE, L_RESUME } from "./lists.js";
import type { NetBuilder } from "../net.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const netbReadableFlowPart = {
  /** endReadable(stream) */
  endReadableHelper(): number {
    return this.fn("endReadable", [this.sockRef()], [], (f) => {
      const c = f.c;
      const S = 0;
      this.if_(c, () => {
        this.sbits(c, S, S_RS, kEndEmitted);
        c.i32Eqz();
      }, () => {
        this.sbitSet(c, S, S_RS, kEnded);
        this.nextTick(c, this.endReadableTick(), { sock: () => c.localGet(S) });
      });
    });
  },

  /** endReadableNT(state, stream) */
  endReadableTick(): number {
    return this.tickFn("endReadableNT", (f, e) => {
      const c = f.c;
      const S = e.sock;
      this.if_(c, () => {
        this.sbits(c, S, S_RS, kErrored | kCloseEmitted | kEndEmitted);
        c.i32Eqz();
        this.sget(c, S, S_RLEN);
        c.i32Eqz();
        c.i32And();
      }, () => {
        this.sbitSet(c, S, S_RS, kEndEmitted);
        c.localGet(S);
        c.call(this.emitHelper(L_END));
        c.drop();
        this.excReturn(c);
        // A Socket's allowHalfOpen is false here (no lowering sets it) —
        // except an http server's (INC-29 U2), which is true.
        this.if_(c, () => {
          c.localGet(S);
          c.call(this.writableHelper());
          if (this.deps.http !== undefined) {
            this.sget(c, S, S_HALFOPEN);
            c.i32Eqz();
            c.i32And();
          }
        }, () => {
          this.nextTick(c, this.endWritableTick(), { sock: () => c.localGet(S) });
        }, () => {
          this.if_(c, () => this.sbits(c, S, S_WS, wFinished), () => {
            c.localGet(S);
            c.refNull(this.deps.errType());
            c.call(this.destroyHelper());
          });
        });
      });
    });
  },

  /** endWritableNT(stream) */
  endWritableTick(): number {
    return this.tickFn("endWritableNT", (f, e) => {
      const c = f.c;
      const S = e.sock;
      this.if_(c, () => {
        c.localGet(S);
        c.call(this.writableHelper());
        this.sbits(c, S, S_WS, wEnding);
        c.i32Eqz();
        c.i32And();
        c.localGet(S);
        c.call(this.destroyedHelper());
        c.i32Eqz();
        c.i32And();
      }, () => {
        c.localGet(S);
        c.refNull(this.deps.bytesType());
        c.i32Const(0);
        c.refNull(this.deps.errClos().clos);
        c.call(this.endHelper());
      });
    });
  },

  /** Readable.prototype.resume (a Socket's resume adds nothing without
   * the onread buffer option). */
  resumeHelper(): number {
    return this.fn("resume", [this.sockRef()], [], (f) => {
      const c = f.c;
      const S = 0;
      this.if_(c, () => {
        this.sbits(c, S, S_RS, kFlowing);
        c.i32Eqz();
      }, () => {
        this.sbitSet(c, S, S_RS, kHasFlowing | kFlowing);
        this.if_(c, () => {
          this.sbits(c, S, S_RS, kResumeScheduled);
          c.i32Eqz();
        }, () => {
          this.sbitSet(c, S, S_RS, kResumeScheduled);
          this.nextTick(c, this.resumeTick(), { sock: () => c.localGet(S) });
        });
      });
      this.sbitSet(c, S, S_RS, kHasPaused);
      this.sbitClr(c, S, S_RS, kPaused);
    });
  },

  /** resume_(stream, state) */
  resumeTick(): number {
    return this.tickFn("resume_", (f, e) => {
      const c = f.c;
      const S = e.sock;
      this.if_(c, () => {
        this.sbits(c, S, S_RS, kReading);
        c.i32Eqz();
      }, () => {
        c.localGet(S);
        c.f64Const(0);
        c.call(this.readHelper());
        c.drop();
        this.excReturn(c);
      });
      this.sbitClr(c, S, S_RS, kResumeScheduled);
      // INC-29 U2: stream.emit('resume') — an http server listens for it.
      if (this.deps.http !== undefined) {
        c.localGet(S);
        c.call(this.emitHelper(L_RESUME));
        c.drop();
        this.excReturn(c);
      }
      c.localGet(S);
      c.call(this.flowHelper());
      this.excReturn(c);
      this.if_(c, () => this.sbitsEq(c, S, S_RS, kFlowing | kReading, kFlowing), () => {
        c.localGet(S);
        c.f64Const(0);
        c.call(this.readHelper());
        c.drop();
      });
    });
  },

  /** Readable.prototype.pause */
  pauseHelper(): number {
    return this.fn("pause", [this.sockRef()], [], (f) => {
      const c = f.c;
      const S = 0;
      this.if_(c, () => {
        this.sbitsEq(c, S, S_RS, kHasFlowing | kFlowing, kHasFlowing);
        c.i32Eqz();
      }, () => {
        this.sbitSet(c, S, S_RS, kHasFlowing);
        this.sbitClr(c, S, S_RS, kFlowing);
        // INC-29 U2: this.emit('pause') — an http server listens for it.
        if (this.deps.http !== undefined) {
          c.localGet(S);
          c.call(this.emitHelper(L_PAUSE));
          c.drop();
        }
      });
      this.sbitSet(c, S, S_RS, kHasPaused | kPaused);
    });
  },

  /** Readable.prototype.on('data', ...)'s own side: kDataListening, and
   * resume() unless the stream was explicitly paused. Called after the
   * listener is added. */
  dataAddedHelper(): number {
    return this.fn("dataAdded", [this.sockRef()], [], (f) => {
      const c = f.c;
      const S = 0;
      this.sbitSet(c, S, S_RS, kDataListening);
      this.if_(c, () => {
        this.sbitsEq(c, S, S_RS, kHasFlowing | kFlowing, kHasFlowing);
        c.i32Eqz();
      }, () => {
        c.localGet(S);
        c.call(this.resumeHelper());
      });
    });
  },

  /** Socket.prototype._read */
  socketReadHelper(): number {
    return this.fn("_read", [this.sockRef()], [], (f) => {
      const c = f.c;
      const S = 0;
      this.if_(c, () => {
        this.sget(c, S, S_CONNECTING);
        this.sget(c, S, S_HAS_HANDLE);
        c.i32Eqz();
        c.i32Or();
      }, () => {
        c.localGet(S);
        this.closure(c, this.readOnConnectTick(), { sock: () => c.localGet(S) });
        c.i32Const(1);
        c.i32Const(0);
        c.call(this.addHelper(L_CONNECT));
      }, () => {
        this.if_(c, () => {
          this.sget(c, S, S_READING);
          c.i32Eqz();
        }, () => {
          c.localGet(S);
          c.call(this.tryReadStartHelper());
        });
      });
    });
  },

  /** this.once('connect', () => this._read(n)) */
  readOnConnectTick(): number {
    return this.tickFn("readOnConnect", (f, e) => {
      f.c.localGet(e.sock);
      f.c.call(this.socketReadHelper());
    });
  },

  /** tryReadStart(socket) */
  tryReadStartHelper(): number {
    return this.fn("tryReadStart", [this.sockRef()], [], (f) => {
      const c = f.c;
      const S = 0;
      const R = f.local(I32);
      this.if_(c, () => {
        this.sget(c, S, S_H);
        c.i32Eqz();
      }, () => this.trap(c));
      this.sset(c, S, S_READING, () => c.i32Const(1));
      c.i32Const(OP_READ_START);
      c.i32Const(0);
      c.i32Const(0);
      this.sget(c, S, S_H);
      c.i32Const(0);
      this.netCall(c);
      c.localSet(R);
      this.if_(c, () => {
        c.localGet(R);
        c.i32Const(0);
        c.i32GtS();
      }, () => this.trap(c));
      this.if_(c, () => {
        c.localGet(R);
        c.i32Const(0);
        c.i32LtS();
      }, () => {
        c.localGet(S);
        c.localGet(R);
        this.lit(c, "read");
        c.call(this.errnoExHelper());
        c.call(this.destroyHelper());
      });
    });
  },
} satisfies ThisType<NetBuilder> & PartMethods;

declare module "../net.js" {
  interface NetBuilder {
    endReadableHelper: (typeof netbReadableFlowPart)["endReadableHelper"];
    endReadableTick: (typeof netbReadableFlowPart)["endReadableTick"];
    endWritableTick: (typeof netbReadableFlowPart)["endWritableTick"];
    resumeHelper: (typeof netbReadableFlowPart)["resumeHelper"];
    resumeTick: (typeof netbReadableFlowPart)["resumeTick"];
    pauseHelper: (typeof netbReadableFlowPart)["pauseHelper"];
    dataAddedHelper: (typeof netbReadableFlowPart)["dataAddedHelper"];
    socketReadHelper: (typeof netbReadableFlowPart)["socketReadHelper"];
    readOnConnectTick: (typeof netbReadableFlowPart)["readOnConnectTick"];
    tryReadStartHelper: (typeof netbReadableFlowPart)["tryReadStartHelper"];
  }
}
