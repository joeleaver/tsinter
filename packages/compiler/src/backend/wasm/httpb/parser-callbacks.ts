/* HttpBuilder part: the HTTP parser's llhttp callbacks
 * (src/node_http_parser.cc): the url / header spans, the header
 * accumulation and its 32-field flush, the connections list, and
 * on_message_begin / on_headers_complete / on_body /
 * on_message_complete.
 *
 * Installed on HttpBuilder.prototype by installPart (http.ts). */
import { A, type X } from "../asm.js";
import { F64, I32 } from "../module.js";
import { HPE_USER, HTTP_REQUEST } from "../llhttpb/constants.js";
import {
  H_CONNS,
  H_CONNS_N,
  LL,
  P_URL,
  P_STATUSMSG,
  P_FIELDS,
  P_VALUES,
  P_NFIELDS,
  P_NVALUES,
  P_HNREAD,
  P_HPAIRS,
  P_MAXHDR,
  P_HDRSDONE,
  P_FLUSHED,
  P_LASTSTART,
  P_GOTEXC,
  P_CHUNKEXT,
  P_CONNS,
  P_INALL,
  P_INACTIVE,
  P_JSHDRS,
  P_JSHDRS_N,
  P_JSURL,
  P_MAXPAIRS,
  P_FREED,
  P_DRAINS,
} from "./layout.js";
import type { HttpBuilder } from "../http.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const httpbParserCallbacksPart = {
  /* ── the HTTP parser: src/node_http_parser.cc's Parser over llhttp ─── */
  /** Node's settings: the span callbacks it sets (on_protocol, on_method
   * and on_version are NULL). */
  spanCb(name: string): number | null {
    switch (name) {
      case "llhttp__on_url":
        return this.onUrlFn("url", P_URL);
      case "llhttp__on_status":
        return this.onUrlFn("status", P_STATUSMSG);
      case "llhttp__on_header_field":
        return this.onHeaderFieldFn();
      case "llhttp__on_header_value":
        return this.onHeaderValueFn();
      case "llhttp__on_body":
        return this.onBodyFn();
      case "llhttp__on_chunk_extension_name":
      case "llhttp__on_chunk_extension_value":
        return this.onChunkExtensionFn();
      default:
        return null;
    }
  },

  plainCb(name: string): number | null {
    switch (name) {
      case "llhttp__on_message_begin":
        return this.onMessageBeginFn();
      case "llhttp__on_headers_complete":
        return this.onHeadersCompleteFn();
      case "llhttp__on_message_complete":
        return this.onMessageCompleteFn();
      case "llhttp__on_chunk_header":
        return this.fn("on_chunk_header", [this.parserRef()], [I32], (f, $) => {
          $.if($.get(this.PT, P_FREED, $.l(0)), () => $.ret($.i(0)));
          $.set(this.PT, P_HNREAD, $.l(0), $.i(0));
          $.set(this.PT, P_CHUNKEXT, $.l(0), $.i(0));
          $.do($.i(0));
        });
      case "llhttp__on_chunk_complete":
        return this.fn("on_chunk_complete", [this.parserRef()], [I32], (f, $) => {
          $.if($.get(this.PT, P_FREED, $.l(0)), () => $.ret($.i(0)));
          $.set(this.PT, P_HNREAD, $.l(0), $.i(0));
          $.do($.i(0));
        });
      default:
        return null;
    }
  },

  /** llhttp_set_error_reason */
  setReason($: A, P: X, reason: string): void {
    P();
    this.deps.pushStrLit($.c, reason);
    $.c.structSet(this.PT, LL.reason);
  },

  /** TrackHeader(len) -> 0 or HPE_USER, inlined at the top of a span
   * callback: returns from it on overflow. */
  trackHeader($: A, P: number, len: X): void {
    $.set(this.PT, P_HNREAD, $.l(P), $.add($.get(this.PT, P_HNREAD, $.l(P)), len));
    $.if($.geU($.get(this.PT, P_HNREAD, $.l(P)), $.get(this.PT, P_MAXHDR, $.l(P))), () => {
      this.setReason($, $.l(P), "HPE_HEADER_OVERFLOW:Header overflow");
      $.ret($.i(HPE_USER));
    });
  },

  /** on_url / on_status: TrackHeader, then StringPtr::Update. */
  onUrlFn(name: string, field: number): number {
    return this.fn(`on_${name}`, [this.parserRef(), this.ref(this.deps.bufType()), I32, I32], [I32], (f, $) => {
      const [P, B, S, E] = [0, 1, 2, 3];
      $.if($.get(this.PT, P_FREED, $.l(P)), () => $.ret($.i(0)));
      this.trackHeader($, P, $.sub($.l(E), $.l(S)));
      $.set(this.PT, field, $.l(P), this.cat($, $.get(this.PT, field, $.l(P)), $.call(this.latin1Fn(), $.l(B), $.l(S), $.l(E))));
      $.do($.i(0));
    });
  },

  onHeaderFieldFn(): number {
    return this.fn("on_header_field", [this.parserRef(), this.ref(this.deps.bufType()), I32, I32], [I32], (f, $) => {
      const [P, B, S, E] = [0, 1, 2, 3];
      const PT = this.PT;
      const MAXP = f.local(F64);
      $.if($.get(PT, P_FREED, $.l(P)), () => $.ret($.i(0)));
      this.trackHeader($, P, $.sub($.l(E), $.l(S)));
      $.if($.eq($.get(PT, P_NFIELDS, $.l(P)), $.get(PT, P_NVALUES, $.l(P))), () => {
        // TrackHeaderPair (requests only).
        $.if($.eq($.get(PT, LL.type, $.l(P)), $.i(HTTP_REQUEST)), () => {
          $.set(PT, P_HPAIRS, $.l(P), $.add($.get(PT, P_HPAIRS, $.l(P)), $.i(2)));
          $.put(MAXP, $.i2d($.get(PT, P_MAXPAIRS, $.l(P))));
          $.if($.both($.dgt($.l(MAXP), $.d(0)), $.dgt($.i2d($.get(PT, P_HPAIRS, $.l(P))), $.l(MAXP))), () => {
            this.setReason($, $.l(P), "HPE_HEADER_OVERFLOW:Header overflow");
            $.ret($.i(HPE_USER));
          });
        });
        $.set(PT, P_NFIELDS, $.l(P), $.add($.get(PT, P_NFIELDS, $.l(P)), $.i(1)));
        $.if($.eq($.get(PT, P_NFIELDS, $.l(P)), $.i(32)), () => {
          $.run(this.flushFn(), $.l(P));
          $.set(PT, P_NFIELDS, $.l(P), $.i(1));
          $.set(PT, P_NVALUES, $.l(P), $.i(0));
        });
        $.aset(this.strArrT, $.get(PT, P_FIELDS, $.l(P)), $.sub($.get(PT, P_NFIELDS, $.l(P)), $.i(1)), this.lit($, ""));
      });
      const slot = $.sub($.get(PT, P_NFIELDS, $.l(P)), $.i(1));
      $.aset(
        this.strArrT,
        $.get(PT, P_FIELDS, $.l(P)),
        slot,
        this.cat($, $.aget(this.strArrT, $.get(PT, P_FIELDS, $.l(P)), slot), $.call(this.latin1Fn(), $.l(B), $.l(S), $.l(E))),
      );
      $.do($.i(0));
    });
  },

  onHeaderValueFn(): number {
    return this.fn("on_header_value", [this.parserRef(), this.ref(this.deps.bufType()), I32, I32], [I32], (f, $) => {
      const [P, B, S, E] = [0, 1, 2, 3];
      const PT = this.PT;
      $.if($.get(PT, P_FREED, $.l(P)), () => $.ret($.i(0)));
      this.trackHeader($, P, $.sub($.l(E), $.l(S)));
      $.if($.ne($.get(PT, P_NVALUES, $.l(P)), $.get(PT, P_NFIELDS, $.l(P))), () => {
        $.set(PT, P_NVALUES, $.l(P), $.add($.get(PT, P_NVALUES, $.l(P)), $.i(1)));
        $.aset(this.strArrT, $.get(PT, P_VALUES, $.l(P)), $.sub($.get(PT, P_NVALUES, $.l(P)), $.i(1)), this.lit($, ""));
      });
      const slot = $.sub($.get(PT, P_NVALUES, $.l(P)), $.i(1));
      $.aset(
        this.strArrT,
        $.get(PT, P_VALUES, $.l(P)),
        slot,
        this.cat($, $.aget(this.strArrT, $.get(PT, P_VALUES, $.l(P)), slot), $.call(this.latin1Fn(), $.l(B), $.l(S), $.l(E))),
      );
      $.do($.i(0));
    });
  },

  onChunkExtensionFn(): number {
    return this.fn("on_chunk_extension", [this.parserRef(), this.ref(this.deps.bufType()), I32, I32], [I32], (f, $) => {
      const [P, , S, E] = [0, 1, 2, 3];
      $.if($.get(this.PT, P_FREED, $.l(P)), () => $.ret($.i(0)));
      $.set(this.PT, P_CHUNKEXT, $.l(P), $.add($.get(this.PT, P_CHUNKEXT, $.l(P)), $.sub($.l(E), $.l(S))));
      $.if($.gt($.get(this.PT, P_CHUNKEXT, $.l(P)), $.i(16384)), () => {
        this.setReason($, $.l(P), "HPE_CHUNK_EXTENSIONS_OVERFLOW:Chunk extensions overflow");
        $.ret($.i(HPE_USER));
      });
      $.do($.i(0));
    });
  },

  /** `(parser) -> string array of 2 * num_values_` — CreateHeaders (the
   * values trimmed of trailing OWS). */
  createHeadersFn(): number {
    return this.fn("createHeaders", [this.parserRef()], [this.ref(this.strArrT)], (f, $) => {
      const P = 0;
      const PT = this.PT;
      const OUT = f.local(this.ref(this.strArrT));
      const I = f.local(I32);
      const V = f.local(this.strRef);
      const L = f.local(I32);
      $.put(OUT, $.anew(this.strArrT, $.mul($.get(PT, P_NVALUES, $.l(P)), $.i(2))));
      $.for(I, $.i(0), $.get(PT, P_NVALUES, $.l(P)), () => {
        $.aset(this.strArrT, $.l(OUT), $.mul($.l(I), $.i(2)), $.aget(this.strArrT, $.get(PT, P_FIELDS, $.l(P)), $.l(I)));
        $.put(V, $.aget(this.strArrT, $.get(PT, P_VALUES, $.l(P)), $.l(I)));
        $.put(L, $.alen($.l(V)));
        $.while(
          $.andThen($.gt($.l(L), $.i(0)), $.or($.eq($.agetU(this.strT, $.l(V), $.sub($.l(L), $.i(1))), $.i(32)), $.eq($.agetU(this.strT, $.l(V), $.sub($.l(L), $.i(1))), $.i(9)))),
          () => $.put(L, $.sub($.l(L), $.i(1))),
        );
        $.aset(this.strArrT, $.l(OUT), $.add($.mul($.l(I), $.i(2)), $.i(1)), $.call(this.substrFn(), $.l(V), $.i(0), $.l(L)));
      });
      $.do($.l(OUT));
    });
  },

  /** Flush(): parserOnHeaders(CreateHeaders(), url_) through MakeCallback
   * (a drain point on the consumed reader); url_ resets, have_flushed_. */
  flushFn(): number {
    return this.fn("flush", [this.parserRef()], [], (f, $) => {
      const P = 0;
      const PT = this.PT;
      const H = f.local(this.ref(this.strArrT));
      const CAP = f.local(I32);
      const I = f.local(I32);
      const N = f.local(I32);
      $.put(H, $.call(this.createHeadersFn(), $.l(P)));
      // parserOnHeaders(headers, url)
      $.put(N, $.alen($.l(H)));
      $.put(CAP, $.sub($.get(PT, P_MAXPAIRS, $.l(P)), $.get(PT, P_JSHDRS_N, $.l(P))));
      $.if($.or($.le($.get(PT, P_MAXPAIRS, $.l(P)), $.i(0)), $.ge($.l(CAP), $.l(N))), () => {}, () => {
        $.if($.gt($.l(CAP), $.i(0)), () => $.put(N, $.l(CAP)), () => $.put(N, $.i(0)));
      });
      $.for(I, $.i(0), $.l(N), () => $.run(this.jsHeadersPushFn(), $.l(P), $.aget(this.strArrT, $.l(H), $.l(I))));
      $.set(PT, P_JSURL, $.l(P), this.cat($, $.get(PT, P_JSURL, $.l(P)), $.get(PT, P_URL, $.l(P))));
      this.makeCallbackDrain($, P);
      $.set(PT, P_URL, $.l(P), this.lit($, ""));
      $.set(PT, P_FLUSHED, $.l(P), $.i(1));
    });
  },

  /** The close of a MakeCallback's scope: on the consumed reader (depth 1)
   * the task queues drain. */
  makeCallbackDrain($: A, P: number): void {
    $.if($.both($.get(this.PT, P_DRAINS, $.l(P)), $.not($.g(this.deps.excKind()))), () => $.run(this.drainFn()));
  },

  /** parser._headers.push(s) */
  jsHeadersPushFn(): number {
    return this.fn("jsHeadersPush", [this.parserRef(), this.strRef], [], (f, $) => {
      const [P, S] = [0, 1];
      const PT = this.PT;
      const NA = f.local(this.ref(this.strArrT));
      const arr = $.get(PT, P_JSHDRS, $.l(P));
      const n = $.get(PT, P_JSHDRS_N, $.l(P));
      $.if($.geU(n, $.alen(arr)), () => {
        $.put(NA, $.anew(this.strArrT, $.add($.shl($.alen(arr), $.i(1)), $.i(8))));
        $.do($.l(NA), $.i(0), arr, $.i(0), n);
        f.c.arrayCopy(this.strArrT, this.strArrT);
        $.set(PT, P_JSHDRS, $.l(P), $.l(NA));
      });
      $.aset(this.strArrT, arr, n, $.l(S));
      $.set(PT, P_JSHDRS_N, $.l(P), $.add(n, $.i(1)));
    });
  },

  /** ConnectionsList Pop / PopActive / Push / PushActive: membership flags
   * on the parser and the server's list. */
  connsPushFn(): number {
    return this.fn("connsPush", [this.parserRef(), I32], [], (f, $) => {
      const [P, ACTIVE] = [0, 1];
      $.set(this.PT, P_INALL, $.l(P), $.i(1));
      $.if($.l(ACTIVE), () => $.set(this.PT, P_INACTIVE, $.l(P), $.i(1)));
    });
  },

  /** The parser joins its server's array (for as long as it lives: Pop
   * and Push only move its flags). */
  connsAddFn(): number {
    return this.fn("connsAdd", [this.parserRef()], [], (f, $) => {
      const P = 0;
      const HT = this.hsrvT();
      const HS = f.local(this.hsrvRef());
      const NA = f.local(this.ref(this.eqArrT));
      $.put(HS, $.cast(HT, $.get(this.PT, P_CONNS, $.l(P))));
      $.if($.isNull($.get(HT, H_CONNS, $.l(HS))), () => $.set(HT, H_CONNS, $.l(HS), $.anew(this.eqArrT, $.i(4))));
      const arr = $.get(HT, H_CONNS, $.l(HS));
      const n = $.get(HT, H_CONNS_N, $.l(HS));
      $.if($.geU(n, $.alen(arr)), () => {
        $.put(NA, $.anew(this.eqArrT, $.shl($.alen(arr), $.i(1))));
        $.do($.l(NA), $.i(0), arr, $.i(0), n);
        f.c.arrayCopy(this.eqArrT, this.eqArrT);
        $.set(HT, H_CONNS, $.l(HS), $.l(NA));
      });
      $.aset(this.eqArrT, arr, n, $.l(P));
      $.set(HT, H_CONNS_N, $.l(HS), $.add(n, $.i(1)));
    });
  },

  /** Pop + PopActive (the parser stays in the array; its flags say it is
   * out of both sets). */
  connsPop($: A, P: number): void {
    $.set(this.PT, P_INALL, $.l(P), $.i(0));
    $.set(this.PT, P_INACTIVE, $.l(P), $.i(0));
  },

  /** Remove a parser from its server's array for good (Parser::Remove). */
  connsRemoveFn(): number {
    return this.fn("connsRemove", [this.parserRef()], [], (f, $) => {
      const P = 0;
      const HS = f.local(this.hsrvRef());
      const I = f.local(I32);
      const HT = this.hsrvT();
      $.if($.isNull($.get(this.PT, P_CONNS, $.l(P))), () => $.ret());
      $.put(HS, $.cast(HT, $.get(this.PT, P_CONNS, $.l(P))));
      this.connsPop($, P);
      $.for(I, $.i(0), $.get(HT, H_CONNS_N, $.l(HS)), () => {
        $.if($.refEq($.aget(this.eqArrT, $.get(HT, H_CONNS, $.l(HS)), $.l(I)), $.l(P)), () => {
          const arr = $.get(HT, H_CONNS, $.l(HS));
          $.do(arr, $.l(I), arr, $.add($.l(I), $.i(1)), $.sub($.sub($.get(HT, H_CONNS_N, $.l(HS)), $.l(I)), $.i(1)));
          f.c.arrayCopy(this.eqArrT, this.eqArrT);
          $.set(HT, H_CONNS_N, $.l(HS), $.sub($.get(HT, H_CONNS_N, $.l(HS)), $.i(1)));
          $.ret();
        });
      });
    });
  },

  onMessageBeginFn(): number {
    return this.fn("on_message_begin", [this.parserRef()], [I32], (f, $) => {
      const P = 0;
      const PT = this.PT;
      $.if($.get(PT, P_FREED, $.l(P)), () => $.ret($.i(0)));
      const hasConns = $.notNull($.get(PT, P_CONNS, $.l(P)));
      $.if(hasConns, () => this.connsPop($, P));
      $.set(PT, P_NFIELDS, $.l(P), $.i(0));
      $.set(PT, P_NVALUES, $.l(P), $.i(0));
      $.set(PT, P_HDRSDONE, $.l(P), $.i(0));
      $.set(PT, P_CHUNKEXT, $.l(P), $.i(0));
      $.set(PT, P_LASTSTART, $.l(P), $.call(this.deps.now()));
      $.set(PT, P_URL, $.l(P), this.lit($, ""));
      $.set(PT, P_STATUSMSG, $.l(P), this.lit($, ""));
      $.if(hasConns, () => $.run(this.connsPushFn(), $.l(P), $.i(1)));
      // kOnMessageBegin is null in lib/_http_common.js's parsers.
      $.do($.i(0));
    });
  },

  /** on_headers_complete -> parserOnHeadersComplete's answer (-1 when it
   * threw). */
  onHeadersCompleteFn(): number {
    return this.fn("on_headers_complete", [this.parserRef()], [I32], (f, $) => {
      const P = 0;
      const PT = this.PT;
      const H = f.local(this.ref(this.strArrT));
      const URL = f.local(this.strRef);
      const R = f.local(I32);
      $.if($.get(PT, P_FREED, $.l(P)), () => $.ret($.i(0)));
      $.set(PT, P_HDRSDONE, $.l(P), $.i(1));
      $.set(PT, P_HNREAD, $.l(P), $.i(0));
      $.if($.get(PT, P_FLUSHED, $.l(P)), () => {
        // Slow case: flush the rest; JS reads parser._headers / _url.
        $.run(this.flushFn(), $.l(P));
        $.if($.g(this.deps.excKind()), () => {
          $.set(PT, P_GOTEXC, $.l(P), $.i(1));
          $.ret($.i(-1));
        });
      }, () => {
        $.put(H, $.call(this.createHeadersFn(), $.l(P)));
        $.if($.eq($.get(PT, LL.type, $.l(P)), $.i(HTTP_REQUEST)), () => $.put(URL, $.get(PT, P_URL, $.l(P))));
      });
      $.set(PT, P_NFIELDS, $.l(P), $.i(0));
      $.set(PT, P_NVALUES, $.l(P), $.i(0));
      $.set(PT, P_HPAIRS, $.l(P), $.i(0));
      // parserOnHeadersComplete (an InternalCallbackScope that skips the
      // task queues).
      $.put(R, $.call(this.parserOnHeadersCompleteFn(), $.l(P), $.l(H), $.l(URL), $.call(this.ll.shouldKeepAliveFn(), $.l(P))));
      $.if($.g(this.deps.excKind()), () => {
        $.set(PT, P_GOTEXC, $.l(P), $.i(1));
        $.ret($.i(-1));
      });
      $.do($.l(R));
    });
  },

  onBodyFn(): number {
    return this.fn("on_body", [this.parserRef(), this.ref(this.deps.bufType()), I32, I32], [I32], (f, $) => {
      const [P, B, S, E] = [0, 1, 2, 3];
      const BUF = f.local(this.ref(this.deps.bufType()));
      $.if($.get(this.PT, P_FREED, $.l(P)), () => $.ret($.i(0)));
      $.if($.eq($.l(S), $.l(E)), () => $.ret($.i(0)));
      // Buffer::Copy(at, length)
      $.put(BUF, $.anew(this.deps.bufType(), $.sub($.l(E), $.l(S))));
      $.do($.l(BUF), $.i(0), $.l(B), $.l(S), $.sub($.l(E), $.l(S)));
      f.c.arrayCopy(this.deps.bufType(), this.deps.bufType());
      $.run(this.parserOnBodyFn(), $.l(P), $.newBytes(this.deps.allocBytes, "Buffer", $.raw((c) => {
        c.localGet(BUF);
        c.refAsNonNull();
      }), $.i(0), $.sub($.l(E), $.l(S))));
      $.if($.g(this.deps.excKind()), () => {
        $.set(this.PT, P_GOTEXC, $.l(P), $.i(1));
        this.setReason($, $.l(P), "HPE_JS_EXCEPTION:JS Exception");
        $.ret($.i(HPE_USER));
      });
      this.makeCallbackDrain($, P);
      $.if($.g(this.deps.excKind()), () => {
        $.set(this.PT, P_GOTEXC, $.l(P), $.i(1));
        this.setReason($, $.l(P), "HPE_JS_EXCEPTION:JS Exception");
        $.ret($.i(HPE_USER));
      });
      $.do($.i(0));
    });
  },

  onMessageCompleteFn(): number {
    return this.fn("on_message_complete", [this.parserRef()], [I32], (f, $) => {
      const P = 0;
      const PT = this.PT;
      $.if($.get(PT, P_FREED, $.l(P)), () => $.ret($.i(0)));
      const hasConns = $.notNull($.get(PT, P_CONNS, $.l(P)));
      $.if(hasConns, () => this.connsPop($, P));
      $.set(PT, P_LASTSTART, $.l(P), $.d(0));
      $.if(hasConns, () => $.run(this.connsPushFn(), $.l(P), $.i(0)));
      $.if($.get(PT, P_NFIELDS, $.l(P)), () => {
        $.run(this.flushFn(), $.l(P));
        $.if($.g(this.deps.excKind()), () => {
          $.set(PT, P_GOTEXC, $.l(P), $.i(1));
          $.ret($.i(-1));
        });
      });
      $.set(PT, P_HPAIRS, $.l(P), $.i(0));
      $.run(this.parserOnMessageCompleteFn(), $.l(P));
      $.if($.g(this.deps.excKind()), () => {
        $.set(PT, P_GOTEXC, $.l(P), $.i(1));
        $.ret($.i(-1));
      });
      $.do($.i(0));
    });
  },
} satisfies ThisType<HttpBuilder> & PartMethods;

declare module "../http.js" {
  interface HttpBuilder {
    spanCb: (typeof httpbParserCallbacksPart)["spanCb"];
    plainCb: (typeof httpbParserCallbacksPart)["plainCb"];
    setReason: (typeof httpbParserCallbacksPart)["setReason"];
    trackHeader: (typeof httpbParserCallbacksPart)["trackHeader"];
    onUrlFn: (typeof httpbParserCallbacksPart)["onUrlFn"];
    onHeaderFieldFn: (typeof httpbParserCallbacksPart)["onHeaderFieldFn"];
    onHeaderValueFn: (typeof httpbParserCallbacksPart)["onHeaderValueFn"];
    onChunkExtensionFn: (typeof httpbParserCallbacksPart)["onChunkExtensionFn"];
    createHeadersFn: (typeof httpbParserCallbacksPart)["createHeadersFn"];
    flushFn: (typeof httpbParserCallbacksPart)["flushFn"];
    makeCallbackDrain: (typeof httpbParserCallbacksPart)["makeCallbackDrain"];
    jsHeadersPushFn: (typeof httpbParserCallbacksPart)["jsHeadersPushFn"];
    connsPushFn: (typeof httpbParserCallbacksPart)["connsPushFn"];
    connsAddFn: (typeof httpbParserCallbacksPart)["connsAddFn"];
    connsPop: (typeof httpbParserCallbacksPart)["connsPop"];
    connsRemoveFn: (typeof httpbParserCallbacksPart)["connsRemoveFn"];
    onMessageBeginFn: (typeof httpbParserCallbacksPart)["onMessageBeginFn"];
    onHeadersCompleteFn: (typeof httpbParserCallbacksPart)["onHeadersCompleteFn"];
    onBodyFn: (typeof httpbParserCallbacksPart)["onBodyFn"];
    onMessageCompleteFn: (typeof httpbParserCallbacksPart)["onMessageCompleteFn"];
  }
}
