/* NetBuilder part: the Readable side's intake: isPaused, push and
 * addChunk into the buffer, maybeReadMore, emitReadable and flow.
 *
 * Installed on NetBuilder.prototype by installPart (net.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import {
  kFlowing,
  kHasFlowing,
  kPaused,
  kReading,
  kSync,
  kEnded,
  kNeedReadable,
  kEmittedReadable,
  kReadingMore,
  kDataListening,
  kDestroyed,
  kErrored,
} from "./bits.js";
import { S_RS, S_RLEN, S_RBUF, S_RHEAD, S_RN } from "./layout.js";
import { L_DATA } from "./lists.js";
import type { NetBuilder } from "../net.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const netbReadablePushPart = {
  /* ── the Readable side ─────────────────────────────────────────────── */

  /** isPaused(): kPaused, or flowing explicitly false. */
  isPausedHelper(): number {
    return this.fn("isPaused", [this.sockRef()], [I32], (f) => {
      const c = f.c;
      this.sbits(c, 0, S_RS, kPaused);
      this.sbitsEq(c, 0, S_RS, kHasFlowing | kFlowing, kHasFlowing);
      c.i32Or();
    });
  },

  /** canPushMore(state) */
  canPushMore(c: Code, s: number): void {
    this.sbits(c, s, S_RS, kEnded);
    c.i32Eqz();
    this.sget(c, s, S_RLEN);
    c.call(this.deps.defaultHwm());
    c.i32LtS();
    this.sget(c, s, S_RLEN);
    c.i32Eqz();
    c.i32Or();
    c.i32And();
  },

  /** Append one chunk to the readable buffer (grows by copy). */
  bufPushHelper(): number {
    return this.fn("bufPush", [this.sockRef(), this.bytesRef], [], (f) => {
      const c = f.c;
      const S = 0;
      const B = 1;
      const NA = f.local(this.ref(this.chunkArrT));
      this.if_(c, () => {
        this.sget(c, S, S_RBUF);
        c.refIsNull();
      }, () => {
        this.sset(c, S, S_RBUF, () => {
          c.i32Const(8);
          c.arrayNewDefault(this.chunkArrT);
        });
        this.sset(c, S, S_RHEAD, () => c.i32Const(0));
        this.sset(c, S, S_RN, () => c.i32Const(0));
      });
      this.if_(c, () => {
        this.sget(c, S, S_RN);
        this.sget(c, S, S_RBUF);
        c.arrayLen();
        c.i32GeU();
      }, () => {
        this.sget(c, S, S_RBUF);
        c.arrayLen();
        c.i32Const(1);
        c.i32Shl();
        c.arrayNewDefault(this.chunkArrT);
        c.localSet(NA);
        c.localGet(NA);
        c.i32Const(0);
        this.sget(c, S, S_RBUF);
        c.i32Const(0);
        this.sget(c, S, S_RN);
        c.arrayCopy(this.chunkArrT, this.chunkArrT);
        this.sset(c, S, S_RBUF, () => c.localGet(NA));
      });
      this.sget(c, S, S_RBUF);
      this.sget(c, S, S_RN);
      c.localGet(B);
      c.arraySet(this.chunkArrT);
      this.sset(c, S, S_RN, () => {
        this.sget(c, S, S_RN);
        c.i32Const(1);
        c.i32Add();
      });
    });
  },

  /** readableAddChunkPushByteMode(stream, state, chunk) for a Buffer
   * chunk -> push()'s answer. */
  pushHelper(): number {
    return this.fn("push", [this.sockRef(), this.bytesRef], [I32], (f) => {
      const c = f.c;
      const S = 0;
      const B = 1;
      this.if_(c, () => {
        c.localGet(B);
        c.structGet(this.deps.bytesType(), 2);
        c.i32Const(0);
        c.i32LeS();
      }, () => {
        this.sbitClr(c, S, S_RS, kReading);
        c.localGet(S);
        c.call(this.maybeReadMoreHelper());
        this.canPushMore(c, S);
        c.return_();
      });
      this.if_(c, () => this.sbits(c, S, S_RS, kEnded), () => {
        c.localGet(S);
        this.nodeErr(c, "stream.push() after EOF", "ERR_STREAM_PUSH_AFTER_EOF");
        c.i32Const(0);
        c.call(this.errorOrDestroyHelper());
        c.i32Const(0);
        c.return_();
      });
      this.if_(c, () => this.sbits(c, S, S_RS, kDestroyed | kErrored), () => {
        c.i32Const(0);
        c.return_();
      });
      this.sbitClr(c, S, S_RS, kReading);
      c.localGet(S);
      c.localGet(B);
      c.call(this.addChunkHelper());
      this.excReturn(c, () => c.i32Const(0));
      this.canPushMore(c, S);
    });
  },

  /** push(null): onEofChunk. */
  pushNullHelper(): number {
    return this.fn("pushNull", [this.sockRef()], [], (f) => {
      const c = f.c;
      const S = 0;
      this.sbitClr(c, S, S_RS, kReading);
      this.if_(c, () => this.sbits(c, S, S_RS, kEnded), () => c.return_());
      this.sbitSet(c, S, S_RS, kEnded);
      this.if_(c, () => this.sbits(c, S, S_RS, kSync), () => {
        c.localGet(S);
        c.call(this.emitReadableHelper());
      }, () => {
        this.sbitClr(c, S, S_RS, kNeedReadable);
        this.sbitSet(c, S, S_RS, kEmittedReadable);
        c.localGet(S);
        c.call(this.emitReadableNowHelper());
      });
    });
  },

  /** addChunk(stream, state, chunk, false) */
  addChunkHelper(): number {
    return this.fn("addChunk", [this.sockRef(), this.bytesRef], [], (f) => {
      const c = f.c;
      const S = 0;
      const B = 1;
      this.if_(c, () => {
        this.sbitsEq(c, S, S_RS, kFlowing | kSync | kDataListening, kFlowing | kDataListening);
        this.sget(c, S, S_RLEN);
        c.i32Eqz();
        c.i32And();
      }, () => {
        c.localGet(S);
        c.localGet(B);
        c.call(this.emitHelper(L_DATA));
        c.drop();
        this.excReturn(c);
      }, () => {
        this.sset(c, S, S_RLEN, () => {
          this.sget(c, S, S_RLEN);
          c.localGet(B);
          c.structGet(this.deps.bytesType(), 2);
          c.i32Add();
        });
        c.localGet(S);
        c.localGet(B);
        c.call(this.bufPushHelper());
        this.if_(c, () => this.sbits(c, S, S_RS, kNeedReadable), () => {
          c.localGet(S);
          c.call(this.emitReadableHelper());
        });
      });
      c.localGet(S);
      c.call(this.maybeReadMoreHelper());
    });
  },

  /** maybeReadMore(stream, state) */
  maybeReadMoreHelper(): number {
    return this.fn("maybeReadMore", [this.sockRef()], [], (f) => {
      const c = f.c;
      const S = 0;
      this.if_(c, () => {
        this.sbits(c, S, S_RS, kReadingMore | kReading);
        c.i32Eqz();
      }, () => {
        this.sbitSet(c, S, S_RS, kReadingMore);
        this.nextTick(c, this.maybeReadMoreTick(), { sock: () => c.localGet(S) });
      });
    });
  },

  maybeReadMoreTick(): number {
    return this.tickFn("maybeReadMore_", (f, e) => {
      const c = f.c;
      const S = e.sock;
      const LEN = f.local(I32);
      c.block();
      c.loop();
      // while (!reading && !ended && (length < hwm || (flowing && length === 0)))
      this.sbits(c, S, S_RS, kReading | kEnded);
      c.i32Eqz();
      this.sget(c, S, S_RLEN);
      c.call(this.deps.defaultHwm());
      c.i32LtS();
      this.sbits(c, S, S_RS, kFlowing);
      this.sget(c, S, S_RLEN);
      c.i32Eqz();
      c.i32And();
      c.i32Or();
      c.i32And();
      c.i32Eqz();
      c.brIf(1);
      this.sget(c, S, S_RLEN);
      c.localSet(LEN);
      c.localGet(S);
      c.f64Const(0);
      c.call(this.readHelper());
      c.drop();
      this.excReturn(c);
      c.localGet(LEN);
      this.sget(c, S, S_RLEN);
      c.i32Eq();
      c.brIf(1);
      c.br(0);
      c.end();
      c.end();
      this.sbitClr(c, S, S_RS, kReadingMore);
    });
  },

  /** emitReadable(stream) */
  emitReadableHelper(): number {
    return this.fn("emitReadable", [this.sockRef()], [], (f) => {
      const c = f.c;
      const S = 0;
      this.sbitClr(c, S, S_RS, kNeedReadable);
      this.if_(c, () => {
        this.sbits(c, S, S_RS, kEmittedReadable);
        c.i32Eqz();
      }, () => {
        this.sbitSet(c, S, S_RS, kEmittedReadable);
        this.nextTick(c, this.emitReadableTick(), { sock: () => c.localGet(S) });
      });
    });
  },

  emitReadableTick(): number {
    return this.tickFn("emitReadable_", (f, e) => {
      f.c.localGet(e.sock);
      f.c.call(this.emitReadableNowHelper());
    });
  },

  /** emitReadable_(stream): 'readable' (no listener can exist here), then
   * flow(). */
  emitReadableNowHelper(): number {
    return this.fn("emitReadable_", [this.sockRef()], [], (f) => {
      const c = f.c;
      const S = 0;
      this.if_(c, () => {
        this.sbits(c, S, S_RS, kDestroyed | kErrored);
        c.i32Eqz();
        this.sget(c, S, S_RLEN);
        c.i32Const(0);
        c.i32Ne();
        this.sbits(c, S, S_RS, kEnded);
        c.i32Or();
        c.i32And();
      }, () => this.sbitClr(c, S, S_RS, kEmittedReadable));
      this.if_(c, () => {
        this.sbits(c, S, S_RS, kFlowing | kEnded);
        c.i32Eqz();
        this.sget(c, S, S_RLEN);
        c.call(this.deps.defaultHwm());
        c.i32LeS();
        c.i32And();
      }, () => this.sbitSet(c, S, S_RS, kNeedReadable));
      c.localGet(S);
      c.call(this.flowHelper());
    });
  },

  /** flow(stream): while (flowing && read() !== null); */
  flowHelper(): number {
    return this.fn("flow", [this.sockRef()], [], (f) => {
      const c = f.c;
      const S = 0;
      c.block();
      c.loop();
      this.sbits(c, S, S_RS, kFlowing);
      c.i32Eqz();
      c.brIf(1);
      c.localGet(S);
      c.f64Const(NaN);
      c.call(this.readHelper());
      c.refIsNull();
      this.excReturn(c);
      c.brIf(1);
      c.br(0);
      c.end();
      c.end();
    });
  },
} satisfies ThisType<NetBuilder> & PartMethods;

declare module "../net.js" {
  interface NetBuilder {
    isPausedHelper: (typeof netbReadablePushPart)["isPausedHelper"];
    canPushMore: (typeof netbReadablePushPart)["canPushMore"];
    bufPushHelper: (typeof netbReadablePushPart)["bufPushHelper"];
    pushHelper: (typeof netbReadablePushPart)["pushHelper"];
    pushNullHelper: (typeof netbReadablePushPart)["pushNullHelper"];
    addChunkHelper: (typeof netbReadablePushPart)["addChunkHelper"];
    maybeReadMoreHelper: (typeof netbReadablePushPart)["maybeReadMoreHelper"];
    maybeReadMoreTick: (typeof netbReadablePushPart)["maybeReadMoreTick"];
    emitReadableHelper: (typeof netbReadablePushPart)["emitReadableHelper"];
    emitReadableTick: (typeof netbReadablePushPart)["emitReadableTick"];
    emitReadableNowHelper: (typeof netbReadablePushPart)["emitReadableNowHelper"];
    flowHelper: (typeof netbReadablePushPart)["flowHelper"];
  }
}
