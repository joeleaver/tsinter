/* NetBuilder part: the Writable side's end and finish: end, the
 * finished callbacks, prefinish, Socket._final, finishMaybe and
 * finish.
 *
 * Installed on NetBuilder.prototype by installPart (net.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { OP_SHUTDOWN } from "./abi.js";
import {
  kEndEmitted,
  kDestroyed,
  kErrored,
  kErrorEmitted,
  kCloseEmitted,
  wEnding,
  wEnded,
  wFinished,
  wWriting,
  wSync,
  wBuffered,
  wPrefinished,
  wFinalCalled,
  wOnFinished,
  wCorked,
} from "./bits.js";
import {
  S_H,
  S_RS,
  S_WS,
  S_WLEN,
  S_PENDINGCB,
  S_ONFIN,
  S_ONFIN_N,
  S_WERR,
  S_CONNECTING,
  S_WPEND,
  S_SPEND,
  S_HAS_HANDLE,
  S_CORKED,
} from "./layout.js";
import { L_CONNECT, L_FINISH } from "./lists.js";
import type { NetBuilder } from "../net.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const netbFinishPart = {
  /** Writable.prototype.end(chunk, encoding, cb) (Socket.prototype.end
   * answers the socket; that is the caller's). `b` null = no chunk. */
  endHelper(): number {
    return this.fn("end", [this.sockRef(), this.bytesRef, I32, this.eclosRef()], [], (f) => {
      const c = f.c;
      const S = 0;
      const B = 1;
      const LEN = 2;
      const CB = 3;
      const ERR = f.local(this.errRef);
      const g = this.g();
      this.if_(c, () => {
        c.localGet(B);
        c.refIsNull();
        c.i32Eqz();
      }, () => {
        this.if_(c, () => {
          c.localGet(S);
          c.localGet(B);
          c.localGet(LEN);
          c.refNull(this.deps.errClos().clos);
          c.call(this.writeHelper());
          c.i32Const(-1);
          c.i32Eq();
        }, () => {
          c.globalGet(g.lastErr);
          c.localSet(ERR);
        });
      });
      // INC-29 U2: .end() fully uncorks (http modules cork).
      if (this.deps.http !== undefined) {
        this.if_(c, () => this.sbits(c, S, S_WS, wCorked), () => {
          this.sset(c, S, S_CORKED, () => c.i32Const(1));
          c.localGet(S);
          c.call(this.uncorkHelper());
        });
      }
      this.if_(c, () => {
        c.localGet(ERR);
        c.refIsNull();
      }, () => {
        this.if_(c, () => {
          this.sbits(c, S, S_WS, wEnding | kErrored);
          c.i32Eqz();
        }, () => {
          this.sbitSet(c, S, S_WS, wEnding);
          c.localGet(S);
          c.i32Const(1);
          c.call(this.finishMaybeHelper());
          this.sbitSet(c, S, S_WS, wEnded);
        }, () => {
          this.if_(c, () => this.sbits(c, S, S_WS, wFinished), () => {
            this.nodeErr(c, "Cannot call end after a stream was finished", "ERR_STREAM_ALREADY_FINISHED");
            c.localSet(ERR);
          }, () => {
            this.if_(c, () => this.sbits(c, S, S_WS, kDestroyed), () => {
              this.destroyedErr(c, "end");
              c.localSet(ERR);
            });
          });
        });
      });
      this.if_(c, () => {
        c.localGet(CB);
        c.refIsNull();
        c.i32Eqz();
      }, () => {
        this.if_(c, () => {
          c.localGet(ERR);
          c.refIsNull();
          c.i32Eqz();
        }, () => {
          this.nextTick(c, this.cbTick(), { err: () => c.localGet(ERR), x: () => c.localGet(CB) });
        }, () => {
          this.if_(c, () => this.sbits(c, S, S_WS, kErrored), () => {
            this.nextTick(c, this.cbTick(), { err: () => this.sget(c, S, S_WERR), x: () => c.localGet(CB) });
          }, () => {
            this.if_(c, () => this.sbits(c, S, S_WS, wFinished), () => {
              this.nextTick(c, this.cbTick(), { x: () => c.localGet(CB) });
            }, () => {
              this.sbitSet(c, S, S_WS, wOnFinished);
              c.localGet(S);
              c.localGet(CB);
              c.call(this.onfinPushHelper());
            });
          });
        });
      });
    });
  },

  onfinPushHelper(): number {
    return this.fn("onfinPush", [this.sockRef(), this.eclosRef()], [], (f) => {
      const c = f.c;
      const S = 0;
      const NA = f.local(this.ref(this.ecArrT));
      this.if_(c, () => {
        this.sget(c, S, S_ONFIN);
        c.refIsNull();
      }, () => {
        this.sset(c, S, S_ONFIN, () => {
          c.i32Const(2);
          c.arrayNewDefault(this.ecArrT);
        });
        this.sset(c, S, S_ONFIN_N, () => c.i32Const(0));
      });
      this.if_(c, () => {
        this.sget(c, S, S_ONFIN_N);
        this.sget(c, S, S_ONFIN);
        c.arrayLen();
        c.i32GeU();
      }, () => {
        this.sget(c, S, S_ONFIN);
        c.arrayLen();
        c.i32Const(1);
        c.i32Shl();
        c.arrayNewDefault(this.ecArrT);
        c.localSet(NA);
        c.localGet(NA);
        c.i32Const(0);
        this.sget(c, S, S_ONFIN);
        c.i32Const(0);
        this.sget(c, S, S_ONFIN_N);
        c.arrayCopy(this.ecArrT, this.ecArrT);
        this.sset(c, S, S_ONFIN, () => c.localGet(NA));
      });
      this.sget(c, S, S_ONFIN);
      this.sget(c, S, S_ONFIN_N);
      c.localGet(1);
      c.arraySet(this.ecArrT);
      this.sset(c, S, S_ONFIN_N, () => {
        this.sget(c, S, S_ONFIN_N);
        c.i32Const(1);
        c.i32Add();
      });
    });
  },

  /** needFinish(state) */
  needFinish(c: Code, s: number): void {
    this.sbitsEq(c, s, S_WS, wEnding | kDestroyed | wFinished | wWriting | kErrorEmitted | kCloseEmitted | kErrored | wBuffered, wEnding);
    this.sget(c, s, S_WLEN);
    c.i32Eqz();
    c.i32And();
  },

  /** prefinish(stream, state): a Socket has _final. */
  prefinishHelper(): number {
    return this.fn("prefinish", [this.sockRef()], [], (f) => {
      const c = f.c;
      const S = 0;
      this.if_(c, () => this.sbits(c, S, S_WS, wPrefinished | wFinalCalled), () => c.return_());
      this.if_(c, () => {
        this.sbits(c, S, S_WS, kDestroyed);
        c.i32Eqz();
      }, () => {
        this.sbitSet(c, S, S_WS, wFinalCalled | wSync);
        this.sset(c, S, S_PENDINGCB, () => {
          this.sget(c, S, S_PENDINGCB);
          c.i32Const(1);
          c.i32Add();
        });
        c.localGet(S);
        c.call(this.socketFinalHelper());
        this.sbitClr(c, S, S_WS, wSync);
      }, () => {
        this.sbitSet(c, S, S_WS, wFinalCalled | wPrefinished);
      });
    });
  },

  /** Socket.prototype._final(cb) with cb = onFinish. */
  socketFinalHelper(): number {
    return this.fn("_final", [this.sockRef()], [], (f) => {
      const c = f.c;
      const S = 0;
      const R = f.local(I32);
      this.if_(c, () => {
        this.sget(c, S, S_HAS_HANDLE);
        c.i32Eqz();
        this.sget(c, S, S_CONNECTING);
        c.i32Or();
      }, () => {
        c.localGet(S);
        this.closure(c, this.finalOnConnectTick(), { sock: () => c.localGet(S) });
        c.i32Const(1);
        c.i32Const(0);
        c.call(this.addHelper(L_CONNECT));
        c.return_();
      });
      this.if_(c, () => {
        this.sget(c, S, S_H);
        c.i32Eqz();
      }, () => this.trap(c));
      c.i32Const(OP_SHUTDOWN);
      c.i32Const(0);
      c.i32Const(0);
      this.sget(c, S, S_H);
      c.i32Const(0);
      this.netCall(c);
      c.localSet(R);
      // uv_shutdown answers 0 or a negative errno; Node's `err === 1`
      // arm is for other stream kinds, so a 1 here is a host failure.
      this.if_(c, () => {
        c.localGet(R);
        c.i32Const(0);
        c.i32GtS();
      }, () => this.trap(c));
      this.if_(c, () => {
        c.localGet(R);
        this.deps.osErrnoNum(c, "ENOTCONN");
        c.i32Eq();
      }, () => {
        c.localGet(S);
        c.refNull(this.deps.errType());
        c.call(this.onFinishHelper());
      }, () => {
        this.if_(c, () => {
          c.localGet(R);
          c.i32Const(0);
          c.i32LtS();
        }, () => {
          c.localGet(S);
          c.localGet(R);
          this.lit(c, "shutdown");
          c.call(this.errnoExHelper());
          c.call(this.onFinishHelper());
        }, () => {
          // Accepted. The write queue is empty here (the Writable calls
          // _final only once every write has completed), so uv_shutdown
          // feeds the handle to the pending queue and the shutdown
          // completes in the next pending pass (uv__drain).
          this.sset(c, S, S_SPEND, () => c.i32Const(1));
          this.if_(c, () => this.sget(c, S, S_WPEND), () => this.trap(c));
          c.localGet(S);
          c.call(this.pendingPushHelper());
        });
      });
    });
  },

  finalOnConnectTick(): number {
    return this.tickFn("finalOnConnect", (f, e) => {
      f.c.localGet(e.sock);
      f.c.call(this.socketFinalHelper());
    });
  },

  /** onFinish(stream, state, err) — _final's callback. */
  onFinishHelper(): number {
    return this.fn("onFinish", [this.sockRef(), this.errRef], [], (f) => {
      const c = f.c;
      const S = 0;
      const ERR = 1;
      this.if_(c, () => this.sbits(c, S, S_WS, wPrefinished), () => {
        c.localGet(S);
        c.localGet(ERR);
        c.refIsNull();
        c.ifResult(this.errRef);
        this.nodeErr(c, "Callback called multiple times", "ERR_MULTIPLE_CALLBACK");
        c.else_();
        c.localGet(ERR);
        c.end();
        c.i32Const(0);
        c.call(this.errorOrDestroyHelper());
        c.return_();
      });
      this.sset(c, S, S_PENDINGCB, () => {
        this.sget(c, S, S_PENDINGCB);
        c.i32Const(1);
        c.i32Sub();
      });
      this.if_(c, () => {
        c.localGet(ERR);
        c.refIsNull();
        c.i32Eqz();
      }, () => {
        c.localGet(S);
        c.localGet(ERR);
        c.call(this.callFinishedHelper());
        this.excReturn(c);
        c.localGet(S);
        c.localGet(ERR);
        this.sbits(c, S, S_WS, wSync);
        c.call(this.errorOrDestroyHelper());
      }, () => {
        this.if_(c, () => this.needFinish(c, S), () => {
          this.sbitSet(c, S, S_WS, wPrefinished);
          this.sset(c, S, S_PENDINGCB, () => {
            this.sget(c, S, S_PENDINGCB);
            c.i32Const(1);
            c.i32Add();
          });
          this.nextTick(c, this.finishTick(), { sock: () => c.localGet(S) });
        });
      });
    });
  },

  finishTick(): number {
    return this.tickFn("finish", (f, e) => {
      f.c.localGet(e.sock);
      f.c.call(this.finishHelper());
    });
  },

  /** finishMaybe(stream, state, sync) */
  finishMaybeHelper(): number {
    return this.fn("finishMaybe", [this.sockRef(), I32], [], (f) => {
      const c = f.c;
      const S = 0;
      const SYNC = 1;
      this.if_(c, () => this.needFinish(c, S), () => {
        c.localGet(S);
        c.call(this.prefinishHelper());
        this.if_(c, () => {
          this.sget(c, S, S_PENDINGCB);
          c.i32Eqz();
        }, () => {
          this.if_(c, () => c.localGet(SYNC), () => {
            this.sset(c, S, S_PENDINGCB, () => {
              this.sget(c, S, S_PENDINGCB);
              c.i32Const(1);
              c.i32Add();
            });
            this.nextTick(c, this.finishMaybeTick(), { sock: () => c.localGet(S) });
          }, () => {
            this.if_(c, () => this.needFinish(c, S), () => {
              this.sset(c, S, S_PENDINGCB, () => {
                this.sget(c, S, S_PENDINGCB);
                c.i32Const(1);
                c.i32Add();
              });
              c.localGet(S);
              c.call(this.finishHelper());
            });
          });
        });
      });
    });
  },

  /** finishMaybe's (stream, state) => { needFinish ? finish : pendingcb-- } */
  finishMaybeTick(): number {
    return this.tickFn("finishMaybe", (f, e) => {
      const c = f.c;
      this.if_(c, () => this.needFinish(c, e.sock), () => {
        c.localGet(e.sock);
        c.call(this.finishHelper());
      }, () => {
        this.sset(c, e.sock, S_PENDINGCB, () => {
          this.sget(c, e.sock, S_PENDINGCB);
          c.i32Const(1);
          c.i32Sub();
        });
      });
    });
  },

  /** finish(stream, state) */
  finishHelper(): number {
    return this.fn("finish", [this.sockRef()], [], (f) => {
      const c = f.c;
      const S = 0;
      this.sset(c, S, S_PENDINGCB, () => {
        this.sget(c, S, S_PENDINGCB);
        c.i32Const(1);
        c.i32Sub();
      });
      this.sbitSet(c, S, S_WS, wFinished);
      c.localGet(S);
      c.refNull(this.deps.errType());
      c.call(this.callFinishedHelper());
      this.excReturn(c);
      c.localGet(S);
      c.call(this.emitHelper(L_FINISH));
      c.drop();
      this.excReturn(c);
      this.if_(c, () => this.sbits(c, S, S_RS, kEndEmitted), () => {
        c.localGet(S);
        c.refNull(this.deps.errType());
        c.call(this.destroyHelper());
      });
    });
  },

  /** callFinishedCallbacks(state, err) */
  callFinishedHelper(): number {
    return this.fn("callFinished", [this.sockRef(), this.errRef], [], (f) => {
      const c = f.c;
      const S = 0;
      const ARR = f.local(this.ref(this.ecArrT));
      const N = f.local(I32);
      const I = f.local(I32);
      this.if_(c, () => {
        this.sbits(c, S, S_WS, wOnFinished);
        c.i32Eqz();
      }, () => c.return_());
      this.sget(c, S, S_ONFIN);
      c.localSet(ARR);
      this.sget(c, S, S_ONFIN_N);
      c.localSet(N);
      this.sset(c, S, S_ONFIN, () => c.refNull(this.ecArrT));
      this.sset(c, S, S_ONFIN_N, () => c.i32Const(0));
      this.sbitClr(c, S, S_WS, wOnFinished);
      this.while_(c, () => {
        c.localGet(I);
        c.localGet(N);
        c.i32LtS();
      }, () => {
        this.callCb(c, () => {
          c.localGet(ARR);
          c.localGet(I);
          c.arrayGet(this.ecArrT);
        }, () => c.localGet(1));
        this.excReturn(c);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
      });
    });
  },
} satisfies ThisType<NetBuilder> & PartMethods;

declare module "../net.js" {
  interface NetBuilder {
    endHelper: (typeof netbFinishPart)["endHelper"];
    onfinPushHelper: (typeof netbFinishPart)["onfinPushHelper"];
    needFinish: (typeof netbFinishPart)["needFinish"];
    prefinishHelper: (typeof netbFinishPart)["prefinishHelper"];
    socketFinalHelper: (typeof netbFinishPart)["socketFinalHelper"];
    finalOnConnectTick: (typeof netbFinishPart)["finalOnConnectTick"];
    onFinishHelper: (typeof netbFinishPart)["onFinishHelper"];
    finishTick: (typeof netbFinishPart)["finishTick"];
    finishMaybeHelper: (typeof netbFinishPart)["finishMaybeHelper"];
    finishMaybeTick: (typeof netbFinishPart)["finishMaybeTick"];
    finishHelper: (typeof netbFinishPart)["finishHelper"];
    callFinishedHelper: (typeof netbFinishPart)["callFinishedHelper"];
  }
}
