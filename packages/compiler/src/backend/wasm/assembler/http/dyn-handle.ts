/* Assembler part: INC-29 U2, the checked-dynamic HANDLE surface of
 * node:http: key reads, writes and method calls on a boxed
 * IncomingMessage, ServerResponse, ClientRequest, Server or Agent, its
 * dyn listeners, and the module object's own keys.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { DK, DYN_NUM, DYN_REF } from "../../dynb/layout.js";
import { HttpBuilder } from "../../http.js";
import { ENC_NAMES as HTTP_ENC_NAMES, ENC_NONE, ENC_UTF8 } from "../../httpb/encodings.js";
import { HL } from "../../httpb/lists.js";
import type { X } from "../../asm.js";
import { emitFlatCast } from "../../stringsb/flat.js";
import { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import { EQ_REF } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const httpDynHandlePart = {
  /** `(d, key) -> dyn` — an http handle's property read (tags 3..6). */
  httpHandleKeyGetFn(): number {
    const dynRefT = this.dyn.dynRef();
    return this.httpFn("keyGet", [dynRefT, this.strRef], [dynRefT], (f, $) => {
      const [D, KEY] = [0, 1];
      const h = this.http;
      const INC = f.local(h.incRef());
      const RES = f.local(h.resRef());
      const Q = f.local(h.creqRef());
      const AG = f.local(h.agentRef());
      const S = f.local(this.strRef);
      const tag = this.dynTag($, $.l(D));
      const is = (k: string): X => this.streqX($, $.l(KEY), this.httpLit($, k));
      const ref = $.get(this.dyn.dynT(), DYN_REF, $.l(D));
      const strOrNull = (s: X): X => () => {
        $.put(S, s);
        $.do($.sel(dynRefT, $.isNull($.l(S)), $.g(this.dyn.nullGlobal()), this.boxStrX($, $.l(S))));
      };
      $.if($.deq(tag, $.d(3)), () => {
        $.put(INC, $.cast(h.incT(), ref));
        const i = $.l(INC);
        $.if(is("method"), () => $.ret(strOrNull($.get(h.incT(), h.incMethodField, i))));
        $.if(is("url"), () => $.ret(this.boxStrX($, $.call(h.incUrlFn(), i))));
        $.if(is("statusCode"), () => $.ret($.sel(dynRefT, $.lt($.get(h.incT(), h.incStatusField, i), $.i(0)), $.g(this.dyn.nullGlobal()), this.boxNumX($, $.call(h.incStatusFn(), i)))));
        $.if(is("statusMessage"), () => $.ret(strOrNull($.get(h.incT(), h.incStatusMsgField, i))));
        $.if(is("headers"), () => $.ret($.call(this.httpIncHeadersFn(), i)));
        $.if(is("httpVersion"), () => $.ret(this.boxStrX($, $.call(h.incHttpVersionFn(), i))));
        $.if(is("httpVersionMajor"), () => $.ret(this.boxNumX($, $.call(h.incVersionPartFn(true), i))));
        $.if(is("httpVersionMinor"), () => $.ret(this.boxNumX($, $.call(h.incVersionPartFn(false), i))));
        $.if(is("complete"), () => $.ret(this.boxBoolX($, $.call(h.incFlagFn("complete"), i))));
        $.if(is("aborted"), () => $.ret(this.boxBoolX($, $.call(h.incFlagFn("aborted"), i))));
        $.if(is("readable"), () => $.ret(this.boxBoolX($, $.call(h.incReadableFn(), i))));
        $.if(is("destroyed"), () => $.ret(this.boxBoolX($, $.call(h.incDestroyedFn(), i))));
        $.if(is("readableEnded"), () => $.ret(this.boxBoolX($, $.call(h.incReadableEndedFn(), i))));
        $.if(is("req"), () => {
          $.if($.isNull($.get(h.incT(), h.incReqField, i)), () => $.ret($.g(this.dyn.undefinedGlobal())));
          $.ret(this.boxHandleX($, 5, $.get(h.incT(), h.incReqField, i)));
        });
        $.if(is("rawHeaders"), () => {
          // One array per message, as Node's rawHeaders property is.
          const cached = $.get(h.incT(), h.incRawDynField, i);
          $.if($.notNull(cached), () => $.ret($.cast(this.dyn.dynT(), cached)));
          const T = $.local({ kind: "ref", nullable: true, typeIndex: h.strArrT });
          const V = $.local(this.dyn.arrRef());
          const J = $.local(I32);
          const R = $.local(dynRefT);
          $.put(T, $.call(h.incRawHeadersFn(), i));
          $.put(V, $.raw((c) => this.dyn.pushNewArr(c)));
          $.for(J, $.i(0), $.alen($.l(T)), () => $.run(this.dyn.arrPush(), $.l(V), this.boxStrX($, $.aget(h.strArrT, $.l(T), $.l(J)))));
          $.put(R, $.raw((c) => this.dyn.boxArr(c, (x) => x.localGet(V))));
          $.set(h.incT(), h.incRawDynField, i, $.l(R));
          $.ret($.l(R));
        });
      });
      $.if($.deq(tag, $.d(4)), () => {
        $.put(RES, $.cast(h.resT(), ref));
        const r = $.l(RES);
        $.if(is("statusCode"), () => $.ret(this.boxNumX($, $.call(h.resStatusGetFn(), r))));
        $.if(is("statusMessage"), () => {
          $.put(S, $.get(h.resT(), h.resStatusMsgField, r));
          $.ret($.sel(dynRefT, $.isNull($.l(S)), $.g(this.dyn.undefinedGlobal()), this.boxStrX($, $.l(S))));
        });
        $.if(is("headersSent"), () => $.ret(this.boxBoolX($, $.call(h.headersSentFn(), r))));
        $.if($.or(is("writableEnded"), is("finished")), () => $.ret(this.boxBoolX($, $.call(h.outFinishedFn(), r))));
        $.if(is("writableFinished"), () => $.ret(this.boxBoolX($, $.call(h.outWritableFinishedFn(), r))));
        $.if(is("writableCorked"), () => $.ret(this.boxNumX($, $.i2d($.call(h.outCorkedFn(), r)))));
        $.if(is("writableLength"), () => $.ret(this.boxNumX($, $.i2d($.call(h.outWritableLengthFn(), r)))));
        $.if(is("writableNeedDrain"), () => $.ret(this.boxBoolX($, $.call(h.outNeedDrainGetterFn(), r))));
        $.if(is("destroyed"), () => $.ret(this.boxBoolX($, $.call(h.outDestroyedFn(), r))));
        $.if(is("req"), () => $.ret(this.boxHandleX($, 3, $.get(h.resT(), h.resReqField, r))));
      });
      $.if($.deq(tag, $.d(5)), () => {
        $.put(Q, $.cast(h.creqT(), ref));
        const q = $.l(Q);
        $.if(is("destroyed"), () => $.ret(this.boxBoolX($, $.call(h.outDestroyedFn(), q))));
        $.if($.or(is("writableEnded"), is("finished")), () => $.ret(this.boxBoolX($, $.call(h.outFinishedFn(), q))));
        $.if(is("headersSent"), () => $.ret(this.boxBoolX($, $.call(h.headersSentFn(), q))));
        $.if(is("method"), () => $.ret(this.boxStrX($, $.get(h.creqT(), h.creqMethodField, q))));
        $.if(is("path"), () => $.ret(this.boxStrX($, $.get(h.creqT(), h.creqPathField, q))));
        $.if(is("host"), () => $.ret(this.boxStrX($, $.get(h.creqT(), h.creqHostField, q))));
        $.if(is("protocol"), () => $.ret(this.boxStrX($, $.get(h.creqT(), h.creqProtocolField, q))));
        $.if(is("reusedSocket"), () => $.ret(this.boxBoolX($, $.get(h.creqT(), h.creqReusedField, q))));
      });
      $.if($.deq(tag, $.d(6)), () => {
        $.put(AG, $.cast(h.agentT(), ref));
        const a = $.l(AG);
        const AT = h.agentT();
        $.if(is("maxSockets"), () => $.ret(this.boxNumX($, $.get(AT, h.agentField("maxSockets"), a))));
        $.if(is("maxFreeSockets"), () => $.ret(this.boxNumX($, $.get(AT, h.agentField("maxFreeSockets"), a))));
        $.if(is("maxTotalSockets"), () => $.ret(this.boxNumX($, $.get(AT, h.agentField("maxTotalSockets"), a))));
        $.if(is("totalSocketCount"), () => $.ret(this.boxNumX($, $.get(AT, h.agentField("totalSocketCount"), a))));
        $.if(is("keepAliveMsecs"), () => $.ret(this.boxNumX($, $.get(AT, h.agentField("keepAliveMsecs"), a))));
        $.if(is("keepAlive"), () => $.ret(this.boxBoolX($, $.get(AT, h.agentField("keepAlive"), a))));
        $.if(is("defaultPort"), () => $.ret(this.boxNumX($, $.get(AT, h.agentField("defaultPort"), a))));
        $.if(is("protocol"), () => $.ret(this.boxStrX($, $.get(AT, h.agentField("protocol"), a))));
        $.if(is("scheduling"), () => $.ret(this.boxStrX($, $.sel(this.strRef, $.get(AT, h.agentField("fifo"), a), this.httpLit($, "fifo"), this.httpLit($, "lifo")))));
        $.if(is("sockets"), () => $.ret($.call(this.httpAgentTableFn(h.agentField("sockets"), 1), a)));
        $.if(is("freeSockets"), () => $.ret($.call(this.httpAgentTableFn(h.agentField("freeSockets"), 1), a)));
        $.if(is("requests"), () => $.ret($.call(this.httpAgentTableFn(h.agentField("requests"), 5), a)));
      });
      this.emitFenceFatal($.c, (c2) => {
        this.pushStrLitInto(c2, "reading the property '");
        c2.localGet(KEY);
        c2.call(this.concatHelper());
        this.pushStrLitInto(c2, "' of an http handle is not supported yet");
        c2.call(this.concatHelper());
      }, null);
      $.do($.nul(this.dyn.dynT()));
    });
  },

  /** `(d, key, value)` — an http handle's property write. */
  httpHandleKeySetFn(): number {
    const dynRefT = this.dyn.dynRef();
    return this.httpFn("keySet", [dynRefT, this.strRef, dynRefT], [], (f, $) => {
      const [D, KEY, V] = [0, 1, 2];
      const h = this.http;
      const tag = this.dynTag($, $.l(D));
      const is = (k: string): X => this.streqX($, $.l(KEY), this.httpLit($, k));
      const ref = $.get(this.dyn.dynT(), DYN_REF, $.l(D));
      const num = $.get(this.dyn.dynT(), DYN_NUM, $.l(V));
      const isNum = $.eq(this.dk($, $.l(V)), $.i(DK.NUM));
      const isStr = $.eq(this.dk($, $.l(V)), $.i(DK.STR));
      $.if($.deq(tag, $.d(4)), () => {
        $.if($.both(is("statusCode"), isNum), () => {
          $.run(h.resStatusSetFn(), $.cast(h.resT(), ref), num);
          $.ret();
        });
        $.if($.both(is("statusMessage"), isStr), () => {
          $.run(h.resStatusMsgSetFn(), $.cast(h.resT(), ref), this.dynStr($, $.l(V)));
          $.ret();
        });
      });
      $.if($.deq(tag, $.d(3)), () => {
        $.if($.both(is("url"), isStr), () => {
          $.set(h.incT(), h.incUrlField, $.cast(h.incT(), ref), this.dynStr($, $.l(V)));
          $.ret();
        });
      });
      $.if($.deq(tag, $.d(6)), () => {
        const AT = h.agentT();
        for (const name of ["defaultPort", "maxSockets", "maxFreeSockets", "keepAliveMsecs"]) {
          $.if($.both(is(name), isNum), () => {
            $.set(AT, h.agentField(name), $.cast(AT, ref), num);
            $.ret();
          });
        }
        $.if($.both(is("keepAlive"), $.eq(this.dk($, $.l(V)), $.i(DK.BOOL))), () => {
          $.set(AT, h.agentField("keepAlive"), $.cast(AT, ref), $.dne(num, $.d(0)));
          $.ret();
        });
      });
      this.emitFenceFatal($.c, (c2) => {
        this.pushStrLitInto(c2, "setting the property '");
        c2.localGet(KEY);
        c2.call(this.concatHelper());
        this.pushStrLitInto(c2, "' of an http handle (to this value) is not supported yet");
        c2.call(this.concatHelper());
      }, null);
    });
  },

  /** The dyn closure for a listener on an http list: `kind` is the list's
   * argument (void / data / err / inc / reqres). */
  emitHttpDynListener(c: Code, kind: "void" | "data" | "err" | "inc" | "reqres", fnLocal: number, recvLocal: number): void {
    if (kind === "void" || kind === "data" || kind === "err") {
      this.emitNetDynListener(c, kind, fnLocal, recvLocal);
      return;
    }
    const pair = kind === "inc" ? this.closPairFor([this.http.incRef()], []) : this.closPairFor([this.http.incRef(), this.http.resRef()], []);
    const args: ((c: Code) => void)[] =
      kind === "inc"
        ? [(x) => {
            x.i32Const(DK.HANDLE);
            x.f64Const(3);
            x.localGet(1);
            x.structNew(this.dyn.dynT());
          }]
        : [
            (x) => {
              x.i32Const(DK.HANDLE);
              x.f64Const(3);
              x.localGet(1);
              x.structNew(this.dyn.dynT());
            },
            (x) => {
              x.i32Const(DK.HANDLE);
              x.f64Const(4);
              x.localGet(2);
              x.structNew(this.dyn.dynT());
            },
          ];
    const fn = this.netDynAdapter(kind === "inc" ? "httpInc" : "httpReqRes", pair, args);
    const env = this.netDynEnvT(pair.clos, pair.fn);
    this.mb.declareFuncRef(fn);
    c.refFunc(fn);
    c.localGet(fnLocal);
    c.localGet(recvLocal);
    c.structNew(env);
  },

  httpHandleInvokeFn(method: string): number | null {
    if (this.httpHandleInvokeFns.has(method)) return this.httpHandleInvokeFns.get(method)!;
    const known = [
      "on", "once", "addListener", "prependListener", "pause", "resume", "pipe", "destroy",
      "setHeader", "getHeader", "getHeaders", "getHeaderNames", "hasHeader", "removeHeader", "appendHeader",
      "writeHead", "write", "end", "cork", "uncork", "flushHeaders", "getName",
    ];
    if (!known.includes(method)) {
      this.httpHandleInvokeFns.set(method, null);
      return null;
    }
    const dynRefT = this.dyn.dynRef();
    const arrRefT = this.dyn.arrRef();
    const idx = this.httpFn(`invoke:${method}`, [dynRefT, arrRefT, this.strRef], [dynRefT], (f, $) => {
      const [D, ARGS] = [0, 1];
      const h = this.http;
      const dynT = this.dyn.dynT();
      const ARGC = f.local(I32);
      const A0 = f.local(dynRefT);
      const A1 = f.local(dynRefT);
      const A2 = f.local(dynRefT);
      const L = f.local(EQ_REF);
      const R = f.local(I32);
      const ENC = f.local(I32);
      const NAME = f.local(this.strRef);
      const V = f.local({ kind: "ref", nullable: true, typeIndex: h.hvT });
      const g = this.httpChunkGlobals();
      const errRef: ValType = { kind: "ref", nullable: true, typeIndex: this.exc().errT };
      const ecPair = this.closPairFor([errRef], []);
      const vPair = this.closPairFor([], []);
      const ECB = f.local({ kind: "ref", nullable: true, typeIndex: ecPair.clos });
      const VCB = f.local({ kind: "ref", nullable: true, typeIndex: vPair.clos });
      const tag = this.dynTag($, $.l(D));
      const ref = $.get(dynT, DYN_REF, $.l(D));
      const c = f.c;
      this.dyn.arrLen(c, (x) => x.localGet(ARGS));
      c.localSet(ARGC);
      [A0, A1, A2].forEach((local, i) => {
        $.put(local, $.sel(dynRefT, $.ltU($.i(i), $.l(ARGC)), $.raw((x) => this.dyn.arrOwn(x, (y) => y.localGet(ARGS), (y) => y.i32Const(i), "arg")), $.g(this.dyn.undefinedGlobal())));
      });
      const kindOf = (local: number): X => this.dk($, $.l(local));
      const fenceMsg = (what: string): void => this.httpFence($, this.httpLit($, `${what} is not supported yet`), $.nul(dynT));
      const notFn = (): void => {
        this.emitSetCellError(c, "%TypeError", "TypeError", (c2) => {
          c2.localGet(2);
          this.pushStrLitInto(c2, " is not a function");
          c2.call(this.concatHelper());
        }, null);
        $.ret($.nul(dynT));
      };
      const strArg = (local: number, value: string): X => $.andThen($.eq(kindOf(local), $.i(DK.STR)), this.streqX($, this.dynStr($, $.l(local)), this.httpLit($, value)));
      /** A write / end callback (err) -> the dyn function, null = none. */
      const ecbOf = (local: number): void => {
        $.put(ECB, $.nul(ecPair.clos));
        $.if($.eq(kindOf(local), $.i(DK.FUNC)), () => {
          this.emitNetDynListener(c, "cb", local, D);
          c.localSet(ECB);
        });
      };
      /** end's callback: the 'finish' listener (no argument) and, for
       * the two calls that pass one, the same function taking the error. */
      const vcbOf = (local: number): void => {
        $.put(VCB, $.nul(vPair.clos));
        $.put(ECB, $.nul(ecPair.clos));
        $.if($.eq(kindOf(local), $.i(DK.FUNC)), () => {
          this.emitNetDynListener(c, "void", local, D);
          c.localSet(VCB);
          this.emitNetDynListener(c, "cb", local, D);
          c.localSet(ECB);
        });
      };
      /** An encoding argument: absent (ENC_NONE) or one Buffer knows. */
      const encOf = (local: number): void => {
        $.put(ENC, $.i(ENC_NONE));
        $.if($.eq(kindOf(local), $.i(DK.STR)), () => {
          $.put(ENC, $.i(-1));
          for (const [id, name] of HTTP_ENC_NAMES) {
            const spellings = name === "utf8" ? ["utf8", "utf-8"] : name === "latin1" ? ["latin1", "binary"] : name === "utf16le" ? ["utf16le", "ucs2", "ucs-2", "utf-16le"] : [name];
            for (const sp of spellings) $.if(strArg(local, sp), () => $.put(ENC, $.i(id)));
          }
          $.if($.eq($.l(ENC), $.i(-1)), () => fenceMsg(`'${method}' with an encoding this tier does not model`));
        });
        void ENC_UTF8;
      };
      const ret = (v: X): void => $.ret(v);
      if (method === "on" || method === "once" || method === "addListener" || method === "prependListener") {
        const once = method === "once" ? 1 : 0;
        const prepend = method === "prependListener" ? 1 : 0;
        $.if($.ne(kindOf(A1), $.i(DK.FUNC)), () => {
          this.emitSetCellError(c, "%TypeError", "TypeError", (c2) => {
            this.pushStrLitInto(c2, `The "listener" argument must be of type function. Received `);
            c2.localGet(A1);
            c2.call(this.dyn.specificType());
            c2.call(this.concatHelper());
          }, "ERR_INVALID_ARG_TYPE");
          ret($.nul(dynT));
        });
        $.if($.ne(kindOf(A0), $.i(DK.STR)), () => fenceMsg(`'${method}' with a non-string event`));
        const add = (owner: X, list: Parameters<HttpBuilder["addFn"]>[0], kind: "void" | "data" | "err" | "inc", after?: () => void): void => {
          this.emitHttpDynListener(c, kind, A1, D);
          c.localSet(L);
          $.run(h.addFn(list), owner, $.l(L), $.i(once), $.i(prepend));
          if (after !== undefined) after();
          ret($.l(D));
        };
        $.if($.deq(tag, $.d(3)), () => {
          const i = $.cast(h.incT(), ref);
          $.if(strArg(A0, "data"), () => add(i, HL.INC_DATA, "data", () => $.run(h.incDataAddedFn(), $.cast(h.incT(), ref))));
          $.if(strArg(A0, "end"), () => add(i, HL.INC_END, "void"));
          $.if(strArg(A0, "close"), () => add(i, HL.INC_CLOSE, "void"));
          $.if(strArg(A0, "error"), () => add(i, HL.INC_ERROR, "err"));
          $.if(strArg(A0, "aborted"), () => add(i, HL.INC_ABORTED, "void"));
        });
        $.if($.or($.deq(tag, $.d(4)), $.deq(tag, $.d(5))), () => {
          const o = $.cast(h.outT(), ref);
          $.if(strArg(A0, "close"), () => add(o, HL.OUT_CLOSE, "void"));
          $.if(strArg(A0, "finish"), () => add(o, HL.OUT_FINISH, "void"));
          $.if(strArg(A0, "error"), () => add(o, HL.OUT_ERROR, "err"));
          $.if(strArg(A0, "drain"), () => add(o, HL.OUT_DRAIN, "void"));
          $.if(strArg(A0, "timeout"), () => add(o, HL.OUT_TIMEOUT, "void"));
          $.if($.both($.deq(tag, $.d(5)), strArg(A0, "response")), () => add($.cast(h.creqT(), ref), HL.CREQ_RESPONSE, "inc"));
        });
        this.emitFenceFatal(c, (c2) => {
          this.pushStrLitInto(c2, `'${method}' for the event '`);
          c2.localGet(A0);
          c2.structGet(dynT, DYN_REF);
          emitFlatCast(c2, this.strType);
          c2.call(this.concatHelper());
          this.pushStrLitInto(c2, "' on an http handle is not supported yet");
          c2.call(this.concatHelper());
        }, null);
        ret($.nul(dynT));
      } else if (method === "pause" || method === "resume") {
        $.if($.deq(tag, $.d(3)), () => {
          $.run(method === "pause" ? h.incPauseFn() : h.incResumeFn(), $.cast(h.incT(), ref));
          ret($.l(D));
        });
        notFn();
      } else if (method === "pipe") {
        $.if($.deq(tag, $.d(3)), () => {
          $.if($.both($.eq(kindOf(A0), $.i(DK.HANDLE)), $.or($.deq(this.dynTag($, $.l(A0)), $.d(4)), $.deq(this.dynTag($, $.l(A0)), $.d(5)))), () => {
            $.run(h.incPipeCheckedFn(), $.cast(h.incT(), ref), $.cast(h.outT(), $.get(dynT, DYN_REF, $.l(A0))));
            $.if($.g(this.exc().kindG), () => ret($.nul(dynT)));
            ret($.l(A0));
          });
          fenceMsg("pipe into this destination");
        });
        notFn();
      } else if (method === "destroy") {
        $.if($.not($.or($.eq(kindOf(A0), $.i(DK.UNDEF)), $.eq(kindOf(A0), $.i(DK.NULL)))), () => fenceMsg("destroy(err) on an http handle"));
        $.if($.deq(tag, $.d(3)), () => {
          $.run(h.incDestroyFn(), $.cast(h.incT(), ref), $.nul(this.exc().errT));
          ret($.l(D));
        });
        $.if($.deq(tag, $.d(4)), () => {
          $.run(h.outDestroyFn(), $.cast(h.outT(), ref), $.nul(this.exc().errT));
          ret($.l(D));
        });
        $.if($.deq(tag, $.d(5)), () => {
          $.run(h.clientDestroyFn(), $.cast(h.creqT(), ref), $.nul(this.exc().errT));
          ret($.l(D));
        });
        $.if($.deq(tag, $.d(6)), () => {
          $.run(h.agentDestroyFn(), $.cast(h.agentT(), ref));
          ret($.g(this.dyn.undefinedGlobal()));
        });
        notFn();
      } else if (method === "getName") {
        $.if($.deq(tag, $.d(6)), () => {
          $.put(NAME, $.call(this.httpAgentGetNameFn(), $.l(A0)));
          $.if($.g(this.exc().kindG), () => ret($.nul(dynT)));
          ret(this.boxStrX($, $.l(NAME)));
        });
        notFn();
      } else {
        // OutgoingMessage members: ServerResponse (4) and ClientRequest (5).
        $.if($.not($.or($.deq(tag, $.d(4)), $.deq(tag, $.d(5)))), () => notFn());
        const o = $.cast(h.outT(), ref);
        const pend = (): void => {
          $.if($.g(this.exc().kindG), () => ret($.nul(dynT)));
        };
        if (method === "setHeader" || method === "appendHeader") {
          $.put(NAME, $.call(this.httpNameArgFn(), $.l(A0)));
          pend();
          $.put(V, $.call(this.httpDynToHvFn(), $.l(A1)));
          pend();
          $.run(method === "setHeader" ? h.setHeaderFn() : h.appendHeaderFn(), o, $.l(NAME), $.l(V));
          pend();
          ret($.l(D));
        } else if (method === "getHeader") {
          $.put(NAME, $.call(this.httpNameStrictFn(), $.l(A0)));
          pend();
          ret($.call(this.httpHvToDynFn(), $.call(h.getHeaderFn(), o, $.l(NAME))));
        } else if (method === "hasHeader") {
          $.put(NAME, $.call(this.httpNameStrictFn(), $.l(A0)));
          pend();
          ret(this.boxBoolX($, $.call(h.hasHeaderFn(), o, $.l(NAME))));
        } else if (method === "removeHeader") {
          $.put(NAME, $.call(this.httpNameStrictFn(), $.l(A0)));
          pend();
          $.run(h.removeHeaderFn(), o, $.l(NAME));
          pend();
          ret($.g(this.dyn.undefinedGlobal()));
        } else if (method === "getHeaders") {
          ret($.call(this.httpGetHeadersFn(), o));
        } else if (method === "getHeaderNames") {
          const ARR = $.local(this.dyn.arrRef());
          const I = $.local(I32);
          const LST = $.local({ kind: "ref", nullable: true, typeIndex: h.hentArrT });
          $.put(ARR, $.raw((x) => this.dyn.pushNewArr(x)));
          $.put(LST, $.call(h.outHeadersListFn(), o));
          $.if($.notNull($.l(LST)), () => {
            $.for(I, $.i(0), $.call(h.outHeadersCountFn(), o), () => {
              $.run(this.dyn.arrPush(), $.l(ARR), this.boxStrX($, $.get(h.hentT, 0, $.aget(h.hentArrT, $.l(LST), $.l(I)))));
            });
          });
          ret($.raw((x) => this.dyn.boxArr(x, (y) => y.localGet(ARR))));
        } else if (method === "writeHead") {
          $.if($.deq(tag, $.d(5)), () => notFn());
          $.run(this.httpDynWriteHeadFn(), $.cast(h.resT(), ref), $.l(A0), $.l(A1), $.l(A2));
          pend();
          ret($.l(D));
        } else if (method === "write") {
          // write(chunk[, encoding][, callback])
          $.if($.eq(kindOf(A1), $.i(DK.FUNC)), () => {
            ecbOf(A1);
            $.put(ENC, $.i(ENC_NONE));
          }, () => {
            encOf(A1);
            ecbOf(A2);
          });
          $.if($.not($.call(this.httpDynChunkArgFn(false), $.l(A0))), () => ret($.nul(dynT)));
          $.put(R, $.call(h.outWriteFn(), o, $.g(g.s), $.g(g.b), $.l(ENC), $.l(ECB)));
          pend();
          ret(this.boxBoolX($, $.l(R)));
        } else if (method === "end") {
          // end([chunk][, encoding][, callback])
          $.if($.eq(kindOf(A0), $.i(DK.FUNC)), () => {
            vcbOf(A0);
            $.put(A0, $.g(this.dyn.undefinedGlobal()));
            $.put(ENC, $.i(ENC_NONE));
          }, () => {
            $.if($.eq(kindOf(A1), $.i(DK.FUNC)), () => {
              vcbOf(A1);
              $.put(ENC, $.i(ENC_NONE));
            }, () => {
              encOf(A1);
              vcbOf(A2);
            });
          });
          $.if($.not($.call(this.httpDynChunkArgFn(true), $.l(A0))), () => ret($.nul(dynT)));
          $.run(h.outEndXFn(), o, $.g(g.s), $.g(g.b), $.l(ENC), $.l(VCB), $.l(ECB));
          pend();
          ret($.l(D));
        } else if (method === "cork" || method === "uncork") {
          $.run(method === "cork" ? h.outCorkFn() : h.outUncorkFn(), o);
          pend();
          ret($.g(this.dyn.undefinedGlobal()));
        } else if (method === "flushHeaders") {
          $.run(h.outFlushHeadersFn(), o);
          pend();
          ret($.g(this.dyn.undefinedGlobal()));
        } else {
          notFn();
        }
      }
      $.do($.nul(dynT));
    });
    this.httpHandleInvokeFns.set(method, idx);
    return idx;
  },

  /** The handle surface the dyn builder reaches in an http module: tags 3..6
   * route to http's, 1 and 2 to node:net's. */
  httpTopKeyGetFn(): number {
    const dynRefT = this.dyn.dynRef();
    return this.httpFn("topKeyGet", [dynRefT, this.strRef], [dynRefT], (f, $) => {
      $.if($.dge(this.dynTag($, $.l(0)), $.d(3)), () => $.ret($.call(this.httpHandleKeyGetFn(), $.l(0), $.l(1))));
      $.do($.call(this.netHandleKeyGetFn(), $.l(0), $.l(1)));
    });
  },

  httpTopKeySetFn(): number {
    const dynRefT = this.dyn.dynRef();
    return this.httpFn("topKeySet", [dynRefT, this.strRef, dynRefT], [], (f, $) => {
      $.if($.dge(this.dynTag($, $.l(0)), $.d(3)), () => {
        $.run(this.httpHandleKeySetFn(), $.l(0), $.l(1), $.l(2));
        $.ret();
      });
      this.emitFenceFatal($.c, (c2) => this.pushStrLitInto(c2, "setting a property on a net handle is not supported yet"), null);
    });
  },

  httpTopInvokeFn(method: string): number {
    const dynRefT = this.dyn.dynRef();
    const arrRefT = this.dyn.arrRef();
    return this.httpFn(`topInvoke:${method}`, [dynRefT, arrRefT, this.strRef], [dynRefT], (f, $) => {
      const hInv = this.httpHandleInvokeFn(method);
      const nInv = this.netHandleInvokeFn(method);
      $.if($.dge(this.dynTag($, $.l(0)), $.d(3)), () => {
        if (hInv !== null) $.ret($.call(hInv, $.l(0), $.l(1), $.l(2)));
        else {
          this.emitFenceFatal($.c, (c2) => this.pushStrLitInto(c2, `'${method}' on an http handle is not supported yet`), null);
          $.ret($.nul(this.dyn.dynT()));
        }
      });
      if (nInv !== null) $.do($.call(nInv, $.l(0), $.l(1), $.l(2)));
      else {
        this.emitFenceFatal($.c, (c2) => this.pushStrLitInto(c2, `'${method}' on a net handle is not supported yet`), null);
        $.do($.nul(this.dyn.dynT()));
      }
    });
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    httpHandleKeyGetFn: (typeof httpDynHandlePart)["httpHandleKeyGetFn"];
    httpHandleKeySetFn: (typeof httpDynHandlePart)["httpHandleKeySetFn"];
    emitHttpDynListener: (typeof httpDynHandlePart)["emitHttpDynListener"];
    httpHandleInvokeFn: (typeof httpDynHandlePart)["httpHandleInvokeFn"];
    httpTopKeyGetFn: (typeof httpDynHandlePart)["httpTopKeyGetFn"];
    httpTopKeySetFn: (typeof httpDynHandlePart)["httpTopKeySetFn"];
    httpTopInvokeFn: (typeof httpDynHandlePart)["httpTopInvokeFn"];
  }
}
