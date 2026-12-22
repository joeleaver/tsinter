/* HttpBuilder part: IncomingMessage (lib/_http_incoming.js over
 * Readable): the state bits, the constructor and its header lines,
 * push and the buffer, maybeReadMore, emitReadable, flow, read, and
 * the socket's read start / stop.
 *
 * Installed on HttpBuilder.prototype by installPart (http.ts). */
import { A, type X } from "../asm.js";
import { F64, I32 } from "../module.js";
import { NET_SOCK_HTTP } from "../netb/layout.js";
import {
  kFlowing,
  kReading,
  kSync,
  kEnded,
  kNeedReadable,
  kEmittedReadable,
  kReadingMore,
  kDataListening,
  kDestroyed,
  kErrored,
  kErrorEmitted,
  kCloseEmitted,
} from "./bits.js";
import {
  EQ_HEAP,
  I_RS,
  I_RLEN,
  I_RBUF,
  I_RHEAD,
  I_RN,
  I_SOCK,
  I_COMPLETE,
  I_RAWH,
  I_HCOUNT,
  I_RAWH_N,
  I_RAWT,
  I_TCOUNT,
  I_RAWT_N,
  I_CONSUMING,
  I_AWAIT,
} from "./layout.js";
import { HL } from "./lists.js";
import type { HttpBuilder } from "../http.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const httpbIncomingReadPart = {
  /* ── IncomingMessage (lib/_http_incoming.js over Readable) ───────── */
  /** (inc.RS & mask) != 0 */
  rbit($: A, o: X, mask: number): X {
    return $.bit(this.IT, I_RS, o, mask);
  },

  rset($: A, o: X, mask: number): void {
    $.bitSet(this.IT, I_RS, o, mask);
  },

  rclr($: A, o: X, mask: number): void {
    $.bitClr(this.IT, I_RS, o, mask);
  },

  /** (inc.RS & mask) == want */
  rbitsEq($: A, o: X, mask: number, want: number): X {
    return $.eq($.and($.get(this.IT, I_RS, o), $.i(mask)), $.i(want));
  },

  /** new IncomingMessage(socket): a Readable (autoDestroy, emitClose,
   * highWaterMark = socket.readableHighWaterMark, sync) with readingMore
   * already true. */
  incNewFn(): number {
    return this.fn("incNew", [this.sockRef], [this.incRef()], (f, $) => {
      const c = f.c;
      const S = 0;
      c.i32Const(kSync | kReadingMore); // I_RS
      c.i32Const(0); // I_RLEN
      c.refNull(this.chunkArrT);
      c.i32Const(0);
      c.i32Const(0);
      c.refNull(this.deps.errType()); // I_RERR
      c.localGet(S); // I_SOCK
      c.i32Const(-1); // I_MAJOR (null)
      c.i32Const(-1); // I_MINOR
      c.i32Const(0); // I_COMPLETE
      $.do($.anew(this.strArrT, $.i(0)));
      c.i32Const(0); // I_HCOUNT
      c.i32Const(0); // I_RAWH_N
      $.do($.anew(this.strArrT, $.i(0)));
      c.i32Const(0);
      c.i32Const(0);
      this.deps.pushStrLit(c, ""); // I_URL
      c.refNull(this.strT); // I_METHOD
      c.i32Const(-1); // I_STATUS
      c.refNull(this.strT); // I_STATUSMSG
      c.i32Const(0); // I_ABORTED
      c.i32Const(-1); // I_UPGRADE (null)
      c.i32Const(0); // I_CONSUMING
      c.i32Const(0); // I_DUMPED
      c.i32Const(0); // I_SKIP
      c.i32Const(0); // I_JOINDUP
      c.refNull(EQ_HEAP); // I_REQ
      c.refNull(EQ_HEAP); // I_HEADERS
      c.i32Const(0); // I_SERVER
      for (let i = 0; i < 5; i++) {
        c.refNull(this.entArrT);
        c.i32Const(0);
      }
      c.refNull(EQ_HEAP); // I_PIPE
      c.i32Const(0); // I_AWAIT
      for (let i = 0; i < 10; i++) c.refNull(EQ_HEAP); // I_PIPEDATA .. I_RAWVEC
      c.f64Const(0);
      c.structNew(this.IT);
    });
  },

  /** _addHeaderLines(headers, n): rawHeaders / rawTrailers (the objects
   * are built lazily by the readers). */
  addHeaderLinesFn(): number {
    return this.fn("_addHeaderLines", [this.incRef(), this.ref(this.strArrT), I32, I32], [], (f, $) => {
      const [INC, H, LEN, N] = [0, 1, 2, 3];
      const IT = this.IT;
      $.if($.gt($.l(LEN), $.i(0)), () => {
        $.if($.get(IT, I_COMPLETE, $.l(INC)), () => {
          $.set(IT, I_RAWT, $.l(INC), $.l(H));
          $.set(IT, I_RAWT_N, $.l(INC), $.l(LEN));
          $.set(IT, I_TCOUNT, $.l(INC), $.l(N));
        }, () => {
          $.set(IT, I_RAWH, $.l(INC), $.l(H));
          $.set(IT, I_RAWH_N, $.l(INC), $.l(LEN));
          $.set(IT, I_HCOUNT, $.l(INC), $.l(N));
        });
      });
    });
  },

  /** canPushMore(state) */
  canPushMore($: A, o: X): X {
    return $.both($.not(this.rbit($, o, kEnded)), $.or($.lt($.get(this.IT, I_RLEN, o), $.call(this.net.defaultHwmFn())), $.eq($.get(this.IT, I_RLEN, o), $.i(0))));
  },

  /** Readable.prototype.push(chunk) for a Buffer chunk. */
  incPushFn(): number {
    return this.fn("incPush", [this.incRef(), this.bytesRef], [I32], (f, $) => {
      const [S, B] = [0, 1];
      const s = $.l(S);
      $.if($.le($.get(this.deps.bytesType(), 2, $.l(B)), $.i(0)), () => {
        this.rclr($, s, kReading);
        $.run(this.incMaybeReadMoreFn(), s);
        $.ret(this.canPushMore($, s));
      });
      $.if(this.rbit($, s, kEnded), () => {
        $.run(this.incErrorOrDestroyFn(), s, this.err($, "%Error", this.lit($, "stream.push() after EOF"), "ERR_STREAM_PUSH_AFTER_EOF"));
        $.ret($.i(0));
      });
      $.if(this.rbit($, s, kDestroyed | kErrored), () => $.ret($.i(0)));
      this.rclr($, s, kReading);
      $.run(this.incAddChunkFn(), s, $.l(B));
      this.excReturn($, $.i(0));
      $.do(this.canPushMore($, s));
    });
  },

  /** push(null): onEofChunk. */
  incPushNullFn(): number {
    return this.fn("incPushNull", [this.incRef()], [], (f, $) => {
      const s = $.l(0);
      this.rclr($, s, kReading);
      $.if(this.rbit($, s, kEnded), () => $.ret());
      this.rset($, s, kEnded);
      $.if(this.rbit($, s, kSync), () => $.run(this.incEmitReadableFn(), s), () => {
        this.rclr($, s, kNeedReadable);
        this.rset($, s, kEmittedReadable);
        $.run(this.incEmitReadableNowFn(), s);
      });
    });
  },

  /** addChunk(stream, state, chunk, false) */
  incAddChunkFn(): number {
    return this.fn("incAddChunk", [this.incRef(), this.bytesRef], [], (f, $) => {
      const [S, B] = [0, 1];
      const s = $.l(S);
      const IT = this.IT;
      $.if(
        $.both(this.rbitsEq($, s, kFlowing | kSync | kDataListening, kFlowing | kDataListening), $.eq($.get(IT, I_RLEN, s), $.i(0))),
        () => {
          // awaitDrainWriters = null
          $.set(IT, I_AWAIT, s, $.i(0));
          this.emit($, HL.INC_DATA, s, $.l(B));
          this.excReturn($);
        },
        () => {
          $.set(IT, I_RLEN, s, $.add($.get(IT, I_RLEN, s), $.get(this.deps.bytesType(), 2, $.l(B))));
          $.run(this.incBufPushFn(), s, $.l(B));
          $.if(this.rbit($, s, kNeedReadable), () => $.run(this.incEmitReadableFn(), s));
        },
      );
      $.run(this.incMaybeReadMoreFn(), s);
    });
  },

  incBufPushFn(): number {
    return this.fn("incBufPush", [this.incRef(), this.bytesRef], [], (f, $) => {
      const [S, B] = [0, 1];
      const IT = this.IT;
      const NA = f.local(this.ref(this.chunkArrT));
      const s = $.l(S);
      $.if($.isNull($.get(IT, I_RBUF, s)), () => {
        $.set(IT, I_RBUF, s, $.anew(this.chunkArrT, $.i(8)));
        $.set(IT, I_RHEAD, s, $.i(0));
        $.set(IT, I_RN, s, $.i(0));
      });
      $.if($.geU($.get(IT, I_RN, s), $.alen($.get(IT, I_RBUF, s))), () => {
        $.put(NA, $.anew(this.chunkArrT, $.shl($.alen($.get(IT, I_RBUF, s)), $.i(1))));
        $.do($.l(NA), $.i(0), $.get(IT, I_RBUF, s), $.i(0), $.get(IT, I_RN, s));
        f.c.arrayCopy(this.chunkArrT, this.chunkArrT);
        $.set(IT, I_RBUF, s, $.l(NA));
      });
      $.aset(this.chunkArrT, $.get(IT, I_RBUF, s), $.get(IT, I_RN, s), $.l(B));
      $.inc(IT, I_RN, s);
    });
  },

  /** maybeReadMore(stream, state) */
  incMaybeReadMoreFn(): number {
    return this.fn("incMaybeReadMore", [this.incRef()], [], (f, $) => {
      const s = $.l(0);
      $.if($.not(this.rbit($, s, kReadingMore | kReading)), () => {
        this.rset($, s, kReadingMore);
        this.nextTick($, this.incMaybeReadMoreTick(), { a: s });
      });
    });
  },

  incMaybeReadMoreTick(): number {
    return this.tick("incMaybeReadMore_", ($, e, f) => {
      const S = f.local(this.incRef());
      const LEN = f.local(I32);
      const IT = this.IT;
      $.put(S, this.as($, IT, e.a));
      const s = $.l(S);
      const c = f.c;
      c.block();
      c.loop();
      $.do(
        $.not(
          $.both(
            $.not(this.rbit($, s, kReading | kEnded)),
            $.or($.lt($.get(IT, I_RLEN, s), $.call(this.net.defaultHwmFn())), $.both(this.rbit($, s, kFlowing), $.eq($.get(IT, I_RLEN, s), $.i(0)))),
          ),
        ),
      );
      c.brIf(1);
      $.put(LEN, $.get(IT, I_RLEN, s));
      $.drop($.call(this.incReadFn(), s, $.d(0)));
      this.excReturn($);
      $.do($.eq($.l(LEN), $.get(IT, I_RLEN, s)));
      c.brIf(1);
      c.br(0);
      c.end();
      c.end();
      this.rclr($, s, kReadingMore);
    });
  },

  /** emitReadable(stream) */
  incEmitReadableFn(): number {
    return this.fn("incEmitReadable", [this.incRef()], [], (f, $) => {
      const s = $.l(0);
      this.rclr($, s, kNeedReadable);
      $.if($.not(this.rbit($, s, kEmittedReadable)), () => {
        this.rset($, s, kEmittedReadable);
        this.nextTick($, this.tick("incEmitReadable_", ($2, e) => $2.run(this.incEmitReadableNowFn(), this.as($2, this.IT, e.a))), { a: s });
      });
    });
  },

  /** emitReadable_(stream): 'readable' has no listener here, then flow. */
  incEmitReadableNowFn(): number {
    return this.fn("incEmitReadable_", [this.incRef()], [], (f, $) => {
      const s = $.l(0);
      const IT = this.IT;
      $.if($.both($.not(this.rbit($, s, kDestroyed | kErrored)), $.or($.ne($.get(IT, I_RLEN, s), $.i(0)), this.rbit($, s, kEnded))), () =>
        this.rclr($, s, kEmittedReadable),
      );
      $.if($.both($.not(this.rbit($, s, kFlowing | kEnded)), $.le($.get(IT, I_RLEN, s), $.call(this.net.defaultHwmFn()))), () => this.rset($, s, kNeedReadable));
      $.run(this.incFlowFn(), s);
    });
  },

  /** flow(stream) */
  incFlowFn(): number {
    return this.fn("incFlow", [this.incRef()], [], (f, $) => {
      const s = $.l(0);
      const c = f.c;
      c.block();
      c.loop();
      $.do($.not(this.rbit($, s, kFlowing)));
      c.brIf(1);
      $.do($.isNull($.call(this.incReadFn(), s, $.d(NaN))));
      this.excReturn($);
      c.brIf(1);
      c.br(0);
      c.end();
      c.end();
    });
  },

  /** howMuchToRead(n, state) */
  incHowMuchFn(): number {
    return this.fn("incHowMuch", [this.incRef(), F64], [F64], (f, $) => {
      const [S, N] = [0, 1];
      const s = $.l(S);
      const IT = this.IT;
      const len = $.get(IT, I_RLEN, s);
      $.if($.or($.dle($.l(N), $.d(0)), $.both($.eq(len, $.i(0)), this.rbit($, s, kEnded))), () => $.ret($.d(0)));
      $.if($.dne($.l(N), $.l(N)), () => {
        $.if($.both(this.rbit($, s, kFlowing), $.ne(len, $.i(0))), () =>
          $.ret($.i2d($.get(this.deps.bytesType(), 2, $.aget(this.chunkArrT, $.get(IT, I_RBUF, s), $.get(IT, I_RHEAD, s))))),
        );
        $.ret($.i2d(len));
      });
      $.if($.dle($.l(N), $.i2d(len)), () => $.ret($.l(N)));
      $.do($.sel(F64, this.rbit($, s, kEnded), $.i2d(len), $.d(0)));
    });
  },

  /** A view of bytes `b` from `off` for `len` (Buffer.slice shares). */
  sliceBytes($: A, b: X, off: X, len: X): X {
    const BT = this.deps.bytesType();
    return $.newBytes(this.deps.allocBytes, "Buffer", $.get(BT, 0, b), $.add($.get(BT, 1, b), off), len);
  },

  /** fromList(n, state) — n > 0 bytes off the front of the buffer. */
  incFromListFn(): number {
    return this.fn("incFromList", [this.incRef(), I32], [this.bytesRef], (f, $) => {
      const [S, N] = [0, 1];
      const IT = this.IT;
      const BT = this.deps.bytesType();
      const bufT = this.deps.bufType();
      const FIRST = f.local(this.bytesRef);
      const DST = f.local(this.ref(bufT));
      const AT = f.local(I32);
      const I = f.local(I32);
      const CH = f.local(this.bytesRef);
      const TAKE = f.local(I32);
      const s = $.l(S);
      const rbuf = $.get(IT, I_RBUF, s);
      const head = $.get(IT, I_RHEAD, s);
      const copyInto = (): void => {
        $.do($.l(DST), $.l(AT), $.get(BT, 0, $.l(CH)), $.get(BT, 1, $.l(CH)), $.l(TAKE));
        f.c.arrayCopy(bufT, bufT);
        $.put(AT, $.add($.l(AT), $.l(TAKE)));
      };
      const reset = (): void => {
        $.set(IT, I_RBUF, s, $.nul(this.chunkArrT));
        $.set(IT, I_RHEAD, s, $.i(0));
        $.set(IT, I_RN, s, $.i(0));
      };
      const out = (n: X): X => $.newBytes(this.deps.allocBytes, "Buffer", $.raw((c) => {
        c.localGet(DST);
        c.refAsNonNull();
      }), $.i(0), n);
      $.if($.eq($.get(IT, I_RLEN, s), $.i(0)), () => $.ret($.nul(BT)));
      $.if($.ge($.l(N), $.get(IT, I_RLEN, s)), () => {
        $.if($.eq($.sub($.get(IT, I_RN, s), head), $.i(1)), () => {
          $.put(FIRST, $.aget(this.chunkArrT, rbuf, head));
          reset();
          $.ret($.l(FIRST));
        });
        $.put(DST, $.anew(bufT, $.get(IT, I_RLEN, s)));
        $.for(I, head, $.get(IT, I_RN, s), () => {
          $.put(CH, $.aget(this.chunkArrT, rbuf, $.l(I)));
          $.put(TAKE, $.get(BT, 2, $.l(CH)));
          copyInto();
        });
        reset();
        $.ret(out($.l(AT)));
      });
      $.put(FIRST, $.aget(this.chunkArrT, rbuf, head));
      $.if($.lt($.l(N), $.get(BT, 2, $.l(FIRST))), () => {
        $.aset(this.chunkArrT, rbuf, head, this.sliceBytes($, $.l(FIRST), $.l(N), $.sub($.get(BT, 2, $.l(FIRST)), $.l(N))));
        $.ret(this.sliceBytes($, $.l(FIRST), $.i(0), $.l(N)));
      });
      $.if($.eq($.l(N), $.get(BT, 2, $.l(FIRST))), () => {
        $.aset(this.chunkArrT, rbuf, head, $.nul(BT));
        $.inc(IT, I_RHEAD, s);
        $.if($.eq($.get(IT, I_RHEAD, s), $.get(IT, I_RN, s)), reset);
        $.ret($.l(FIRST));
      });
      $.put(DST, $.anew(bufT, $.l(N)));
      $.while($.lt($.l(AT), $.l(N)), () => {
        $.put(CH, $.aget(this.chunkArrT, rbuf, head));
        $.if($.ge($.sub($.l(N), $.l(AT)), $.get(BT, 2, $.l(CH))), () => {
          $.put(TAKE, $.get(BT, 2, $.l(CH)));
          copyInto();
          $.aset(this.chunkArrT, rbuf, head, $.nul(BT));
          $.inc(IT, I_RHEAD, s);
        }, () => {
          $.put(TAKE, $.sub($.l(N), $.l(AT)));
          $.aset(this.chunkArrT, rbuf, head, this.sliceBytes($, $.l(CH), $.l(TAKE), $.sub($.get(BT, 2, $.l(CH)), $.l(TAKE))));
          copyInto();
        });
      });
      $.if($.eq($.get(IT, I_RHEAD, s), $.get(IT, I_RN, s)), reset);
      $.do(out($.l(N)));
    });
  },

  /** Readable.prototype.read(n) — n is 0, or NaN for read(). */
  incReadFn(): number {
    return this.fn("incRead", [this.incRef(), F64], [this.bytesRef], (f, $) => {
      const [S, N] = [0, 1];
      const IT = this.IT;
      const BT = this.deps.bytesType();
      const NORIG = f.local(F64);
      const DOREAD = f.local(I32);
      const RET = f.local(this.bytesRef);
      const s = $.l(S);
      const len = $.get(IT, I_RLEN, s);
      const howMuch = (from: number): void => $.put(N, $.call(this.incHowMuchFn(), s, $.l(from)));
      $.put(NORIG, $.l(N));
      $.if($.dne($.l(N), $.d(0)), () => this.rclr($, s, kEmittedReadable));
      $.if($.both($.both($.deq($.l(N), $.d(0)), this.rbit($, s, kNeedReadable)), $.or($.ge(len, $.call(this.net.defaultHwmFn())), this.rbit($, s, kEnded))), () => {
        $.if($.both($.eq(len, $.i(0)), this.rbit($, s, kEnded)), () => $.run(this.incEndReadableFn(), s), () => $.run(this.incEmitReadableFn(), s));
        $.ret($.nul(BT));
      });
      howMuch(N);
      $.if($.both($.deq($.l(N), $.d(0)), this.rbit($, s, kEnded)), () => {
        $.if($.eq(len, $.i(0)), () => $.run(this.incEndReadableFn(), s));
        $.ret($.nul(BT));
      });
      $.put(DOREAD, this.rbit($, s, kNeedReadable));
      $.if($.or($.eq(len, $.i(0)), $.dlt($.dsub($.i2d(len), $.l(N)), $.i2d($.call(this.net.defaultHwmFn())))), () => $.put(DOREAD, $.i(1)));
      $.if(this.rbit($, s, kReading | kEnded | kDestroyed | kErrored), () => $.put(DOREAD, $.i(0)), () => {
        $.if($.l(DOREAD), () => {
          this.rset($, s, kReading | kSync);
          $.if($.eq(len, $.i(0)), () => this.rset($, s, kNeedReadable));
          $.run(this.incReadImplFn(), s);
          this.rclr($, s, kSync);
          $.if($.not(this.rbit($, s, kReading)), () => howMuch(NORIG));
        });
      });
      $.if($.dgt($.l(N), $.d(0)), () => $.put(RET, $.call(this.incFromListFn(), s, $.d2i($.l(N)))));
      $.if($.isNull($.l(RET)), () => {
        $.if($.le(len, $.call(this.net.defaultHwmFn())), () => this.rset($, s, kNeedReadable));
        $.put(N, $.d(0));
      }, () => {
        $.set(IT, I_RLEN, s, $.sub(len, $.d2i($.l(N))));
        $.set(IT, I_AWAIT, s, $.i(0));
      });
      $.if($.eq(len, $.i(0)), () => {
        $.if($.not(this.rbit($, s, kEnded)), () => this.rset($, s, kNeedReadable));
        $.if($.both($.dne($.l(NORIG), $.l(N)), this.rbit($, s, kEnded)), () => $.run(this.incEndReadableFn(), s));
      });
      $.if($.both($.notNull($.l(RET)), $.not(this.rbit($, s, kErrorEmitted | kCloseEmitted))), () => {
        this.emit($, HL.INC_DATA, s, $.l(RET));
      });
      $.do($.l(RET));
    });
  },

  /** IncomingMessage.prototype._read(n) */
  incReadImplFn(): number {
    return this.fn("inc_read", [this.incRef()], [], (f, $) => {
      const s = $.l(0);
      const IT = this.IT;
      $.if($.not($.get(IT, I_CONSUMING, s)), () => {
        this.rclr($, s, kReadingMore);
        $.set(IT, I_CONSUMING, s, $.i(1));
      });
      $.if($.call(this.net.readableHelper(), $.get(IT, I_SOCK, s)), () => $.run(this.readStartFn(), $.get(IT, I_SOCK, s)));
    });
  },

  /** readStart(socket): if (socket && !socket._paused && socket.readable)
   * socket.resume(). */
  readStartFn(): number {
    return this.fn("readStart", [this.sockRef], [], (f, $) => {
      const S = 0;
      $.if($.notNull($.l(S)), () => {
        $.if($.both($.not($.get(this.sockT, NET_SOCK_HTTP.S_HPAUSED, $.l(S))), $.call(this.net.readableHelper(), $.l(S))), () =>
          $.run(this.net.resumeHelper(), $.l(S)),
        );
      });
    });
  },

  /** readStop(socket): if (socket) socket.pause(). */
  readStopFn(): number {
    return this.fn("readStop", [this.sockRef], [], (f, $) => {
      $.if($.notNull($.l(0)), () => $.run(this.net.pauseHelper(), $.l(0)));
    });
  },
} satisfies ThisType<HttpBuilder> & PartMethods;

declare module "../http.js" {
  interface HttpBuilder {
    rbit: (typeof httpbIncomingReadPart)["rbit"];
    rset: (typeof httpbIncomingReadPart)["rset"];
    rclr: (typeof httpbIncomingReadPart)["rclr"];
    rbitsEq: (typeof httpbIncomingReadPart)["rbitsEq"];
    incNewFn: (typeof httpbIncomingReadPart)["incNewFn"];
    addHeaderLinesFn: (typeof httpbIncomingReadPart)["addHeaderLinesFn"];
    canPushMore: (typeof httpbIncomingReadPart)["canPushMore"];
    incPushFn: (typeof httpbIncomingReadPart)["incPushFn"];
    incPushNullFn: (typeof httpbIncomingReadPart)["incPushNullFn"];
    incAddChunkFn: (typeof httpbIncomingReadPart)["incAddChunkFn"];
    incBufPushFn: (typeof httpbIncomingReadPart)["incBufPushFn"];
    incMaybeReadMoreFn: (typeof httpbIncomingReadPart)["incMaybeReadMoreFn"];
    incMaybeReadMoreTick: (typeof httpbIncomingReadPart)["incMaybeReadMoreTick"];
    incEmitReadableFn: (typeof httpbIncomingReadPart)["incEmitReadableFn"];
    incEmitReadableNowFn: (typeof httpbIncomingReadPart)["incEmitReadableNowFn"];
    incFlowFn: (typeof httpbIncomingReadPart)["incFlowFn"];
    incHowMuchFn: (typeof httpbIncomingReadPart)["incHowMuchFn"];
    sliceBytes: (typeof httpbIncomingReadPart)["sliceBytes"];
    incFromListFn: (typeof httpbIncomingReadPart)["incFromListFn"];
    incReadFn: (typeof httpbIncomingReadPart)["incReadFn"];
    incReadImplFn: (typeof httpbIncomingReadPart)["incReadImplFn"];
    readStartFn: (typeof httpbIncomingReadPart)["readStartFn"];
    readStopFn: (typeof httpbIncomingReadPart)["readStopFn"];
  }
}
