/* HttpBuilder part: the statically typed surface's readers and writers
 * (the named fence, the server options, IncomingMessage's and
 * ServerResponse's properties, writeHead's argument forms), and the
 * field access of the emitter's checked-dynamic surface.
 *
 * Installed on HttpBuilder.prototype by installPart (http.ts). */
import { A } from "../asm.js";
import { F64, I32 } from "../module.js";
import { NET_SRV_HTTP } from "../netb/layout.js";
import {
  EQ_HEAP,
  EQ_REF,
  I_SOCK,
  I_MAJOR,
  I_MINOR,
  I_COMPLETE,
  I_RAWH,
  I_RAWH_N,
  I_URL,
  I_METHOD,
  I_STATUS,
  I_STATUSMSG,
  I_ABORTED,
  I_PIPE,
  O_DESTROYED,
  O_FINISHED,
  O_CORKED,
  O_HEADER,
  O_HDRS,
  O_HDRS_N,
  R_STATUS,
  R_STATUSMSG,
  R_PENDCB,
  R_PENDREASON,
  H_REQUIREHOST,
  H_JOINDUP,
  A_KEEPALIVE,
  A_KAMSECS,
  A_MAXSOCKETS,
  A_MAXFREE,
  A_MAXTOTAL,
  A_TOTAL,
  A_FIFO,
  A_DEFPORT,
  A_PROTOCOL,
  A_REQUESTS,
  A_SOCKETS,
  A_FREE,
  V_KIND,
  V_STR,
  V_NUM,
} from "./layout.js";
import { HL } from "./lists.js";
import type { HttpBuilder } from "../http.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const httpbSurfacePart = {
  /* ── the statically typed surface's readers and writers ──────────── */

  /** A named fence: "<what> is not supported yet" — ends the program
   * (GH #86). */
  fenceErr($: A, what: string): void {
    this.deps.fence($.c, (c) => this.deps.pushStrLit(c, `${what} is not supported yet`));
  },

  /** server's requireHostHeader (the createServer option; default true). */
  serverRequireHostFn(): number {
    return this.fn("serverRequireHost", [this.srvRef, I32], [], (f, $) => {
      $.if($.notNull($.get(this.srvT, NET_SRV_HTTP.V_HTTP, $.l(0))), () => $.set(this.HT, H_REQUIREHOST, this.hsrvOf($, $.l(0)), $.l(1)));
    });
  },

  /** server's joinDuplicateHeaders: true (the createServer option). */
  serverJoinDupFn(): number {
    return this.fn("serverJoinDup", [this.srvRef], [], (f, $) => {
      $.if($.notNull($.get(this.srvT, NET_SRV_HTTP.V_HTTP, $.l(0))), () => $.set(this.HT, H_JOINDUP, this.hsrvOf($, $.l(0)), $.i(1)));
    });
  },

  /** server.on('request', listener) `(srv, clos, once, prepend)` — dead
   * weight on a server with no HTTP parser (a net.Server), as in Node. */
  serverOnRequestFn(): number {
    return this.fn("serverOnRequest", [this.srvRef, EQ_REF, I32, I32], [], (f, $) => {
      $.if($.notNull($.get(this.srvT, NET_SRV_HTTP.V_HTTP, $.l(0))), () => {
        $.run(this.addFn(HL.SRV_REQUEST), this.hsrvOf($, $.l(0)), $.l(1), $.l(2), $.l(3));
      });
    });
  },

  incUrlFn(): number {
    return this.fn("incUrl", [this.incRef()], [this.strRef], (f, $) => $.do($.get(this.IT, I_URL, $.l(0))));
  },

  /** req.method — null on a client response (fenced: the static type
   * reads a string). */
  incMethodFn(): number {
    return this.fn("incMethod", [this.incRef()], [this.strRef], (f, $) => {
      $.if($.isNull($.get(this.IT, I_METHOD, $.l(0))), () => {
        this.fenceErr($, "reading 'method' of a client response (null)");
        $.ret($.nul(this.strT));
      });
      $.do($.get(this.IT, I_METHOD, $.l(0)));
    });
  },

  /** httpVersion: '1.1', or `${major}.${minor}`. */
  incHttpVersionFn(): number {
    return this.fn("incHttpVersion", [this.incRef()], [this.strRef], (f, $) => {
      const IT = this.IT;
      $.if($.both($.eq($.get(IT, I_MAJOR, $.l(0)), $.i(1)), $.eq($.get(IT, I_MINOR, $.l(0)), $.i(1))), () => $.ret(this.lit($, "1.1")));
      $.do(this.cat($, this.num2str($, $.i2d($.get(IT, I_MAJOR, $.l(0)))), this.lit($, "."), this.num2str($, $.i2d($.get(IT, I_MINOR, $.l(0))))));
    });
  },

  incVersionPartFn(major: boolean): number {
    return this.fn(`incVersion${major ? "Major" : "Minor"}`, [this.incRef()], [F64], (f, $) => {
      $.do($.i2d($.get(this.IT, major ? I_MAJOR : I_MINOR, $.l(0))));
    });
  },

  incFlagFn(which: "aborted" | "complete"): number {
    return this.fn(`incFlag.${which}`, [this.incRef()], [I32], (f, $) => {
      $.do($.get(this.IT, which === "aborted" ? I_ABORTED : I_COMPLETE, $.l(0)));
    });
  },

  /** req.headers[key] for the typed surface: a set-cookie (an array in
   * Node) is fenced. */
  incHeaderStaticFn(): number {
    return this.fn("incHeaderStatic", [this.incRef(), this.strRef], [this.strRef], (f, $) => {
      const R = f.local(this.strRef);
      $.put(R, $.call(this.incHeaderFn(), $.l(0), $.l(1)));
      $.if($.both($.notNull($.l(R)), this.streq($, $.l(1), this.lit($, "set-cookie"))), () => {
        this.fenceErr($, "reading the set-cookie header (an array) as a string");
        $.ret($.nul(this.strT));
      });
      $.do($.l(R));
    });
  },

  /** statusCode is null on a server request (the static type reads a
   * number or undefined): fenced. */
  incStatusCheckFn(): number {
    return this.fn("incStatusCheck", [this.incRef()], [], (f, $) => {
      $.if($.lt($.get(this.IT, I_STATUS, $.l(0)), $.i(0)), () => this.fenceErr($, "reading 'statusCode' of a server request (null)"));
    });
  },

  incStatusFn(): number {
    return this.fn("incStatus", [this.incRef()], [F64], (f, $) => $.do($.i2d($.get(this.IT, I_STATUS, $.l(0)))));
  },

  incStatusMessageFn(): number {
    return this.fn("incStatusMessage", [this.incRef()], [this.strRef], (f, $) => {
      $.if($.isNull($.get(this.IT, I_STATUSMSG, $.l(0))), () => {
        this.fenceErr($, "reading 'statusMessage' of a server request (null)");
        $.ret($.nul(this.strT));
      });
      $.do($.get(this.IT, I_STATUSMSG, $.l(0)));
    });
  },

  /** req.rawHeaders (a fresh array). */
  incRawHeadersFn(): number {
    return this.fn("incRawHeaders", [this.incRef()], [this.ref(this.strArrT)], (f, $) => {
      const O = f.local(this.ref(this.strArrT));
      $.put(O, $.anew(this.strArrT, $.get(this.IT, I_RAWH_N, $.l(0))));
      $.do($.l(O), $.i(0), $.get(this.IT, I_RAWH, $.l(0)), $.i(0), $.get(this.IT, I_RAWH_N, $.l(0)));
      f.c.arrayCopy(this.strArrT, this.strArrT);
      $.do($.l(O));
    });
  },

  /** { ...req.headers } as pairs — a set-cookie is fenced. */
  incHeaderPairsStaticFn(): number {
    return this.fn("incHeaderPairsStatic", [this.incRef()], [this.ref(this.strArrT)], (f, $) => {
      const O = f.local(this.ref(this.strArrT));
      const I = f.local(I32);
      $.put(O, $.call(this.incHeaderPairsFn(), $.l(0)));
      $.for(I, $.i(0), $.alen($.l(O)), () => {
        $.if(this.streq($, $.aget(this.strArrT, $.l(O), $.l(I)), this.lit($, "set-cookie")), () => {
          this.fenceErr($, "the set-cookie header (an array) in a headers record");
          $.ret($.nul(this.strArrT));
        });
        $.put(I, $.add($.l(I), $.i(1)));
      });
      $.do($.l(O));
    });
  },

  /** req.socket — null once a kept-alive response let it go (fenced). */
  incSocketFn(): number {
    return this.fn("incSocket", [this.incRef()], [this.sockRef], (f, $) => {
      $.if($.isNull($.get(this.IT, I_SOCK, $.l(0))), () => {
        this.fenceErr($, "reading 'socket' of a response whose socket went back to the agent (null)");
        $.ret($.nul(this.sockT));
      });
      $.do($.get(this.IT, I_SOCK, $.l(0)));
    });
  },

  /** req.pipe(dest): one destination per source. */
  incPipeCheckedFn(): number {
    return this.fn("incPipeChecked", [this.incRef(), this.outRef()], [], (f, $) => {
      $.if($.notNull($.get(this.IT, I_PIPE, $.l(0))), () => {
        this.fenceErr($, "piping an IncomingMessage into a second destination");
        $.ret();
      });
      $.run(this.incPipeFn(), $.l(0), $.l(1));
    });
  },

  resStatusGetFn(): number {
    return this.fn("resStatusGet", [this.resRef()], [F64], (f, $) => $.do($.get(this.RT, R_STATUS, $.l(0))));
  },

  resStatusSetFn(): number {
    return this.fn("resStatusSet", [this.resRef(), F64], [], (f, $) => $.set(this.RT, R_STATUS, $.l(0), $.l(1)));
  },

  /** res.statusMessage — undefined until set or written (fenced: the
   * static type reads a string). */
  resStatusMsgGetFn(): number {
    return this.fn("resStatusMsgGet", [this.resRef()], [this.strRef], (f, $) => {
      $.if($.isNull($.get(this.RT, R_STATUSMSG, $.l(0))), () => {
        this.fenceErr($, "reading 'statusMessage' before it is set (undefined)");
        $.ret($.nul(this.strT));
      });
      $.do($.get(this.RT, R_STATUSMSG, $.l(0)));
    });
  },

  resStatusMsgSetFn(): number {
    return this.fn("resStatusMsgSet", [this.resRef(), this.strRef], [], (f, $) => $.set(this.RT, R_STATUSMSG, $.l(0), $.l(1)));
  },

  resSetHeaderStrFn(): number {
    return this.fn("resSetHeaderStr", [this.outRef(), this.strRef, this.strRef], [], (f, $) => {
      $.run(this.setHeaderFn(), $.l(0), $.l(1), this.hvStrNew($, $.l(2)));
    });
  },

  resSetHeaderNumFn(): number {
    return this.fn("resSetHeaderNum", [this.outRef(), this.strRef, F64], [], (f, $) => {
      $.run(this.setHeaderFn(), $.l(0), $.l(1), this.hvNumNew($, $.l(2)));
    });
  },

  /** getHeader for the typed surface's `number | string | undefined`:
   * (out, name) -> 0 undefined, 1 string, 2 number; an array value (set
   * through a dynamic value) is fenced (-1, the error pending). The
   * value itself is read with resHeaderStrFn / resHeaderNumFn. */
  resGetHeaderKindFn(): number {
    return this.fn("resGetHeaderKind", [this.outRef(), this.strRef], [I32], (f, $) => {
      const V = f.local(this.ref(this.hvT));
      $.put(V, $.call(this.getHeaderFn(), $.l(0), $.l(1)));
      $.if($.isNull($.l(V)), () => $.ret($.i(0)));
      $.if($.eq($.get(this.hvT, V_KIND, $.l(V)), $.i(2)), () => {
        this.fenceErr($, "reading a header set to an array through the typed getHeader");
        $.ret($.i(-1));
      });
      $.do($.sel(I32, $.eq($.get(this.hvT, V_KIND, $.l(V)), $.i(0)), $.i(1), $.i(2)));
    });
  },

  resHeaderStrFn(): number {
    return this.fn("resHeaderStr", [this.outRef(), this.strRef], [this.strRef], (f, $) => {
      $.do($.get(this.hvT, V_STR, $.call(this.getHeaderFn(), $.l(0), $.l(1))));
    });
  },

  resHeaderNumFn(): number {
    return this.fn("resHeaderNum", [this.outRef(), this.strRef], [F64], (f, $) => {
      $.do($.get(this.hvT, V_NUM, $.call(this.getHeaderFn(), $.l(0), $.l(1))));
    });
  },

  headersSentFn(): number {
    return this.fn("headersSent", [this.outRef()], [I32], (f, $) => $.do($.notNull($.get(this.OT, O_HEADER, $.l(0)))));
  },

  outDestroyedFn(): number {
    return this.fn("outDestroyed", [this.outRef()], [I32], (f, $) => $.do($.get(this.OT, O_DESTROYED, $.l(0))));
  },

  outFinishedFn(): number {
    return this.fn("outFinished", [this.outRef()], [I32], (f, $) => $.do($.get(this.OT, O_FINISHED, $.l(0))));
  },

  outCorkedFn(): number {
    return this.fn("outCorked", [this.outRef()], [I32], (f, $) => $.do($.get(this.OT, O_CORKED, $.l(0))));
  },

  /** The lowered `end(cb)` registers its callback first; it is held here
   * for the end call that follows (which registers it where Node's end
   * does). */
  resPendingEndCbFn(): number {
    return this.fn("resPendingEndCb", [this.resRef(), this.vclosRef], [], (f, $) => $.set(this.RT, R_PENDCB, $.l(0), $.l(1)));
  },

  resTakeEndCbFn(): number {
    return this.fn("resTakeEndCb", [this.resRef()], [this.vclosRef], (f, $) => {
      const CB = f.local(EQ_REF);
      $.put(CB, $.get(this.RT, R_PENDCB, $.l(0)));
      $.set(this.RT, R_PENDCB, $.l(0), $.nul(EQ_HEAP));
      $.do($.sel(this.vclosRef, $.isNull($.l(CB)), $.nul(this.deps.voidClos().clos), $.cast(this.deps.voidClos().clos, $.l(CB))));
    });
  },

  /** The typed writeHead(status, reason, ...)'s prefix: the reason is
   * held for the writeHead call that follows, which runs Node's checks
   * before it takes it. */
  resWriteHeadReasonFn(): number {
    return this.fn("resWriteHeadReason", [this.resRef(), F64, this.strRef], [], (f, $) => $.set(this.RT, R_PENDREASON, $.l(0), $.l(2)));
  },

  /** The held reason (null = none), cleared. */
  resTakeReasonFn(): number {
    return this.fn("resTakeReason", [this.resRef()], [this.strRef], (f, $) => {
      const M = f.local(this.strRef);
      $.put(M, $.get(this.RT, R_PENDREASON, $.l(0)));
      $.set(this.RT, R_PENDREASON, $.l(0), $.nul(this.strT));
      $.do($.l(M));
    });
  },

  resWriteHeadStatusFn(): number {
    return this.fn("resWriteHeadStatus", [this.resRef(), F64], [], (f, $) => {
      $.run(this.writeHeadFn(), $.l(0), $.l(1), $.call(this.resTakeReasonFn(), $.l(0)), $.i(0), $.nul(this.hentArrT), $.i(0));
    });
  },

  /** A headers list from parallel names / values (an object literal). */
  resWriteHeadNVFn(): number {
    return this.fn("resWriteHeadNV", [this.resRef(), F64, I32, this.ref(this.strArrT), this.ref(this.strArrT)], [], (f, $) => {
      const [R, SC, N, NAMES, VALUES] = [0, 1, 2, 3, 4];
      const L = f.local(this.ref(this.hentArrT));
      const I = f.local(I32);
      $.put(L, $.anew(this.hentArrT, $.l(N)));
      $.for(I, $.i(0), $.l(N), () => {
        const name = $.aget(this.strArrT, $.l(NAMES), $.l(I));
        $.aset(this.hentArrT, $.l(L), $.l(I), $.new_(this.hentT, name, name, this.hvStrNew($, $.aget(this.strArrT, $.l(VALUES), $.l(I)))));
      });
      $.run(this.writeHeadFn(), $.l(R), $.l(SC), $.call(this.resTakeReasonFn(), $.l(R)), $.i(1), $.l(L), $.l(N));
    });
  },

  /** A headers list from flat [name, value, ...] pairs; `kind` 1 is a
   * record (an object), 2 the flat array form (its odd length is Node's
   * ERR_INVALID_ARG_VALUE). */
  resWriteHeadPairsFn(): number {
    return this.fn("resWriteHeadPairs", [this.resRef(), F64, I32, this.ref(this.strArrT), I32], [], (f, $) => {
      const [R, SC, N, PAIRS, KIND] = [0, 1, 2, 3, 4];
      const L = f.local(this.ref(this.hentArrT));
      const I = f.local(I32);
      $.if($.both($.eq($.l(KIND), $.i(2)), $.ne($.and($.l(N), $.i(1)), $.i(0))), () => {
        $.run(this.writeHeadOddFn(), $.l(R), $.l(SC), $.l(PAIRS), $.l(N));
        $.ret();
      });
      $.put(L, $.anew(this.hentArrT, $.shrU($.l(N), $.i(1))));
      $.for(I, $.i(0), $.shrU($.l(N), $.i(1)), () => {
        const name = $.aget(this.strArrT, $.l(PAIRS), $.shl($.l(I), $.i(1)));
        $.aset(this.hentArrT, $.l(L), $.l(I), $.new_(this.hentT, name, name, this.hvStrNew($, $.aget(this.strArrT, $.l(PAIRS), $.add($.shl($.l(I), $.i(1)), $.i(1))))));
      });
      $.run(this.writeHeadFn(), $.l(R), $.l(SC), $.call(this.resTakeReasonFn(), $.l(R)), $.l(KIND), $.l(L), $.shrU($.l(N), $.i(1)));
    });
  },

  /** writeHead(status, oddArray): the status checks and statusMessage,
   * then ERR_INVALID_ARG_VALUE('headers', obj) — before the statusMessage
   * character check when headers were set, after it (in _storeHeader)
   * when not. The array is rendered by util.inspect (the emitter's
   * inspectStrArr) and cut as the error's message builder cuts it. */
  writeHeadOddFn(): number {
    return this.fn("writeHeadOdd", [this.resRef(), F64, this.ref(this.strArrT), I32], [], (f, $) => {
      const [R, SC, ARR, N] = [0, 1, 2, 3];
      // Run writeHead's own checks up to the headers (they throw first).
      $.run(this.writeHeadFn(), $.l(R), $.l(SC), $.call(this.resTakeReasonFn(), $.l(R)), $.i(3), $.nul(this.hentArrT), $.i(0));
      $.if($.g(this.deps.excKind()), () => $.ret());
      $.run(this.invalidHeadersArgFn(), $.call(this.deps.inspectStrArr(), $.l(ARR), $.l(N)));
    });
  },

  /** throw new ERR_INVALID_ARG_VALUE('headers', value) from the value's
   * inspection: longer than 128 code units, it is cut to 128 and '...'
   * (lib/internal/errors.js). */
  invalidHeadersArgFn(): number {
    return this.fn("invalidHeadersArg", [this.strRef], [], (f, $) => {
      const S = f.local(this.strRef);
      $.put(S, $.l(0));
      $.if($.gt($.alen($.l(S)), $.i(128)), () => $.put(S, this.cat($, $.call(this.substrFn(), $.l(S), $.i(0), $.i(128)), this.lit($, "..."))));
      this.throwErr($, "%TypeError", this.cat($, this.lit($, "The argument 'headers' is invalid. Received "), $.l(S)), "ERR_INVALID_ARG_VALUE");
    });
  },

  agentField(name: string): number {
    const m: Record<string, number> = {
      keepAlive: A_KEEPALIVE,
      keepAliveMsecs: A_KAMSECS,
      maxSockets: A_MAXSOCKETS,
      maxFreeSockets: A_MAXFREE,
      maxTotalSockets: A_MAXTOTAL,
      totalSocketCount: A_TOTAL,
      fifo: A_FIFO,
      defaultPort: A_DEFPORT,
      protocol: A_PROTOCOL,
      requests: A_REQUESTS,
      sockets: A_SOCKETS,
      freeSockets: A_FREE,
    };
    const f = m[name];
    if (f === undefined) throw new Error(`agentField: ${name}`);
    return f;
  },

  incReadableEndedFn(): number {
    return this.incEndedFn();
  },

  /** kOutHeaders' entries (null = none) and their count. */
  outHeadersListFn(): number {
    return this.fn("outHeadersList", [this.outRef()], [this.ref(this.hentArrT)], (f, $) => $.do($.get(this.OT, O_HDRS, $.l(0))));
  },

  outHeadersCountFn(): number {
    return this.fn("outHeadersCount", [this.outRef()], [I32], (f, $) => $.do($.get(this.OT, O_HDRS_N, $.l(0))));
  },
} satisfies ThisType<HttpBuilder> & PartMethods;

declare module "../http.js" {
  interface HttpBuilder {
    fenceErr: (typeof httpbSurfacePart)["fenceErr"];
    serverRequireHostFn: (typeof httpbSurfacePart)["serverRequireHostFn"];
    serverJoinDupFn: (typeof httpbSurfacePart)["serverJoinDupFn"];
    serverOnRequestFn: (typeof httpbSurfacePart)["serverOnRequestFn"];
    incUrlFn: (typeof httpbSurfacePart)["incUrlFn"];
    incMethodFn: (typeof httpbSurfacePart)["incMethodFn"];
    incHttpVersionFn: (typeof httpbSurfacePart)["incHttpVersionFn"];
    incVersionPartFn: (typeof httpbSurfacePart)["incVersionPartFn"];
    incFlagFn: (typeof httpbSurfacePart)["incFlagFn"];
    incHeaderStaticFn: (typeof httpbSurfacePart)["incHeaderStaticFn"];
    incStatusCheckFn: (typeof httpbSurfacePart)["incStatusCheckFn"];
    incStatusFn: (typeof httpbSurfacePart)["incStatusFn"];
    incStatusMessageFn: (typeof httpbSurfacePart)["incStatusMessageFn"];
    incRawHeadersFn: (typeof httpbSurfacePart)["incRawHeadersFn"];
    incHeaderPairsStaticFn: (typeof httpbSurfacePart)["incHeaderPairsStaticFn"];
    incSocketFn: (typeof httpbSurfacePart)["incSocketFn"];
    incPipeCheckedFn: (typeof httpbSurfacePart)["incPipeCheckedFn"];
    resStatusGetFn: (typeof httpbSurfacePart)["resStatusGetFn"];
    resStatusSetFn: (typeof httpbSurfacePart)["resStatusSetFn"];
    resStatusMsgGetFn: (typeof httpbSurfacePart)["resStatusMsgGetFn"];
    resStatusMsgSetFn: (typeof httpbSurfacePart)["resStatusMsgSetFn"];
    resSetHeaderStrFn: (typeof httpbSurfacePart)["resSetHeaderStrFn"];
    resSetHeaderNumFn: (typeof httpbSurfacePart)["resSetHeaderNumFn"];
    resGetHeaderKindFn: (typeof httpbSurfacePart)["resGetHeaderKindFn"];
    resHeaderStrFn: (typeof httpbSurfacePart)["resHeaderStrFn"];
    resHeaderNumFn: (typeof httpbSurfacePart)["resHeaderNumFn"];
    headersSentFn: (typeof httpbSurfacePart)["headersSentFn"];
    outDestroyedFn: (typeof httpbSurfacePart)["outDestroyedFn"];
    outFinishedFn: (typeof httpbSurfacePart)["outFinishedFn"];
    outCorkedFn: (typeof httpbSurfacePart)["outCorkedFn"];
    resPendingEndCbFn: (typeof httpbSurfacePart)["resPendingEndCbFn"];
    resTakeEndCbFn: (typeof httpbSurfacePart)["resTakeEndCbFn"];
    resWriteHeadReasonFn: (typeof httpbSurfacePart)["resWriteHeadReasonFn"];
    resTakeReasonFn: (typeof httpbSurfacePart)["resTakeReasonFn"];
    resWriteHeadStatusFn: (typeof httpbSurfacePart)["resWriteHeadStatusFn"];
    resWriteHeadNVFn: (typeof httpbSurfacePart)["resWriteHeadNVFn"];
    resWriteHeadPairsFn: (typeof httpbSurfacePart)["resWriteHeadPairsFn"];
    writeHeadOddFn: (typeof httpbSurfacePart)["writeHeadOddFn"];
    invalidHeadersArgFn: (typeof httpbSurfacePart)["invalidHeadersArgFn"];
    agentField: (typeof httpbSurfacePart)["agentField"];
    incReadableEndedFn: (typeof httpbSurfacePart)["incReadableEndedFn"];
    outHeadersListFn: (typeof httpbSurfacePart)["outHeadersListFn"];
    outHeadersCountFn: (typeof httpbSurfacePart)["outHeadersCountFn"];
  }
}
