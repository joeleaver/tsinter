/* HttpBuilder part: OutgoingMessage's write and end: _implicitHeader,
 * the error path, write_, write, end and its 'finish', and
 * flushHeaders.
 *
 * Installed on HttpBuilder.prototype by installPart (http.ts). */
import { A, type X } from "../asm.js";
import { I32 } from "../module.js";
import { NET_SOCK_HTTP } from "../netb/layout.js";
import {
  O_OD_N,
  O_DESTROYED,
  O_CHUNKED,
  O_CONTLEN,
  O_HASCONTLEN,
  O_HASBODY,
  O_TRAILER,
  O_NEEDDRAIN,
  O_FINISHED,
  O_HEADERSENT,
  O_CORKED,
  O_CB,
  O_CB_N,
  O_CBLEN,
  O_SOCKET,
  O_HEADER,
  O_HDRS,
  O_HDRS_N,
  O_HWM,
  R_STATUS,
  C_METHOD,
  C_PATH,
} from "./layout.js";
import { ENC_NONE, ENC_LATIN1 } from "./encodings.js";
import { HL } from "./lists.js";
import type { HttpBuilder } from "../http.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const httpbOutgoingEndPart = {
  /** _implicitHeader(): ServerResponse's writeHead(this.statusCode), or
   * ClientRequest's _storeHeader(method + ' ' + path + ' HTTP/1.1\r\n',
   * kOutHeaders). */
  outImplicitHeaderFn(): number {
    return this.fn("_implicitHeader", [this.outRef()], [], (f, $) => {
      const O = 0;
      $.if($.test(this.resT(), $.l(O)), () => {
        const r = $.cast(this.resT(), $.l(O));
        $.run(this.writeHeadFn(), r, $.get(this.resT(), R_STATUS, r), $.nul(this.strT), $.i(0), $.nul(this.hentArrT), $.i(0));
        $.ret();
      });
      const q = $.cast(this.creqT(), $.l(O));
      $.if($.notNull($.get(this.OT, O_HEADER, $.l(O))), () => {
        this.throwHeadersSent($, "render");
        $.ret();
      });
      $.run(
        this.storeHeaderFn(),
        $.l(O),
        this.cat($, $.get(this.creqT(), C_METHOD, q), this.lit($, " "), $.get(this.creqT(), C_PATH, q), this.lit($, " HTTP/1.1\r\n")),
        $.get(this.OT, O_HDRS, $.l(O)),
        $.get(this.OT, O_HDRS_N, $.l(O)),
        $.i(0),
      );
    });
  },

  /** onError(msg, err, callback): nextTick(emitErrorNt). */
  outOnError($: A, o: X, err: X, cb: X): void {
    $.run(this.outOnErrorFn(), o, err, cb);
  },

  outOnErrorFn(): number {
    return this.fn("onError", [this.outRef(), this.errRef, this.eclosRef], [], (f, $) => {
      $.if($.get(this.OT, O_DESTROYED, $.l(0)), () => $.ret());
      this.nextTick($, this.tick("emitErrorNt", ($2, e) => {
        const m = $2.cast(this.OT, $2.l(e.a));
        this.callEcb($2, $2.cast(this.deps.errClos().clos, $2.l(e.c)), $2.cast(this.deps.errType(), $2.l(e.b)));
        this.excReturn($2);
        $2.if($2.not($2.get(this.OT, O_DESTROYED, m)), () => this.emit($2, HL.OUT_ERROR, m, $2.cast(this.deps.errType(), $2.l(e.b))));
      }), { a: $.l(0), b: $.l(1), c: $.l(2) });
    });
  },

  /** write_(msg, chunk, encoding, callback, fromEnd) -> boolean. The
   * chunk is a string or bytes (both null = `null`, the TypeError). */
  writeImplFn(): number {
    return this.fn("write_", [this.outRef(), this.strRef, this.bytesRef, I32, this.eclosRef, I32], [I32], (f, $) => {
      const [O, S, B, ENC, CB0, FROMEND] = [0, 1, 2, 3, 4, 5];
      const OT = this.OT;
      const CB = f.local(this.eclosRef);
      const LEN = f.local(I32);
      const ERR = f.local(this.errRef);
      const RET = f.local(I32);
      const SOCK = f.local(this.sockRef);
      const o = $.l(O);
      $.put(CB, $.sel(this.eclosRef, $.isNull($.l(CB0)), this.nopClos($), $.l(CB0)));
      $.if($.both($.isNull($.l(S)), $.isNull($.l(B))), () => {
        this.throwErr($, "%TypeError", this.lit($, "May not write null values to stream"), "ERR_STREAM_NULL_VALUES");
        $.ret($.i(0));
      });
      $.if($.get(OT, O_FINISHED, o), () => $.put(ERR, this.err($, "%Error", this.lit($, "write after end"), "ERR_STREAM_WRITE_AFTER_END")), () => {
        $.if($.get(OT, O_DESTROYED, o), () => $.put(ERR, this.err($, "%Error", this.lit($, "Cannot call write after a stream was destroyed"), "ERR_STREAM_DESTROYED")));
      });
      $.if($.notNull($.l(ERR)), () => {
        $.if($.not($.get(OT, O_DESTROYED, o)), () => this.outOnError($, o, $.l(ERR), $.l(CB)), () => {
          this.nextTick($, this.tick("cbErr", ($2, e) => this.callEcb($2, $2.cast(this.deps.errClos().clos, $2.l(e.a)), $2.cast(this.deps.errType(), $2.l(e.b)))), { a: $.l(CB), b: $.l(ERR) });
        });
        $.ret($.i(0));
      });
      $.put(LEN, $.i(-1));
      const len = (): X => $.sel(I32, $.notNull($.l(S)), $.call(this.byteLengthFn(), $.l(S), $.l(ENC)), $.get(this.deps.bytesType(), 2, $.l(B)));
      $.if($.isNull($.get(OT, O_HEADER, o)), () => {
        $.if($.l(FROMEND), () => {
          $.put(LEN, len());
          $.set(OT, O_CONTLEN, o, $.i2d($.l(LEN)));
          $.set(OT, O_HASCONTLEN, o, $.i(1));
        });
        $.run(this.outImplicitHeaderFn(), o);
        this.excReturn($, $.i(0));
      });
      $.if($.not($.get(OT, O_HASBODY, o)), () => {
        // rejectNonStandardBodyWrites is false here: the callback on a tick.
        this.nextTick($, this.tick("cbNoBody", ($2, e) => this.callEcb($2, $2.cast(this.deps.errClos().clos, $2.l(e.a)), $2.nul(this.deps.errType()))), { a: $.l(CB) });
        $.ret($.i(1));
      });
      $.put(SOCK, $.get(OT, O_SOCKET, o));
      $.if($.both($.not($.l(FROMEND)), $.andThen($.notNull($.l(SOCK)), $.eq($.call(this.net.writableCorkedHelper(), $.l(SOCK)), $.i(0)))), () => {
        $.run(this.net.corkHelper(), $.l(SOCK));
        this.nextTick($, this.tick("connectionCorkNT", ($2, e) => $2.run(this.net.uncorkHelper(), $2.cast(this.sockT, $2.l(e.a)))), { a: $.l(SOCK) });
      });
      const chunkLen = $.sel(I32, $.notNull($.l(S)), $.alen($.l(S)), $.get(this.deps.bytesType(), 2, $.l(B)));
      $.if($.both($.get(OT, O_CHUNKED, o), $.ne(chunkLen, $.i(0))), () => {
        $.if($.lt($.l(LEN), $.i(0)), () => $.put(LEN, len()));
        $.if($.both($.ne($.get(OT, O_CORKED, o), $.i(0)), $.get(OT, O_HEADERSENT, o)), () => {
          $.run(this.odPushFn(O_CB, O_CB_N, "cbPush"), o, $.new_(this.odT, $.l(S), $.l(B), $.l(ENC), $.l(CB)));
          $.set(OT, O_CBLEN, o, $.add($.get(OT, O_CBLEN, o), $.l(LEN)));
          $.put(RET, $.lt($.get(OT, O_CBLEN, o), $.get(OT, O_HWM, o)));
        }, () => {
          $.drop(this.send($, o, $.call(this.hexFn(), $.l(LEN)), $.nul(this.deps.bytesType()), $.i(ENC_LATIN1), $.nul(this.deps.errClos().clos)));
          this.excReturn($, $.i(0));
          $.drop(this.send($, o, $.nul(this.strT), this.crlf($), $.i(ENC_NONE), $.nul(this.deps.errClos().clos)));
          this.excReturn($, $.i(0));
          $.drop(this.send($, o, $.l(S), $.l(B), $.l(ENC), $.nul(this.deps.errClos().clos)));
          this.excReturn($, $.i(0));
          $.put(RET, this.send($, o, $.nul(this.strT), this.crlf($), $.i(ENC_NONE), $.l(CB)));
        });
      }, () => $.put(RET, this.send($, o, $.l(S), $.l(B), $.l(ENC), $.l(CB))));
      $.do($.l(RET));
    });
  },

  /** OutgoingMessage.prototype.write(chunk, encoding, callback) */
  outWriteFn(): number {
    return this.fn("outWrite", [this.outRef(), this.strRef, this.bytesRef, I32, this.eclosRef], [I32], (f, $) => {
      const R = f.local(I32);
      $.put(R, $.call(this.writeImplFn(), $.l(0), $.l(1), $.l(2), $.l(3), $.l(4), $.i(0)));
      this.excReturn($, $.i(0));
      $.if($.not($.l(R)), () => $.set(this.OT, O_NEEDDRAIN, $.l(0), $.i(1)));
      $.do($.l(R));
    });
  },

  /** onFinish(outmsg): unless the socket had an error, emit 'finish'. */
  onFinishClosFn(): number {
    return this.closFn("onFinish", "err", ($, e) => {
      const m = $.cast(this.OT, $.l(e.a));
      const s = $.get(this.OT, O_SOCKET, m);
      $.if($.andThen($.notNull(s), $.get(this.sockT, NET_SOCK_HTTP.S_HADERR, s)), () => $.ret());
      this.emit($, HL.OUT_FINISH, m);
    });
  },

  /** OutgoingMessage.prototype.end(chunk, encoding, callback): a chunk is
   * a string or bytes (both null = none); `cb` null = none. */
  outEndFn(): number {
    return this.fn("outEnd", [this.outRef(), this.strRef, this.bytesRef, I32, this.vclosRef], [], (f, $) => {
      $.run(this.outEndXFn(), $.l(0), $.l(1), $.l(2), $.l(3), $.l(4), $.nul(this.deps.errClos().clos));
    });
  },

  /** end(chunk, encoding, callback) with the callback twice: `CB` as the
   * 'finish' listener (called with no argument), `ECB` (null = derived
   * from CB, its argument dropped: a typed callback takes none) for the
   * two calls that hand it an error. */
  outEndXFn(): number {
    return this.fn("outEndX", [this.outRef(), this.strRef, this.bytesRef, I32, this.vclosRef, this.eclosRef], [], (f, $) => {
      const [O, S, B, ENC, CB, ECB] = [0, 1, 2, 3, 4, 5];
      const OT = this.OT;
      const o = $.l(O);
      const SOCK = f.local(this.sockRef);
      const FIN = f.local(this.eclosRef);
      const hasChunk = $.or($.andThen($.notNull($.l(S)), $.ne($.alen($.l(S)), $.i(0))), $.notNull($.l(B)));
      $.put(SOCK, $.get(OT, O_SOCKET, o));
      $.if(hasChunk, () => {
        $.if($.get(OT, O_FINISHED, o), () => {
          this.outOnError($, o, this.err($, "%Error", this.lit($, "write after end"), "ERR_STREAM_WRITE_AFTER_END"), $.sel(this.eclosRef, $.notNull($.l(ECB)), $.l(ECB), $.sel(this.eclosRef, $.isNull($.l(CB)), this.nopClos($), $.cast(this.deps.errClos().clos, this.clos($, this.vcbAsEcbFn(), "err", { a: $.l(CB) })))));
          $.ret();
        });
        $.if($.notNull($.l(SOCK)), () => $.run(this.net.corkHelper(), $.l(SOCK)));
        $.drop($.call(this.writeImplFn(), o, $.l(S), $.l(B), $.l(ENC), $.nul(this.deps.errClos().clos), $.i(1)));
        this.excReturn($);
      }, () => {
        $.if($.get(OT, O_FINISHED, o), () => {
          $.if($.notNull($.l(CB)), () => {
            $.if($.not($.call(this.outWritableFinishedFn(), o)), () => this.on($, HL.OUT_FINISH, o, $.l(CB)), () => {
              // callback(new ERR_STREAM_ALREADY_FINISHED('end'))
              $.if($.notNull($.l(ECB)), () => {
                this.callEcb($, $.l(ECB), this.err($, "%Error", this.lit($, "Cannot call end after a stream was finished"), "ERR_STREAM_ALREADY_FINISHED"));
              }, () => this.callVcb($, $.l(CB)));
            });
          });
          $.ret();
        });
        $.if($.isNull($.get(OT, O_HEADER, o)), () => {
          $.if($.notNull($.l(SOCK)), () => $.run(this.net.corkHelper(), $.l(SOCK)));
          $.set(OT, O_CONTLEN, o, $.d(0));
          $.set(OT, O_HASCONTLEN, o, $.i(1));
          $.run(this.outImplicitHeaderFn(), o);
          this.excReturn($);
        });
      });
      $.if($.notNull($.l(CB)), () => this.on($, HL.OUT_FINISH, o, $.l(CB), true));
      $.put(FIN, $.cast(this.deps.errClos().clos, this.clos($, this.onFinishClosFn(), "err", { a: o })));
      $.if($.both($.get(OT, O_HASBODY, o), $.get(OT, O_CHUNKED, o)), () => {
        $.drop(this.send($, o, this.cat($, this.lit($, "0\r\n"), $.get(OT, O_TRAILER, o), this.lit($, "\r\n")), $.nul(this.deps.bytesType()), $.i(ENC_LATIN1), $.l(FIN)));
      }, () => {
        $.if($.or($.or($.not($.get(OT, O_HEADERSENT, o)), $.ne($.call(this.outWritableLengthFn(), o), $.i(0))), hasChunk), () => {
          $.drop(this.send($, o, this.lit($, ""), $.nul(this.deps.bytesType()), $.i(ENC_LATIN1), $.l(FIN)));
        }, () => {
          this.nextTick($, this.tick("finishNT", ($2, e) => {
            const m = $2.cast(this.OT, $2.l(e.a));
            const s = $2.get(this.OT, O_SOCKET, m);
            $2.if($2.andThen($2.notNull(s), $2.get(this.sockT, NET_SOCK_HTTP.S_HADERR, s)), () => $2.ret());
            this.emit($2, HL.OUT_FINISH, m);
          }), { a: o });
        });
      });
      this.excReturn($);
      $.if($.notNull($.l(SOCK)), () => {
        $.run(this.net.corkedOneHelper(), $.l(SOCK));
        $.run(this.net.uncorkHelper(), $.l(SOCK));
      });
      $.set(OT, O_CORKED, o, $.i(1));
      $.run(this.outUncorkFn(), o);
      this.excReturn($);
      $.set(OT, O_FINISHED, o, $.i(1));
      $.if(
        $.both($.eq($.get(OT, O_OD_N, o), $.i(0)), $.andThen($.notNull($.get(OT, O_SOCKET, o)), $.refEq($.get(this.sockT, NET_SOCK_HTTP.S_HTTPMSG, $.get(OT, O_SOCKET, o)), o))),
        () => $.run(this.outFinishFn(), o),
      );
    });
  },

  /** A void callback where an error callback is wanted (it ignores the
   * argument, as a zero-parameter JS function does). */
  vcbAsEcbFn(): number {
    return this.closFn("vcbAsEcb", "err", ($, e) => this.callVcb($, $.cast(this.deps.voidClos().clos, $.l(e.a))));
  },

  /** _finish(): emit('prefinish'). */
  outFinishFn(): number {
    return this.fn("_finish", [this.outRef()], [], (f, $) => this.emit($, HL.OUT_PREFINISH, $.l(0)));
  },

  /** flushHeaders() */
  outFlushHeadersFn(): number {
    return this.fn("flushHeaders", [this.outRef()], [], (f, $) => {
      $.if($.isNull($.get(this.OT, O_HEADER, $.l(0))), () => {
        $.run(this.outImplicitHeaderFn(), $.l(0));
        this.excReturn($);
      });
      $.drop(this.send($, $.l(0), this.lit($, ""), $.nul(this.deps.bytesType()), $.i(ENC_NONE), $.nul(this.deps.errClos().clos)));
    });
  },
} satisfies ThisType<HttpBuilder> & PartMethods;

declare module "../http.js" {
  interface HttpBuilder {
    outImplicitHeaderFn: (typeof httpbOutgoingEndPart)["outImplicitHeaderFn"];
    outOnError: (typeof httpbOutgoingEndPart)["outOnError"];
    outOnErrorFn: (typeof httpbOutgoingEndPart)["outOnErrorFn"];
    writeImplFn: (typeof httpbOutgoingEndPart)["writeImplFn"];
    outWriteFn: (typeof httpbOutgoingEndPart)["outWriteFn"];
    onFinishClosFn: (typeof httpbOutgoingEndPart)["onFinishClosFn"];
    outEndFn: (typeof httpbOutgoingEndPart)["outEndFn"];
    outEndXFn: (typeof httpbOutgoingEndPart)["outEndXFn"];
    vcbAsEcbFn: (typeof httpbOutgoingEndPart)["vcbAsEcbFn"];
    outFinishFn: (typeof httpbOutgoingEndPart)["outFinishFn"];
    outFlushHeadersFn: (typeof httpbOutgoingEndPart)["outFlushHeadersFn"];
  }
}
