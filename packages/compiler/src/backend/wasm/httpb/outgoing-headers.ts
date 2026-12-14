/* HttpBuilder part: OutgoingMessage (lib/_http_outgoing.js): the
 * shared fields' initialization, the module's nop, header values, the
 * header name / value validation and kOutHeaders (setHeader,
 * appendHeader, getHeader, hasHeader, removeHeader).
 *
 * Installed on HttpBuilder.prototype by installPart (http.ts). */
import { Code } from "../code.js";
import { A, type X } from "../asm.js";
import { I32 } from "../module.js";
import {
  EQ_HEAP,
  O_SENDDATE,
  O_RMCONN,
  O_RMCLEN,
  O_RMTE,
  O_HEADER,
  O_HDRS,
  O_HDRS_N,
  E_KEY,
  E_NAME,
  E_VAL,
  V_KIND,
  V_STR,
  V_NUM,
  V_ARR,
  V_ARR_N,
} from "./layout.js";
import type { HttpBuilder } from "../http.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const httpbOutgoingHeadersPart = {
  /* ── OutgoingMessage (lib/_http_outgoing.js) ──────────────────────── */
  /** Push the OutgoingMessage constructor's field values (for the
   * structNew of a $res or $creq), with highWaterMark `hwm`. */
  pushOutInit(c: Code, kind: number, hwm: X): void {
    c.refNull(this.odArrT); // O_OD
    c.i32Const(0); // O_OD_N
    c.i32Const(0); // O_OUTSIZE
    c.i32Const(1); // O_WRITABLE
    c.i32Const(0); // O_DESTROYED
    c.i32Const(0); // O_LAST
    c.i32Const(0); // O_CHUNKED
    c.i32Const(1); // O_KEEPALIVE
    c.i32Const(0); // O_MAXREQREACHED
    c.i32Const(1); // O_DEFKEEPALIVE
    c.i32Const(1); // O_CHUNKDEFAULT
    c.i32Const(0); // O_SENDDATE
    c.i32Const(0); // O_RMCONN
    c.i32Const(0); // O_RMCLEN
    c.i32Const(0); // O_RMTE
    c.i32Const(0); // O_STRICTCL
    c.f64Const(0); // O_BYTESWRITTEN
    c.f64Const(0); // O_CONTLEN
    c.i32Const(0); // O_HASCONTLEN
    c.i32Const(1); // O_HASBODY
    this.deps.pushStrLit(c, ""); // O_TRAILER
    c.i32Const(0); // O_NEEDDRAIN
    c.i32Const(0); // O_FINISHED
    c.i32Const(0); // O_HEADERSENT
    c.i32Const(0); // O_CORKED
    c.refNull(this.odArrT); // O_CB
    c.i32Const(0);
    c.i32Const(0); // O_CBLEN
    c.i32Const(0); // O_CLOSED
    c.refNull(this.sockT); // O_SOCKET
    c.refNull(this.strT); // O_HEADER
    c.refNull(this.hentArrT); // O_HDRS
    c.i32Const(0);
    c.f64Const(0); // O_KATIMEOUT
    c.refNull(this.deps.errType()); // O_ERRORED
    hwm(); // O_HWM
    c.i32Const(0); // O_REJECTNONSTD
    c.f64Const(0); // O_MAXREQPERSOCK
    for (let i = 0; i < 7; i++) {
      c.refNull(this.entArrT);
      c.i32Const(0);
    }
    c.i32Const(kind); // O_KIND
  },

  nopClos($: A): X {
    if (this.nopG === null) {
      const pair = this.deps.errClos();
      this.nopG = this.mb.addGlobal(this.eclosRef, true, (w) => {
        w.u8(0xd0);
        w.sleb(pair.clos);
      });
    }
    const g = this.nopG;
    return () => {
      $.if($.isNull($.g(g)), () => $.gput(g, $.cast(this.deps.errClos().clos, this.clos($, this.closFn("nop", "err", () => {}), "err", {}))));
      $.c.globalGet(g);
    };
  },

  /* header values */

  hvStrNew($: A, s: X): X {
    return $.new_(this.hvT, $.i(0), s, $.d(0), $.nul(EQ_HEAP), $.i(0));
  },

  hvNumNew($: A, n: X): X {
    return $.new_(this.hvT, $.i(1), $.nul(this.strT), n, $.nul(EQ_HEAP), $.i(0));
  },

  /** `(hv) -> string`: String(value) (an array joins with ','). */
  hvToStrFn(): number {
    return this.fn("hvToStr", [this.ref(this.hvT)], [this.strRef], (f, $) => {
      const V = 0;
      const S = f.local(this.strRef);
      const I = f.local(I32);
      const HT = this.hvT;
      $.if($.eq($.get(HT, V_KIND, $.l(V)), $.i(0)), () => $.ret($.get(HT, V_STR, $.l(V))));
      $.if($.eq($.get(HT, V_KIND, $.l(V)), $.i(1)), () => $.ret(this.num2str($, $.get(HT, V_NUM, $.l(V)))));
      $.put(S, this.lit($, ""));
      $.for(I, $.i(0), $.get(HT, V_ARR_N, $.l(V)), () => {
        $.if($.gt($.l(I), $.i(0)), () => $.put(S, this.cat($, $.l(S), this.lit($, ","))));
        $.put(S, this.cat($, $.l(S), $.call(this.hvToStrFn(), $.aget(this.hvArrT, $.cast(this.hvArrT, $.get(HT, V_ARR, $.l(V))), $.l(I)))));
      });
      $.do($.l(S));
    });
  },

  /** validateHeaderName(name[, label]) -> 1, or 0 with the error pending. */
  validateHeaderNameFn(label = "Header name"): number {
    return this.fn(`validateHeaderName:${label}`, [this.strRef], [I32], (f, $) => {
      $.if($.not($.call(this.checkIsHttpTokenFn(), $.l(0))), () => {
        this.throwErr($, "%TypeError", this.cat($, this.lit($, `${label} must be a valid HTTP token ["`), $.l(0), this.lit($, '"]')), "ERR_INVALID_HTTP_TOKEN");
        $.ret($.i(0));
      });
      $.do($.i(1));
    });
  },

  /** validateHeaderValue(name, value) -> 1, or 0 with the error pending
   * (a null value is `undefined`). */
  validateHeaderValueFn(): number {
    return this.fn("validateHeaderValue", [this.strRef, this.ref(this.hvT)], [I32], (f, $) => {
      const [N, V] = [0, 1];
      $.if($.isNull($.l(V)), () => {
        this.throwErr($, "%TypeError", this.cat($, this.lit($, 'Invalid value "undefined" for header "'), $.l(N), this.lit($, '"')), "ERR_HTTP_INVALID_HEADER_VALUE");
        $.ret($.i(0));
      });
      $.if($.call(this.checkInvalidHeaderCharFn(), $.call(this.hvToStrFn(), $.l(V))), () => {
        this.throwErr($, "%TypeError", this.cat($, this.lit($, 'Invalid character in header content ["'), $.l(N), this.lit($, '"]')), "ERR_INVALID_CHAR");
        $.ret($.i(0));
      });
      $.do($.i(1));
    });
  },

  /** The index of kOutHeaders[key], -1 when absent. */
  hdrFindFn(): number {
    return this.fn("hdrFind", [this.outRef(), this.strRef], [I32], (f, $) => {
      const [O, K] = [0, 1];
      const I = f.local(I32);
      const OT = this.OT;
      $.if($.isNull($.get(OT, O_HDRS, $.l(O))), () => $.ret($.i(-1)));
      $.for(I, $.i(0), $.get(OT, O_HDRS_N, $.l(O)), () => {
        $.if(this.streq($, $.get(this.hentT, E_KEY, $.aget(this.hentArrT, $.get(OT, O_HDRS, $.l(O)), $.l(I))), $.l(K)), () => $.ret($.l(I)));
      });
      $.do($.i(-1));
    });
  },

  /** headers[key] = [name, value] (an existing key keeps its place). */
  hdrPutFn(): number {
    return this.fn("hdrPut", [this.outRef(), this.strRef, this.strRef, this.ref(this.hvT)], [], (f, $) => {
      const [O, K, N, V] = [0, 1, 2, 3];
      const OT = this.OT;
      const I = f.local(I32);
      const NA = f.local(this.ref(this.hentArrT));
      $.put(I, $.call(this.hdrFindFn(), $.l(O), $.l(K)));
      $.if($.ge($.l(I), $.i(0)), () => {
        const e = $.aget(this.hentArrT, $.get(OT, O_HDRS, $.l(O)), $.l(I));
        $.set(this.hentT, E_NAME, e, $.l(N));
        $.set(this.hentT, E_VAL, e, $.l(V));
        $.ret();
      });
      $.if($.isNull($.get(OT, O_HDRS, $.l(O))), () => $.set(OT, O_HDRS, $.l(O), $.anew(this.hentArrT, $.i(4))));
      const arr = $.get(OT, O_HDRS, $.l(O));
      const n = $.get(OT, O_HDRS_N, $.l(O));
      $.if($.geU(n, $.alen(arr)), () => {
        $.put(NA, $.anew(this.hentArrT, $.shl($.alen(arr), $.i(1))));
        $.do($.l(NA), $.i(0), arr, $.i(0), n);
        f.c.arrayCopy(this.hentArrT, this.hentArrT);
        $.set(OT, O_HDRS, $.l(O), $.l(NA));
      });
      $.aset(this.hentArrT, arr, n, $.new_(this.hentT, $.l(K), $.l(N), $.l(V)));
      $.set(OT, O_HDRS_N, $.l(O), $.add(n, $.i(1)));
    });
  },

  /** OutgoingMessage.prototype.setHeader(name, value) */
  setHeaderFn(): number {
    return this.fn("setHeader", [this.outRef(), this.strRef, this.ref(this.hvT)], [], (f, $) => {
      const [O, N, V] = [0, 1, 2];
      $.if($.notNull($.get(this.OT, O_HEADER, $.l(O))), () => {
        this.throwHeadersSent($, "set");
        $.ret();
      });
      $.if($.not($.call(this.validateHeaderNameFn(), $.l(N))), () => $.ret());
      $.if($.not($.call(this.validateHeaderValueFn(), $.l(N), $.l(V))), () => $.ret());
      $.run(this.hdrPutFn(), $.l(O), $.call(this.deps.toLowerCase(), $.l(N)), $.l(N), $.l(V));
    });
  },

  /** OutgoingMessage.prototype.appendHeader(name, value) */
  appendHeaderFn(): number {
    return this.fn("appendHeader", [this.outRef(), this.strRef, this.ref(this.hvT)], [], (f, $) => {
      const [O, N, V] = [0, 1, 2];
      const I = f.local(I32);
      const E = f.local(this.ref(this.hentT));
      const CUR = f.local(this.ref(this.hvT));
      const ARR = f.local(this.ref(this.hvArrT));
      const J = f.local(I32);
      const HT = this.hvT;
      $.if($.notNull($.get(this.OT, O_HEADER, $.l(O))), () => {
        this.throwHeadersSent($, "append");
        $.ret();
      });
      $.if($.not($.call(this.validateHeaderNameFn(), $.l(N))), () => $.ret());
      $.if($.not($.call(this.validateHeaderValueFn(), $.l(N), $.l(V))), () => $.ret());
      $.put(I, $.call(this.hdrFindFn(), $.l(O), $.call(this.deps.toLowerCase(), $.l(N))));
      $.if($.lt($.l(I), $.i(0)), () => {
        $.run(this.setHeaderFn(), $.l(O), $.l(N), $.l(V));
        $.ret();
      });
      $.put(E, $.aget(this.hentArrT, $.get(this.OT, O_HDRS, $.l(O)), $.l(I)));
      $.put(CUR, $.get(this.hentT, E_VAL, $.l(E)));
      $.if($.ne($.get(HT, V_KIND, $.l(CUR)), $.i(2)), () => {
        $.put(ARR, $.anew(this.hvArrT, $.i(4)));
        $.aset(this.hvArrT, $.l(ARR), $.i(0), $.l(CUR));
        $.put(CUR, $.new_(HT, $.i(2), $.nul(this.strT), $.d(0), $.l(ARR), $.i(1)));
        $.set(this.hentT, E_VAL, $.l(E), $.l(CUR));
      });
      const push = (v: X): void => {
        $.put(ARR, $.cast(this.hvArrT, $.get(HT, V_ARR, $.l(CUR))));
        $.if($.geU($.get(HT, V_ARR_N, $.l(CUR)), $.alen($.l(ARR))), () => {
          const NA = $.local(this.ref(this.hvArrT));
          $.put(NA, $.anew(this.hvArrT, $.shl($.alen($.l(ARR)), $.i(1))));
          $.do($.l(NA), $.i(0), $.l(ARR), $.i(0), $.get(HT, V_ARR_N, $.l(CUR)));
          f.c.arrayCopy(this.hvArrT, this.hvArrT);
          $.set(HT, V_ARR, $.l(CUR), $.l(NA));
          $.put(ARR, $.l(NA));
        });
        $.aset(this.hvArrT, $.l(ARR), $.get(HT, V_ARR_N, $.l(CUR)), v);
        $.inc(HT, V_ARR_N, $.l(CUR));
      };
      $.if($.eq($.get(HT, V_KIND, $.l(V)), $.i(2)), () => {
        $.for(J, $.i(0), $.get(HT, V_ARR_N, $.l(V)), () => push($.aget(this.hvArrT, $.cast(this.hvArrT, $.get(HT, V_ARR, $.l(V))), $.l(J))));
      }, () => push($.l(V)));
    });
  },

  /** getHeader(name) -> the value, or null (undefined). */
  getHeaderFn(): number {
    return this.fn("getHeader", [this.outRef(), this.strRef], [this.ref(this.hvT)], (f, $) => {
      const I = f.local(I32);
      $.put(I, $.call(this.hdrFindFn(), $.l(0), $.call(this.deps.toLowerCase(), $.l(1))));
      $.if($.lt($.l(I), $.i(0)), () => $.ret($.nul(this.hvT)));
      $.do($.get(this.hentT, E_VAL, $.aget(this.hentArrT, $.get(this.OT, O_HDRS, $.l(0)), $.l(I))));
    });
  },

  hasHeaderFn(): number {
    return this.fn("hasHeader", [this.outRef(), this.strRef], [I32], (f, $) => {
      $.do($.ge($.call(this.hdrFindFn(), $.l(0), $.call(this.deps.toLowerCase(), $.l(1))), $.i(0)));
    });
  },

  /** removeHeader(name) */
  removeHeaderFn(): number {
    return this.fn("removeHeader", [this.outRef(), this.strRef], [], (f, $) => {
      const [O, N] = [0, 1];
      const K = f.local(this.strRef);
      const I = f.local(I32);
      const OT = this.OT;
      $.if($.notNull($.get(OT, O_HEADER, $.l(O))), () => {
        this.throwHeadersSent($, "remove");
        $.ret();
      });
      $.put(K, $.call(this.deps.toLowerCase(), $.l(N)));
      $.if(this.streq($, $.l(K), this.lit($, "connection")), () => $.set(OT, O_RMCONN, $.l(O), $.i(1)));
      $.if(this.streq($, $.l(K), this.lit($, "content-length")), () => $.set(OT, O_RMCLEN, $.l(O), $.i(1)));
      $.if(this.streq($, $.l(K), this.lit($, "transfer-encoding")), () => $.set(OT, O_RMTE, $.l(O), $.i(1)));
      $.if(this.streq($, $.l(K), this.lit($, "date")), () => $.set(OT, O_SENDDATE, $.l(O), $.i(0)));
      $.put(I, $.call(this.hdrFindFn(), $.l(O), $.l(K)));
      $.if($.ge($.l(I), $.i(0)), () => {
        const arr = $.get(OT, O_HDRS, $.l(O));
        const n = $.get(OT, O_HDRS_N, $.l(O));
        $.do(arr, $.l(I), arr, $.add($.l(I), $.i(1)), $.sub($.sub(n, $.l(I)), $.i(1)));
        f.c.arrayCopy(this.hentArrT, this.hentArrT);
        $.set(OT, O_HDRS_N, $.l(O), $.sub(n, $.i(1)));
        $.aset(this.hentArrT, arr, $.get(OT, O_HDRS_N, $.l(O)), $.nul(this.hentT));
      });
    });
  },
} satisfies ThisType<HttpBuilder> & PartMethods;

declare module "../http.js" {
  interface HttpBuilder {
    pushOutInit: (typeof httpbOutgoingHeadersPart)["pushOutInit"];
    nopClos: (typeof httpbOutgoingHeadersPart)["nopClos"];
    hvStrNew: (typeof httpbOutgoingHeadersPart)["hvStrNew"];
    hvNumNew: (typeof httpbOutgoingHeadersPart)["hvNumNew"];
    hvToStrFn: (typeof httpbOutgoingHeadersPart)["hvToStrFn"];
    validateHeaderNameFn: (typeof httpbOutgoingHeadersPart)["validateHeaderNameFn"];
    validateHeaderValueFn: (typeof httpbOutgoingHeadersPart)["validateHeaderValueFn"];
    hdrFindFn: (typeof httpbOutgoingHeadersPart)["hdrFindFn"];
    hdrPutFn: (typeof httpbOutgoingHeadersPart)["hdrPutFn"];
    setHeaderFn: (typeof httpbOutgoingHeadersPart)["setHeaderFn"];
    appendHeaderFn: (typeof httpbOutgoingHeadersPart)["appendHeaderFn"];
    getHeaderFn: (typeof httpbOutgoingHeadersPart)["getHeaderFn"];
    hasHeaderFn: (typeof httpbOutgoingHeadersPart)["hasHeaderFn"];
    removeHeaderFn: (typeof httpbOutgoingHeadersPart)["removeHeaderFn"];
  }
}
