/* Assembler part: INC-29 U4, node:tls and node:https servers and the
 * CA store (tls.ts): an https request's TLS options, and the tls
 * libCalls.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { SrcLoc } from "../../../../ir/nodes.js";
import type { NetList } from "../../netb/lists.js";
import { I32, type ValType } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import { EQ_HEAP } from "../consts/layout.js";
import { isTlsKey } from "../reach/net.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const netTlsPart = {
  /* ── INC-29 U4 — node:tls / node:https servers and the CA store (tls.ts) ── */

  /** Push an https request's $tlso from its rejectUnauthorized (bool) and
   * ca (a PEM string or Buffer; "" = none) arguments. */
  emitTlsoNew(reject: WExpr, ca: WExpr, fnName: string, loc: SrcLoc | undefined): boolean {
    const code = this.fn.code;
    this.walkExpr(reject);
    if (ca.kind === "strLit" && ca.value === "") {
      code.refNull(this.bytesB.bytesType());
      this.pushStrLitInto(code, "");
    } else if (ca.type.kind === "string") {
      const S = this.acquireScratch(this.strRef);
      this.walkExpr(ca);
      code.localTee(S);
      // a falsy ca (a runtime "") is no ca: the default store
      code.arrayLen();
      code.ifResult(this.bytesB.bytesRef());
      code.localGet(S);
      code.call(this.bytesB.fromStrHelper("utf8", "internal"));
      code.else_();
      code.refNull(this.bytesB.bytesType());
      code.end();
      code.localGet(S);
      this.releaseScratch(this.strRef, S);
    } else if (ca.type.kind === "bytes") {
      const B = this.acquireScratch(this.bytesB.bytesRef());
      this.walkExpr(ca);
      code.localTee(B);
      code.localGet(B);
      code.call(this.bytesB.toStrHelper("utf8"));
      this.releaseScratch(this.bytesB.bytesRef(), B);
    } else {
      this.refuse(`libCall:${fnName}:ca`, loc);
      return false;
    }
    code.call(this.tls.tlsoNewFn());
    return true;
  },

  emitTlsLibCall(e: Extract<WExpr, { kind: "libCall" }>): boolean {
    if (!isTlsKey(e.fn)) return false;
    // https's request rows ride the http client (emitHttpLibCall).
    if (e.fn === "https.request" || e.fn === "https.requestCb" || e.fn === "https.requestUrl" || e.fn === "https.requestUrlCb") return false;
    const code = this.fn.code;
    const unreach = (): true => {
      code.unreachable();
      return true;
    };
    if (this.netModule && this.cpEventModule) {
      this.refuse("libCall:net:with-spawn", e.loc);
      return unreach();
    }
    const t = this.tls;
    const arg = (i: number): void => this.walkExpr(e.args[i]!);
    /** a PEM argument (a string or a Buffer) as bytes */
    const pem = (i: number): boolean => {
      const a = e.args[i]!;
      if (a.type.kind === "string") {
        arg(i);
        code.call(this.bytesB.fromStrHelper("utf8", "internal"));
        return true;
      }
      if (a.type.kind === "bytes") {
        arg(i);
        return true;
      }
      this.refuse(`libCall:${e.fn}:pem`, e.loc);
      return false;
    };
    const srvRef = (): ValType => this.net.srvRef();
    /** ctx on the stack (0 = error pending) -> the tls.Server: srvNew,
     * the TLS setup, the optional secureConnection listener. */
    const tlsServer = (cbIdx: number | null): boolean => {
      this.emitPendingCheck();
      const CTX = this.acquireScratch(I32);
      const V = this.acquireScratch(srvRef());
      code.localSet(CTX);
      code.call(this.net.srvNewHelper());
      code.localTee(V);
      code.localGet(CTX);
      code.i32Const(0);
      code.call(t.serverSetupFn());
      if (cbIdx !== null) {
        code.localGet(V);
        if (!this.emitNetListener(e.args[cbIdx]!, "sock", e.fn, e.loc)) return false;
        code.i32Const(0);
        code.i32Const(0);
        code.call(this.net.addHelper(this.net.tlsFields().LV_SECCONN));
      }
      code.localGet(V);
      this.releaseScratch(srvRef(), V);
      this.releaseScratch(I32, CTX);
      return true;
    };
    /** ctx on the stack -> the https.Server with the request handler. */
    const httpsServer = (cbIdx: number | null): boolean => {
      this.emitPendingCheck();
      const CTX = this.acquireScratch(I32);
      const V = this.acquireScratch(srvRef());
      code.localSet(CTX);
      if (cbIdx !== null) {
        if (!this.emitHttpListener(e.args[cbIdx]!, "reqres", e.fn, e.loc)) return false;
      } else {
        code.refNull(EQ_HEAP);
      }
      code.call(this.http.serverNewSecureFn());
      code.localTee(V);
      code.localGet(CTX);
      code.i32Const(1);
      code.call(t.serverSetupFn());
      code.localGet(V);
      this.releaseScratch(srvRef(), V);
      this.releaseScratch(I32, CTX);
      return true;
    };
    const addListener = (list: NetList, cbIdx: number, onceIdx: number | null): boolean => {
      const once = onceIdx === null ? false : this.netOnce(e.args[onceIdx], e.fn, e.loc);
      if (once === null) return unreach();
      arg(0);
      if (!this.emitNetListener(e.args[cbIdx]!, list.arg, e.fn, e.loc)) return unreach();
      code.i32Const(once ? 1 : 0);
      code.i32Const(0);
      code.call(this.net.addHelper(list));
      return true;
    };
    switch (e.fn) {
      case "tls.createSecureContext":
        if (!pem(0) || !pem(1)) return unreach();
        code.call(t.serverCtxFn());
        this.emitPendingCheck();
        code.call(t.sctxNewFn());
        return true;
      case "tls.createSecureContextDyn":
        arg(0);
        code.i32Const(0);
        this.pushStrLitInto(code, "tls.createSecureContext");
        code.call(t.ctxFromDynFn(false));
        this.emitPendingCheck();
        code.call(t.sctxNewFn());
        return true;
      case "tls.createServer":
      case "tls.createServerCb":
        if (!pem(0) || !pem(1)) return unreach();
        code.call(t.serverCtxFn());
        return tlsServer(e.fn === "tls.createServerCb" ? 2 : null) ? true : unreach();
      case "tls.createServerDyn":
      case "tls.createServerDynCb":
        arg(0);
        this.pushStrLitInto(code, "tls.createServer");
        code.call(t.serverCtxFromDynFn(false));
        return tlsServer(e.fn === "tls.createServerDynCb" ? 1 : null) ? true : unreach();
      case "https.createServer":
        if (!pem(0) || !pem(1)) return unreach();
        code.call(t.serverCtxFn());
        return httpsServer(2) ? true : unreach();
      case "https.createServerDyn":
      case "https.createServerDynCb":
        arg(0);
        this.pushStrLitInto(code, "https.createServer");
        code.call(t.serverCtxFromDynFn(true));
        return httpsServer(e.fn === "https.createServerDynCb" ? 1 : null) ? true : unreach();
      case "tls.pemDyn":
        arg(0);
        arg(1);
        code.call(t.pemDynFn());
        this.emitPendingCheck();
        return true;
      case "tls.connect":
      case "tls.connectCb":
        arg(0);
        arg(1);
        arg(2);
        if (e.fn === "tls.connectCb") {
          if (!this.emitNetListener(e.args[3]!, "void", e.fn, e.loc)) return unreach();
        } else {
          code.refNull(this.closPairFor([], []).clos);
        }
        code.call(t.connectFn());
        this.emitPendingCheck();
        return true;
      case "tls.sockAuthorized":
        arg(0);
        code.call(t.authorizedFn());
        return true;
      case "tls.sockAuthError": {
        // string | null
        const ty = e.type;
        if (ty.kind !== "union") {
          this.refuse(`libCall:${e.fn}:shape`, e.loc);
          return unreach();
        }
        const def = this.unionDef(ty.unionId);
        const sTag = def.arms.findIndex((a) => a.kind === "string");
        const nTag = def.arms.findIndex((a) => a.kind === "nullT");
        const armSt = sTag < 0 ? null : this.unionArmStruct(ty.unionId, sTag, e.loc);
        const unionVal = this.mapType(ty, e.loc);
        if (def.arms.length !== 2 || nTag < 0 || armSt === null || unionVal === null) {
          this.refuse(`libCall:${e.fn}:shape`, e.loc);
          return unreach();
        }
        const A = this.acquireScratch(this.strRef);
        arg(0);
        code.call(t.authErrorFn());
        code.localTee(A);
        code.refIsNull();
        this.openIfResult(unionVal);
        code.globalGet(this.unions.unitGlobal(def.arms, nTag));
        code.else_();
        code.i32Const(sTag);
        code.localGet(A);
        code.structNew(armSt);
        this.close();
        this.releaseScratch(this.strRef, A);
        return true;
      }
      case "tls.sockOnSecureConnect":
        return addListener(this.net.tlsFields().L_SECURE, 1, 2);
      case "net.serverOnSecureConnection":
        return addListener(this.net.tlsFields().LV_SECCONN, 1, 2);
      case "tls.caCertsChk": {
        const sv = this.strVecInfo();
        if (e.type.kind !== "array" || e.type.elem.kind !== "string") {
          this.refuse(`libCall:${e.fn}:shape`, e.loc);
          return unreach();
        }
        void sv;
        arg(0);
        code.call(t.getDynFn());
        this.emitPendingCheck();
        return true;
      }
      case "tlsca.get": {
        // a literal type that names the module's own stores reads them
        // directly (no host import is reached)
        const a = e.args[0]!;
        if (a.kind === "strLit" && (a.value === "bundled" || a.value === "default")) {
          code.call(a.value === "bundled" ? t.bundledFn() : t.defaultFn());
          return true;
        }
        arg(0);
        code.call(t.getFn());
        this.emitPendingCheck();
        return true;
      }
      case "tlsca.root":
        code.call(t.bundledFn());
        return true;
      case "tlsca.set":
        arg(0);
        code.call(t.setFn());
        this.emitPendingCheck();
        return true;
      default:
        return false;
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitTlsoNew: (typeof netTlsPart)["emitTlsoNew"];
    emitTlsLibCall: (typeof netTlsPart)["emitTlsLibCall"];
  }
}
