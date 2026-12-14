/* HttpBuilder part: the HTTP parser's own calls
 * (src/node_http_parser.cc): new and initialize, Execute and Finish
 * with their error objects, the consumed-stream reader, and pause.
 *
 * Installed on HttpBuilder.prototype by installPart (http.ts). */
import { A, type X } from "../asm.js";
import { I32 } from "../module.js";
import { NET_SOCK_HTTP } from "../netb/layout.js";
import { HPE_NAMES, HPE_OK, HPE_PAUSED_UPGRADE, HPE_USER } from "../llhttpb/constants.js";
import {
  EQ_HEAP,
  EQ_REF,
  LL,
  P_URL,
  P_STATUSMSG,
  P_NFIELDS,
  P_NVALUES,
  P_HNREAD,
  P_HPAIRS,
  P_MAXHDR,
  P_HDRSDONE,
  P_FLUSHED,
  P_LASTSTART,
  P_GOTEXC,
  P_CONNS,
  P_FREED,
  P_CURBUF,
  P_ONEXECUTE,
  P_DRAINS,
} from "./layout.js";
import type { HttpBuilder } from "../http.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const httpbParserPart = {
  /** `new HTTPParser()` then cleanParser (the FreeList's constructor). */
  parserNewFn(): number {
    return this.fn("parserNew", [], [this.parserRef()], (f, $) => {
      const P = f.local(this.parserRef());
      const PT = this.PT;
      const c = f.c;
      // llhttp fields (llhttp_init fills them for real in initialize).
      c.i32Const(0); // _index
      c.i32Const(-1); // _span_pos0
      c.i32Const(0); // _span_cb0
      c.i32Const(0); // error
      c.refNull(this.strT); // reason
      c.i32Const(0); // error_pos
      c.i32Const(0); // _current
      c.i64Const(0n); // content_length
      for (let i = LL.type; i <= LL.initial_message_completed; i++) c.i32Const(0);
      this.deps.pushStrLit(c, ""); // P_URL
      this.deps.pushStrLit(c, ""); // P_STATUSMSG
      $.do($.anew(this.strArrT, $.i(32)), $.anew(this.strArrT, $.i(32)));
      c.i32Const(0); // P_NFIELDS
      c.i32Const(0); // P_NVALUES
      c.i32Const(0); // P_HNREAD
      c.i32Const(0); // P_HPAIRS
      c.i32Const(16384); // P_MAXHDR
      c.i32Const(0); // P_HDRSDONE
      c.i32Const(0); // P_FLUSHED
      c.f64Const(0); // P_LASTSTART
      c.i32Const(0); // P_GOTEXC
      c.i32Const(0); // P_CHUNKEXT
      c.refNull(EQ_HEAP); // P_CONNS
      c.i32Const(0); // P_INALL
      c.i32Const(0); // P_INACTIVE
      $.do($.anew(this.strArrT, $.i(0)));
      c.i32Const(0); // P_JSHDRS_N
      this.deps.pushStrLit(c, ""); // P_JSURL
      c.refNull(this.sockT); // P_SOCK
      c.refNull(this.incT()); // P_INCOMING
      c.refNull(EQ_HEAP); // P_OUTGOING
      c.i32Const(2000); // P_MAXPAIRS (MAX_HEADER_PAIRS)
      c.i32Const(0); // P_CONSUMED
      c.refNull(EQ_HEAP); // P_CONN
      c.i32Const(-1); // P_JOINDUP (null)
      c.i32Const(0); // P_FREED
      c.globalGet(this.g().parserSeq); // P_SEQ
      c.refNull(this.deps.bytesType()); // P_CURBUF
      c.i32Const(0); // P_ONEXECUTE
      c.i32Const(0); // P_DRAINS
      c.structNew(PT);
      c.localSet(P);
      $.gput(this.g().parserSeq, $.add($.g(this.g().parserSeq), $.i(1)));
      $.do($.l(P));
    });
  },

  /** parser.initialize(type, resource, maxHeaderSize (0 = the default),
   * lenient (none), connectionsList) — Parser::Initialize. */
  parserInitFn(): number {
    return this.fn("parserInit", [this.parserRef(), I32, EQ_REF], [], (f, $) => {
      const [P, TYPE, CONNS] = [0, 1, 2];
      const PT = this.PT;
      $.run(this.ll.initFn(), $.l(P), $.l(TYPE));
      $.set(PT, P_HNREAD, $.l(P), $.i(0));
      $.set(PT, P_URL, $.l(P), this.lit($, ""));
      $.set(PT, P_STATUSMSG, $.l(P), this.lit($, ""));
      $.set(PT, P_NFIELDS, $.l(P), $.i(0));
      $.set(PT, P_NVALUES, $.l(P), $.i(0));
      $.set(PT, P_FLUSHED, $.l(P), $.i(0));
      $.set(PT, P_GOTEXC, $.l(P), $.i(0));
      $.set(PT, P_FREED, $.l(P), $.i(0));
      $.set(PT, P_HDRSDONE, $.l(P), $.i(0));
      $.set(PT, P_MAXHDR, $.l(P), $.i(16384));
      $.set(PT, P_HPAIRS, $.l(P), $.i(0));
      $.if($.notNull($.l(CONNS)), () => {
        $.set(PT, P_CONNS, $.l(P), $.l(CONNS));
        $.set(PT, P_LASTSTART, $.l(P), $.call(this.deps.now()));
        $.run(this.connsAddFn(), $.l(P));
        $.run(this.connsPushFn(), $.l(P), $.i(1));
      }, () => $.set(PT, P_CONNS, $.l(P), $.nul(EQ_HEAP)));
    });
  },

  parseErrGlobal(): number {
    if (this.parseErrG === null) {
      const errT = this.deps.errType();
      this.parseErrG = this.mb.addGlobal(this.errRef, true, (w) => {
        w.u8(0xd0);
        w.sleb(errT);
      });
    }
    return this.parseErrG;
  },

  /** The parse error object: Error("Parse Error") with code and reason;
   * prepareError then makes the message "Parse Error: <reason>" (its
   * bytesParsed / rawPacket / reason properties are S088's). */
  parseError($: A, P: number, ERR: number): X {
    return () => {
      const CODE = $.local(this.strRef);
      const REASON = $.local(this.strRef);
      const I = $.local(I32);
      $.put(REASON, $.get(this.PT, LL.reason, $.l(P)));
      $.if($.eq($.l(ERR), $.i(HPE_USER)), () => {
        // "HPE_XXX:reason" — the code before the colon.
        $.put(I, $.call(this.indexOfFn(), $.l(REASON), $.i(58), $.i(0)));
        $.put(CODE, $.call(this.substrFn(), $.l(REASON), $.i(0), $.l(I)));
        $.put(REASON, $.call(this.substrFn(), $.l(REASON), $.add($.l(I), $.i(1)), $.alen($.l(REASON))));
      }, () => {
        $.put(CODE, this.lit($, "HPE_INTERNAL"));
        for (const [n, name] of HPE_NAMES) $.if($.eq($.l(ERR), $.i(n)), () => $.put(CODE, this.lit($, name)));
      });
      this.deps.newError($.c, "%Error", "Error", () => {
        this.cat($, this.lit($, "Parse Error: "), $.l(REASON))();
      }, (c) => c.localGet(CODE));
    };
  },

  /** Parser::Execute(data, len) as parser.execute(buffer) answers it. */
  executeFn(): number {
    return this.fn("execute", [this.parserRef(), this.bytesRef], [I32], (f, $) => {
      const [P, D] = [0, 1];
      const PT = this.PT;
      const ERR = f.local(I32);
      const NREAD = f.local(I32);
      const BT = this.deps.bytesType();
      const base = $.get(BT, 1, $.l(D));
      const len = $.get(BT, 2, $.l(D));
      $.set(PT, P_CURBUF, $.l(P), $.l(D));
      $.set(PT, P_GOTEXC, $.l(P), $.i(0));
      $.put(ERR, $.call(this.ll.executeFn(), $.l(P), $.get(BT, 0, $.l(D)), base, $.add(base, len)));
      $.put(NREAD, len);
      $.if($.ne($.l(ERR), $.i(HPE_OK)), () => {
        $.put(NREAD, $.sub($.get(PT, LL.error_pos, $.l(P)), base));
        $.if($.eq($.l(ERR), $.i(HPE_PAUSED_UPGRADE)), () => {
          $.put(ERR, $.i(HPE_OK));
          $.run(this.ll.resumeAfterUpgradeFn(), $.l(P));
        });
      });
      $.set(PT, P_CURBUF, $.l(P), $.nul(BT));
      $.if($.get(PT, P_GOTEXC, $.l(P)), () => $.ret($.i(-1)));
      $.if($.both($.not($.get(PT, LL.upgrade, $.l(P))), $.ne($.l(ERR), $.i(HPE_OK))), () => {
        $.gput(this.parseErrGlobal(), this.parseError($, P, ERR));
        $.ret($.i(-2));
      });
      $.do($.l(NREAD));
    });
  },

  /** Parser::Finish -> 0 (nothing), -1 (exception), -2 (parse error). */
  finishFn(): number {
    return this.fn("finish", [this.parserRef()], [I32], (f, $) => {
      const P = 0;
      const PT = this.PT;
      const ERR = f.local(I32);
      $.set(PT, P_GOTEXC, $.l(P), $.i(0));
      $.put(ERR, $.call(this.ll.finishFn(this.onMessageCompleteFn()), $.l(P)));
      $.if($.get(PT, P_GOTEXC, $.l(P)), () => $.ret($.i(-1)));
      $.if($.both($.not($.get(PT, LL.upgrade, $.l(P))), $.ne($.l(ERR), $.i(HPE_OK))), () => {
        $.gput(this.parseErrGlobal(), this.parseError($, P, ERR));
        $.ret($.i(-2));
      });
      $.do($.i(0));
    });
  },

  /** Parser::OnStreamRead for a consumed server socket: Execute, then the
   * kOnExecute callback through MakeCallback; this is a top-level callback
   * (no scope around it), so every MakeCallback inside drains the queues. */
  consumedReadFn(): number {
    return this.fn("consumedRead", [this.sockRef, this.bytesRef], [], (f, $) => {
      const [S, D] = [0, 1];
      const P = f.local(this.parserRef());
      const R = f.local(I32);
      const BT = this.deps.bytesType();
      const ST = NET_SOCK_HTTP;
      $.put(P, $.cast(this.PT, $.get(this.sockT, ST.S_PARSER, $.l(S))));
      $.if($.eq($.get(BT, 2, $.l(D)), $.i(0)), () => $.ret());
      $.set(this.PT, P_DRAINS, $.l(P), $.i(1));
      $.put(R, $.call(this.executeFn(), $.l(P), $.l(D)));
      $.if($.eq($.l(R), $.i(-1)), () => {
        $.set(this.PT, P_DRAINS, $.l(P), $.i(0));
        $.ret();
      });
      $.if($.not($.get(this.PT, P_ONEXECUTE, $.l(P))), () => {
        $.set(this.PT, P_DRAINS, $.l(P), $.i(0));
        $.ret();
      });
      $.set(this.PT, P_CURBUF, $.l(P), $.l(D));
      $.run(this.onParserExecuteFn(), $.l(P), $.l(R));
      $.set(this.PT, P_CURBUF, $.l(P), $.nul(BT));
      this.makeCallbackDrain($, P);
      $.set(this.PT, P_DRAINS, $.l(P), $.i(0));
    });
  },

  /** parser.pause() / resume() */
  parserPause($: A, P: X, on: boolean): void {
    $.run(on ? this.ll.pauseFn() : this.ll.resumeFn(), P);
  },
} satisfies ThisType<HttpBuilder> & PartMethods;

declare module "../http.js" {
  interface HttpBuilder {
    parserNewFn: (typeof httpbParserPart)["parserNewFn"];
    parserInitFn: (typeof httpbParserPart)["parserInitFn"];
    parseErrGlobal: (typeof httpbParserPart)["parseErrGlobal"];
    parseError: (typeof httpbParserPart)["parseError"];
    executeFn: (typeof httpbParserPart)["executeFn"];
    finishFn: (typeof httpbParserPart)["finishFn"];
    consumedReadFn: (typeof httpbParserPart)["consumedReadFn"];
    parserPause: (typeof httpbParserPart)["parserPause"];
  }
}
