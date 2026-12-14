/* FetchBuilder part: the poll phase (evPoll source 6's HEAD, BODY and
 * FAIL events) and the body readers.
 *
 * Installed on FetchBuilder.prototype by installPart (fetch.ts). */
import { I32 } from "../module.js";
import { SRC_FETCH, EV_HEAD, EV_BODY, EV_FAIL, EV_HEADER_BYTES } from "./abi.js";
import {
  TAG_RESPONSE,
  TAG_ARRAYBUFFER,
  R_P,
  R_RESP,
  R_STATE,
  S_NULLBODY,
  S_BODYST,
  S_BODY,
  S_ERR,
  S_USED,
  S_WAITP,
  S_WAITK,
  K_TEXT,
  K_JSON,
  K_ARRAYBUFFER,
} from "./layout.js";
import type { FetchBuilder } from "../fetch.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const fetchPollPart = {
  /* ── the poll phase ────────────────────────────────────────────────── */

  /** `%w.fetch.poll()` — every queued host event, oldest first, each
   * followed by the death check and a checkpoint. */
  pollHelper(): number {
    return this.fn("poll", [], [], (f, $) => {
      const c = $.c;
      const BASE = f.local(I32);
      const LEN = f.local(I32);
      const PLEN = f.local(I32);
      const g = this.g();
      c.block();
      c.loop();
      this.deps.ensureCapacity(c, () => $.do($.add($.g(g.cap), $.i(3))));
      $.put(BASE, this.base($));
      $.put(LEN, $.call(this.deps.evPollFunc(), $.l(BASE), $.g(g.cap)));
      $.do($.not($.l(LEN)));
      c.brIf(1);
      $.if($.lt($.l(LEN), $.i(0)), () => {
        $.if($.le($.sub($.i(0), $.l(LEN)), $.g(g.cap)), () => this.trap($));
        $.gput(g.cap, $.sub($.i(0), $.l(LEN)));
        c.br(1);
      });
      $.if($.ne(this.loadU32($, $.l(BASE)), $.i(SRC_FETCH)), () => {
        const foreign = this.deps.foreign;
        if (foreign !== undefined) {
          $.run(foreign(), $.l(BASE), $.l(LEN));
          c.br(1);
        } else {
          this.trap($);
        }
      });
      $.put(PLEN, this.loadU32($, $.add($.l(BASE), $.i(12))));
      $.if($.ne($.l(LEN), $.add($.l(PLEN), $.i(EV_HEADER_BYTES))), () => this.trap($));
      $.run(
        this.eventFn(),
        this.loadU32($, $.add($.l(BASE), $.i(8))),
        this.loadU32($, $.add($.l(BASE), $.i(4))),
        this.loadU32($, $.add($.l(BASE), $.i(16))),
        this.loadU32($, $.add($.l(BASE), $.i(20))),
        $.add($.l(BASE), $.i(EV_HEADER_BYTES)),
        $.l(PLEN),
      );
      $.if(this.pending($), () => $.run(this.deps.reportUncaught()));
      this.deps.checkpoint(c);
      c.br(0);
      c.end();
      c.end();
    });
  },

  /** `(kind, h, a, b, ptr, len)` — one source-6 event. */
  eventFn(): number {
    return this.fn("event", [I32, I32, I32, I32, I32, I32], [], (f, $) => {
      const KIND = 0, H = 1, A_ = 2, B_ = 3, PTR = 4, LEN = 5;
      const REQ = f.local(this.ref(this.reqT()));
      const RESP = f.local(this.ref(this.respT()));
      const RT = this.reqT();
      const ST = this.respT();
      $.put(REQ, $.call(this.tableGetFn(), $.l(H)));
      $.if($.orElse($.isNull($.l(REQ)), $.eq($.get(RT, R_STATE, $.l(REQ)), $.i(2))), () => {
        this.trap($);
        $.ret();
      });
      $.if($.eq($.l(KIND), $.i(EV_HEAD)), () => {
        $.if($.ne($.get(RT, R_STATE, $.l(REQ)), $.i(0)), () => {
          this.trap($);
          $.ret();
        });
        $.put(RESP, $.call(this.readHeadFn(), $.l(A_), $.l(B_), $.l(PTR)));
        $.set(RT, R_RESP, $.l(REQ), $.l(RESP));
        $.set(RT, R_STATE, $.l(REQ), $.i(1));
        this.resolveDyn($, $.get(RT, R_P, $.l(REQ)), this.boxHandle($, TAG_RESPONSE, $.l(RESP)));
        $.ret();
      });
      $.if($.eq($.l(KIND), $.i(EV_BODY)), () => {
        $.if($.ne($.get(RT, R_STATE, $.l(REQ)), $.i(1)), () => {
          this.trap($);
          $.ret();
        });
        $.put(RESP, $.get(RT, R_RESP, $.l(REQ)));
        $.set(ST, S_BODY, $.l(RESP), $.call(this.bytesAtFn(), $.l(PTR), $.l(LEN)));
        $.set(ST, S_BODYST, $.l(RESP), $.i(1));
        $.run(this.finishFn(), $.l(REQ));
        $.run(this.deliverFn(), $.l(RESP));
        $.ret();
      });
      $.if($.eq($.l(KIND), $.i(EV_FAIL)), () => {
        $.run(this.failFn(), $.l(REQ), $.call(this.readErrorFn(), $.l(PTR)));
        $.ret();
      });
      this.trap($);
    });
  },

  /** `(req, err)` — the request fails: fetch() rejects before its head,
   * the body readers after it. */
  failFn(): number {
    return this.fn("fail", [this.ref(this.reqT()), this.errRef], [], (f, $) => {
      const RT = this.reqT();
      const ST = this.respT();
      const RESP = f.local(this.ref(ST));
      $.if($.eq($.get(RT, R_STATE, $.l(0)), $.i(2)), () => $.ret());
      $.if(
        $.eq($.get(RT, R_STATE, $.l(0)), $.i(0)),
        () => this.rejectErr($, $.get(RT, R_P, $.l(0)), $.l(1)),
        () => {
          $.put(RESP, $.get(RT, R_RESP, $.l(0)));
          $.set(ST, S_ERR, $.l(RESP), $.l(1));
          $.set(ST, S_BODYST, $.l(RESP), $.i(2));
        },
      );
      $.run(this.finishFn(), $.l(0));
      $.if($.notNull($.l(RESP)), () => $.run(this.deliverFn(), $.l(RESP)));
    });
  },

  /** `(status, flags, ptr) -> resp` — a HEAD's payload: statusText run,
   * url run, type run, u32 n, n (name, value) run pairs. flags bit 0 = redirected,
   * bit 1 = a null body. */
  readHeadFn(): number {
    return this.fn("readHead", [I32, I32, I32], [this.ref(this.respT())], (f, $) => {
      const STRARR = this.strArrT();
      const P = f.local(I32);
      const ST = f.local(this.strRef);
      const URL = f.local(this.strRef);
      const TYPE = f.local(this.strRef);
      const N = f.local(I32);
      const I = f.local(I32);
      const NAMES = f.local(this.ref(STRARR));
      const VALUES = f.local(this.ref(STRARR));
      const readRun = this.readRunFn();
      const runEnd = this.runEndFn();
      $.put(P, $.l(2));
      $.put(ST, $.call(readRun, $.l(P)));
      $.put(P, $.call(runEnd, $.l(P)));
      $.put(URL, $.call(readRun, $.l(P)));
      $.put(P, $.call(runEnd, $.l(P)));
      $.put(TYPE, $.call(readRun, $.l(P)));
      $.put(P, $.call(runEnd, $.l(P)));
      $.put(N, this.loadU32($, $.l(P)));
      $.put(P, $.add($.l(P), $.i(4)));
      $.put(NAMES, $.anew(STRARR, $.l(N)));
      $.put(VALUES, $.anew(STRARR, $.l(N)));
      $.for(I, $.i(0), $.l(N), () => {
        $.aset(STRARR, $.l(NAMES), $.l(I), $.call(readRun, $.l(P)));
        $.put(P, $.call(runEnd, $.l(P)));
        $.aset(STRARR, $.l(VALUES), $.l(I), $.call(readRun, $.l(P)));
        $.put(P, $.call(runEnd, $.l(P)));
      });
      $.do(
        $.new_(
          this.respT(),
          $.i2d($.l(0)),
          $.l(ST),
          $.l(URL),
          $.and($.l(1), $.i(1)),
          $.ne($.and($.l(1), $.i(2)), $.i(0)),
          $.new_(this.hdrsT(), $.l(NAMES), $.l(VALUES), $.l(N), $.i(0)),
          $.i(0),
          $.nul(this.deps.bytesType()),
          $.nul(this.deps.errT()),
          $.i(0),
          $.nul(this.promT()),
          $.i(0),
          $.l(TYPE),
        ),
      );
    });
  },

  promT(): number {
    const t = this.deps.promRef();
    if (t.kind !== "ref") throw new Error("fetch: the promise is not a reference type");
    return t.typeIndex;
  },

  /* ── the body readers ──────────────────────────────────────────────── */

  /** `(resp)` — settle the waiting body reader, if any, once the body is
   * complete or failed. */
  deliverFn(): number {
    return this.fn("deliver", [this.ref(this.respT())], [], (f, $) => {
      const ST = this.respT();
      const P = f.local(this.deps.promRef());
      $.if($.orElse($.isNull($.get(ST, S_WAITP, $.l(0))), $.eq($.get(ST, S_BODYST, $.l(0)), $.i(0))), () => $.ret());
      $.put(P, $.get(ST, S_WAITP, $.l(0)));
      $.set(ST, S_WAITP, $.l(0), $.nul(this.promT()));
      $.run(this.settleReaderFn(), $.l(0), $.l(P), $.get(ST, S_WAITK, $.l(0)));
    });
  },

  /** `(resp, p, kind)` — settle reader promise p from a complete (or
   * failed) body. */
  settleReaderFn(): number {
    return this.fn("settleReader", [this.ref(this.respT()), this.deps.promRef(), I32], [], (f, $) => {
      const ST = this.respT();
      const dyn = this.dyn;
      const B = f.local(this.bytesRef);
      const V = f.local(this.dynRef);
      $.if($.eq($.get(ST, S_BODYST, $.l(0)), $.i(2)), () => {
        this.rejectErr($, $.l(1), $.get(ST, S_ERR, $.l(0)));
        $.ret();
      });
      $.put(B, $.get(ST, S_BODY, $.l(0)));
      $.if($.eq($.l(2), $.i(K_TEXT)), () => {
        this.resolveDyn($, $.l(1), this.boxStr($, $.call(this.deps.textDecode(), $.l(B))));
        $.ret();
      });
      $.if($.eq($.l(2), $.i(K_JSON)), () => {
        $.put(V, $.call(this.deps.jsonParse(), $.call(this.deps.textDecode(), $.l(B))));
        $.if(this.pending($), () => {
          this.rejectCell($, $.l(1));
          $.ret();
        });
        this.resolveDyn($, $.l(1), $.l(V));
        $.ret();
      });
      $.if($.eq($.l(2), $.i(K_ARRAYBUFFER)), () => {
        this.resolveDyn($, $.l(1), this.boxHandle($, TAG_ARRAYBUFFER, $.new_(this.abT(), $.l(B), $.d(0), $.d(0))));
        $.ret();
      });
      this.resolveDyn(
        $,
        $.l(1),
        $.raw((c) =>
          dyn.boxBytes(c, (x) =>
            dyn.pushNewBytesPayload(
              x,
              (y) => {
                y.localGet(B);
                y.call(this.bytesCopyFn());
              },
              (y) => y.i32Const(0),
            ),
          ),
        ),
      );
    });
  },

  /** `(resp, kind) -> dyn` — text() / json() / arrayBuffer() / bytes():
   * a promise box. A used body rejects with Node's TypeError; a null body
   * reads as empty and is never marked used. */
  consumeFn(): number {
    return this.fn("consume", [this.ref(this.respT()), I32], [this.dynRef], (f, $) => {
      const ST = this.respT();
      const P = f.local(this.deps.promRef());
      $.put(P, $.call(this.deps.promMint()));
      $.if($.get(ST, S_USED, $.l(0)), () => {
        this.rejectErr($, $.l(P), this.newErr($, "%TypeError", "TypeError", this.lit($, "Body is unusable: Body has already been read")));
        $.ret(this.boxPromise($, $.l(P)));
      });
      $.if($.not($.get(ST, S_NULLBODY, $.l(0))), () => $.set(ST, S_USED, $.l(0), $.i(1)));
      $.if(
        $.ne($.get(ST, S_BODYST, $.l(0)), $.i(0)),
        () => $.run(this.settleReaderFn(), $.l(0), $.l(P), $.l(1)),
        () => {
          $.set(ST, S_WAITP, $.l(0), $.l(P));
          $.set(ST, S_WAITK, $.l(0), $.l(1));
        },
      );
      $.do(this.boxPromise($, $.l(P)));
    });
  },
} satisfies ThisType<FetchBuilder> & PartMethods;

declare module "../fetch.js" {
  interface FetchBuilder {
    pollHelper: (typeof fetchPollPart)["pollHelper"];
    eventFn: (typeof fetchPollPart)["eventFn"];
    failFn: (typeof fetchPollPart)["failFn"];
    readHeadFn: (typeof fetchPollPart)["readHeadFn"];
    promT: (typeof fetchPollPart)["promT"];
    deliverFn: (typeof fetchPollPart)["deliverFn"];
    settleReaderFn: (typeof fetchPollPart)["settleReaderFn"];
    consumeFn: (typeof fetchPollPart)["consumeFn"];
  }
}
