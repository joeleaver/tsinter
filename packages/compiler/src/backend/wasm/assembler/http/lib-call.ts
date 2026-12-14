/* Assembler part: INC-29 U2, node:http's libCalls (http.ts), https's
 * request rows included.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { LEN } from "../../vec/layout.js";
import { DK, DYN_NUM } from "../../dynb/layout.js";
import { ENC_NONE } from "../../httpb/encodings.js";
import { HL } from "../../httpb/lists.js";
import { I32, type ValType } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import { EQ_HEAP } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const httpLibCallPart = {
  /** node:http's libCalls (http.ts). Answers false for a key this does
   * not handle (it then refuses by its own libCall name). */
  emitHttpLibCall(e: Extract<WExpr, { kind: "libCall" }>): boolean {
    // INC-29 U4: https's request rows are the http client's with TLS
    // options and the https global agent.
    const httpsRow = this.tlsModule && (e.fn === "https.request" || e.fn === "https.requestCb" || e.fn === "https.requestUrl" || e.fn === "https.requestUrlCb");
    if (!e.fn.startsWith("http.") && !httpsRow) return false;
    const code = this.fn.code;
    const unreach = (): true => {
      code.unreachable();
      return true;
    };
    if (this.netModule && this.cpEventModule) {
      this.refuse("libCall:net:with-spawn", e.loc);
      return unreach();
    }
    const h = this.http;
    const strVec = this.strVecInfo();
    const errT = this.exc().errT;
    const ecPair = this.closPairFor([{ kind: "ref", nullable: true, typeIndex: errT }], []);
    const vPair = this.closPairFor([], []);
    const arg = (i: number): void => this.walkExpr(e.args[i]!);
    const once = (i: number): boolean | null => this.netOnce(e.args[i], e.fn, e.loc);
    const fence = (what: string): true => {
      this.emitFenceFatal(code, (c2) => this.pushStrLitInto(c2, `${what} is not supported yet`), null);
      this.emitPendingCheck();
      const soft = this.mapTypeSoft(e.type);
      if (soft.kind === "ref") code.refNull(soft.typeIndex);
      else if (soft.kind === "f64") code.f64Const(0);
      else if (soft.kind === "i32") code.i32Const(0);
      return true;
    };
    /** A listener registration: receiver (arg 0), callback (arg 1), once (arg 2). */
    const listen = (addFn: number, kind: "reqres" | "inc" | "data" | "void" | "err", after?: (R: number) => void, recvT?: ValType): boolean => {
      const o = once(2);
      if (o === null) return unreach();
      const rt = recvT ?? this.mapType(e.args[0]!.type, e.loc)!;
      const R = this.acquireScratch(rt);
      arg(0);
      code.localTee(R);
      if (!this.emitHttpListener(e.args[1]!, kind, e.fn, e.loc)) {
        this.releaseScratch(rt, R);
        return unreach();
      }
      code.i32Const(o ? 1 : 0);
      code.i32Const(0);
      code.call(addFn);
      if (after !== undefined) after(R);
      this.releaseScratch(rt, R);
      return true;
    };
    /** A chunk argument as (string, bytes) with one of them null. */
    const pushChunk = (i: number): boolean => {
      const t = e.args[i]!.type;
      if (t.kind === "string") {
        arg(i);
        code.refNull(this.bytesB.bytesType());
        return true;
      }
      if (t.kind === "bytes") {
        code.refNull(this.strType);
        arg(i);
        return true;
      }
      this.refuse(`libCall:${e.fn}:chunk`, e.loc);
      return false;
    };
    switch (e.fn) {
      case "http.createServer": {
        if (!this.emitHttpListener(e.args[0]!, "reqres", e.fn, e.loc)) return unreach();
        code.call(h.serverNewFn());
        return true;
      }
      case "http.createServerEmpty":
        code.refNull(EQ_HEAP);
        code.call(h.serverNewFn());
        return true;
      case "http.serverJoinDupHeaders":
        arg(0);
        code.call(h.serverJoinDupFn());
        return true;
      case "http.serverRequireHost":
        arg(0);
        arg(1);
        code.call(h.serverRequireHostFn());
        return true;
      case "http.serverOnRequest":
        return listen(h.serverOnRequestFn(), "reqres", undefined, this.net.srvRef());
      /* ── IncomingMessage ── */
      case "http.reqUrl":
        arg(0);
        code.call(h.incUrlFn());
        return true;
      case "http.reqMethod":
        arg(0);
        code.call(h.incMethodFn());
        this.emitPendingCheck();
        return true;
      case "http.reqHttpVersion":
        arg(0);
        code.call(h.incHttpVersionFn());
        return true;
      case "http.reqHttpVersionMajor":
      case "http.reqHttpVersionMinor":
        arg(0);
        code.call(h.incVersionPartFn(e.fn === "http.reqHttpVersionMajor"));
        return true;
      case "http.reqAborted":
      case "http.reqComplete":
        arg(0);
        code.call(h.incFlagFn(e.fn === "http.reqAborted" ? "aborted" : "complete"));
        return true;
      case "http.reqHeader":
        return this.emitStrOrUndefined(e.type, () => {
          arg(0);
          arg(1);
          code.call(h.incHeaderStaticFn());
        }, e.fn, e.loc) ? (this.emitPendingCheck(), true) : unreach();
      case "http.reqStatusCode": {
        const R = this.acquireScratch(h.incRef());
        arg(0);
        code.localSet(R);
        code.localGet(R);
        code.call(h.incStatusCheckFn());
        this.emitPendingCheck();
        const ok = this.emitNumOrUndefined(e.type, () => {
          code.localGet(R);
          code.call(h.incStatusFn());
        }, () => code.i32Const(0), e.fn, e.loc);
        this.releaseScratch(h.incRef(), R);
        return ok ? true : unreach();
      }
      case "http.reqStatusMessage":
        return this.emitStrOrUndefined(e.type, () => {
          arg(0);
          code.call(h.incStatusMessageFn());
        }, e.fn, e.loc) ? (this.emitPendingCheck(), true) : unreach();
      case "http.reqRawHeaders": {
        // One array per message (Node's rawHeaders is a property): built on
        // the first read, kept on the message.
        const vecRef = this.vecs.vecRef(strVec);
        const R = this.acquireScratch(h.incRef());
        const T = this.acquireScratch({ kind: "ref", nullable: true, typeIndex: h.strArrT });
        const V = this.acquireScratch(vecRef);
        arg(0);
        code.localTee(R);
        code.structGet(h.incT(), h.incRawVecField);
        code.refIsNull();
        this.openIf();
        code.localGet(R);
        code.call(h.incRawHeadersFn());
        code.localTee(T);
        code.call(this.vecs.fromFlatBuf(strVec));
        code.localSet(V);
        code.localGet(R);
        code.localGet(V);
        code.structSet(h.incT(), h.incRawVecField);
        this.close();
        code.localGet(R);
        code.structGet(h.incT(), h.incRawVecField);
        code.refCast(strVec.struct);
        this.releaseScratch(vecRef, V);
        this.releaseScratch({ kind: "ref", nullable: true, typeIndex: h.strArrT }, T);
        this.releaseScratch(h.incRef(), R);
        return true;
      }
      case "http.reqHeaderPairs": {
        const T = this.acquireScratch({ kind: "ref", nullable: true, typeIndex: h.strArrT });
        arg(0);
        code.call(h.incHeaderPairsStaticFn());
        code.localSet(T);
        this.emitPendingCheck();
        code.localGet(T);
        code.call(this.vecs.fromFlatBuf(strVec));
        this.releaseScratch({ kind: "ref", nullable: true, typeIndex: h.strArrT }, T);
        return true;
      }
      case "http.reqSocket":
        arg(0);
        code.call(h.incSocketFn());
        this.emitPendingCheck();
        return true;
      case "http.reqResume":
        arg(0);
        code.call(h.incResumeFn());
        if (e.type.kind !== "void") arg(0);
        return true;
      case "http.reqDestroy":
        arg(0);
        code.refNull(errT);
        code.call(h.incDestroyFn());
        return true;
      case "http.reqOnData":
        return listen(h.addFn(HL.INC_DATA), "data", (R) => {
          code.localGet(R);
          code.call(h.incDataAddedFn());
        });
      case "http.reqOnEnd":
        return listen(h.addFn(HL.INC_END), "void");
      case "http.reqOnClose":
        return listen(h.addFn(HL.INC_CLOSE), "void");
      case "http.reqOnAborted":
        return listen(h.addFn(HL.INC_ABORTED), "void");
      case "http.reqOnError":
        return listen(h.addFn(HL.INC_ERROR), "err");
      case "http.reqPipeRes":
      case "http.reqPipeClient":
        arg(0);
        arg(1);
        code.call(h.incPipeCheckedFn());
        this.emitPendingCheck();
        return true;
      /* ── ServerResponse ── */
      case "http.resStatusGet":
        arg(0);
        code.call(h.resStatusGetFn());
        return true;
      case "http.resStatusSet":
        arg(0);
        arg(1);
        code.call(h.resStatusSetFn());
        return true;
      case "http.resStatusMsgGet":
        arg(0);
        code.call(h.resStatusMsgGetFn());
        this.emitPendingCheck();
        return true;
      case "http.resStatusMsgSet":
        arg(0);
        arg(1);
        code.call(h.resStatusMsgSetFn());
        return true;
      case "http.resWriteHeadReason":
        arg(0);
        arg(1);
        arg(2);
        code.call(h.resWriteHeadReasonFn());
        return true;
      case "http.resSetHeaderNum":
        arg(0);
        arg(1);
        arg(2);
        code.call(h.resSetHeaderNumFn());
        this.emitPendingCheck();
        return true;
      case "http.resSetHeader":
        arg(0);
        arg(1);
        arg(2);
        code.call(h.resSetHeaderStrFn());
        this.emitPendingCheck();
        return true;
      case "http.resGetHeader": {
        // number | string | undefined: the value as set.
        const t = e.type;
        if (t.kind !== "union") {
          this.refuse(`libCall:${e.fn}:shape`, e.loc);
          return unreach();
        }
        const def = this.unionDef(t.unionId);
        const sTag = def.arms.findIndex((a) => a.kind === "string");
        const nTag = def.arms.findIndex((a) => a.kind === "f64");
        const uTag = def.arms.findIndex((a) => a.kind === "undefinedT");
        const armS = sTag < 0 ? null : this.unionArmStruct(t.unionId, sTag, e.loc);
        const armN = nTag < 0 ? null : this.unionArmStruct(t.unionId, nTag, e.loc);
        const unionVal = this.mapType(t, e.loc);
        if (def.arms.length !== 3 || uTag < 0 || armS === null || armN === null || unionVal === null) {
          this.refuse(`libCall:${e.fn}:shape`, e.loc);
          return unreach();
        }
        const R = this.acquireScratch(h.outRef());
        const N = this.acquireScratch(this.strRef);
        const K = this.acquireScratch(I32);
        arg(0);
        code.localSet(R);
        arg(1);
        code.localSet(N);
        code.localGet(R);
        code.localGet(N);
        code.call(h.resGetHeaderKindFn());
        code.localSet(K);
        this.emitPendingCheck();
        code.localGet(K);
        code.i32Eqz();
        this.openIfResult(unionVal);
        code.globalGet(this.unions.unitGlobal(uTag));
        code.else_();
        code.localGet(K);
        code.i32Const(1);
        code.i32Eq();
        this.openIfResult(unionVal);
        code.i32Const(sTag);
        code.localGet(R);
        code.localGet(N);
        code.call(h.resHeaderStrFn());
        code.structNew(armS);
        code.else_();
        code.i32Const(nTag);
        code.localGet(R);
        code.localGet(N);
        code.call(h.resHeaderNumFn());
        code.structNew(armN);
        this.close();
        this.close();
        this.releaseScratch(I32, K);
        this.releaseScratch(this.strRef, N);
        this.releaseScratch(h.outRef(), R);
        return true;
      }
      case "http.resHasHeader":
        arg(0);
        arg(1);
        code.call(h.hasHeaderFn());
        return true;
      case "http.resRemoveHeader":
        arg(0);
        arg(1);
        code.call(h.removeHeaderFn());
        this.emitPendingCheck();
        return true;
      case "http.resHeadersSent":
        arg(0);
        code.call(h.headersSentFn());
        return true;
      case "http.resOnFinish":
        // end(cb)'s callback, picked up by the end call that follows it
        // in the lowered helper (it registers where Node's end does).
        arg(0);
        if (!this.emitHttpListener(e.args[1]!, "void", e.fn, e.loc)) return unreach();
        code.call(h.resPendingEndCbFn());
        return true;
      case "http.resOnClose":
        return listen(h.addFn(HL.OUT_CLOSE), "void", undefined, h.outRef());
      case "http.resWriteHead":
        arg(0);
        arg(1);
        code.call(h.resWriteHeadStatusFn());
        this.emitPendingCheck();
        return true;
      case "http.resWriteHeadN": {
        arg(0);
        arg(1);
        arg(2);
        code.structGet(strVec.struct, LEN);
        arg(2);
        code.call(this.vecs.flatBuf(strVec));
        arg(3);
        code.call(this.vecs.flatBuf(strVec));
        code.call(h.resWriteHeadNVFn());
        this.emitPendingCheck();
        return true;
      }
      case "http.resWriteHeadPairs": {
        // A Record's pairs (the env.pairs helper's call) are an object;
        // a string[] is the flat array form.
        const isObject = e.args[2]!.kind === "call";
        arg(0);
        arg(1);
        arg(2);
        code.structGet(strVec.struct, LEN);
        arg(2);
        code.call(this.vecs.flatBuf(strVec));
        code.i32Const(isObject ? 1 : 2);
        code.call(h.resWriteHeadPairsFn());
        this.emitPendingCheck();
        return true;
      }
      case "http.resWriteHeadDyn":
        arg(0);
        arg(1);
        arg(2);
        code.call(this.httpWriteHeadDynFn());
        this.emitPendingCheck();
        return true;
      case "http.resWrite":
      case "http.resWriteBytes":
        arg(0);
        if (!pushChunk(1)) return unreach();
        code.i32Const(ENC_NONE);
        code.refNull(ecPair.clos);
        code.call(h.outWriteFn());
        code.drop();
        this.emitPendingCheck();
        return true;
      case "http.resWriteDyn":
        arg(0);
        arg(1);
        code.call(this.httpDynChunkFn(true));
        code.drop();
        this.emitPendingCheck();
        return true;
      case "http.resEnd":
      case "http.resEndStr":
      case "http.resEndBytes": {
        const R = this.acquireScratch(h.resRef());
        arg(0);
        code.localTee(R);
        if (e.fn === "http.resEnd") {
          code.refNull(this.strType);
          code.refNull(this.bytesB.bytesType());
        } else if (!pushChunk(1)) {
          this.releaseScratch(h.resRef(), R);
          return unreach();
        }
        code.i32Const(ENC_NONE);
        code.localGet(R);
        code.call(h.resTakeEndCbFn());
        code.call(h.outEndFn());
        this.emitPendingCheck();
        this.releaseScratch(h.resRef(), R);
        return true;
      }
      case "http.resEndDyn":
        arg(0);
        arg(1);
        code.call(this.httpDynChunkFn(false));
        this.emitPendingCheck();
        return true;
      case "http.resDestroy":
        arg(0);
        code.refNull(errT);
        code.call(h.outDestroyFn());
        return true;
      /* ── the client ── */
      case "http.request":
      case "http.requestCb":
      case "http.requestAgent":
      case "http.requestAgentCb":
      case "https.request":
      case "https.requestCb": {
        const secure = e.fn.startsWith("https.");
        const withAgent = e.fn === "http.requestAgent" || e.fn === "http.requestAgentCb";
        const withCb = e.fn === "http.requestCb" || e.fn === "http.requestAgentCb" || e.fn === "https.requestCb";
        const headersArg = e.args[5]!;
        const Q = this.acquireScratch(h.creqRef());
        const V = this.acquireScratch(this.vecs.vecRef(strVec));
        const TD = this.acquireScratch(this.dyn.dynRef());
        arg(0);
        arg(1);
        arg(2);
        arg(3);
        // the timeout option (a dyn value): its number, whether it is
        // given, and the ERR_INVALID_ARG_TYPE text for a non-number
        arg(4);
        code.localTee(TD);
        code.structGet(this.dyn.dynT(), DYN_NUM);
        code.localGet(TD);
        code.call(this.httpTimeoutGivenFn());
        code.localGet(TD);
        code.call(this.httpTimeoutErrFn());
        this.releaseScratch(this.dyn.dynRef(), TD);
        this.walkExpr(headersArg);
        code.localTee(V);
        code.call(this.vecs.flatBuf(strVec));
        code.localGet(V);
        code.structGet(strVec.struct, LEN);
        // the agent option, evaluated once
        const AD = withAgent ? this.acquireScratch(this.dyn.dynRef()) : -1;
        if (withAgent) {
          arg(7);
          code.localTee(AD);
          code.call(this.httpAgentArgFn());
          this.emitPendingCheck();
        } else if (secure) {
          code.call(h.httpsGlobalAgentFn());
        } else {
          code.refNull(h.agentT());
        }
        // agent: false — the request's own fresh Agent.
        if (withAgent) {
          code.localGet(AD);
          code.call(this.httpAgentIsFalseFn());
          this.releaseScratch(this.dyn.dynRef(), AD);
        } else {
          code.i32Const(0);
        }
        if (withCb) {
          if (!this.emitHttpListener(e.args[secure ? 9 : withAgent ? 8 : 7]!, "inc", e.fn, e.loc)) return unreach();
        } else {
          code.refNull(EQ_HEAP);
        }
        // INC-29 U4: the request's TLS options (null for http)
        if (this.tlsModule) {
          if (secure) {
            if (!this.emitTlsoNew(e.args[7]!, e.args[8]!, e.fn, e.loc)) return unreach();
          } else {
            code.refNull(EQ_HEAP);
          }
        }
        code.call(h.clientRequestNewFn());
        this.emitPendingCheck();
        code.localSet(Q);
        // http.get: req.end()
        const autoEnd = e.args[6]!;
        if (autoEnd.kind === "boolLit") {
          if (autoEnd.value) {
            code.localGet(Q);
            code.refNull(this.strType);
            code.refNull(this.bytesB.bytesType());
            code.i32Const(ENC_NONE);
            code.refNull(vPair.clos);
            code.call(h.outEndFn());
            this.emitPendingCheck();
          }
        } else {
          this.walkExpr(autoEnd);
          this.openIf();
          code.localGet(Q);
          code.refNull(this.strType);
          code.refNull(this.bytesB.bytesType());
          code.i32Const(ENC_NONE);
          code.refNull(vPair.clos);
          code.call(h.outEndFn());
          this.emitPendingCheck();
          this.close();
        }
        code.localGet(Q);
        this.releaseScratch(this.vecs.vecRef(strVec), V);
        this.releaseScratch(h.creqRef(), Q);
        return true;
      }
      /* ── INC-29 U3: the URL-string / URL-object first argument ── */
      case "http.requestUrl":
      case "http.requestUrlCb":
      case "https.requestUrl":
      case "https.requestUrlCb": {
        const secure = e.fn.startsWith("https.");
        const W = this.urlEngine;
        const U = this.acquireScratch(W.urlRef());
        const Q = this.acquireScratch(h.creqRef());
        arg(0);
        code.call(W.httpTargetFn(secure));
        this.emitPendingCheck();
        code.localSet(U);
        code.localGet(U);
        code.call(W.httpHostFn());
        code.localGet(U);
        code.call(W.httpPortFn());
        code.localGet(U);
        code.call(W.httpPathFn());
        arg(1);
        if (e.fn === "http.requestUrlCb" || e.fn === "https.requestUrlCb") {
          if (!this.emitHttpListener(e.args[3]!, "inc", e.fn, e.loc)) return unreach();
        } else {
          code.refNull(EQ_HEAP);
        }
        code.localGet(U);
        code.call(W.httpAuthFn());
        // INC-29 U4: the URL form's TLS options are Node's defaults
        if (this.tlsModule) {
          if (secure) {
            code.i32Const(1);
            code.refNull(this.bytesB.bytesType());
            this.pushStrLitInto(code, "");
            code.call(this.tls.tlsoNewFn());
          } else {
            code.refNull(EQ_HEAP);
          }
        }
        code.call(h.clientRequestUrlFn());
        this.emitPendingCheck();
        code.localSet(Q);
        const autoEnd = e.args[2]!;
        this.walkExpr(autoEnd);
        this.openIf();
        code.localGet(Q);
        code.refNull(this.strType);
        code.refNull(this.bytesB.bytesType());
        code.i32Const(ENC_NONE);
        code.refNull(vPair.clos);
        code.call(h.outEndFn());
        this.emitPendingCheck();
        this.close();
        code.localGet(Q);
        this.releaseScratch(h.creqRef(), Q);
        this.releaseScratch(W.urlRef(), U);
        return true;
      }
      case "http.clientEnd":
        arg(0);
        code.refNull(this.strType);
        code.refNull(this.bytesB.bytesType());
        code.i32Const(ENC_NONE);
        code.refNull(vPair.clos);
        code.call(h.outEndFn());
        this.emitPendingCheck();
        return true;
      case "http.clientEndStr":
      case "http.clientEndBytes":
        arg(0);
        if (!pushChunk(1)) return unreach();
        code.i32Const(ENC_NONE);
        code.refNull(vPair.clos);
        code.call(h.outEndFn());
        this.emitPendingCheck();
        return true;
      case "http.clientEndDyn":
        arg(0);
        arg(1);
        code.call(this.httpDynChunkFn(false));
        this.emitPendingCheck();
        return true;
      case "http.clientWrite":
      case "http.clientWriteBytes":
        arg(0);
        if (!pushChunk(1)) return unreach();
        code.i32Const(ENC_NONE);
        code.refNull(ecPair.clos);
        code.call(h.outWriteFn());
        code.drop();
        this.emitPendingCheck();
        return true;
      case "http.clientWriteDyn":
        arg(0);
        arg(1);
        code.call(this.httpDynChunkFn(true));
        code.drop();
        this.emitPendingCheck();
        return true;
      case "http.clientDestroy":
        arg(0);
        code.refNull(errT);
        code.call(h.clientDestroyFn());
        return true;
      case "http.clientDestroyed":
        arg(0);
        code.call(h.outDestroyedFn());
        return true;
      case "http.clientOnResponse":
        return listen(h.addFn(HL.CREQ_RESPONSE), "inc");
      case "http.clientOnError":
        return listen(h.addFn(HL.OUT_ERROR), "err", undefined, h.outRef());
      case "http.clientOnClose":
        return listen(h.addFn(HL.OUT_CLOSE), "void", undefined, h.outRef());
      case "http.clientOnTimeout":
        return listen(h.addFn(HL.OUT_TIMEOUT), "void", undefined, h.outRef());
      case "http.agentNew": {
        // new http.Agent(options) -> the Agent handle (tag 6).
        const dyn = this.dyn;
        // (secure, keepAlive, keepAliveMsecs, maxSockets, maxFreeSockets,
        // timeout, port, hasPort, scheduling) -> agentNew(keepAlive, ...,
        // port, secure, hasPort, scheduling)
        for (let i = 1; i < 7; i++) arg(i);
        arg(0);
        arg(7);
        arg(8);
        code.call(h.agentNewFn());
        this.emitPendingCheck();
        const A = this.acquireScratch(h.agentRef());
        code.localSet(A);
        code.i32Const(DK.HANDLE);
        code.f64Const(6);
        code.localGet(A);
        code.structNew(dyn.dynT());
        this.releaseScratch(h.agentRef(), A);
        return true;
      }
      default:
        return false;
    }
    void fence;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitHttpLibCall: (typeof httpLibCallPart)["emitHttpLibCall"];
  }
}
