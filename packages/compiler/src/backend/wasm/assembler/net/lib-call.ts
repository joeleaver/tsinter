/* Assembler part: INC-29 U1, node:net's libCalls (net.ts; abi.ts
 * netCall), the argument checks they make (int32 ranges, the connect
 * attempt timeout and the connect option bag), and the fence.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { NET_LISTS, type NetList } from "../../netb/lists.js";
import { Code } from "../../code.js";
import { F64, I32 } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const netLibCallPart = {
  /** node:net's libCalls (net.ts; abi.ts netCall). Answers false for a key
   * this does not handle (it then refuses by its own libCall name). */
  emitNetLibCall(e: Extract<WExpr, { kind: "libCall" }>): boolean {
    if (!e.fn.startsWith("net.")) return false;
    const code = this.fn.code;
    const L = NET_LISTS;
    const unreach = (): true => {
      code.unreachable();
      return true;
    };
    if (this.netModule && this.cpEventModule) {
      // One poll phase per module: a module that both spawns children
      // asynchronously and uses node:net has no claim and no build here.
      this.refuse("libCall:net:with-spawn", e.loc);
      return unreach();
    }
    const vpair = this.closPairFor([], []);
    const vnull = (): void => code.refNull(vpair.clos);
    const ecNull = (): void => code.refNull(this.closPairFor([{ kind: "ref", nullable: true, typeIndex: this.exc().errT }], []).clos);
    const listen = (port: WExpr, host: WExpr | null, v6: WExpr | null, cb: WExpr | null): boolean => {
      if (e.type.kind !== "void") {
        this.refuse(`libCall:${e.fn}:value`, e.loc);
        return unreach();
      }
      this.walkExpr(e.args[0]!);
      this.walkExpr(port);
      if (host !== null) this.walkExpr(host);
      else this.pushStrLitInto(code, "");
      if (v6 !== null) this.walkExpr(v6);
      else code.i32Const(0);
      if (cb !== null) {
        if (!this.emitNetOptionalVoidCb(cb, e.fn, e.loc)) return unreach();
      } else vnull();
      code.call(this.net.listenHelper());
      code.drop();
      this.emitPendingCheck();
      return true;
    };
    const addListener = (list: NetList, cb: WExpr, onceArg: WExpr | undefined, after?: () => void): boolean => {
      const once = this.netOnce(onceArg, e.fn, e.loc);
      if (once === null) return unreach();
      const recvT = list.owner === "sock" ? this.net.sockRef() : this.net.srvRef();
      const R = this.acquireScratch(recvT);
      this.walkExpr(e.args[0]!);
      code.localTee(R);
      if (!this.emitNetListener(cb, list.arg, e.fn, e.loc)) {
        this.releaseScratch(recvT, R);
        return unreach();
      }
      code.i32Const(once ? 1 : 0);
      code.i32Const(0);
      code.call(this.net.addHelper(list));
      if (after !== undefined) {
        code.localGet(R);
        after();
      }
      this.releaseScratch(recvT, R);
      return true;
    };
    /** write/end of a chunk: string -> its UTF-8 bytes and its own length. */
    const pushChunk = (chunk: WExpr): void => {
      if (chunk.type.kind === "string") {
        const S = this.acquireScratch(this.strRef);
        this.walkExpr(chunk);
        code.localTee(S);
        code.call(this.bytesB.fromStrHelper("utf8", "internal"));
        code.localGet(S);
        code.arrayLen();
        this.releaseScratch(this.strRef, S);
      } else {
        const B = this.acquireScratch(this.bytesB.bytesRef());
        this.walkExpr(chunk);
        code.localTee(B);
        code.localGet(B);
        code.structGet(this.bytesB.bytesType(), 2);
        this.releaseScratch(this.bytesB.bytesRef(), B);
      }
    };
    switch (e.fn) {
      case "net.getAutoSelTimeout":
        code.globalGet(this.net.autoselGlobal());
        return true;
      case "net.setAutoSelTimeout": {
        // validateInt32(value, 'value', 1), then the sub-10ms floor.
        const V = this.acquireScratch(F64);
        this.walkExpr(e.args[0]!);
        code.localSet(V);
        this.emitNetInt32Check(code, () => code.localGet(V), "value");
        code.localGet(V);
        code.f64Const(10);
        code.f64Max();
        code.globalSet(this.net.autoselGlobal());
        this.releaseScratch(F64, V);
        return true;
      }
      case "net.createServer":
        code.call(this.net.srvNewHelper());
        return true;
      case "net.createServerCb": {
        const V = this.acquireScratch(this.net.srvRef());
        code.call(this.net.srvNewHelper());
        code.localTee(V);
        if (!this.emitNetListener(e.args[0]!, "sock", e.fn, e.loc)) return unreach();
        code.i32Const(0);
        code.i32Const(0);
        code.call(this.net.addHelper(L.LV_CONN));
        code.localGet(V);
        this.releaseScratch(this.net.srvRef(), V);
        return true;
      }
      case "net.listen":
        return listen(e.args[1]!, null, null, null);
      case "net.listenCb":
        return listen(e.args[1]!, null, null, e.args[2]!);
      case "net.listenOpts":
        return listen(e.args[1]!, e.args[2]!, e.args[3]!, null);
      case "net.listenOptsCb":
        return listen(e.args[1]!, e.args[2]!, e.args[3]!, e.args[4]!);
      case "net.serverPort":
        this.walkExpr(e.args[0]!);
        code.call(this.net.srvPortHelper());
        this.emitPendingCheck();
        return true;
      case "net.serverClose": {
        const V = this.acquireScratch(this.net.srvRef());
        this.walkExpr(e.args[0]!);
        code.localSet(V);
        if (this.closeOverride) {
          // server.close() runs the override when one is set.
          code.localGet(V);
          code.structGet(this.net.srvType(), this.net.srvOverrideField());
          code.refIsNull();
          this.openIf();
          code.localGet(V);
          vnull();
          code.call(this.net.srvCloseHelper());
          code.else_();
          code.localGet(V);
          code.structGet(this.net.srvType(), this.net.srvOverrideField());
          code.refCast(vpair.clos);
          code.localGet(V);
          code.structGet(this.net.srvType(), this.net.srvOverrideField());
          code.refCast(vpair.clos);
          code.structGet(vpair.clos, 0);
          code.callRef(vpair.fn);
          this.close();
          this.emitPendingCheck();
        } else {
          code.localGet(V);
          vnull();
          code.call(this.net.srvCloseHelper());
        }
        this.releaseScratch(this.net.srvRef(), V);
        return true;
      }
      case "net.serverCloseCb":
        if (this.closeOverride) {
          // The override would receive this callback: not built.
          this.refuse("libCall:net.serverCloseCb:override", e.loc);
          return unreach();
        }
        this.walkExpr(e.args[0]!);
        if (!this.emitNetOptionalVoidCb(e.args[1]!, e.fn, e.loc)) return unreach();
        code.call(this.net.srvCloseHelper());
        return true;
      case "net.serverCloseBind": {
        if (e.type.kind !== "func") {
          this.refuse("libCall:net.serverCloseBind:shape", e.loc);
          return unreach();
        }
        const made = this.netCloseBindFor(e.type, e.loc);
        if (made === null) return unreach();
        this.mb.declareFuncRef(made.fn);
        code.refFunc(made.fn);
        this.walkExpr(e.args[0]!);
        code.structNew(made.env);
        return true;
      }
      case "net.serverSetCloseOverride": {
        const fnT = e.args[1]!.type;
        if (fnT.kind !== "func") {
          this.refuse("libCall:net.serverSetCloseOverride:shape", e.loc);
          return unreach();
        }
        const made = this.netOverrideFor(fnT, e.loc);
        if (made === null) return unreach();
        this.walkExpr(e.args[0]!);
        this.mb.declareFuncRef(made.fn);
        code.refFunc(made.fn);
        this.walkExpr(e.args[1]!);
        code.structNew(made.env);
        code.structSet(this.net.srvType(), this.net.srvOverrideField());
        return true;
      }
      case "net.serverOnClose":
        return addListener(L.LV_CLOSE, e.args[1]!, e.args[2]);
      case "net.serverOnListening":
        return addListener(L.LV_LISTENING, e.args[1]!, e.args[2]);
      case "net.serverOnError":
        return addListener(L.LV_ERROR, e.args[1]!, e.args[2]);
      case "net.serverOnConnection": {
        if (!this.tlsModule) return addListener(L.LV_CONN, e.args[1]!, e.args[2]);
        // INC-29 U4: a tls.Server's 'connection' listener is a named fence
        const once = this.netOnce(e.args[2], e.fn, e.loc);
        if (once === null) return unreach();
        const R = this.acquireScratch(this.net.srvRef());
        this.walkExpr(e.args[0]!);
        code.localTee(R);
        code.call(this.tls.connGuardFn());
        code.drop();
        this.emitPendingCheck();
        code.localGet(R);
        this.releaseScratch(this.net.srvRef(), R);
        if (!this.emitNetListener(e.args[1]!, "sock", e.fn, e.loc)) return unreach();
        code.i32Const(once ? 1 : 0);
        code.i32Const(0);
        code.call(this.net.addHelper(L.LV_CONN));
        return true;
      }
      case "net.connect":
      case "net.connectCb":
      case "net.connectAttempt": {
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        if (e.fn === "net.connectCb") {
          if (!this.emitNetListener(e.args[2]!, "void", e.fn, e.loc)) return unreach();
        } else vnull();
        if (e.fn === "net.connectAttempt") this.walkExpr(e.args[2]!);
        else code.refNull(this.dyn.dynT());
        code.call(this.net.connectHelper());
        this.emitPendingCheck();
        return true;
      }
      case "net.connectOptsChk": {
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        code.call(this.netConnectOptsChkFn());
        this.emitPendingCheck();
        // Always throws (the fence ends it): the declared result is never
        // read.
        const soft = this.mapTypeSoft(e.type);
        if (soft.kind === "ref") code.refNull(soft.typeIndex);
        else if (soft.kind === "f64") code.f64Const(0);
        else if (soft.kind === "i32") code.i32Const(0);
        return true;
      }
      case "net.sockWrite":
      case "net.sockWriteBytes":
        this.walkExpr(e.args[0]!);
        pushChunk(e.args[1]!);
        ecNull();
        code.call(this.net.sockWriteHelper());
        code.drop();
        return true;
      case "net.sockEnd":
        this.walkExpr(e.args[0]!);
        code.refNull(this.bytesB.bytesType());
        code.i32Const(0);
        ecNull();
        code.call(this.net.sockEndHelper());
        return true;
      case "net.sockEndStr":
      case "net.sockEndBytes":
        this.walkExpr(e.args[0]!);
        pushChunk(e.args[1]!);
        ecNull();
        code.call(this.net.sockEndHelper());
        return true;
      case "net.sockWriteDyn":
      case "net.sockEndDyn":
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        ecNull();
        code.call(this.netDynChunkFn(e.fn === "net.sockWriteDyn"));
        if (e.fn === "net.sockWriteDyn") code.drop();
        this.emitPendingCheck();
        return true;
      case "net.sockDestroy":
        this.walkExpr(e.args[0]!);
        code.refNull(this.exc().errT);
        code.call(this.net.destroyHelper());
        return true;
      case "net.sockDestroySoon":
        this.walkExpr(e.args[0]!);
        code.call(this.net.destroySoonHelper());
        return true;
      case "net.sockPause":
      case "net.sockResume": {
        const S = this.acquireScratch(this.net.sockRef());
        this.walkExpr(e.args[0]!);
        code.localTee(S);
        code.call(e.fn === "net.sockPause" ? this.net.pauseHelper() : this.net.resumeHelper());
        if (e.type.kind !== "void") code.localGet(S);
        this.releaseScratch(this.net.sockRef(), S);
        return true;
      }
      case "net.sockSetNoDelay": {
        const S = this.acquireScratch(this.net.sockRef());
        this.walkExpr(e.args[0]!);
        code.localTee(S);
        this.walkExpr(e.args[1]!);
        code.call(this.net.setNoDelayHelper());
        if (e.type.kind !== "void") code.localGet(S);
        this.releaseScratch(this.net.sockRef(), S);
        return true;
      }
      case "net.sockDestroyed":
        this.walkExpr(e.args[0]!);
        code.call(this.net.destroyedHelper());
        return true;
      case "net.sockWritable":
        this.walkExpr(e.args[0]!);
        code.call(this.net.writableGetterHelper());
        return true;
      case "net.sockReadable":
        this.walkExpr(e.args[0]!);
        code.call(this.net.readableHelper());
        return true;
      case "net.sockBytesWritten":
        this.walkExpr(e.args[0]!);
        code.call(this.net.bytesWrittenHelper());
        return true;
      case "net.sockRemoteAddress": {
        if (e.type.kind !== "union") {
          this.refuse("libCall:net.sockRemoteAddress:shape", e.loc);
          return unreach();
        }
        const def = this.unionDef(e.type.unionId);
        const sTag = def.arms.findIndex((a) => a.kind === "string");
        const uTag = def.arms.findIndex((a) => a.kind === "undefinedT");
        const armSt = sTag < 0 ? null : this.unionArmStruct(e.type.unionId, sTag, e.loc);
        const unionVal = this.mapType(e.type, e.loc);
        if (def.arms.length !== 2 || uTag < 0 || armSt === null || unionVal === null) {
          this.refuse("libCall:net.sockRemoteAddress:shape", e.loc);
          return unreach();
        }
        const A = this.acquireScratch(this.strRef);
        this.walkExpr(e.args[0]!);
        code.call(this.net.remoteAddressHelper());
        code.localTee(A);
        code.refIsNull();
        this.openIfResult(unionVal);
        code.globalGet(this.unions.undefGlobal());
        code.else_();
        code.i32Const(sTag);
        code.localGet(A);
        code.structNew(armSt);
        this.close();
        this.releaseScratch(this.strRef, A);
        return true;
      }
      case "net.sockOnData":
        return addListener(L.L_DATA, e.args[1]!, e.args[2], () => code.call(this.net.dataAddedHelper()));
      case "net.sockOnEnd":
        return addListener(L.L_END, e.args[1]!, e.args[2]);
      case "net.sockOnClose":
        return addListener(L.L_CLOSE, e.args[1]!, e.args[2]);
      case "net.sockOnError":
        return addListener(L.L_ERROR, e.args[1]!, e.args[2]);
      case "net.sockOnConnect":
        return addListener(L.L_CONNECT, e.args[1]!, e.args[2]);
      case "net.sockOnFinish":
        return addListener(L.L_FINISH, e.args[1]!, undefined);
      default:
        return false;
    }
  },

  /** validateInt32(value, name, 1) over the f64 `push` pushes: Node's
   * ERR_OUT_OF_RANGE for a non-integer and for one outside [1, 2^31 - 1]
   * (the caller's pending check unwinds). */
  emitNetInt32Check(c: Code, push: () => void, name: string, min = 1): void {
    // !NumberIsInteger: NaN, +-Infinity, or a fraction.
    push();
    c.f64Trunc();
    push();
    c.f64Ne();
    push();
    push();
    c.f64Sub();
    c.f64Const(0);
    c.f64Ne();
    c.i32Or();
    this.openIf();
    this.emitSetCellError(c, "%RangeError", "RangeError", (c2) => {
      this.pushStrLitInto(c2, `The value of "${name}" is out of range. It must be an integer. Received `);
      push();
      c2.call(this.bytesB.numReceivedHelper());
      c2.call(this.concatHelper());
    }, "ERR_OUT_OF_RANGE");
    this.emitUnwind();
    c.else_();
    push();
    c.f64Const(min);
    c.f64Lt();
    push();
    c.f64Const(2147483647);
    c.f64Gt();
    c.i32Or();
    this.openIf();
    this.emitSetCellError(c, "%RangeError", "RangeError", (c2) => {
      this.pushStrLitInto(c2, `The value of "${name}" is out of range. It must be >= ${min} && <= 2147483647. Received `);
      push();
      c2.call(this.bytesB.numReceivedHelper());
      c2.call(this.concatHelper());
    }, "ERR_OUT_OF_RANGE");
    this.emitUnwind();
    this.close();
    this.close();
  },

  /** `%w.net.attemptCheck(dyn) -> i32` — lookupAndConnect's
   * validateInt32(autoSelectFamilyAttemptTimeout,
   * 'options.autoSelectFamilyAttemptTimeout', 1) on a checked-dynamic
   * value (null = the option is absent): 1, or 0 with the error pending. */
  emitNetAttemptCheckFn(): number {
    if (this.netAttemptCheckField !== null) return this.netAttemptCheckField;
    const dynRefT = this.dyn.dynRef();
    const idx = this.mb.declareFunc(this.mb.funcType([dynRefT], [I32]), "%w.net.attemptCheck");
    this.netAttemptCheckField = idx;
    const c = new Code();
    const D = 0;
    const N = 1;
    const name = "options.autoSelectFamilyAttemptTimeout";
    const fail = (className: string, ctor: string, msg: (c2: Code) => void, codeLit: string): void => {
      this.emitSetCellError(c, className, ctor, msg, codeLit);
      c.i32Const(0);
      c.return_();
    };
    c.localGet(D);
    c.refIsNull();
    c.ifVoid();
    c.i32Const(1);
    c.return_();
    c.end();
    // An undefined or null option is absent (`!= null`).
    c.localGet(D);
    c.structGet(this.dyn.dynT(), 0);
    c.i32Const(6);
    c.i32Eq();
    c.localGet(D);
    c.structGet(this.dyn.dynT(), 0);
    c.i32Eqz();
    c.i32Or();
    c.ifVoid();
    c.i32Const(1);
    c.return_();
    c.end();
    c.localGet(D);
    c.structGet(this.dyn.dynT(), 0);
    c.i32Const(2);
    c.i32Ne();
    c.ifVoid();
    fail("%TypeError", "TypeError", (c2) => {
      this.pushStrLitInto(c2, `The "${name}" property must be of type number. Received `);
      c2.localGet(D);
      c2.call(this.dyn.specificType());
      c2.call(this.concatHelper());
    }, "ERR_INVALID_ARG_TYPE");
    c.end();
    c.localGet(D);
    c.structGet(this.dyn.dynT(), 1);
    c.localSet(N);
    c.localGet(N);
    c.f64Trunc();
    c.localGet(N);
    c.f64Ne();
    c.localGet(N);
    c.localGet(N);
    c.f64Sub();
    c.f64Const(0);
    c.f64Ne();
    c.i32Or();
    c.ifVoid();
    fail("%RangeError", "RangeError", (c2) => {
      this.pushStrLitInto(c2, `The value of "${name}" is out of range. It must be an integer. Received `);
      c2.localGet(N);
      c2.call(this.bytesB.numReceivedHelper());
      c2.call(this.concatHelper());
    }, "ERR_OUT_OF_RANGE");
    c.end();
    c.localGet(N);
    c.f64Const(1);
    c.f64Lt();
    c.localGet(N);
    c.f64Const(2147483647);
    c.f64Gt();
    c.i32Or();
    c.ifVoid();
    fail("%RangeError", "RangeError", (c2) => {
      this.pushStrLitInto(c2, `The value of "${name}" is out of range. It must be >= 1 && <= 2147483647. Received `);
      c2.localGet(N);
      c2.call(this.bytesB.numReceivedHelper());
      c2.call(this.concatHelper());
    }, "ERR_OUT_OF_RANGE");
    c.end();
    c.i32Const(1);
    this.mb.setBody(idx, [F64], c.bytes());
    return idx;
  },

  /** `%w.net.connectOptsChk(opts, fence)` — net.connect over a runtime
   * option bag, in Node's order: the Socket constructor's objectMode
   * checks, then lookupAndConnect's host and port checks and the attempt
   * budget, then the compiler-rendered fence (always throws). */
  netConnectOptsChkFn(): number {
    if (this.netConnectOptsChkField !== null) return this.netConnectOptsChkField;
    const dynRefT = this.dyn.dynRef();
    const idx = this.mb.declareFunc(this.mb.funcType([dynRefT, this.strRef], []), "%w.net.connectOptsChk");
    this.netConnectOptsChkField = idx;
    const c = new Code();
    const D = 0;
    const FENCE = 1;
    const O = 2;
    const V = 3;
    const RV = 4;
    const N = 5;
    const dynT = this.dyn.dynT();
    const get = (key: string): void => {
      c.localGet(O);
      this.pushStrLitInto(c, key);
      c.call(this.dyn.objGet());
      c.localSet(V);
    };
    // A present, truthy member.
    const truthy = (): void => {
      c.localGet(V);
      c.refIsNull();
      c.ifResult(I32);
      c.i32Const(0);
      c.else_();
      c.localGet(V);
      c.call(this.dyn.truthy());
      c.end();
    };
    const argValue = (prop: string, push: () => void): void => {
      this.emitSetCellError(c, "%TypeError", "TypeError", (c2) => {
        this.pushStrLitInto(c2, `The property '${prop}' is not supported. Received `);
        push();
        c2.f64Const(0);
        c2.f64Const(2);
        c2.call(this.insp.dyn());
        c2.call(this.concatHelper());
      }, "ERR_INVALID_ARG_VALUE");
      c.return_();
    };
    // A non-object bag: Node's normalizeArgs would read it as a port; the
    // lowering only sends objects here.
    c.localGet(D);
    c.structGet(dynT, 0);
    c.i32Const(5);
    c.i32Ne();
    c.ifVoid();
    c.localGet(FENCE);
    this.emitNetFence(c);
    c.return_();
    c.end();
    c.localGet(D);
    c.structGet(dynT, 2);
    c.refCast(this.dyn.objT());
    c.localSet(O);
    get("objectMode");
    truthy();
    c.ifVoid();
    argValue("options.objectMode", () => c.localGet(V));
    c.end();
    get("readableObjectMode");
    c.localGet(V);
    c.localSet(RV);
    truthy();
    c.localSet(N);
    get("writableObjectMode");
    c.localGet(N);
    c.ifVoid();
    argValue("options.readableObjectMode", () => c.localGet(RV));
    c.end();
    truthy();
    c.ifVoid();
    argValue("options.writableObjectMode", () => c.localGet(V));
    c.end();
    // Everything after the constructor's checks (the timeout option,
    // ERR_MISSING_ARGS, the host, localAddress, the port, autoSelectFamily,
    // the budget) is the fence's: a bag this lowering could not model
    // refuses here, loudly.
    c.localGet(FENCE);
    this.emitNetFence(c);
    this.mb.setBody(idx, [this.dyn.objRef(), dynRefT, dynRefT, I32], c.bytes());
    return idx;
  },

  /** End the program at the lowering fence (GH #86) whose rendered text
   * (message + "[SC2020 at file:line]") is the string on the stack. */
  emitNetFence(c: Code): void {
    const S = this.netFenceTmp();
    c.globalSet(S);
    this.emitFenceFatal(c, (c2) => c2.globalGet(S), "");
  },

  netFenceTmp(): number {
    this.netFenceTmpField ??= this.mb.addGlobal(this.strRef, true, (w) => {
      w.u8(0xd0);
      w.sleb(this.strType);
    });
    return this.netFenceTmpField;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitNetLibCall: (typeof netLibCallPart)["emitNetLibCall"];
    emitNetInt32Check: (typeof netLibCallPart)["emitNetInt32Check"];
    emitNetAttemptCheckFn: (typeof netLibCallPart)["emitNetAttemptCheckFn"];
    netConnectOptsChkFn: (typeof netLibCallPart)["netConnectOptsChkFn"];
    emitNetFence: (typeof netLibCallPart)["emitNetFence"];
    netFenceTmp: (typeof netLibCallPart)["netFenceTmp"];
  }
}
