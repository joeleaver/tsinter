/* Assembler part: INC-29 U2, the helpers of node:http's checked-dynamic
 * HANDLE surface: the dyn boxing shorthands, header values and names,
 * writeHead, chunks, the agent option, timeouts, and the header and
 * agent tables a handle exposes.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { DK, DYN_KIND, DYN_NUM, DYN_REF } from "../../dynb/layout.js";
import { ENC_NONE } from "../../httpb/encodings.js";
import { A, Fn, type X } from "../../asm.js";
import { F64, I32, type ValType } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const httpDynHelpersPart = {
  /* ── INC-29 U2 — the checked-dynamic HANDLE surface of node:http ─────
   * IncomingMessage (3), ServerResponse (4), ClientRequest (5) and
   * Agent (6) box by reference like U1's Socket (1) and Server (2); the
   * members the corpus reaches are Node's, every other property, method
   * or event a named Error (SEMANTICS.md S088 (f), S087 (f)'s stance). */

  /** Declare and build one helper function with the asm layer. */
  httpFn(name: string, params: ValType[], results: ValType[], build: (f: Fn, $: A) => void): number {
    const hit = this.httpFns.get(name);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType(params, results), `%w.http.dyn.${name}`);
    this.httpFns.set(name, idx);
    const f = new Fn(params.length);
    build(f, new A(f));
    this.mb.setBody(idx, f.locals, f.c.bytes());
    return idx;
  },

  /** A named fence ("<what> is not supported yet"): ends the program
   * (GH #86); the `ret` after it is dead code. */
  httpFence($: A, what: X, ret?: X): void {
    this.emitFenceFatal($.c, () => what(), null);
    $.ret(ret);
  },

  /** The dyn value's kind tag. */
  dk($: A, d: X): X {
    return $.get(this.dyn.dynT(), DYN_KIND, d);
  },

  dynTag($: A, d: X): X {
    return $.get(this.dyn.dynT(), DYN_NUM, d);
  },

  dynStr($: A, d: X): X {
    return $.flatCast(this.strType, $.get(this.dyn.dynT(), DYN_REF, d));
  },

  boxStrX($: A, s: X): X {
    return () => this.dyn.boxStr($.c, () => s());
  },

  boxNumX($: A, n: X): X {
    return () => this.dyn.boxNum($.c, () => n());
  },

  boxBoolX($: A, b: X): X {
    return () => this.dyn.boxBool($.c, () => b());
  },

  boxHandleX($: A, tag: number, ref: X): X {
    return $.new_(this.dyn.dynT(), $.i(DK.HANDLE), $.d(tag), ref);
  },

  /** `(hv) -> dyn` — a header value as it was set. */
  httpHvToDynFn(): number {
    const dynRefT = this.dyn.dynRef();
    return this.httpFn("hvToDyn", [{ kind: "ref", nullable: true, typeIndex: this.http.hvT }], [dynRefT], (f, $) => {
      const HT = this.http.hvT;
      const V = f.local(this.dyn.arrRef());
      const I = f.local(I32);
      $.if($.isNull($.l(0)), () => $.ret($.g(this.dyn.undefinedGlobal())));
      $.if($.eq($.get(HT, 0, $.l(0)), $.i(0)), () => $.ret(this.boxStrX($, $.get(HT, 1, $.l(0)))));
      $.if($.eq($.get(HT, 0, $.l(0)), $.i(1)), () => $.ret(this.boxNumX($, $.get(HT, 2, $.l(0)))));
      $.put(V, $.raw((c) => this.dyn.pushNewArr(c)));
      $.for(I, $.i(0), $.get(HT, 4, $.l(0)), () => {
        $.run(this.dyn.arrPush(), $.l(V), $.call(this.httpHvToDynFn(), $.aget(this.http.hvArrT, $.cast(this.http.hvArrT, $.get(HT, 3, $.l(0))), $.l(I))));
      });
      $.do($.raw((c) => this.dyn.boxArr(c, (x) => x.localGet(V))));
    });
  },

  /** `(dyn, name) -> hv` — a header value from a dynamic value: a string,
   * a number, an array of them; undefined -> null (the validator's
   * undefined); anything else fenced (the error pending, null). */
  httpDynToHvFn(): number {
    const HT = this.http.hvT;
    return this.httpFn("dynToHv", [this.dyn.dynRef()], [{ kind: "ref", nullable: true, typeIndex: HT }], (f, $) => {
      const D = 0;
      const ARR = f.local({ kind: "ref", nullable: true, typeIndex: this.http.hvArrT });
      const N = f.local(I32);
      const I = f.local(I32);
      const E = f.local({ kind: "ref", nullable: true, typeIndex: HT });
      const k = this.dk($, $.l(D));
      $.if($.eq(k, $.i(DK.UNDEF)), () => $.ret($.nul(HT)));
      $.if($.eq(k, $.i(DK.STR)), () => $.ret(this.http.hvStrNew($, this.dynStr($, $.l(D)))));
      $.if($.eq(k, $.i(DK.NUM)), () => $.ret(this.http.hvNumNew($, $.get(this.dyn.dynT(), DYN_NUM, $.l(D)))));
      $.if($.eq(k, $.i(DK.ARR)), () => {
        $.put(N, $.raw((c) => this.dyn.arrLen(c, (x) => this.dyn.arrPayload(x, (y) => y.localGet(D)))));
        $.put(ARR, $.anew(this.http.hvArrT, $.l(N)));
        $.for(I, $.i(0), $.l(N), () => {
          $.put(E, $.call(this.httpDynToHvFn(), $.raw((c) => this.dyn.arrGet(c, (x) => this.dyn.arrPayload(x, (y) => y.localGet(D)), (x) => x.localGet(I)))));
          $.if($.g(this.exc().kindG), () => $.ret($.nul(HT)));
          $.if($.isNull($.l(E)), () => this.httpFence($, this.httpLit($, "an undefined element in a header value array"), $.nul(HT)));
          $.aset(this.http.hvArrT, $.l(ARR), $.l(I), $.l(E));
        });
        $.ret($.new_(HT, $.i(2), $.nul(this.strType), $.d(0), $.l(ARR), $.l(N)));
      });
      this.httpFence($, this.httpLit($, "a header value that is not a string, a number or an array of them"), $.nul(HT));
    });
  },

  httpLit($: A, s: string): X {
    return () => this.pushStrLitInto($.c, s);
  },

  /** A string argument for a header name: String(value) for the token
   * check's message, the string itself when it is one. Answers null with
   * Node's ERR_INVALID_HTTP_TOKEN pending for a non-string. */
  httpNameArgFn(): number {
    return this.httpFn("nameArg", [this.dyn.dynRef()], [this.strRef], (f, $) => {
      $.if($.eq(this.dk($, $.l(0)), $.i(DK.STR)), () => $.ret(this.dynStr($, $.l(0))));
      this.emitSetCellError($.c, "%TypeError", "TypeError", (c2) => {
        this.pushStrLitInto(c2, 'Header name must be a valid HTTP token ["');
        c2.localGet(0);
        c2.call(this.dyn.toStr());
        c2.call(this.concatHelper());
        this.pushStrLitInto(c2, '"]');
        c2.call(this.concatHelper());
      }, "ERR_INVALID_HTTP_TOKEN");
      $.ret($.nul(this.strType));
    });
  },

  /** validateString(name, 'name') for getHeader / hasHeader /
   * removeHeader: ERR_INVALID_ARG_TYPE for a non-string. */
  httpNameStrictFn(): number {
    return this.httpFn("nameStrict", [this.dyn.dynRef()], [this.strRef], (f, $) => {
      $.if($.eq(this.dk($, $.l(0)), $.i(DK.STR)), () => $.ret(this.dynStr($, $.l(0))));
      this.emitSetCellError($.c, "%TypeError", "TypeError", (c2) => {
        this.pushStrLitInto(c2, 'The "name" argument must be of type string. Received ');
        c2.localGet(0);
        c2.call(this.dyn.specificType());
        c2.call(this.concatHelper());
      }, "ERR_INVALID_ARG_TYPE");
      $.ret($.nul(this.strType));
    });
  },

  httpHdrGlobals(): { kind: number; n: number } {
    this.httpHdrKindG ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
    this.httpHdrNG ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
    return { kind: this.httpHdrKindG, n: this.httpHdrNG };
  },

  httpDynHeadersFn(): number {
    const hentArrRef: ValType = { kind: "ref", nullable: true, typeIndex: this.http.hentArrT };
    return this.httpFn("dynHeaders", [this.dyn.dynRef()], [hentArrRef], (f, $) => {
      const D = 0;
      const g = this.httpHdrGlobals();
      const L = f.local(hentArrRef);
      const N = f.local(I32);
      const I = f.local(I32);
      const NAME = f.local(this.strRef);
      const V = f.local({ kind: "ref", nullable: true, typeIndex: this.http.hvT });
      const EL = f.local(this.dyn.dynRef());
      const objT = this.dyn.objT();
      const k = this.dk($, $.l(D));
      $.gput(g.kind, $.i(0));
      $.gput(g.n, $.i(0));
      $.if($.eq(k, $.i(DK.OBJ)), () => {
        // for (const key of ObjectKeys(obj)): own enumerable keys in order
        $.put(N, $.raw((c) => {
          this.dyn.objPayload(c, (x) => x.localGet(D));
          c.structGet(objT, 0);
        }));
        $.put(L, $.anew(this.http.hentArrT, $.l(N)));
        $.for(I, $.i(0), $.l(N), () => {
          const entry = $.raw((c) => {
            this.dyn.objPayload(c, (x) => x.localGet(D));
            c.structGet(objT, 1);
            c.localGet(I);
            c.arrayGet(this.dyn.entriesArrayType());
          });
          $.put(NAME, $.get(this.dyn.entryT(), 0, entry));
          $.put(EL, $.get(this.dyn.entryT(), 1, entry));
          // An undefined value reaches validateHeaderValue (setHeader /
          // _storeHeader): an $hv null.
          $.put(V, $.call(this.httpDynToHvFn(), $.l(EL)));
          $.if($.g(this.exc().kindG), () => $.ret($.nul(this.http.hentArrT)));
          $.aset(this.http.hentArrT, $.l(L), $.l(I), $.new_(this.http.hentT, $.l(NAME), $.l(NAME), $.l(V)));
        });
        $.gput(g.kind, $.i(1));
        $.gput(g.n, $.l(N));
        $.ret($.l(L));
      });
      $.if($.eq(k, $.i(DK.ARR)), () => {
        $.put(N, $.raw((c) => this.dyn.arrLen(c, (x) => this.dyn.arrPayload(x, (y) => y.localGet(D)))));
        const at = (i: X): X => $.raw((c) => this.dyn.arrGet(c, (x) => this.dyn.arrPayload(x, (y) => y.localGet(D)), () => i()));
        $.if($.andThen($.gt($.l(N), $.i(0)), $.eq(this.dk($, at($.i(0))), $.i(DK.ARR))), () =>
          this.httpFence($, this.httpLit($, "writeHead with an array of [name, value] arrays"), $.nul(this.http.hentArrT)),
        );
        $.if($.ne($.and($.l(N), $.i(1)), $.i(0)), () => {
          $.gput(g.kind, $.i(3));
          $.gput(g.n, $.l(N));
          $.ret($.nul(this.http.hentArrT));
        });
        $.put(L, $.anew(this.http.hentArrT, $.shrU($.l(N), $.i(1))));
        $.for(I, $.i(0), $.shrU($.l(N), $.i(1)), () => {
          $.put(EL, at($.shl($.l(I), $.i(1))));
          // A falsy name is skipped by writeHead's append loop; a TRUTHY
          // non-string one meets Node's token check (GH #86 review:
          // Node's ERR_INVALID_HTTP_TOKEN, catchable — String(name) in
          // its text); a falsy non-string one is fenced.
          const ek = this.dk($, $.l(EL));
          const truthyNonStr = $.or(
            $.or($.eq(ek, $.i(DK.OBJ)), $.eq(ek, $.i(DK.ARR))),
            $.or(
              $.andThen($.eq(ek, $.i(DK.BOOL)), $.dne(this.dynTag($, $.l(EL)), $.d(0))),
              $.andThen($.eq(ek, $.i(DK.NUM)), $.and($.dne(this.dynTag($, $.l(EL)), $.d(0)), $.deq(this.dynTag($, $.l(EL)), this.dynTag($, $.l(EL))))),
            ),
          );
          $.if(truthyNonStr, () => {
            $.drop($.call(this.httpNameArgFn(), $.l(EL)));
            $.ret($.nul(this.http.hentArrT));
          });
          $.if($.ne(this.dk($, $.l(EL)), $.i(DK.STR)), () =>
            this.httpFence($, this.httpLit($, "a header name that is not a string in a headers array"), $.nul(this.http.hentArrT)),
          );
          $.put(NAME, this.dynStr($, $.l(EL)));
          $.put(V, $.call(this.httpDynToHvFn(), at($.add($.shl($.l(I), $.i(1)), $.i(1)))));
          $.if($.g(this.exc().kindG), () => $.ret($.nul(this.http.hentArrT)));
          $.aset(this.http.hentArrT, $.l(L), $.l(I), $.new_(this.http.hentT, $.l(NAME), $.l(NAME), $.l(V)));
        });
        $.gput(g.kind, $.i(2));
        $.gput(g.n, $.shrU($.l(N), $.i(1)));
        $.ret($.l(L));
      });
      // null / undefined / a primitive or function with no own keys.
      $.if($.or($.or($.eq(k, $.i(DK.UNDEF)), $.eq(k, $.i(DK.NULL))), $.or($.or($.eq(k, $.i(DK.NUM)), $.eq(k, $.i(DK.BOOL))), $.eq(k, $.i(DK.FUNC)))), () => $.ret($.nul(this.http.hentArrT)));
      this.httpFence($, this.httpLit($, "writeHead with this headers value"), $.nul(this.http.hentArrT));
    });
  },

  /** res.writeHead(status, [reason], [headers]) over dynamic arguments
   * (the static writeHead(status, dyn) too: a string is the reason). */
  httpDynWriteHeadFn(): number {
    const dynRefT = this.dyn.dynRef();
    return this.httpFn("dynWriteHead", [this.http.resRef(), dynRefT, dynRefT, dynRefT], [], (f, $) => {
      const [R, SC, A1, A2] = [0, 1, 2, 3];
      const g = this.httpHdrGlobals();
      const REASON = f.local(this.strRef);
      const HD = f.local(dynRefT);
      const L = f.local({ kind: "ref", nullable: true, typeIndex: this.http.hentArrT });
      // GH #86 review: a string, boolean, null or undefined status code
      // that is not a valid code after ToInt32(ToNumber(·)) meets Node's
      // own checks (headers already sent, then the RangeError naming
      // String(code)), catchable; one that IS valid (Node takes "200")
      // and every other kind stay the fence.
      const sk = this.dk($, $.l(SC));
      $.if($.or($.or($.eq(sk, $.i(DK.STR)), $.eq(sk, $.i(DK.BOOL))), $.or($.eq(sk, $.i(DK.NULL)), $.eq(sk, $.i(DK.UNDEF)))), () => {
        const n = $.raw((c) => {
          c.localGet(SC);
          c.call(this.jsToNumberHelper());
          c.call(this.toInt32Helper());
        });
        $.if($.or($.lt(n, $.i(100)), $.gt(n, $.i(999))), () => {
          $.run(this.http.writeHeadBadStatusFn(), $.l(R), $.raw((c) => {
            c.localGet(SC);
            c.call(this.dyn.toStr());
          }));
          $.ret();
        });
      });
      $.if($.ne(this.dk($, $.l(SC)), $.i(DK.NUM)), () => this.httpFence($, this.httpLit($, "writeHead with a status code that is not a number")));
      $.put(HD, $.l(A2));
      $.if($.eq(this.dk($, $.l(A1)), $.i(DK.STR)), () => $.put(REASON, this.dynStr($, $.l(A1))), () => {
        // obj ??= reason
        $.if($.or($.eq(this.dk($, $.l(HD)), $.i(DK.UNDEF)), $.eq(this.dk($, $.l(HD)), $.i(DK.NULL))), () => $.put(HD, $.l(A1)));
      });
      $.put(L, $.call(this.httpDynHeadersFn(), $.l(HD)));
      $.if($.g(this.exc().kindG), () => $.ret());
      $.if($.eq($.g(g.kind), $.i(3)), () => {
        // the odd flat array: writeHead's checks, then its error
        $.run(this.http.writeHeadFn(), $.l(R), $.get(this.dyn.dynT(), DYN_NUM, $.l(SC)), $.l(REASON), $.i(3), $.nul(this.http.hentArrT), $.i(0));
        $.if($.g(this.exc().kindG), () => $.ret());
        $.run(this.http.invalidHeadersArgFn(), $.call(this.insp.dyn(), $.l(HD), $.d(0), $.d(2)));
        $.ret();
      });
      $.run(this.http.writeHeadFn(), $.l(R), $.get(this.dyn.dynT(), DYN_NUM, $.l(SC)), $.l(REASON), $.g(g.kind), $.l(L), $.g(g.n));
    });
  },

  /** `(string array, count) -> string`: util.inspect of the first `count`
   * strings as an array (boxed into a dyn ARR for the inspector). */
  httpInspectStrArrFn(): number {
    return this.httpFn("inspectStrArr", [{ kind: "ref", nullable: true, typeIndex: this.http.strArrT }, I32], [this.strRef], (f, $) => {
      const V = f.local(this.dyn.arrRef());
      const I = f.local(I32);
      $.put(V, $.raw((c) => this.dyn.pushNewArr(c)));
      $.for(I, $.i(0), $.l(1), () => $.run(this.dyn.arrPush(), $.l(V), this.boxStrX($, $.aget(this.http.strArrT, $.l(0), $.l(I)))));
      $.do($.call(this.insp.dyn(), $.raw((c) => this.dyn.boxArr(c, (x) => x.localGet(V))), $.d(0), $.d(2)));
    });
  },

  /** The static resWriteHeadDyn(res, status, dyn). */
  httpWriteHeadDynFn(): number {
    const dynRefT = this.dyn.dynRef();
    return this.httpFn("writeHeadDyn", [this.http.resRef(), F64, dynRefT], [], (f, $) => {
      // writeHead(status, reason, headers): the resWriteHeadReason prefix
      // held the reason for this call.
      const M = f.local(this.strRef);
      $.put(M, $.call(this.http.resTakeReasonFn(), $.l(0)));
      $.if($.isNull($.l(M)), () => {
        $.run(this.httpDynWriteHeadFn(), $.l(0), this.boxNumX($, $.l(1)), $.l(2), $.g(this.dyn.undefinedGlobal()));
      }, () => {
        $.run(this.httpDynWriteHeadFn(), $.l(0), this.boxNumX($, $.l(1)), this.boxStrX($, $.l(M)), $.l(2));
      });
    });
  },

  httpChunkGlobals(): { s: number; b: number } {
    const strT = this.strType;
    const bt = this.bytesB.bytesType();
    this.httpChunkStrG ??= this.mb.addGlobal(this.strRef, true, (w) => {
      w.u8(0xd0);
      w.sleb(strT);
    });
    this.httpChunkBytesG ??= this.mb.addGlobal(this.bytesB.bytesRef(), true, (w) => {
      w.u8(0xd0);
      w.sleb(bt);
    });
    return { s: this.httpChunkStrG, b: this.httpChunkBytesG };
  },

  httpDynChunkArgFn(forEnd: boolean): number {
    return this.httpFn(`chunkArg:${forEnd ? "end" : "write"}`, [this.dyn.dynRef()], [I32], (f, $) => {
      const D = 0;
      const g = this.httpChunkGlobals();
      $.gput(g.s, $.nul(this.strType));
      $.gput(g.b, $.nul(this.bytesB.bytesType()));
      if (forEnd) {
        // if (chunk): a falsy chunk is none.
        $.if($.not($.call(this.dyn.truthy(), $.l(D))), () => $.ret($.i(1)));
      }
      $.if($.eq(this.dk($, $.l(D)), $.i(DK.STR)), () => {
        $.gput(g.s, this.dynStr($, $.l(D)));
        $.ret($.i(1));
      });
      $.if($.eq(this.dk($, $.l(D)), $.i(DK.BYTES)), () => {
        $.gput(g.b, $.call(this.dynBytesPayloadFn(), $.l(D), $.nul(this.dyn.pathT())));
        $.ret($.i(1));
      });
      $.if($.eq(this.dk($, $.l(D)), $.i(DK.NULL)), () => {
        this.emitSetCellError($.c, "%TypeError", "TypeError", (c2) => this.pushStrLitInto(c2, "May not write null values to stream"), "ERR_STREAM_NULL_VALUES");
        $.ret($.i(0));
      });
      this.emitSetCellError($.c, "%TypeError", "TypeError", (c2) => {
        this.pushStrLitInto(c2, 'The "chunk" argument must be of type string or an instance of Buffer or Uint8Array. Received ');
        c2.localGet(D);
        c2.call(this.dyn.specificType());
        c2.call(this.concatHelper());
      }, "ERR_INVALID_ARG_TYPE");
      $.do($.i(0));
    });
  },

  /** The static resWriteDyn / resEndDyn / clientWriteDyn / clientEndDyn:
   * `(out, dyn) -> i32` (write's boolean; end answers 0). */
  httpDynChunkFn(write: boolean): number {
    return this.httpFn(`dynChunk:${write ? "write" : "end"}`, [this.http.outRef(), this.dyn.dynRef()], write ? [I32] : [], (f, $) => {
      const g = this.httpChunkGlobals();
      $.if($.not($.call(this.httpDynChunkArgFn(!write), $.l(1))), () => $.ret(write ? $.i(0) : undefined));
      if (write) {
        $.ret($.call(this.http.outWriteFn(), $.l(0), $.g(g.s), $.g(g.b), $.i(ENC_NONE), $.nul(this.closPairFor([{ kind: "ref", nullable: true, typeIndex: this.exc().errT }], []).clos)));
      } else {
        const cb = $.sel(
          { kind: "ref", nullable: true, typeIndex: this.closPairFor([], []).clos },
          $.test(this.http.resT(), $.l(0)),
          $.call(this.http.resTakeEndCbFn(), $.cast(this.http.resT(), $.l(0))),
          $.nul(this.closPairFor([], []).clos),
        );
        $.run(this.http.outEndFn(), $.l(0), $.g(g.s), $.g(g.b), $.i(ENC_NONE), cb);
      }
    });
  },

  /** The request's agent option from a dynamic value -> the Agent (null:
   * the global agent); false is agentIsFalse's; anything else Node's
   * ERR_INVALID_ARG_TYPE. */
  httpAgentArgFn(): number {
    return this.httpFn("agentArg", [this.dyn.dynRef()], [this.http.agentRef()], (f, $) => {
      const D = 0;
      const k = this.dk($, $.l(D));
      $.if($.or($.eq(k, $.i(DK.UNDEF)), $.eq(k, $.i(DK.NULL))), () => $.ret($.nul(this.http.agentT())));
      $.if($.both($.eq(k, $.i(DK.BOOL)), $.deq($.get(this.dyn.dynT(), DYN_NUM, $.l(D)), $.d(0))), () => $.ret($.nul(this.http.agentT())));
      $.if($.both($.eq(k, $.i(DK.HANDLE)), $.deq(this.dynTag($, $.l(D)), $.d(6))), () => $.ret($.cast(this.http.agentT(), $.get(this.dyn.dynT(), DYN_REF, $.l(D)))));
      this.emitSetCellError($.c, "%TypeError", "TypeError", (c2) => {
        this.pushStrLitInto(c2, 'The "options.agent" property must be one of Agent-like Object, undefined, or false. Received ');
        c2.localGet(D);
        c2.call(this.dyn.specificType());
        c2.call(this.concatHelper());
      }, "ERR_INVALID_ARG_TYPE");
      $.do($.nul(this.http.agentT()));
    });
  },

  /** A request's timeout option is given: `options.timeout !== undefined`. */
  httpTimeoutGivenFn(): number {
    return this.httpFn("timeoutGiven", [this.dyn.dynRef()], [I32], (f, $) => {
      $.do($.ne(this.dk($, $.l(0)), $.i(DK.UNDEF)));
    });
  },

  /** getTimerDuration's validateNumber(options.timeout, 'timeout') text
   * for a given non-number value, else null. */
  httpTimeoutErrFn(): number {
    return this.httpFn("timeoutErr", [this.dyn.dynRef()], [this.strRef], (f, $) => {
      const D = 0;
      const k = this.dk($, $.l(D));
      $.if($.or($.eq(k, $.i(DK.UNDEF)), $.eq(k, $.i(DK.NUM))), () => $.ret($.nul(this.strType)));
      $.do($.raw((c) => {
        this.pushStrLitInto(c, 'The "timeout" argument must be of type number. Received ');
        c.localGet(D);
        c.call(this.dyn.specificType());
        c.call(this.concatHelper());
      }));
    });
  },

  httpAgentIsFalseFn(): number {
    return this.httpFn("agentIsFalse", [this.dyn.dynRef()], [I32], (f, $) => {
      $.do($.both($.eq(this.dk($, $.l(0)), $.i(DK.BOOL)), $.deq($.get(this.dyn.dynT(), DYN_NUM, $.l(0)), $.d(0))));
    });
  },

  /** A snapshot of an agent table as a null-prototype object of arrays of
   * handles (`tag` 1 sockets, 5 requests). */
  httpAgentTableFn(field: number, tag: number): number {
    return this.httpFn(`agentTable:${field}`, [this.http.agentRef()], [this.dyn.dynRef()], (f, $) => {
      const AG = 0;
      const O = f.local({ kind: "ref", nullable: true, typeIndex: this.dyn.objT() });
      const I = f.local(I32);
      const J = f.local(I32);
      const V = f.local(this.dyn.arrRef());
      const E = f.local({ kind: "ref", nullable: true, typeIndex: this.http.amapT });
      const AT = this.http.agentT();
      const MT = this.http.amapT;
      $.put(O, $.raw((c) => this.dyn.pushNewObj(c, true)));
      $.for(I, $.i(0), $.get(AT, field + 1, $.l(AG)), () => {
        $.put(E, $.aget(this.http.amapArrT, $.get(AT, field, $.l(AG)), $.l(I)));
        $.put(V, $.raw((c) => this.dyn.pushNewArr(c)));
        $.for(J, $.i(0), $.get(MT, 2, $.l(E)), () => {
          $.run(this.dyn.arrPush(), $.l(V), this.boxHandleX($, tag, $.aget(this.http.eqArrTPublic, $.get(MT, 1, $.l(E)), $.l(J))));
        });
        $.run(this.dyn.objPut(), $.l(O), $.get(MT, 0, $.l(E)), $.raw((c) => this.dyn.boxArr(c, (x) => x.localGet(V))));
      });
      $.do($.raw((c) => this.dyn.boxObj(c, (x) => x.localGet(O))));
    });
  },

  /** The headers object of an IncomingMessage (cached, like kHeaders). */
  httpIncHeadersFn(): number {
    return this.httpFn("incHeaders", [this.http.incRef()], [this.dyn.dynRef()], (f, $) => {
      const INC = 0;
      const P = f.local({ kind: "ref", nullable: true, typeIndex: this.http.strArrT });
      const O = f.local({ kind: "ref", nullable: true, typeIndex: this.dyn.objT() });
      const I = f.local(I32);
      const K = f.local(this.strRef);
      const V = f.local(this.dyn.arrRef());
      const N = f.local(I32);
      const R = f.local(this.dyn.dynRef());
      const IT = this.http.incT();
      const cached = $.get(IT, this.http.incHeadersField, $.l(INC));
      $.if($.notNull(cached), () => $.ret($.cast(this.dyn.dynT(), cached)));
      $.put(P, $.call(this.http.incHeaderPairsFn(), $.l(INC)));
      $.put(O, $.raw((c) => this.dyn.pushNewObj(c, false)));
      $.for(I, $.i(0), $.alen($.l(P)), () => {
        $.put(K, $.aget(this.http.strArrT, $.l(P), $.l(I)));
        $.if(this.streqX($, $.l(K), this.httpLit($, "set-cookie")), () => {
          // set-cookie: every value, an array.
          $.put(V, $.raw((c) => this.dyn.pushNewArr(c)));
          $.put(N, $.i(0));
          $.while($.lt($.l(N), $.get(IT, this.http.incHCountField, $.l(INC))), () => {
            $.if(this.streqX($, $.call(this.casing.toLowerCase(), $.aget(this.http.strArrT, $.get(IT, this.http.incRawField, $.l(INC)), $.l(N))), this.httpLit($, "set-cookie")), () => {
              $.run(this.dyn.arrPush(), $.l(V), this.boxStrX($, $.aget(this.http.strArrT, $.get(IT, this.http.incRawField, $.l(INC)), $.add($.l(N), $.i(1)))));
            });
            $.put(N, $.add($.l(N), $.i(2)));
          });
          $.run(this.dyn.objPut(), $.l(O), $.l(K), $.raw((c) => this.dyn.boxArr(c, (x) => x.localGet(V))));
        }, () => {
          $.run(this.dyn.objPut(), $.l(O), $.l(K), this.boxStrX($, $.aget(this.http.strArrT, $.l(P), $.add($.l(I), $.i(1)))));
        });
        $.put(I, $.add($.l(I), $.i(1)));
      });
      $.put(R, $.raw((c) => this.dyn.boxObj(c, (x) => x.localGet(O))));
      $.set(IT, this.http.incHeadersField, $.l(INC), $.l(R));
      $.do($.l(R));
    });
  },

  streqX($: A, a: X, b: X): X {
    return $.call(this.strEqHelper(), a, b);
  },

  /** getHeaders(): a null-prototype object of the values as set. */
  httpGetHeadersFn(): number {
    return this.httpFn("getHeaders", [this.http.outRef()], [this.dyn.dynRef()], (f, $) => {
      const O = f.local({ kind: "ref", nullable: true, typeIndex: this.dyn.objT() });
      const I = f.local(I32);
      const L = f.local({ kind: "ref", nullable: true, typeIndex: this.http.hentArrT });
      const E = f.local({ kind: "ref", nullable: true, typeIndex: this.http.hentT });
      $.put(O, $.raw((c) => this.dyn.pushNewObj(c, true)));
      $.put(L, $.call(this.http.outHeadersListFn(), $.l(0)));
      $.if($.notNull($.l(L)), () => {
        $.for(I, $.i(0), $.call(this.http.outHeadersCountFn(), $.l(0)), () => {
          $.put(E, $.aget(this.http.hentArrT, $.l(L), $.l(I)));
          $.run(this.dyn.objPut(), $.l(O), $.get(this.http.hentT, 0, $.l(E)), $.call(this.httpHvToDynFn(), $.get(this.http.hentT, 2, $.l(E))));
        });
      });
      $.do($.raw((c) => this.dyn.boxObj(c, (x) => x.localGet(O))));
    });
  },

  /** getName(options) over a dynamic value (lib/_http_agent.js). */
  httpAgentGetNameFn(): number {
    return this.httpFn("agentGetName", [this.dyn.dynRef()], [this.strRef], (f, $) => {
      const D = 0;
      const O = f.local({ kind: "ref", nullable: true, typeIndex: this.dyn.objT() });
      const S = f.local(this.strRef);
      const V = f.local(this.dyn.dynRef());
      const k = this.dk($, $.l(D));
      // options = kEmptyObject when undefined
      $.if($.eq(k, $.i(DK.UNDEF)), () => $.ret(this.httpLit($, "localhost::")));
      $.if($.ne(k, $.i(DK.OBJ)), () => this.httpFence($, this.httpLit($, "getName with options that are not an object"), $.nul(this.strType)));
      $.put(O, $.raw((c) => this.dyn.objPayload(c, (x) => x.localGet(D))));
      const member = (key: string): X => $.call(this.dyn.objGet(), $.l(O), this.httpLit($, key));
      const asText = (v: number): X => $.raw((c) => {
        c.localGet(v);
        c.call(this.dyn.toStr());
      });
      const present = (v: number): X => $.andThen($.notNull($.l(v)), $.call(this.dyn.truthy(), $.l(v)));
      $.put(V, member("host"));
      $.put(S, $.sel(this.strRef, present(V), asText(V), this.httpLit($, "localhost")));
      $.put(S, $.raw((c) => {
        c.localGet(S);
        this.pushStrLitInto(c, ":");
        c.call(this.concatHelper());
      }));
      $.put(V, member("port"));
      $.if(present(V), () => $.put(S, $.call(this.concatHelper(), $.l(S), asText(V))));
      $.put(S, $.call(this.concatHelper(), $.l(S), this.httpLit($, ":")));
      $.put(V, member("localAddress"));
      $.if(present(V), () => $.put(S, $.call(this.concatHelper(), $.l(S), asText(V))));
      $.put(V, member("family"));
      $.if($.andThen($.notNull($.l(V)), $.both($.eq(this.dk($, $.l(V)), $.i(DK.NUM)), $.or($.deq($.get(this.dyn.dynT(), DYN_NUM, $.l(V)), $.d(4)), $.deq($.get(this.dyn.dynT(), DYN_NUM, $.l(V)), $.d(6))))), () => {
        $.put(S, $.call(this.concatHelper(), $.call(this.concatHelper(), $.l(S), this.httpLit($, ":")), asText(V)));
      });
      $.put(V, member("socketPath"));
      $.if(present(V), () => $.put(S, $.call(this.concatHelper(), $.call(this.concatHelper(), $.l(S), this.httpLit($, ":")), asText(V))));
      $.do($.l(S));
    });
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    httpFn: (typeof httpDynHelpersPart)["httpFn"];
    httpFence: (typeof httpDynHelpersPart)["httpFence"];
    dk: (typeof httpDynHelpersPart)["dk"];
    dynTag: (typeof httpDynHelpersPart)["dynTag"];
    dynStr: (typeof httpDynHelpersPart)["dynStr"];
    boxStrX: (typeof httpDynHelpersPart)["boxStrX"];
    boxNumX: (typeof httpDynHelpersPart)["boxNumX"];
    boxBoolX: (typeof httpDynHelpersPart)["boxBoolX"];
    boxHandleX: (typeof httpDynHelpersPart)["boxHandleX"];
    httpHvToDynFn: (typeof httpDynHelpersPart)["httpHvToDynFn"];
    httpDynToHvFn: (typeof httpDynHelpersPart)["httpDynToHvFn"];
    httpLit: (typeof httpDynHelpersPart)["httpLit"];
    httpNameArgFn: (typeof httpDynHelpersPart)["httpNameArgFn"];
    httpNameStrictFn: (typeof httpDynHelpersPart)["httpNameStrictFn"];
    httpHdrGlobals: (typeof httpDynHelpersPart)["httpHdrGlobals"];
    httpDynHeadersFn: (typeof httpDynHelpersPart)["httpDynHeadersFn"];
    httpDynWriteHeadFn: (typeof httpDynHelpersPart)["httpDynWriteHeadFn"];
    httpInspectStrArrFn: (typeof httpDynHelpersPart)["httpInspectStrArrFn"];
    httpWriteHeadDynFn: (typeof httpDynHelpersPart)["httpWriteHeadDynFn"];
    httpChunkGlobals: (typeof httpDynHelpersPart)["httpChunkGlobals"];
    httpDynChunkArgFn: (typeof httpDynHelpersPart)["httpDynChunkArgFn"];
    httpDynChunkFn: (typeof httpDynHelpersPart)["httpDynChunkFn"];
    httpAgentArgFn: (typeof httpDynHelpersPart)["httpAgentArgFn"];
    httpTimeoutGivenFn: (typeof httpDynHelpersPart)["httpTimeoutGivenFn"];
    httpTimeoutErrFn: (typeof httpDynHelpersPart)["httpTimeoutErrFn"];
    httpAgentIsFalseFn: (typeof httpDynHelpersPart)["httpAgentIsFalseFn"];
    httpAgentTableFn: (typeof httpDynHelpersPart)["httpAgentTableFn"];
    httpIncHeadersFn: (typeof httpDynHelpersPart)["httpIncHeadersFn"];
    streqX: (typeof httpDynHelpersPart)["streqX"];
    httpGetHeadersFn: (typeof httpDynHelpersPart)["httpGetHeadersFn"];
    httpAgentGetNameFn: (typeof httpDynHelpersPart)["httpAgentGetNameFn"];
  }
}
