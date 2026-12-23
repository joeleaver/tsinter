/* NetBuilder part: a write's completion: onwrite, afterWrite and the
 * error path, errorBuffer, and clearBuffer (the buffered writes'
 * _writev, with its multi-callback environment).
 *
 * Installed on NetBuilder.prototype by installPart (net.ts). */
import { I32 } from "../module.js";
import {
  kDestroyed,
  kErrored,
  wEnding,
  wWriting,
  wSync,
  wExpectWriteCb,
  wBuffered,
  wNeedDrain,
  wAfterWritePending,
  wAfterWriteTickInfo,
  wBufferProcessing,
  wAllNoop,
  wCorked,
} from "./bits.js";
import {
  S_RS,
  S_WS,
  S_WLEN,
  S_WRITELEN,
  S_WRITECB,
  S_PENDINGCB,
  S_WBUF,
  S_WBUFIDX,
  S_WBUFN,
  S_ATI,
  S_RERR,
  S_WERR,
} from "./layout.js";
import { L_DRAIN } from "./lists.js";
import { Fn } from "./fn.js";
import type { NetBuilder } from "../net.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const netbWritableOnwritePart = {
  /** onwrite(stream, er) */
  onwriteHelper(): number {
    return this.fn("onwrite", [this.sockRef(), this.errRef], [], (f) => {
      const c = f.c;
      const S = 0;
      const ER = 1;
      const SYNC = f.local(I32);
      const CB = f.local(this.eclosRef());
      const NEEDTICK = f.local(I32);
      const ATI = f.local(this.ref(this.atiT));
      this.if_(c, () => {
        this.sbits(c, S, S_WS, wExpectWriteCb);
        c.i32Eqz();
      }, () => {
        c.localGet(S);
        this.nodeErr(c, "Callback called multiple times", "ERR_MULTIPLE_CALLBACK");
        c.i32Const(0);
        c.call(this.errorOrDestroyHelper());
        c.return_();
      });
      this.sbits(c, S, S_WS, wSync);
      c.localSet(SYNC);
      this.sget(c, S, S_WRITECB);
      c.localSet(CB);
      this.sset(c, S, S_WRITECB, () => c.refNull(this.deps.errClos().clos));
      this.sbitClr(c, S, S_WS, wWriting | wExpectWriteCb);
      this.sset(c, S, S_WLEN, () => {
        this.sget(c, S, S_WLEN);
        this.sget(c, S, S_WRITELEN);
        c.i32Sub();
      });
      this.sset(c, S, S_WRITELEN, () => c.i32Const(0));
      this.if_(c, () => {
        c.localGet(ER);
        c.refIsNull();
        c.i32Eqz();
      }, () => {
        this.if_(c, () => {
          this.sbits(c, S, S_WS, kErrored);
          c.i32Eqz();
        }, () => {
          this.sset(c, S, S_WERR, () => c.localGet(ER));
          this.sbitSet(c, S, S_WS, kErrored);
        });
        this.if_(c, () => {
          this.sbits(c, S, S_RS, kErrored);
          c.i32Eqz();
        }, () => {
          this.sset(c, S, S_RERR, () => c.localGet(ER));
          this.sbitSet(c, S, S_RS, kErrored);
        });
        this.if_(c, () => c.localGet(SYNC), () => {
          this.nextTick(c, this.onwriteErrorTick(), { sock: () => c.localGet(S), err: () => c.localGet(ER), x: () => c.localGet(CB) });
        }, () => {
          c.localGet(S);
          c.localGet(ER);
          c.localGet(CB);
          c.call(this.onwriteErrorHelper());
        });
        c.return_();
      });
      this.if_(c, () => this.sbits(c, S, S_WS, wBuffered), () => {
        c.localGet(S);
        c.call(this.clearBufferHelper());
      });
      this.if_(c, () => c.localGet(SYNC), () => {
        this.sbits(c, S, S_WS, wNeedDrain);
        this.sget(c, S, S_WLEN);
        c.i32Eqz();
        c.i32And();
        c.localGet(CB);
        c.refIsNull();
        c.i32Eqz();
        c.i32Or();
        c.localSet(NEEDTICK);
        this.if_(c, () => {
          c.localGet(CB);
          c.refIsNull();
        }, () => {
          this.if_(c, () => {
            this.sbits(c, S, S_WS, wAfterWritePending);
            c.i32Eqz();
            c.localGet(NEEDTICK);
            c.i32And();
          }, () => {
            this.nextTick(c, this.afterWrite1Tick(), { sock: () => c.localGet(S) });
            this.sbitSet(c, S, S_WS, wAfterWritePending);
          }, () => {
            this.sset(c, S, S_PENDINGCB, () => {
              this.sget(c, S, S_PENDINGCB);
              c.i32Const(1);
              c.i32Sub();
            });
            this.if_(c, () => this.sbits(c, S, S_WS, wEnding), () => {
              c.localGet(S);
              c.i32Const(1);
              c.call(this.finishMaybeHelper());
            });
          });
        }, () => {
          this.if_(c, () => {
            this.sbits(c, S, S_WS, wAfterWriteTickInfo);
            c.ifResult(I32);
            this.sget(c, S, S_ATI);
            c.structGet(this.atiT, 1);
            c.localGet(CB);
            c.refEq();
            c.else_();
            c.i32Const(0);
            c.end();
          }, () => {
            this.sget(c, S, S_ATI);
            c.localTee(ATI);
            c.localGet(ATI);
            c.structGet(this.atiT, 0);
            c.i32Const(1);
            c.i32Add();
            c.structSet(this.atiT, 0);
          }, () => {
            c.i32Const(1);
            c.localGet(CB);
            c.structNew(this.atiT);
            c.localSet(ATI);
            this.sset(c, S, S_ATI, () => c.localGet(ATI));
            this.nextTick(c, this.afterWriteTickTick(), { sock: () => c.localGet(S), x: () => c.localGet(ATI) });
            this.sbitSet(c, S, S_WS, wAfterWritePending | wAfterWriteTickInfo);
          });
        });
      }, () => {
        c.localGet(S);
        c.i32Const(1);
        c.localGet(CB);
        c.call(this.afterWriteHelper());
      });
    });
  },

  afterWrite1Tick(): number {
    return this.tickFn("afterWrite", (f, e) => {
      const c = f.c;
      c.localGet(e.sock);
      c.i32Const(1);
      c.refNull(this.deps.errClos().clos);
      c.call(this.afterWriteHelper());
    });
  },

  /** afterWriteTick({ stream, state, count, cb }) */
  afterWriteTickTick(): number {
    return this.tickFn("afterWriteTick", (f, e) => {
      const c = f.c;
      const ATI = f.local(this.ref(this.atiT));
      c.localGet(e.x);
      c.refCast(this.atiT);
      c.localSet(ATI);
      this.sbitClr(c, e.sock, S_WS, wAfterWriteTickInfo);
      this.sset(c, e.sock, S_ATI, () => c.refNull(this.atiT));
      c.localGet(e.sock);
      c.localGet(ATI);
      c.structGet(this.atiT, 0);
      c.localGet(ATI);
      c.structGet(this.atiT, 1);
      c.call(this.afterWriteHelper());
    });
  },

  /** afterWrite(stream, state, count, cb) */
  afterWriteHelper(): number {
    return this.fn("afterWrite", [this.sockRef(), I32, this.eclosRef()], [], (f) => {
      const c = f.c;
      const S = 0;
      const COUNT = 1;
      const CB = 2;
      this.sbitClr(c, S, S_WS, wAfterWritePending);
      this.if_(c, () => {
        this.sbitsEq(c, S, S_WS, wEnding | wNeedDrain | kDestroyed, wNeedDrain);
        this.sget(c, S, S_WLEN);
        c.i32Eqz();
        c.i32And();
      }, () => {
        this.sbitClr(c, S, S_WS, wNeedDrain);
        // INC-29 U2: stream.emit('drain') — http modules listen for it.
        if (this.deps.http !== undefined) {
          c.localGet(S);
          c.call(this.emitHelper(L_DRAIN));
          c.drop();
          this.excReturn(c);
        }
      });
      this.while_(c, () => {
        c.localGet(COUNT);
        c.i32Const(0);
        c.i32GtS();
      }, () => {
        c.localGet(COUNT);
        c.i32Const(1);
        c.i32Sub();
        c.localSet(COUNT);
        this.sset(c, S, S_PENDINGCB, () => {
          this.sget(c, S, S_PENDINGCB);
          c.i32Const(1);
          c.i32Sub();
        });
        this.callCb(c, () => c.localGet(CB), () => c.refNull(this.deps.errType()));
        this.excReturn(c);
      });
      this.if_(c, () => this.sbits(c, S, S_WS, kDestroyed), () => {
        c.localGet(S);
        c.call(this.errorBufferHelper());
        this.excReturn(c);
      });
      this.if_(c, () => this.sbits(c, S, S_WS, wEnding), () => {
        c.localGet(S);
        c.i32Const(1);
        c.call(this.finishMaybeHelper());
      });
    });
  },

  onwriteErrorTick(): number {
    return this.tickFn("onwriteError", (f, e) => {
      const c = f.c;
      c.localGet(e.sock);
      c.localGet(e.err);
      c.localGet(e.x);
      c.refIsNull();
      c.ifResult(this.eclosRef());
      c.refNull(this.deps.errClos().clos);
      c.else_();
      c.localGet(e.x);
      c.refCast(this.deps.errClos().clos);
      c.end();
      c.call(this.onwriteErrorHelper());
    });
  },

  /** onwriteError(stream, state, er, cb) */
  onwriteErrorHelper(): number {
    return this.fn("onwriteError", [this.sockRef(), this.errRef, this.eclosRef()], [], (f) => {
      const c = f.c;
      const S = 0;
      this.sset(c, S, S_PENDINGCB, () => {
        this.sget(c, S, S_PENDINGCB);
        c.i32Const(1);
        c.i32Sub();
      });
      this.callCb(c, () => c.localGet(2), () => c.localGet(1));
      this.excReturn(c);
      c.localGet(S);
      c.call(this.errorBufferHelper());
      this.excReturn(c);
      c.localGet(S);
      c.localGet(1);
      c.i32Const(0);
      c.call(this.errorOrDestroyHelper());
    });
  },

  /** errorBuffer(state) */
  errorBufferHelper(): number {
    return this.fn("errorBuffer", [this.sockRef()], [], (f) => {
      const c = f.c;
      const S = 0;
      const I = f.local(I32);
      const E = f.local(this.ref(this.wreqT));
      const ERR = f.local(this.errRef);
      const errOr = (name: string): void => {
        this.sget(c, S, S_WERR);
        c.localTee(ERR);
        c.refIsNull();
        c.ifVoid();
        this.destroyedErr(c, name);
        c.localSet(ERR);
        c.end();
      };
      this.if_(c, () => this.sbits(c, S, S_WS, wWriting), () => c.return_());
      this.if_(c, () => this.sbits(c, S, S_WS, wBuffered), () => {
        this.sget(c, S, S_WBUFIDX);
        c.localSet(I);
        this.while_(c, () => {
          c.localGet(I);
          this.sget(c, S, S_WBUFN);
          c.i32LtS();
        }, () => {
          this.sget(c, S, S_WBUF);
          c.localGet(I);
          c.arrayGet(this.wreqArrT);
          c.localSet(E);
          c.localGet(I);
          c.i32Const(1);
          c.i32Add();
          c.localSet(I);
          this.sset(c, S, S_WLEN, () => {
            this.sget(c, S, S_WLEN);
            c.localGet(E);
            c.structGet(this.wreqT, 1);
            c.i32Sub();
          });
          errOr("write");
          this.callCb(c, () => {
            c.localGet(E);
            c.structGet(this.wreqT, 2);
          }, () => c.localGet(ERR));
          this.excReturn(c);
        });
      });
      errOr("end");
      c.localGet(S);
      c.localGet(ERR);
      c.call(this.callFinishedHelper());
      this.excReturn(c);
      this.resetBuffer(c, S);
    });
  },

  /** clearBuffer(stream, state) — several buffered writes go out as one
   * writev (a Socket has _writev): their bytes, concatenated. */
  clearBufferHelper(): number {
    return this.fn("clearBuffer", [this.sockRef()], [], (f) => {
      const c = f.c;
      const S = 0;
      const COUNT = f.local(I32);
      const I = f.local(I32);
      const E = f.local(this.ref(this.wreqT));
      const TOTAL = f.local(I32);
      const DST = f.local(this.ref(this.deps.bufType()));
      const AT = f.local(I32);
      const B = f.local(this.bytesRef);
      const bt = this.deps.bytesType();
      const bufT = this.deps.bufType();
      const guard = this.deps.http !== undefined ? kDestroyed | wBufferProcessing | wBuffered | wCorked : kDestroyed | wBufferProcessing | wBuffered;
      this.if_(c, () => {
        this.sbitsEq(c, S, S_WS, guard, wBuffered);
        c.i32Eqz();
      }, () => c.return_());
      this.sget(c, S, S_WBUFN);
      this.sget(c, S, S_WBUFIDX);
      c.i32Sub();
      c.localTee(COUNT);
      c.i32Eqz();
      c.ifVoid();
      c.return_();
      c.end();
      this.sget(c, S, S_WBUFIDX);
      c.localSet(I);
      this.sbitSet(c, S, S_WS, wBufferProcessing);
      this.if_(c, () => {
        c.localGet(COUNT);
        c.i32Const(1);
        c.i32GtS();
      }, () => {
        this.sset(c, S, S_PENDINGCB, () => {
          this.sget(c, S, S_PENDINGCB);
          c.localGet(COUNT);
          c.i32Const(1);
          c.i32Sub();
          c.i32Sub();
        });
        // The chunks' bytes, concatenated.
        c.localGet(I);
        c.localSet(AT);
        this.while_(c, () => {
          c.localGet(AT);
          this.sget(c, S, S_WBUFN);
          c.i32LtS();
        }, () => {
          c.localGet(TOTAL);
          this.sget(c, S, S_WBUF);
          c.localGet(AT);
          c.arrayGet(this.wreqArrT);
          c.structGet(this.wreqT, 0);
          c.structGet(bt, 2);
          c.i32Add();
          c.localSet(TOTAL);
          c.localGet(AT);
          c.i32Const(1);
          c.i32Add();
          c.localSet(AT);
        });
        c.localGet(TOTAL);
        c.arrayNewDefault(bufT);
        c.localSet(DST);
        c.i32Const(0);
        c.localSet(AT);
        c.localGet(I);
        c.localSet(COUNT);
        this.while_(c, () => {
          c.localGet(COUNT);
          this.sget(c, S, S_WBUFN);
          c.i32LtS();
        }, () => {
          this.sget(c, S, S_WBUF);
          c.localGet(COUNT);
          c.arrayGet(this.wreqArrT);
          c.structGet(this.wreqT, 0);
          c.localSet(B);
          c.localGet(DST);
          c.localGet(AT);
          c.localGet(B);
          c.structGet(bt, 0);
          c.localGet(B);
          c.structGet(bt, 1);
          c.localGet(B);
          c.structGet(bt, 2);
          c.arrayCopy(bufT, bufT);
          c.localGet(AT);
          c.localGet(B);
          c.structGet(bt, 2);
          c.i32Add();
          c.localSet(AT);
          c.localGet(COUNT);
          c.i32Const(1);
          c.i32Add();
          c.localSet(COUNT);
        });
        c.localGet(S);
        c.i32Const(1);
        this.sget(c, S, S_WLEN);
        c.localGet(DST);
        c.refAsNonNull();
        c.i32Const(0);
        c.localGet(TOTAL);
        this.deps.allocBytes(c, "internal");
        // The callback: nop when every buffered write had none.
        this.sbits(c, S, S_WS, wAllNoop);
        c.ifResult(this.eclosRef());
        c.refNull(this.deps.errClos().clos);
        c.else_();
        this.mb.declareFuncRef(this.multiCbFn());
        c.refFunc(this.multiCbFn());
        this.sget(c, S, S_WBUF);
        c.localGet(I);
        this.sget(c, S, S_WBUFN);
        c.structNew(this.multiCbEnvT);
        c.end();
        c.call(this.doWriteHelper());
        this.resetBuffer(c, S);
      }, () => {
        c.block();
        c.loop();
        this.sget(c, S, S_WBUF);
        c.localGet(I);
        c.arrayGet(this.wreqArrT);
        c.localSet(E);
        this.sget(c, S, S_WBUF);
        c.localGet(I);
        c.refNull(this.wreqT);
        c.arraySet(this.wreqArrT);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.localGet(S);
        c.i32Const(0);
        c.localGet(E);
        c.structGet(this.wreqT, 1);
        c.localGet(E);
        c.structGet(this.wreqT, 0);
        c.localGet(E);
        c.structGet(this.wreqT, 2);
        c.call(this.doWriteHelper());
        c.localGet(I);
        this.sget(c, S, S_WBUFN);
        c.i32LtS();
        this.sbits(c, S, S_WS, wWriting);
        c.i32Eqz();
        c.i32And();
        c.brIf(0);
        c.end();
        c.end();
        this.if_(c, () => {
          c.localGet(I);
          this.sget(c, S, S_WBUFN);
          c.i32Eq();
        }, () => this.resetBuffer(c, S), () => {
          this.sset(c, S, S_WBUFIDX, () => c.localGet(I));
        });
      });
      this.sbitClr(c, S, S_WS, wBufferProcessing);
    });
  },

  /** The writev callback: every buffered write's callback, in order. */
  multiCbFn(): number {
    const hit = this.fns.get("multiCb");
    if (hit !== undefined) return hit;
    const pair = this.deps.errClos();
    const idx = this.mb.declareFunc(pair.fn, "%w.net.multiCb");
    this.fns.set("multiCb", idx);
    const env = this.multiCbEnvT;
    const f = new Fn(2);
    const c = f.c;
    const ARR = f.local(this.ref(this.wreqArrT));
    const I = f.local(I32);
    const TO = f.local(I32);
    c.localGet(0);
    c.refCast(env);
    c.structGet(env, 1);
    c.localSet(ARR);
    c.localGet(0);
    c.refCast(env);
    c.structGet(env, 2);
    c.localSet(I);
    c.localGet(0);
    c.refCast(env);
    c.structGet(env, 3);
    c.localSet(TO);
    this.while_(c, () => {
      c.localGet(I);
      c.localGet(TO);
      c.i32LtS();
    }, () => {
      this.callCb(c, () => {
        c.localGet(ARR);
        c.localGet(I);
        c.arrayGet(this.wreqArrT);
        c.structGet(this.wreqT, 2);
      }, () => c.localGet(1));
      this.excReturn(c);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
    });
    this.mb.setBody(idx, f.locals, c.bytes());
    return idx;
  },
} satisfies ThisType<NetBuilder> & PartMethods;

declare module "../net.js" {
  interface NetBuilder {
    onwriteHelper: (typeof netbWritableOnwritePart)["onwriteHelper"];
    afterWrite1Tick: (typeof netbWritableOnwritePart)["afterWrite1Tick"];
    afterWriteTickTick: (typeof netbWritableOnwritePart)["afterWriteTickTick"];
    afterWriteHelper: (typeof netbWritableOnwritePart)["afterWriteHelper"];
    onwriteErrorTick: (typeof netbWritableOnwritePart)["onwriteErrorTick"];
    onwriteErrorHelper: (typeof netbWritableOnwritePart)["onwriteErrorHelper"];
    errorBufferHelper: (typeof netbWritableOnwritePart)["errorBufferHelper"];
    clearBufferHelper: (typeof netbWritableOnwritePart)["clearBufferHelper"];
    multiCbFn: (typeof netbWritableOnwritePart)["multiCbFn"];
  }
}
