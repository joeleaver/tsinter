/* HttpBuilder part: OutgoingMessage's write path: cork / uncork and the
 * multi-callback, destroy, _send and outputData, the socket write,
 * _writeRaw, _flushOutput and flush, and the Writable getters.
 *
 * Installed on HttpBuilder.prototype by installPart (http.ts). */
import { A, type X } from "../asm.js";
import { I32 } from "../module.js";
import { NET_SOCK_HTTP } from "../netb/layout.js";
import {
  O_OD,
  O_OD_N,
  O_OUTSIZE,
  O_DESTROYED,
  O_NEEDDRAIN,
  O_FINISHED,
  O_HEADERSENT,
  O_CORKED,
  O_CB,
  O_CB_N,
  O_CBLEN,
  O_CLOSED,
  O_SOCKET,
  O_HEADER,
  O_ERRORED,
  O_HWM,
  R_CONN,
  D_STR,
  D_BYTES,
  D_ENC,
  D_CB,
} from "./layout.js";
import { ENC_NONE, ENC_UTF8, ENC_LATIN1 } from "./encodings.js";
import { HL } from "./lists.js";
import type { HttpBuilder } from "../http.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const httpbOutgoingWritePart = {
  /** cork() */
  outCorkFn(): number {
    return this.fn("outCork", [this.outRef()], [], (f, $) => {
      $.inc(this.OT, O_CORKED, $.l(0));
      $.if($.notNull($.get(this.OT, O_SOCKET, $.l(0))), () => $.run(this.net.corkHelper(), $.get(this.OT, O_SOCKET, $.l(0))));
    });
  },

  /** uncork() — a corked chunked body goes out as one chunk. */
  outUncorkFn(): number {
    return this.fn("outUncork", [this.outRef()], [], (f, $) => {
      const O = 0;
      const OT = this.OT;
      const N = f.local(I32);
      const LEN = f.local(I32);
      const BUF = f.local(this.ref(this.odArrT));
      const I = f.local(I32);
      const E = f.local(this.ref(this.odT));
      const CBS = f.local(this.ref(this.odArrT));
      $.set(OT, O_CORKED, $.l(O), $.sub($.get(OT, O_CORKED, $.l(O)), $.i(1)));
      $.if($.notNull($.get(OT, O_SOCKET, $.l(O))), () => $.run(this.net.uncorkHelper(), $.get(OT, O_SOCKET, $.l(O))));
      $.if($.or($.ne($.get(OT, O_CORKED, $.l(O)), $.i(0)), $.eq($.get(OT, O_CB_N, $.l(O)), $.i(0))), () => $.ret());
      $.put(LEN, $.get(OT, O_CBLEN, $.l(O)));
      $.put(BUF, $.get(OT, O_CB, $.l(O)));
      $.put(N, $.get(OT, O_CB_N, $.l(O)));
      $.drop(this.send($, $.l(O), $.call(this.hexFn(), $.l(LEN)), $.nul(this.deps.bytesType()), $.i(ENC_LATIN1), $.nul(this.deps.errClos().clos)));
      $.drop(this.send($, $.l(O), $.nul(this.strT), this.crlf($), $.i(ENC_NONE), $.nul(this.deps.errClos().clos)));
      $.put(CBS, $.l(BUF));
      $.for(I, $.i(0), $.l(N), () => {
        $.put(E, $.aget(this.odArrT, $.l(BUF), $.l(I)));
        $.drop(this.send($, $.l(O), $.get(this.odT, D_STR, $.l(E)), $.get(this.odT, D_BYTES, $.l(E)), $.get(this.odT, D_ENC, $.l(E)), $.nul(this.deps.errClos().clos)));
      });
      // Every buffered write carried a callback (write_'s nop at least).
      $.drop(this.send($, $.l(O), $.nul(this.strT), this.crlf($), $.i(ENC_NONE), $.cast(this.deps.errClos().clos, this.clos($, this.multiCbFn(), "err", { a: $.l(CBS), n: $.l(N) }))));
      $.set(OT, O_CB, $.l(O), $.nul(this.odArrT));
      $.set(OT, O_CB_N, $.l(O), $.i(0));
      $.set(OT, O_CBLEN, $.l(O), $.i(0));
    });
  },

  /** (err) => { for (const callback of callbacks) callback(err); } */
  multiCbFn(): number {
    return this.closFn("multiCb", "err", ($, e, f, arg) => {
      const I = f.local(I32);
      const ARR = f.local(this.ref(this.odArrT));
      $.put(ARR, $.cast(this.odArrT, $.l(e.a)));
      $.for(I, $.i(0), $.l(e.n), () => {
        this.callEcb($, $.get(this.odT, D_CB, $.aget(this.odArrT, $.l(ARR), $.l(I))), $.l(arg));
        this.excReturn($);
      });
    });
  },

  /** crlf_buf: Buffer.from('\r\n') (a fresh view of the shared bytes). */
  crlf($: A): X {
    return $.call(this.deps.strToBytes("utf8"), this.lit($, "\r\n"));
  },

  /** OutgoingMessage.prototype.destroy(error) */
  outDestroyFn(): number {
    return this.fn("outDestroy", [this.outRef(), this.errRef], [], (f, $) => {
      const [O, ERR] = [0, 1];
      const OT = this.OT;
      $.if($.get(OT, O_DESTROYED, $.l(O)), () => $.ret());
      $.set(OT, O_DESTROYED, $.l(O), $.i(1));
      $.set(OT, O_ERRORED, $.l(O), $.l(ERR));
      $.if($.notNull($.get(OT, O_SOCKET, $.l(O))), () => $.run(this.net.destroyHelper(), $.get(OT, O_SOCKET, $.l(O)), $.l(ERR)), () =>
        this.nextTick($, this.tick("emitDestroyNT", ($2, e) => {
          const o = $2.cast(this.OT, $2.l(e.a));
          $2.if($2.not($2.get(this.OT, O_CLOSED, o)), () => {
            $2.set(this.OT, O_CLOSED, o, $2.i(1));
            this.emit($2, HL.OUT_CLOSE, o);
          });
        }), { a: $.l(O) }),
      );
    });
  },

  /** _send(data, encoding, callback) -> write's boolean. */
  send($: A, o: X, s: X, b: X, enc: X, cb: X): X {
    return $.call(this.outSendFn(), o, s, b, enc, cb);
  },

  outSendFn(): number {
    return this.fn("_send", [this.outRef(), this.strRef, this.bytesRef, I32, this.eclosRef], [I32], (f, $) => {
      const [O, S, B, ENC, CB] = [0, 1, 2, 3, 4];
      const OT = this.OT;
      const H = f.local(this.strRef);
      $.if($.both($.not($.get(OT, O_HEADERSENT, $.l(O))), $.notNull($.get(OT, O_HEADER, $.l(O)))), () => {
        $.put(H, $.get(OT, O_HEADER, $.l(O)));
        $.if(
          $.andThen($.notNull($.l(S)), $.or($.or($.eq($.l(ENC), $.i(ENC_UTF8)), $.eq($.l(ENC), $.i(ENC_LATIN1))), $.eq($.l(ENC), $.i(ENC_NONE)))),
          () => $.put(S, this.cat($, $.l(H), $.l(S))),
          () => {
            $.run(this.odUnshiftFn(), $.l(O), $.new_(this.odT, $.l(H), $.nul(this.deps.bytesType()), $.i(ENC_LATIN1), $.nul(this.deps.errClos().clos)));
            $.set(OT, O_OUTSIZE, $.l(O), $.add($.get(OT, O_OUTSIZE, $.l(O)), $.alen($.l(H))));
            $.run(this.onPendingDataFn(), $.l(O), $.alen($.l(H)));
            this.excReturn($, $.i(0));
          },
        );
        $.set(OT, O_HEADERSENT, $.l(O), $.i(1));
      });
      $.do($.call(this.outWriteRawFn(), $.l(O), $.l(S), $.l(B), $.l(ENC), $.l(CB)));
    });
  },

  /** this._onPendingData(delta): the server's updateOutgoingData; a nop on
   * a ClientRequest. */
  onPendingDataFn(): number {
    return this.fn("onPendingData", [this.outRef(), I32], [], (f, $) => {
      const [O, DELTA] = [0, 1];
      const K = f.local(this.ref(this.connT()));
      $.if($.not($.test(this.resT(), $.l(O))), () => $.ret());
      $.put(K, $.get(this.resT(), R_CONN, $.cast(this.resT(), $.l(O))));
      $.if($.isNull($.l(K)), () => $.ret());
      $.run(this.updateOutgoingDataFn(), $.l(K), $.l(DELTA));
    });
  },

  odPushFn(field: number, nfield: number, name: string): number {
    return this.fn(name, [this.outRef(), this.ref(this.odT)], [], (f, $) => {
      const [O, E] = [0, 1];
      const OT = this.OT;
      const NA = f.local(this.ref(this.odArrT));
      $.if($.isNull($.get(OT, field, $.l(O))), () => $.set(OT, field, $.l(O), $.anew(this.odArrT, $.i(4))));
      const arr = $.get(OT, field, $.l(O));
      const n = $.get(OT, nfield, $.l(O));
      $.if($.geU(n, $.alen(arr)), () => {
        $.put(NA, $.anew(this.odArrT, $.shl($.alen(arr), $.i(1))));
        $.do($.l(NA), $.i(0), arr, $.i(0), n);
        f.c.arrayCopy(this.odArrT, this.odArrT);
        $.set(OT, field, $.l(O), $.l(NA));
      });
      $.aset(this.odArrT, arr, n, $.l(E));
      $.set(OT, nfield, $.l(O), $.add(n, $.i(1)));
    });
  },

  odUnshiftFn(): number {
    return this.fn("odUnshift", [this.outRef(), this.ref(this.odT)], [], (f, $) => {
      const [O, E] = [0, 1];
      const OT = this.OT;
      $.run(this.odPushFn(O_OD, O_OD_N, "odPush"), $.l(O), $.l(E));
      const arr = $.get(OT, O_OD, $.l(O));
      $.do(arr, $.i(1), arr, $.i(0), $.sub($.get(OT, O_OD_N, $.l(O)), $.i(1)));
      f.c.arrayCopy(this.odArrT, this.odArrT);
      $.aset(this.odArrT, arr, $.i(0), $.l(E));
    });
  },

  /** conn.write(data, encoding, callback) -> write's boolean. */
  sockWrite($: A, sock: X, s: X, b: X, enc: X, cb: X): X {
    return $.call(this.sockWriteDataFn(), sock, s, b, enc, cb);
  },

  sockWriteDataFn(): number {
    return this.fn("sockWriteData", [this.sockRef, this.strRef, this.bytesRef, I32, this.eclosRef], [I32], (f, $) => {
      const [S, STR, B, ENC, CB] = [0, 1, 2, 3, 4];
      $.if($.notNull($.l(STR)), () =>
        $.ret($.call(this.net.sockWriteHelper(), $.l(S), $.call(this.encodeFn(), $.l(STR), $.l(ENC)), $.alen($.l(STR)), $.l(CB))),
      );
      $.do($.call(this.net.sockWriteHelper(), $.l(S), $.l(B), $.get(this.deps.bytesType(), 2, $.l(B)), $.l(CB)));
    });
  },

  /** _writeRaw(data, encoding, callback) */
  outWriteRawFn(): number {
    return this.fn("_writeRaw", [this.outRef(), this.strRef, this.bytesRef, I32, this.eclosRef], [I32], (f, $) => {
      const [O, S, B, ENC, CB] = [0, 1, 2, 3, 4];
      const OT = this.OT;
      const CONN = f.local(this.sockRef);
      const LEN = f.local(I32);
      $.put(CONN, $.get(OT, O_SOCKET, $.l(O)));
      $.if($.andThen($.notNull($.l(CONN)), $.call(this.net.destroyedHelper(), $.l(CONN))), () => $.ret($.i(0)));
      $.if(
        $.andThen(
          $.notNull($.l(CONN)),
          $.both($.refEq($.get(this.sockT, NET_SOCK_HTTP.S_HTTPMSG, $.l(CONN)), $.l(O)), $.call(this.net.writableGetterHelper(), $.l(CONN))),
        ),
        () => {
          $.if($.gt($.get(OT, O_OD_N, $.l(O)), $.i(0)), () => {
            $.drop($.call(this.outFlushOutputFn(), $.l(O), $.l(CONN)));
            this.excReturn($, $.i(0));
          });
          $.ret(this.sockWrite($, $.l(CONN), $.l(S), $.l(B), $.l(ENC), $.l(CB)));
        },
      );
      $.run(this.odPushFn(O_OD, O_OD_N, "odPush"), $.l(O), $.new_(this.odT, $.l(S), $.l(B), $.l(ENC), $.l(CB)));
      $.put(LEN, $.sel(I32, $.notNull($.l(S)), $.alen($.l(S)), $.get(this.deps.bytesType(), 2, $.l(B))));
      $.set(OT, O_OUTSIZE, $.l(O), $.add($.get(OT, O_OUTSIZE, $.l(O)), $.l(LEN)));
      $.run(this.onPendingDataFn(), $.l(O), $.l(LEN));
      $.do($.lt($.get(OT, O_OUTSIZE, $.l(O)), $.get(OT, O_HWM, $.l(O))));
    });
  },

  /** _flushOutput(socket) */
  outFlushOutputFn(): number {
    return this.fn("_flushOutput", [this.outRef(), this.sockRef], [I32], (f, $) => {
      const [O, S] = [0, 1];
      const OT = this.OT;
      const N = f.local(I32);
      const I = f.local(I32);
      const ARR = f.local(this.ref(this.odArrT));
      const E = f.local(this.ref(this.odT));
      const RET = f.local(I32);
      $.put(N, $.get(OT, O_OD_N, $.l(O)));
      $.if($.le($.l(N), $.i(0)), () => $.ret($.i(0)));
      $.put(ARR, $.get(OT, O_OD, $.l(O)));
      $.run(this.net.corkHelper(), $.l(S));
      $.for(I, $.i(0), $.l(N), () => {
        $.put(E, $.aget(this.odArrT, $.l(ARR), $.l(I)));
        $.put(RET, this.sockWrite($, $.l(S), $.get(this.odT, D_STR, $.l(E)), $.get(this.odT, D_BYTES, $.l(E)), $.get(this.odT, D_ENC, $.l(E)), $.get(this.odT, D_CB, $.l(E))));
        this.excReturn($, $.i(0));
      });
      $.run(this.net.uncorkHelper(), $.l(S));
      $.set(OT, O_OD, $.l(O), $.nul(this.odArrT));
      $.set(OT, O_OD_N, $.l(O), $.i(0));
      $.run(this.onPendingDataFn(), $.l(O), $.sub($.i(0), $.get(OT, O_OUTSIZE, $.l(O))));
      $.set(OT, O_OUTSIZE, $.l(O), $.i(0));
      $.do($.l(RET));
    });
  },

  /** _flush() */
  outFlushFn(): number {
    return this.fn("_flush", [this.outRef()], [], (f, $) => {
      const O = 0;
      const OT = this.OT;
      const S = f.local(this.sockRef);
      $.put(S, $.get(OT, O_SOCKET, $.l(O)));
      $.if($.andThen($.notNull($.l(S)), $.call(this.net.writableGetterHelper(), $.l(S))), () => {
        $.drop($.call(this.outFlushOutputFn(), $.l(O), $.l(S)));
        this.excReturn($);
        $.if($.get(OT, O_FINISHED, $.l(O)), () => $.run(this.outFinishFn(), $.l(O)), () => {
          $.if($.both($.get(OT, O_NEEDDRAIN, $.l(O)), $.eq($.call(this.outWritableLengthFn(), $.l(O)), $.i(0))), () => {
            $.set(OT, O_NEEDDRAIN, $.l(O), $.i(0));
            this.emit($, HL.OUT_DRAIN, $.l(O));
          });
        });
      });
    });
  },

  /** writableLength */
  outWritableLengthFn(): number {
    return this.fn("outWritableLength", [this.outRef()], [I32], (f, $) => {
      const OT = this.OT;
      const S = $.get(OT, O_SOCKET, $.l(0));
      $.do($.add($.add($.get(OT, O_OUTSIZE, $.l(0)), $.get(OT, O_CBLEN, $.l(0))), $.sel(I32, $.notNull(S), $.call(this.net.wlenHelper(), S), $.i(0))));
    });
  },

  /** writableFinished */
  outWritableFinishedFn(): number {
    return this.fn("outWritableFinished", [this.outRef()], [I32], (f, $) => {
      const OT = this.OT;
      const S = $.get(OT, O_SOCKET, $.l(0));
      $.do(
        $.andThen(
          $.both($.get(OT, O_FINISHED, $.l(0)), $.eq($.get(OT, O_OUTSIZE, $.l(0)), $.i(0))),
          $.orElse($.isNull(S), $.eq($.call(this.net.wlenHelper(), S), $.i(0))),
        ),
      );
    });
  },

  /** writableNeedDrain */
  outNeedDrainGetterFn(): number {
    return this.fn("outWritableNeedDrain", [this.outRef()], [I32], (f, $) => {
      const OT = this.OT;
      $.do($.both($.both($.not($.get(OT, O_DESTROYED, $.l(0))), $.not($.get(OT, O_FINISHED, $.l(0)))), $.get(OT, O_NEEDDRAIN, $.l(0))));
    });
  },
} satisfies ThisType<HttpBuilder> & PartMethods;

declare module "../http.js" {
  interface HttpBuilder {
    outCorkFn: (typeof httpbOutgoingWritePart)["outCorkFn"];
    outUncorkFn: (typeof httpbOutgoingWritePart)["outUncorkFn"];
    multiCbFn: (typeof httpbOutgoingWritePart)["multiCbFn"];
    crlf: (typeof httpbOutgoingWritePart)["crlf"];
    outDestroyFn: (typeof httpbOutgoingWritePart)["outDestroyFn"];
    send: (typeof httpbOutgoingWritePart)["send"];
    outSendFn: (typeof httpbOutgoingWritePart)["outSendFn"];
    onPendingDataFn: (typeof httpbOutgoingWritePart)["onPendingDataFn"];
    odPushFn: (typeof httpbOutgoingWritePart)["odPushFn"];
    odUnshiftFn: (typeof httpbOutgoingWritePart)["odUnshiftFn"];
    sockWrite: (typeof httpbOutgoingWritePart)["sockWrite"];
    sockWriteDataFn: (typeof httpbOutgoingWritePart)["sockWriteDataFn"];
    outWriteRawFn: (typeof httpbOutgoingWritePart)["outWriteRawFn"];
    outFlushOutputFn: (typeof httpbOutgoingWritePart)["outFlushOutputFn"];
    outFlushFn: (typeof httpbOutgoingWritePart)["outFlushFn"];
    outWritableLengthFn: (typeof httpbOutgoingWritePart)["outWritableLengthFn"];
    outWritableFinishedFn: (typeof httpbOutgoingWritePart)["outWritableFinishedFn"];
    outNeedDrainGetterFn: (typeof httpbOutgoingWritePart)["outNeedDrainGetterFn"];
  }
}
