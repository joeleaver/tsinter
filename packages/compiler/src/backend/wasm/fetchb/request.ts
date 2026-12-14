/* FetchBuilder part: fetch(input, init) itself (its START) and the
 * request table.
 *
 * Installed on FetchBuilder.prototype by installPart (fetch.ts). */
import { A, type X } from "../asm.js";
import { DK, DYN_REF } from "../dynb/layout.js";
import { I32 } from "../module.js";
import { OP_START, REPLY_ROOM } from "./abi.js";
import {
  TAG_HEADERS,
  TAG_SIGNAL,
  R_H,
  R_STATE,
  H_NAMES,
  H_VALUES,
  H_N,
  G_ABORTED,
  G_REASON,
  UNMODELLED_INIT,
} from "./layout.js";
import type { FetchBuilder } from "../fetch.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const fetchRequestPart = {
  /* ── fetch(input, init) ────────────────────────────────────────────── */

  /** `(d) -> i32`: 1 when d is undefined (absent) — the member reads. */
  isUndef($: A, d: X): X {
    return $.orElse($.isNull(d), this.isKind($, d, DK.UNDEF));
  },

  /** `(obj, key) -> dyn | null` — an OBJ init's member. */
  member($: A, obj: X, key: string): X {
    return $.call(this.dyn.objGet(), obj, this.lit($, key));
  },

  /** `%w.fetch.start(input, init) -> dyn` — fetch(): the promise box, or
   * null with an error pending (an input or init form not modelled). */
  startFn(): number {
    const dynRefT = this.dynRef;
    return this.fn("start", [dynRefT, dynRefT], [dynRefT], (f, $) => {
      const dyn = this.dyn;
      const STRARR = this.strArrT();
      const P = f.local(this.deps.promRef());
      const O = f.local(dyn.objRef());
      const V = f.local(dynRefT);
      const METHOD = f.local(this.strRef);
      const URL = f.local(this.strRef);
      const REDIR = f.local(this.strRef);
      const BKIND = f.local(I32);
      const BODY = f.local(this.bytesRef);
      const SIG = f.local(this.ref(this.sigT()));
      const NAMES = f.local(this.ref(STRARR));
      const VALUES = f.local(this.ref(STRARR));
      const N = f.local(I32);
      const I = f.local(I32);
      const NEED = f.local(I32);
      const BASE = f.local(I32);
      const PTR = f.local(I32);
      const H = f.local(I32);
      const REQ = f.local(this.ref(this.reqT()));
      // Which of method (bit 0) and redirect (bit 1) the init gave: an
      // empty string is a value the host checks, not its default.
      const GIVEN = f.local(I32);
      const BT = this.deps.bytesType();
      const fence = (what: string): void => {
        this.deps.fence($.c, () => (this.lit($, `fetch() ${what} is not supported yet`))());
        $.ret($.nul(dyn.dynT()));
      };
      // The input: a string (Node also takes a URL or a Request).
      $.if($.not(this.isKind($, $.l(0), DK.STR)), () => fence("with an input that is not a string"));
      $.put(URL, this.strOf($, $.l(0)));
      $.put(METHOD, $.anew(this.deps.strType(), $.i(0)));
      $.put(REDIR, $.anew(this.deps.strType(), $.i(0)));
      $.put(NAMES, $.anew(STRARR, $.i(0)));
      $.put(VALUES, $.anew(STRARR, $.i(0)));
      // The init: absent, or an object.
      $.if($.not(this.isUndef($, $.l(1))), () => {
        $.if($.not(this.isKind($, $.l(1), DK.OBJ)), () => fence("with an init that is not a plain object"));
        $.put(O, $.raw((c) => dyn.objPayload(c, (x) => x.localGet(1))));
        for (const key of UNMODELLED_INIT) {
          $.put(V, this.member($, $.l(O), key));
          $.if($.not(this.isUndef($, $.l(V))), () => fence(`with the init member '${key}'`));
        }
        // method
        $.put(V, this.member($, $.l(O), "method"));
        $.if($.not(this.isUndef($, $.l(V))), () => {
          $.if($.not(this.isKind($, $.l(V), DK.STR)), () => fence("with a method that is not a string"));
          $.put(METHOD, this.strOf($, $.l(V)));
          $.put(GIVEN, $.or($.l(GIVEN), $.i(1)));
        });
        // redirect
        $.put(V, this.member($, $.l(O), "redirect"));
        $.if($.not(this.isUndef($, $.l(V))), () => {
          $.if($.not(this.isKind($, $.l(V), DK.STR)), () => fence("with a redirect mode that is not a string"));
          $.put(REDIR, this.strOf($, $.l(V)));
          $.put(GIVEN, $.or($.l(GIVEN), $.i(2)));
        });
        // headers: a plain object, or a Headers value
        $.put(V, this.member($, $.l(O), "headers"));
        $.if($.not(this.isUndef($, $.l(V))), () => {
          $.if(
            this.isHandle($, $.l(V), TAG_HEADERS),
            () => {
              const HT = this.hdrsT();
              $.put(NAMES, $.get(HT, H_NAMES, this.payload($, HT, $.l(V))));
              $.put(VALUES, $.get(HT, H_VALUES, this.payload($, HT, $.l(V))));
              $.put(N, $.get(HT, H_N, this.payload($, HT, $.l(V))));
            },
            () => {
              $.if($.not(this.isKind($, $.l(V), DK.OBJ)), () => fence("with headers that are not a plain object or a Headers value"));
              const E = f.local(dyn.arrRef());
              const PAIR = f.local(dyn.arrRef());
              $.put(E, $.cast(this.dynArrVecType(), $.get(dyn.dynT(), DYN_REF, $.call(dyn.objWalk(), $.l(V), $.i(2)))));
              $.put(N, $.raw((c) => dyn.arrLen(c, (x) => x.localGet(E))));
              $.put(NAMES, $.anew(STRARR, $.l(N)));
              $.put(VALUES, $.anew(STRARR, $.l(N)));
              $.for(I, $.i(0), $.l(N), () => {
                $.put(PAIR, $.raw((c) => {
                  dyn.arrOwn(c, (x) => x.localGet(E), (x) => x.localGet(I), "pair");
                  c.structGet(dyn.dynT(), DYN_REF);
                  c.refCast(this.dynArrVecType());
                }));
                $.aset(STRARR, $.l(NAMES), $.l(I), this.strOf($, $.raw((c) => dyn.arrOwn(c, (x) => x.localGet(PAIR), (x) => x.i32Const(0), "pair"))));
                $.aset(STRARR, $.l(VALUES), $.l(I), $.call(dyn.toStr(), $.raw((c) => dyn.arrOwn(c, (x) => x.localGet(PAIR), (x) => x.i32Const(1), "pair"))));
              });
            },
          );
        });
        // body: a string or bytes
        $.put(V, this.member($, $.l(O), "body"));
        $.if($.not($.orElse(this.isUndef($, $.l(V)), this.isKind($, $.l(V), DK.NULL))), () => {
          $.if(
            this.isKind($, $.l(V), DK.STR),
            () => {
              $.put(BKIND, $.i(1));
              $.put(BODY, $.call(this.deps.strToUtf8(), this.strOf($, $.l(V))));
            },
            () => {
              $.if($.not(this.isKind($, $.l(V), DK.BYTES)), () => fence("with a body that is not a string or bytes"));
              $.put(BKIND, $.i(2));
              $.put(BODY, $.raw((c) => dyn.bytesPayloadBytes(c, (x) => x.localGet(V))));
            },
          );
        });
        // signal: an AbortSignal value
        $.put(V, this.member($, $.l(O), "signal"));
        $.if($.not($.orElse(this.isUndef($, $.l(V)), this.isKind($, $.l(V), DK.NULL))), () => {
          $.if($.not(this.isHandle($, $.l(V), TAG_SIGNAL)), () => fence("with a signal that is not an AbortSignal"));
          $.put(SIG, this.payload($, this.sigT(), $.l(V)));
        });
      });
      $.put(P, $.call(this.deps.promMint()));
      // An aborted signal: rejected with its reason, no request.
      $.if($.andThen($.notNull($.l(SIG)), $.get(this.sigT(), G_ABORTED, $.l(SIG))), () => {
        this.rejectErr($, $.l(P), $.get(this.sigT(), G_REASON, $.l(SIG)));
        $.ret(this.boxPromise($, $.l(P)));
      });
      // The request record's size, then the record.
      $.put(NEED, $.add($.add($.add($.i(12), this.runSize($, $.l(METHOD))), this.runSize($, $.l(URL))), this.runSize($, $.l(REDIR))));
      $.for(I, $.i(0), $.l(N), () => {
        $.put(NEED, $.add($.add($.l(NEED), this.runSize($, $.aget(STRARR, $.l(NAMES), $.l(I)))), this.runSize($, $.aget(STRARR, $.l(VALUES), $.l(I)))));
      });
      $.if($.notNull($.l(BODY)), () => {
        $.put(NEED, $.add($.l(NEED), $.add($.i(4), $.and($.add($.get(BT, 2, $.l(BODY)), $.i(3)), $.i(-4)))));
      });
      $.if($.lt($.l(NEED), $.i(REPLY_ROOM)), () => $.put(NEED, $.i(REPLY_ROOM)));
      this.deps.ensureCapacity($.c, () => $.do($.add($.l(NEED), $.i(3))));
      $.put(BASE, this.base($));
      this.storeU32($, $.l(BASE), $.l(BKIND));
      this.storeU32($, $.add($.l(BASE), $.i(4)), $.l(N));
      this.storeU32($, $.add($.l(BASE), $.i(8)), $.l(GIVEN));
      const writeRun = this.writeRunFn();
      $.put(PTR, $.call(writeRun, $.l(METHOD), $.add($.l(BASE), $.i(12))));
      $.put(PTR, $.call(writeRun, $.l(URL), $.l(PTR)));
      $.put(PTR, $.call(writeRun, $.l(REDIR), $.l(PTR)));
      $.for(I, $.i(0), $.l(N), () => {
        $.put(PTR, $.call(writeRun, $.aget(STRARR, $.l(NAMES), $.l(I)), $.l(PTR)));
        $.put(PTR, $.call(writeRun, $.aget(STRARR, $.l(VALUES), $.l(I)), $.l(PTR)));
      });
      $.if($.notNull($.l(BODY)), () => {
        this.storeU32($, $.l(PTR), $.get(BT, 2, $.l(BODY)));
        $.put(PTR, $.add($.l(PTR), $.i(4)));
        $.for(I, $.i(0), $.get(BT, 2, $.l(BODY)), () => {
          $.do($.add($.l(PTR), $.l(I)), $.agetU(this.deps.bufType(), $.get(BT, 0, $.l(BODY)), $.add($.get(BT, 1, $.l(BODY)), $.l(I))));
          $.c.i32Store8();
        });
        $.put(PTR, $.add($.l(PTR), $.and($.add($.get(BT, 2, $.l(BODY)), $.i(3)), $.i(-4))));
      });
      $.put(H, $.call(this.importFn(), $.i(OP_START), $.l(BASE), $.sub($.l(PTR), $.l(BASE)), $.i(0), $.l(NEED)));
      // A request the host refuses at once (Node's Request constructor
      // throws inside fetch): rejected now, with the host's error.
      $.if($.eq($.l(H), $.i(-1)), () => {
        this.rejectErr($, $.l(P), $.call(this.readErrorFn(), $.l(BASE)));
        $.ret(this.boxPromise($, $.l(P)));
      });
      $.if($.lt($.l(H), $.i(1)), () => {
        this.trap($);
        $.ret($.nul(dyn.dynT()));
      });
      $.put(REQ, $.new_(this.reqT(), $.l(H), $.l(P), $.nul(this.respT()), $.i(0), $.d(0)));
      $.run(this.tableSetFn(), $.l(H), $.l(REQ));
      $.gput(this.g().live, $.add($.g(this.g().live), $.i(1)));
      $.if($.notNull($.l(SIG)), () => $.run(this.sigListenFn(), $.l(SIG), $.l(REQ)));
      $.do(this.boxPromise($, $.l(P)));
    });
  },

  /** The dyn ARR payload's vector struct type. */
  dynArrVecType(): number {
    const t = this.dyn.arrRef();
    if (t.kind !== "ref") throw new Error("fetch: the dyn array is not a reference type");
    return t.typeIndex;
  },

  /* ── the request table ─────────────────────────────────────────────── */

  /** `(h, req)` — grows by copy; a null req clears. */
  tableSetFn(): number {
    return this.fn("tableSet", [I32, this.ref(this.reqT())], [], (f, $) => {
      const AT = this.reqArrT();
      const T = this.g().table;
      const NEW = f.local(this.ref(AT));
      const N = f.local(I32);
      $.if($.orElse($.isNull($.g(T)), $.geU($.l(0), $.alen($.g(T)))), () => {
        $.put(N, $.add($.shl($.l(0), $.i(1)), $.i(8)));
        $.put(NEW, $.anew(AT, $.l(N)));
        $.if($.notNull($.g(T)), () => {
          $.do($.l(NEW), $.i(0), $.g(T), $.i(0), $.alen($.g(T)));
          $.c.arrayCopy(AT, AT);
        });
        $.gput(T, $.l(NEW));
      });
      $.aset(AT, $.g(T), $.l(0), $.l(1));
    });
  },

  /** `(h) -> req | null` */
  tableGetFn(): number {
    return this.fn("tableGet", [I32], [this.ref(this.reqT())], (f, $) => {
      const T = this.g().table;
      $.if($.orElse($.isNull($.g(T)), $.geU($.l(0), $.alen($.g(T)))), () => $.ret($.nul(this.reqT())));
      $.do($.aget(this.reqArrT(), $.g(T), $.l(0)));
    });
  },

  /** `(req)` — the request no longer holds the loop or its handle. */
  finishFn(): number {
    return this.fn("finish", [this.ref(this.reqT())], [], (f, $) => {
      $.if($.eq($.get(this.reqT(), R_STATE, $.l(0)), $.i(2)), () => $.ret());
      $.set(this.reqT(), R_STATE, $.l(0), $.i(2));
      $.run(this.tableSetFn(), $.get(this.reqT(), R_H, $.l(0)), $.nul(this.reqT()));
      $.gput(this.g().live, $.sub($.g(this.g().live), $.i(1)));
    });
  },
} satisfies ThisType<FetchBuilder> & PartMethods;

declare module "../fetch.js" {
  interface FetchBuilder {
    isUndef: (typeof fetchRequestPart)["isUndef"];
    member: (typeof fetchRequestPart)["member"];
    startFn: (typeof fetchRequestPart)["startFn"];
    dynArrVecType: (typeof fetchRequestPart)["dynArrVecType"];
    tableSetFn: (typeof fetchRequestPart)["tableSetFn"];
    tableGetFn: (typeof fetchRequestPart)["tableGetFn"];
    finishFn: (typeof fetchRequestPart)["finishFn"];
  }
}
