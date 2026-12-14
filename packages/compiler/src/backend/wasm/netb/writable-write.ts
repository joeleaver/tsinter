/* NetBuilder part: the Writable side's write path: the write buffer,
 * write, writeOrBuffer, doWrite and Socket._writeGeneric, and the
 * writes held until the socket connects.
 *
 * Installed on NetBuilder.prototype by installPart (net.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { OP_WRITE } from "./abi.js";
import {
  kDestroyed,
  kErrored,
  wEnding,
  wWriting,
  wSync,
  wExpectWriteCb,
  wBuffered,
  wNeedDrain,
  wAllNoop,
  wCorked,
} from "./bits.js";
import {
  S_H,
  S_WS,
  S_WLEN,
  S_WRITELEN,
  S_WRITECB,
  S_PENDINGCB,
  S_WBUF,
  S_WBUFIDX,
  S_WBUFN,
  S_CONNECTING,
  S_PEND,
  S_DISPATCHED,
  S_WPEND,
  S_HAS_HANDLE,
  S_LWQS,
} from "./layout.js";
import { L_CLOSE, L_CONNECT } from "./lists.js";
import type { NetBuilder } from "../net.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const netbWritableWritePart = {
  /* ── the Writable side ─────────────────────────────────────────────── */

  /** Append one buffered write. */
  wbufPushHelper(): number {
    return this.fn("wbufPush", [this.sockRef(), this.ref(this.wreqT)], [], (f) => {
      const c = f.c;
      const S = 0;
      const E = 1;
      const NA = f.local(this.ref(this.wreqArrT));
      this.if_(c, () => {
        this.sget(c, S, S_WBUF);
        c.refIsNull();
      }, () => {
        this.sset(c, S, S_WBUF, () => {
          c.i32Const(4);
          c.arrayNewDefault(this.wreqArrT);
        });
      });
      this.if_(c, () => {
        this.sget(c, S, S_WBUFN);
        this.sget(c, S, S_WBUF);
        c.arrayLen();
        c.i32GeU();
      }, () => {
        this.sget(c, S, S_WBUF);
        c.arrayLen();
        c.i32Const(1);
        c.i32Shl();
        c.arrayNewDefault(this.wreqArrT);
        c.localSet(NA);
        c.localGet(NA);
        c.i32Const(0);
        this.sget(c, S, S_WBUF);
        c.i32Const(0);
        this.sget(c, S, S_WBUFN);
        c.arrayCopy(this.wreqArrT, this.wreqArrT);
        this.sset(c, S, S_WBUF, () => c.localGet(NA));
      });
      this.sget(c, S, S_WBUF);
      this.sget(c, S, S_WBUFN);
      c.localGet(E);
      c.arraySet(this.wreqArrT);
      this.sset(c, S, S_WBUFN, () => {
        this.sget(c, S, S_WBUFN);
        c.i32Const(1);
        c.i32Add();
      });
    });
  },

  resetBuffer(c: Code, s: number): void {
    this.sset(c, s, S_WBUF, () => c.refNull(this.wreqArrT));
    this.sset(c, s, S_WBUFIDX, () => c.i32Const(0));
    this.sset(c, s, S_WBUFN, () => c.i32Const(0));
    this.sbitSet(c, s, S_WS, wAllNoop);
    this.sbitClr(c, s, S_WS, wBuffered);
  },

  /** Writable's _write(stream, chunk, encoding, cb) for a chunk already
   * in bytes (`len` is Node's length for it: a string's own length, a
   * Buffer's byte length) -> 1 / 0 (write()'s answer), or -1 when the
   * write-after-end / destroyed error was taken (that error in lastErr). */
  writeHelper(): number {
    return this.fn("write", [this.sockRef(), this.bytesRef, I32, this.eclosRef()], [I32], (f) => {
      const c = f.c;
      const S = 0;
      const B = 1;
      const LEN = 2;
      const CB = 3;
      const ERR = f.local(this.errRef);
      const g = this.g();
      this.if_(c, () => this.sbits(c, S, S_WS, wEnding), () => {
        this.nodeErr(c, "write after end", "ERR_STREAM_WRITE_AFTER_END");
        c.localSet(ERR);
      }, () => {
        this.if_(c, () => this.sbits(c, S, S_WS, kDestroyed), () => {
          this.destroyedErr(c, "write");
          c.localSet(ERR);
        });
      });
      this.if_(c, () => {
        c.localGet(ERR);
        c.refIsNull();
        c.i32Eqz();
      }, () => {
        c.localGet(ERR);
        c.globalSet(g.lastErr);
        this.if_(c, () => {
          c.localGet(CB);
          c.refIsNull();
          c.i32Eqz();
        }, () => {
          this.nextTick(c, this.cbTick(), { err: () => c.localGet(ERR), x: () => c.localGet(CB) });
        });
        c.localGet(S);
        c.localGet(ERR);
        c.i32Const(1);
        c.call(this.errorOrDestroyHelper());
        c.i32Const(-1);
        c.return_();
      });
      this.sset(c, S, S_PENDINGCB, () => {
        this.sget(c, S, S_PENDINGCB);
        c.i32Const(1);
        c.i32Add();
      });
      c.localGet(S);
      c.localGet(B);
      c.localGet(LEN);
      c.localGet(CB);
      c.call(this.writeOrBufferHelper());
    });
  },

  /** process.nextTick(cb, err) */
  cbTick(): number {
    return this.tickFn("cb", (f, e) => {
      const c = f.c;
      this.callCb(c, () => {
        c.localGet(e.x);
        c.refCast(this.deps.errClos().clos);
      }, () => c.localGet(e.err));
    });
  },

  /** writeOrBuffer(stream, state, chunk, encoding, callback) */
  writeOrBufferHelper(): number {
    return this.fn("writeOrBuffer", [this.sockRef(), this.bytesRef, I32, this.eclosRef()], [I32], (f) => {
      const c = f.c;
      const S = 0;
      const B = 1;
      const LEN = 2;
      const CB = 3;
      const RET = f.local(I32);
      this.sset(c, S, S_WLEN, () => {
        this.sget(c, S, S_WLEN);
        c.localGet(LEN);
        c.i32Add();
      });
      // INC-29 U2: a corked socket buffers too (http modules cork).
      const bufferMask = this.deps.http !== undefined ? wWriting | kErrored | wCorked : wWriting | kErrored;
      this.if_(c, () => this.sbits(c, S, S_WS, bufferMask), () => {
        c.localGet(S);
        c.localGet(B);
        c.localGet(LEN);
        c.localGet(CB);
        c.structNew(this.wreqT);
        c.call(this.wbufPushHelper());
        this.sbitSet(c, S, S_WS, wBuffered);
        this.if_(c, () => {
          c.localGet(CB);
          c.refIsNull();
          c.i32Eqz();
        }, () => this.sbitClr(c, S, S_WS, wAllNoop));
      }, () => {
        this.sset(c, S, S_WRITELEN, () => c.localGet(LEN));
        this.sset(c, S, S_WRITECB, () => c.localGet(CB));
        this.sbitSet(c, S, S_WS, wWriting | wSync | wExpectWriteCb);
        c.localGet(S);
        c.i32Const(0);
        c.localGet(B);
        c.call(this.writeGenericHelper());
        this.sbitClr(c, S, S_WS, wSync);
      });
      this.sget(c, S, S_WLEN);
      c.call(this.deps.defaultHwm());
      c.i32LtS();
      this.sget(c, S, S_WLEN);
      c.i32Eqz();
      c.i32Or();
      c.localTee(RET);
      c.i32Eqz();
      c.ifVoid();
      this.sbitSet(c, S, S_WS, wNeedDrain);
      c.end();
      c.localGet(RET);
      this.sbits(c, S, S_WS, kDestroyed | kErrored);
      c.i32Eqz();
      c.i32And();
    });
  },

  /** doWrite(stream, state, writev, len, chunk, encoding, cb) */
  doWriteHelper(): number {
    return this.fn("doWrite", [this.sockRef(), I32, I32, this.bytesRef, this.eclosRef()], [], (f) => {
      const c = f.c;
      const S = 0;
      const WRITEV = 1;
      const LEN = 2;
      const B = 3;
      const CB = 4;
      this.sset(c, S, S_WRITELEN, () => c.localGet(LEN));
      this.sset(c, S, S_WRITECB, () => c.localGet(CB));
      this.sbitSet(c, S, S_WS, wWriting | wSync | wExpectWriteCb);
      this.if_(c, () => this.sbits(c, S, S_WS, kDestroyed), () => {
        c.localGet(S);
        this.destroyedErr(c, "write");
        c.call(this.onwriteHelper());
      }, () => {
        c.localGet(S);
        c.localGet(WRITEV);
        c.localGet(B);
        c.call(this.writeGenericHelper());
      });
      this.sbitClr(c, S, S_WS, wSync);
    });
  },

  /** Socket.prototype._writeGeneric(writev, data, encoding, cb) with cb =
   * the Writable's onwrite; writeGeneric / afterWriteDispatched inlined. */
  writeGenericHelper(): number {
    return this.fn("_writeGeneric", [this.sockRef(), I32, this.bytesRef], [], (f) => {
      const c = f.c;
      const S = 0;
      const WRITEV = 1;
      const B = 2;
      const ONCLOSE = f.local(this.ref(this.tickEnvT));
      const BASE = f.local(I32);
      const LEN = f.local(I32);
      const I = f.local(I32);
      const R = f.local(I32);
      const bt = this.deps.bytesType();
      // Still connecting: the data waits for 'connect' (and fails on an
      // earlier 'close').
      this.if_(c, () => this.sget(c, S, S_CONNECTING), () => {
        this.sset(c, S, S_PEND, () => c.localGet(B));
        this.closure(c, this.onCloseBeforeConnectTick(), { sock: () => c.localGet(S) });
        c.localSet(ONCLOSE);
        c.localGet(S);
        this.closure(c, this.writeOnConnectTick(), { sock: () => c.localGet(S), x: () => c.localGet(ONCLOSE), n: () => c.localGet(WRITEV) });
        c.i32Const(1);
        c.i32Const(0);
        c.call(this.addHelper(L_CONNECT));
        c.localGet(S);
        c.localGet(ONCLOSE);
        c.i32Const(1);
        c.i32Const(0);
        c.call(this.addHelper(L_CLOSE));
        c.return_();
      });
      this.sset(c, S, S_PEND, () => c.refNull(bt));
      this.if_(c, () => {
        this.sget(c, S, S_HAS_HANDLE);
        c.i32Eqz();
      }, () => {
        c.localGet(S);
        this.nodeErr(c, "Socket is closed", "ERR_SOCKET_CLOSED");
        c.call(this.onwriteHelper());
        c.return_();
      });
      this.if_(c, () => {
        this.sget(c, S, S_H);
        c.i32Eqz();
      }, () => this.trap(c));
      // INC-29 U2: this._unrefTimer()
      if (this.deps.http !== undefined) {
        c.localGet(S);
        c.call(this.unrefTimerHelper());
      }
      // INC-29 U4: a TLS socket before the module accepted its handshake
      // holds the write (tls.ts releases it): it is outstanding until then.
      if (this.deps.tls !== undefined) {
        const t = this.deps.tls;
        this.if_(c, () => {
          c.localGet(S);
          c.localGet(B);
          c.call(t.hold());
        }, () => {
          this.sset(c, S, S_DISPATCHED, () => {
            this.sget(c, S, S_DISPATCHED);
            c.localGet(B);
            c.structGet(bt, 2);
            c.f64ConvertI32S();
            c.f64Add();
          });
          this.sset(c, S, S_WPEND, () => c.i32Const(1));
          if (this.deps.http !== undefined) {
            this.sset(c, S, S_LWQS, () => {
              c.localGet(B);
              c.structGet(bt, 2);
            });
          }
          c.return_();
        });
      }
      // WRITE: the bytes at [ptr, ptr + len).
      c.localGet(B);
      c.structGet(bt, 2);
      c.localSet(LEN);
      this.deps.ensureCapacity(c, () => {
        c.localGet(LEN);
        c.i32Const(3);
        c.i32Add();
      });
      this.base(c, BASE);
      this.while_(c, () => {
        c.localGet(I);
        c.localGet(LEN);
        c.i32LtU();
      }, () => {
        c.localGet(BASE);
        c.localGet(I);
        c.i32Add();
        c.localGet(B);
        c.structGet(bt, 0);
        c.localGet(B);
        c.structGet(bt, 1);
        c.localGet(I);
        c.i32Add();
        c.arrayGetU(this.deps.bufType());
        c.i32Store8();
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
      });
      c.i32Const(OP_WRITE);
      c.localGet(BASE);
      c.localGet(LEN);
      this.sget(c, S, S_H);
      c.i32Const(0);
      this.netCall(c);
      c.localSet(R);
      this.if_(c, () => {
        c.localGet(R);
        c.i32Const(1);
        c.i32GtS();
      }, () => this.trap(c));
      this.if_(c, () => {
        c.localGet(R);
        c.i32Const(0);
        c.i32LtS();
      }, () => {
        c.localGet(S);
        c.localGet(R);
        this.lit(c, "write");
        c.call(this.errnoExHelper());
        c.call(this.onwriteHelper());
        c.return_();
      });
      this.sset(c, S, S_DISPATCHED, () => {
        this.sget(c, S, S_DISPATCHED);
        c.localGet(LEN);
        c.f64ConvertI32S();
        c.f64Add();
      });
      this.if_(c, () => c.localGet(R), () => {
        this.sset(c, S, S_WPEND, () => c.i32Const(1));
        // INC-29 U2: if (req.async) this[kLastWriteQueueSize] = req.bytes
        if (this.deps.http !== undefined) this.sset(c, S, S_LWQS, () => c.localGet(LEN));
      }, () => {
        c.localGet(S);
        c.refNull(this.deps.errType());
        c.call(this.onwriteHelper());
      });
    });
  },

  /** INC-29 U4: a held write's WRITE, once the module accepted the
   * handshake (tls.ts): the write is already outstanding (S_WPEND) and
   * counted; the host's answer completes it as _writeGeneric's would. */
  issueHeldHelper(): number {
    return this.fn("issueHeld", [this.sockRef(), this.bytesRef], [], (f) => {
      const c = f.c;
      const S = 0;
      const B = 1;
      const BASE = f.local(I32);
      const LEN = f.local(I32);
      const I = f.local(I32);
      const R = f.local(I32);
      const bt = this.deps.bytesType();
      c.localGet(B);
      c.structGet(bt, 2);
      c.localSet(LEN);
      this.deps.ensureCapacity(c, () => {
        c.localGet(LEN);
        c.i32Const(3);
        c.i32Add();
      });
      this.base(c, BASE);
      this.while_(c, () => {
        c.localGet(I);
        c.localGet(LEN);
        c.i32LtU();
      }, () => {
        c.localGet(BASE);
        c.localGet(I);
        c.i32Add();
        c.localGet(B);
        c.structGet(bt, 0);
        c.localGet(B);
        c.structGet(bt, 1);
        c.localGet(I);
        c.i32Add();
        c.arrayGetU(this.deps.bufType());
        c.i32Store8();
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
      });
      c.i32Const(OP_WRITE);
      c.localGet(BASE);
      c.localGet(LEN);
      this.sget(c, S, S_H);
      c.i32Const(0);
      this.netCall(c);
      c.localSet(R);
      this.if_(c, () => {
        c.localGet(R);
        c.i32Const(1);
        c.i32GtS();
      }, () => this.trap(c));
      this.if_(c, () => {
        c.localGet(R);
        c.i32Const(1);
        c.i32Ne();
      }, () => {
        this.sset(c, S, S_WPEND, () => c.i32Const(0));
        c.localGet(S);
        c.localGet(R);
        c.i32Const(0);
        c.i32LtS();
        c.ifResult(this.errRef);
        c.localGet(R);
        this.lit(c, "write");
        c.call(this.errnoExHelper());
        c.else_();
        c.refNull(this.deps.errType());
        c.end();
        c.call(this.onwriteHelper());
      });
    });
  },

  /** The deferred write's once('connect') listener: off('close', onClose),
   * then _writeGeneric again. */
  writeOnConnectTick(): number {
    return this.tickFn("writeOnConnect", (f, e) => {
      const c = f.c;
      c.localGet(e.sock);
      c.localGet(e.x);
      c.call(this.removeHelper(L_CLOSE));
      c.localGet(e.sock);
      c.localGet(e.n);
      this.sget(c, e.sock, S_PEND);
      c.call(this.writeGenericHelper());
    });
  },

  /** The deferred write's once('close') listener. */
  onCloseBeforeConnectTick(): number {
    return this.tickFn("onCloseBeforeConnect", (f, e) => {
      const c = f.c;
      c.localGet(e.sock);
      this.nodeErr(c, "Socket closed before the connection was established", "ERR_SOCKET_CLOSED_BEFORE_CONNECTION");
      c.call(this.onwriteHelper());
    });
  },
} satisfies ThisType<NetBuilder> & PartMethods;

declare module "../net.js" {
  interface NetBuilder {
    wbufPushHelper: (typeof netbWritableWritePart)["wbufPushHelper"];
    resetBuffer: (typeof netbWritableWritePart)["resetBuffer"];
    writeHelper: (typeof netbWritableWritePart)["writeHelper"];
    cbTick: (typeof netbWritableWritePart)["cbTick"];
    writeOrBufferHelper: (typeof netbWritableWritePart)["writeOrBufferHelper"];
    doWriteHelper: (typeof netbWritableWritePart)["doWriteHelper"];
    writeGenericHelper: (typeof netbWritableWritePart)["writeGenericHelper"];
    issueHeldHelper: (typeof netbWritableWritePart)["issueHeldHelper"];
    writeOnConnectTick: (typeof netbWritableWritePart)["writeOnConnectTick"];
    onCloseBeforeConnectTick: (typeof netbWritableWritePart)["onCloseBeforeConnectTick"];
  }
}
