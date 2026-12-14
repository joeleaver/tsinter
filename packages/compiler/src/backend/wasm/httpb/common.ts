/* HttpBuilder part: lib/_http_common.js: the parser's JS callbacks
 * (parserOnHeadersComplete, parserOnBody, parserOnMessageComplete),
 * the method names, freeParser and unconsume.
 *
 * Installed on HttpBuilder.prototype by installPart (http.ts). */
import { I32 } from "../module.js";
import { NET_SOCK_HTTP, NET_SRV_HTTP } from "../netb/layout.js";
import { HTTP_REQUEST } from "../llhttpb/constants.js";
import {
  EQ_HEAP,
  EQ_REF,
  I_MAJOR,
  I_MINOR,
  I_COMPLETE,
  I_URL,
  I_METHOD,
  I_STATUS,
  I_STATUSMSG,
  I_UPGRADE,
  I_DUMPED,
  I_SKIP,
  I_JOINDUP,
  C_PARSER,
  H_JOINDUP,
  LL,
  P_STATUSMSG,
  P_JSHDRS,
  P_JSHDRS_N,
  P_JSURL,
  P_SOCK,
  P_INCOMING,
  P_OUTGOING,
  P_MAXPAIRS,
  P_CONSUMED,
  P_CONN,
  P_JOINDUP,
  P_FREED,
  P_ONEXECUTE,
} from "./layout.js";
import { ALL_METHODS } from "./tables.js";
import type { HttpBuilder } from "../http.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const httpbCommonPart = {
  /* ── lib/_http_common.js ──────────────────────────────────────────── */

  /** parserOnHeadersComplete(...) -> parser.onIncoming(incoming,
   * shouldKeepAlive); `headers` / `url` null = read parser._headers /
   * parser._url. */
  parserOnHeadersCompleteFn(): number {
    return this.fn("parserOnHeadersComplete", [this.parserRef(), this.ref(this.strArrT), this.strRef, I32], [I32], (f, $) => {
      const [P, H0, U0, KEEP] = [0, 1, 2, 3];
      const PT = this.PT;
      const IT = this.incT();
      const H = f.local(this.ref(this.strArrT));
      const HN = f.local(I32);
      const URL = f.local(this.strRef);
      const INC = f.local(this.incRef());
      const S = f.local(this.sockRef);
      const N = f.local(I32);
      const MAJ = f.local(I32);
      const MIN = f.local(I32);
      const V = f.local(this.srvRef);
      const JD = f.local(I32);
      $.put(S, $.get(PT, P_SOCK, $.l(P)));
      $.if($.isNull($.l(H0)), () => {
        $.put(H, $.get(PT, P_JSHDRS, $.l(P)));
        $.put(HN, $.get(PT, P_JSHDRS_N, $.l(P)));
        $.set(PT, P_JSHDRS, $.l(P), $.anew(this.strArrT, $.i(0)));
        $.set(PT, P_JSHDRS_N, $.l(P), $.i(0));
      }, () => {
        $.put(H, $.l(H0));
        $.put(HN, $.alen($.l(H0)));
      });
      $.if($.isNull($.l(U0)), () => {
        $.put(URL, $.get(PT, P_JSURL, $.l(P)));
        $.set(PT, P_JSURL, $.l(P), this.lit($, ""));
      }, () => $.put(URL, $.l(U0)));
      $.put(INC, $.call(this.incNewFn(), $.l(S)));
      $.set(PT, P_INCOMING, $.l(P), $.l(INC));
      $.put(MAJ, $.get(PT, LL.http_major, $.l(P)));
      $.put(MIN, $.get(PT, LL.http_minor, $.l(P)));
      $.set(IT, I_MAJOR, $.l(INC), $.l(MAJ));
      $.set(IT, I_MINOR, $.l(INC), $.l(MIN));
      // joinDuplicateHeaders = socket?.server?.joinDuplicateHeaders || parser.joinDuplicateHeaders
      $.put(JD, $.i(0));
      $.if($.notNull($.l(S)), () => {
        $.put(V, $.get(this.sockT, NET_SOCK_HTTP.S_SERVER, $.l(S)));
        $.if($.andThen($.notNull($.l(V)), $.notNull($.get(this.srvT, NET_SRV_HTTP.V_HTTP, $.l(V)))), () => {
          $.put(JD, $.eq($.get(this.hsrvT(), H_JOINDUP, $.cast(this.hsrvT(), $.get(this.srvT, NET_SRV_HTTP.V_HTTP, $.l(V)))), $.i(1)));
        });
      });
      $.if($.not($.l(JD)), () => $.put(JD, $.eq($.get(PT, P_JOINDUP, $.l(P)), $.i(1))));
      $.set(IT, I_JOINDUP, $.l(INC), $.l(JD));
      $.set(IT, I_URL, $.l(INC), $.l(URL));
      $.set(IT, I_UPGRADE, $.l(INC), $.get(PT, LL.upgrade, $.l(P)));
      $.put(N, $.l(HN));
      $.if($.gt($.get(PT, P_MAXPAIRS, $.l(P)), $.i(0)), () => {
        $.if($.gt($.l(N), $.get(PT, P_MAXPAIRS, $.l(P))), () => $.put(N, $.get(PT, P_MAXPAIRS, $.l(P))));
      });
      $.run(this.addHeaderLinesFn(), $.l(INC), $.l(H), $.l(HN), $.l(N));
      $.if($.eq($.get(PT, LL.type, $.l(P)), $.i(HTTP_REQUEST)), () => {
        $.set(IT, I_METHOD, $.l(INC), $.call(this.methodNameFn(), $.get(PT, LL.method, $.l(P))));
      }, () => {
        $.set(IT, I_STATUS, $.l(INC), $.get(PT, LL.status_code, $.l(P)));
        $.set(IT, I_STATUSMSG, $.l(INC), $.get(PT, P_STATUSMSG, $.l(P)));
      });
      // parser.onIncoming(incoming, shouldKeepAlive)
      $.if($.notNull($.get(PT, P_CONN, $.l(P))), () => {
        $.ret($.call(this.parserOnIncomingFn(), $.cast(this.connT(), $.get(PT, P_CONN, $.l(P))), $.l(INC), $.l(KEEP)));
      });
      $.do($.call(this.parserOnIncomingClientFn(), $.l(P), $.l(INC), $.l(KEEP)));
    });
  },

  /** allMethods[method] */
  methodNameFn(): number {
    return this.fn("methodName", [I32], [this.strRef], (f, $) => {
      ALL_METHODS.forEach((m, i) => $.if($.eq($.l(0), $.i(i)), () => $.ret(this.lit($, m))));
      $.trap();
    });
  },

  /** parserOnBody(b) */
  parserOnBodyFn(): number {
    return this.fn("parserOnBody", [this.parserRef(), this.bytesRef], [], (f, $) => {
      const [P, B] = [0, 1];
      const INC = f.local(this.incRef());
      $.put(INC, $.get(this.PT, P_INCOMING, $.l(P)));
      $.if($.or($.isNull($.l(INC)), $.get(this.incT(), I_SKIP, $.l(INC))), () => $.ret());
      $.if($.not($.get(this.incT(), I_DUMPED, $.l(INC))), () => {
        $.if($.not($.call(this.incPushFn(), $.l(INC), $.l(B))), () => {
          this.excReturn($);
          $.run(this.readStopFn(), $.get(this.PT, P_SOCK, $.l(P)));
        });
      });
    });
  },

  /** parserOnMessageComplete() */
  parserOnMessageCompleteFn(): number {
    return this.fn("parserOnMessageComplete", [this.parserRef()], [], (f, $) => {
      const P = 0;
      const PT = this.PT;
      const INC = f.local(this.incRef());
      const IT = this.incT();
      $.put(INC, $.get(PT, P_INCOMING, $.l(P)));
      $.if($.andThen($.notNull($.l(INC)), $.not($.get(IT, I_SKIP, $.l(INC)))), () => {
        $.set(IT, I_COMPLETE, $.l(INC), $.i(1));
        $.if($.gt($.get(PT, P_JSHDRS_N, $.l(P)), $.i(0)), () => {
          $.run(this.addHeaderLinesFn(), $.l(INC), $.get(PT, P_JSHDRS, $.l(P)), $.get(PT, P_JSHDRS_N, $.l(P)), $.get(PT, P_JSHDRS_N, $.l(P)));
          $.set(PT, P_JSHDRS, $.l(P), $.anew(this.strArrT, $.i(0)));
          $.set(PT, P_JSHDRS_N, $.l(P), $.i(0));
          $.set(PT, P_JSURL, $.l(P), this.lit($, ""));
        });
        $.run(this.incPushNullFn(), $.l(INC));
        this.excReturn($);
      });
      $.run(this.readStartFn(), $.get(PT, P_SOCK, $.l(P)));
    });
  },

  /** freeParser(parser, req, socket): unconsume, remove from the
   * connections list, cleanParser, back to the FreeList. */
  freeParserFn(): number {
    return this.fn("freeParser", [this.parserRef(), EQ_REF, this.sockRef], [], (f, $) => {
      const [P, REQ, S] = [0, 1, 2];
      const PT = this.PT;
      $.if($.notNull($.l(P)), () => {
        $.if($.get(PT, P_CONSUMED, $.l(P)), () => $.run(this.unconsumeHandleFn(), $.get(PT, P_SOCK, $.l(P))));
        // parser.remove(): is_being_freed_, and out of the connections list.
        $.set(PT, P_FREED, $.l(P), $.i(1));
        $.run(this.connsRemoveFn(), $.l(P));
        // cleanParser
        $.set(PT, P_JSHDRS, $.l(P), $.anew(this.strArrT, $.i(0)));
        $.set(PT, P_JSHDRS_N, $.l(P), $.i(0));
        $.set(PT, P_JSURL, $.l(P), this.lit($, ""));
        $.set(PT, P_SOCK, $.l(P), $.nul(this.sockT));
        $.set(PT, P_INCOMING, $.l(P), $.nul(this.incT()));
        $.set(PT, P_OUTGOING, $.l(P), $.nul(EQ_HEAP));
        $.set(PT, P_MAXPAIRS, $.l(P), $.i(2000));
        $.set(PT, P_ONEXECUTE, $.l(P), $.i(0));
        $.set(PT, P_CONSUMED, $.l(P), $.i(0));
        $.set(PT, P_CONN, $.l(P), $.nul(EQ_HEAP));
        $.set(PT, P_JOINDUP, $.l(P), $.i(-1));
      });
      $.if($.notNull($.l(REQ)), () => {
        $.if($.test(this.creqT(), $.l(REQ)), () => $.set(this.creqT(), C_PARSER, $.cast(this.creqT(), $.l(REQ)), $.nul(PT)));
      });
      $.if($.notNull($.l(S)), () => $.set(this.sockT, NET_SOCK_HTTP.S_PARSER, $.l(S), $.nul(EQ_HEAP)));
    });
  },

  /** parser.unconsume(): the handle's reads go back to the socket. */
  unconsumeHandleFn(): number {
    return this.fn("unconsumeHandle", [this.sockRef], [], (f, $) => {
      $.if($.notNull($.l(0)), () => $.set(this.sockT, NET_SOCK_HTTP.S_CONSUMED, $.l(0), $.i(0)));
    });
  },
} satisfies ThisType<HttpBuilder> & PartMethods;

declare module "../http.js" {
  interface HttpBuilder {
    parserOnHeadersCompleteFn: (typeof httpbCommonPart)["parserOnHeadersCompleteFn"];
    methodNameFn: (typeof httpbCommonPart)["methodNameFn"];
    parserOnBodyFn: (typeof httpbCommonPart)["parserOnBodyFn"];
    parserOnMessageCompleteFn: (typeof httpbCommonPart)["parserOnMessageCompleteFn"];
    freeParserFn: (typeof httpbCommonPart)["freeParserFn"];
    unconsumeHandleFn: (typeof httpbCommonPart)["unconsumeHandleFn"];
  }
}
