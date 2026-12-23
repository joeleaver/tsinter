/* Assembler part: the lazy builders of the network and crypto surface:
 * fetch, net, tls, X.509, crypto, zlib, dgram and http.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrType, arrayOf, STRING } from "../../../../ir/nodes.js";
import { CI_PRE } from "../../classes.js";
import type { VecInfo } from "../../arrays.js";
import { dynArrX } from "../../dyn-array.js";
import { NetBuilder } from "../../net.js";
import { FetchBuilder } from "../../fetch.js";
import { TlsBuilder } from "../../tls.js";
import { X509Builder } from "../../tls-x509.js";
import { CryptoBuilder } from "../../crypto.js";
import { ZlibBuilder } from "../../zlib.js";
import { DgramBuilder } from "../../dgram.js";
import { HttpBuilder } from "../../http.js";
import { F64, type ValType } from "../../module.js";
import { EXC_STR, EXC_REF, EXC_OBJ, EQ_HEAP } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartAccessors } from "../../../../partial-class/install-part.js";

export const buildersNetPart = {
  /** #227's builder (fetch.ts): fetch(), its values and its poll phase. */
  get fetch(): FetchBuilder {
    this.fetchField ??= new FetchBuilder(this.mb, {
      fence: (c, pushMessage, code) => this.emitFenceFatal(c, pushMessage, code ?? null),
      dyn: () => this.dyn,
      strRef: () => this.strRef,
      strType: () => this.strType,
      lit: (c, s) => this.pushStrLitInto(c, s),
      concat: () => this.concatHelper(),
      strEq: () => this.strEqHelper(),
      f64ToStr: () => this.f64ToStrHelper(),
      fetchCallFunc: () => this.fetchCallFunc,
      evPollFunc: () => this.evPollFuncOrThrow(),
      ensureCapacity: (c, need) => this.emitEnsureCapacity(c, need),
      stageCursor: () => this.cursorGlobal,
      namedTrap: (c, message) => {
        const exc = this.exc();
        this.pushStrLitInto(c, message);
        c.globalSet(exc.refG);
        c.i32Const(EXC_STR);
        c.globalSet(exc.kindG);
        c.call(this.reportUncaughtHelper());
      },
      bytesType: () => this.bytesB.bytesType(),
      allocBytes: (c, kind) => this.bytesB.alloc(c, kind),
      bufType: () => this.bytesB.bufType(),
      strToUtf8: () => this.bytesB.fromStrHelper("utf8", "internal"),
      textDecode: () => this.bytesB.textDecodeHelper(),
      jsonParse: () => this.json.parse(),
      promRef: () => this.proms.promRef(),
      promMint: () => this.proms.mint(),
      promSettle: () => this.proms.settle(),
      exc: () => this.exc(),
      cellClear: (c) => this.emitCellClearInto(c),
      reportUncaught: () => this.reportUncaughtHelper(),
      checkpoint: (c) => this.emitCheckpoint(c),
      errT: () => this.exc().errT,
      causeT: () => this.fetchCauseT(),
      errIdh: this.idKeys,
      vtGlobal: (className) => this.classes.vtGlobal(className),
      plainErrVtByName: (c, nameLocal) => this.emitPlainErrVtByName(c, nameLocal, "foreign"),
      errPre: (c, pushErr) => {
        pushErr();
        c.structGet(this.exc().errT, 0);
        c.structGet(this.classes.ci(), CI_PRE);
      },
      setCellError: (c, className, name, pushMessage, code) => this.emitSetCellError(c, className, name, pushMessage, code),
      domexNew: () => this.domexNewHelper(),
      voidClos: () => this.closPairFor([], []),
      setTimeoutHandle: () => this.timers.setTimeoutHandle(),
      unrefTimer: () => this.timers.refOp(false),
      numReceived: () => this.bytesB.numReceivedHelper(),
      excObjTag: EXC_OBJ,
      excRefTag: EXC_REF,
      // Units G1-G3: a host-event source's records beside the requests.
      ...(this.hevModule ? { foreign: () => this.hev.dispatchHelper() } : {}),
    });
    return this.fetchField;
  },

  /** The net builder (net.ts): net.Server and net.Socket. */
  get net(): NetBuilder {
    this.netField ??= new NetBuilder(this.mb, {
      strRef: () => this.strRef,
      strType: () => this.strType,
      netCallFunc: () => this.netCallFuncOrThrow(),
      evPollFunc: () => this.evPollFuncOrThrow(),
      // Units G1-G3: the host-event sources, dispatched from the poll phase.
      ...(this.hevModule ? { foreign: () => this.hev.dispatchHelper() } : {}),
      ensureCapacity: (c, need) => this.emitEnsureCapacity(c, need),
      stageCursor: () => this.cursorGlobal,
      pushStrLit: (c, value) => this.pushStrLitInto(c, value),
      namedTrap: (c, message) => {
        const exc = this.exc();
        this.pushStrLitInto(c, message);
        c.globalSet(exc.refG);
        c.i32Const(EXC_STR);
        c.globalSet(exc.kindG);
        c.call(this.reportUncaughtHelper());
      },
      concat: () => this.concatHelper(),
      f64ToStr: () => this.f64ToStrHelper(),
      codeName: () => this.cp.codeNameHelper(),
      osErrnoNum: (c, name) => this.os.emitErrnoNum(c, name),
      osErrnoMessage: () => this.os.errnoMessageHelper(),
      defaultHwm: () => this.os.defaultHwmHelper(),
      stageRun: () => this.cp.stageRunHelper(),
      voidClos: () => this.closPairFor([], []),
      errClos: () => this.closPairFor([{ kind: "ref", nullable: true, typeIndex: this.exc().errT }], []),
      dataClos: () => this.closPairFor([this.bytesB.bytesRef()], []),
      sockClos: () => this.closPairFor([this.net.sockRef()], []),
      nextTickEnqueue: () => this.nextTick.enqueue(),
      excKind: () => this.exc().kindG,
      reportUncaught: () => this.reportUncaughtHelper(),
      checkpoint: (c) => this.emitCheckpoint(c),
      errType: () => this.exc().errT,
      newError: (c, className, name, pushMessage, pushCode) => {
        const exc = this.exc();
        c.globalGet(this.errVtGlobal(className, name));
        this.pushStrLitInto(c, name);
        pushMessage(c);
        pushCode(c);
        c.refNull(EQ_HEAP); // ERR_BOX (GH #146)
        c.structNew(exc.errT);
      },
      throwStack: (c) => {
        const exc = this.exc();
        const tmp = this.netThrowTmpGlobal();
        c.globalSet(tmp);
        c.globalGet(tmp);
        c.globalSet(exc.refG);
        c.globalGet(tmp);
        c.structGet(exc.errT, 0);
        c.structGet(this.classes.ci(), CI_PRE);
        c.globalSet(exc.preG);
        c.i32Const(EXC_OBJ);
        c.globalSet(exc.kindG);
      },
      bytesType: () => this.bytesB.bytesType(),
      allocBytes: (c, kind) => this.bytesB.alloc(c, kind),
      bufType: () => this.bytesB.bufType(),
      strToBytes: () => this.bytesB.fromStrHelper("utf8", "internal"),
      numReceived: () => this.bytesB.numReceivedHelper(),
      inspectStr: () => this.insp.str(),
      dynRef: () => this.dyn.dynRef(),
      attemptCheck: () => this.emitNetAttemptCheckFn(),
      // INC-29 U2: an http module's sockets and servers carry http.ts's
      // fields and behaviours.
      ...(this.httpModule
        ? {
            http: {
              consumedRead: () => this.http.consumedReadFn(),
              preClose: () => this.http.preCloseFn(),
              setTimeoutHandle: () => this.timers.setTimeoutHandle(),
              clearTimer: () => this.timers.clear(),
              refreshTimer: () => this.timers.refresh(),
              unrefTimer: () => this.timers.refOp(false),
            },
          }
        : {}),
      // INC-29 U4: a TLS module's sockets carry their TLS state (tls.ts),
      // a dgram module's handle table its UDP sockets (dgram.ts).
      ...(this.tlsModule ? { tls: { event: () => this.tls.eventFn(), hold: () => this.tls.holdFn() } } : {}),
      ...(this.dgramModule
        ? { dgram: { type: () => this.dgram.udpT(), event: () => this.dgram.eventFn(), alive: () => this.dgram.aliveFn() } }
        : {}),
    });
    return this.netField;
  },

  /** INC-29 U4: the TLS builder (tls.ts). */
  get tls(): TlsBuilder {
    const strVec = (): VecInfo => this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!;
    this.tlsField ??= new TlsBuilder(this.mb, {
      fence: (c, pushMessage, code) => this.emitFenceFatal(c, pushMessage, code ?? null),
      net: () => this.net,
      strRef: () => this.strRef,
      strType: () => this.strType,
      pushStrLit: (c, value) => this.pushStrLitInto(c, value),
      concat: () => this.concatHelper(),
      f64ToStr: () => this.f64ToStrHelper(),
      strEq: () => this.strEqHelper(),
      tlsCallFunc: () => {
        if (this.tlsCallFunc === null) throw new Error("emitter bug: a TLS key was reached but tsinter.tlsCall was never imported");
        return this.tlsCallFunc;
      },
      ensureCapacity: (c, need) => this.emitEnsureCapacity(c, need),
      stageCursor: () => this.cursorGlobal,
      namedTrap: (c, message) => {
        const exc = this.exc();
        this.pushStrLitInto(c, message);
        c.globalSet(exc.refG);
        c.i32Const(EXC_STR);
        c.globalSet(exc.kindG);
        c.call(this.reportUncaughtHelper());
      },
      voidClos: () => this.closPairFor([], []),
      errClos: () => this.closPairFor([{ kind: "ref", nullable: true, typeIndex: this.exc().errT }], []),
      sockClos: () => this.closPairFor([this.net.sockRef()], []),
      nextTickEnqueue: () => this.nextTick.enqueue(),
      excKind: () => this.exc().kindG,
      errType: () => this.exc().errT,
      newError: (c, className, name, pushMessage, pushCode) => {
        c.globalGet(this.errVtGlobal(className, name));
        this.pushStrLitInto(c, name);
        pushMessage(c);
        pushCode(c);
        c.refNull(EQ_HEAP); // ERR_BOX (GH #146)
        c.structNew(this.exc().errT);
      },
      throwStack: (c) => this.emitThrowStackTop(c),
      bytesType: () => this.bytesB.bytesType(),
      allocBytes: (c, kind) => this.bytesB.alloc(c, kind),
      bufType: () => this.bytesB.bufType(),
      strToBytes: () => this.bytesB.fromStrHelper("utf8", "internal"),
      utf8Decode: () => this.bytesB.toStrHelper("utf8"),
      numReceived: () => this.bytesB.numReceivedHelper(),
      inspectStr: () => this.insp.str(),
      inspectDyn: () => this.insp.dyn(),
      formatJ: () => this.json.formatJ(),
      dynRef: () => this.dyn.dynRef(),
      dynT: () => this.dyn.dynT(),
      objT: () => this.dyn.objT(),
      objGet: () => this.dyn.objGet(),
      truthy: () => this.dyn.truthy(),
      specificType: () => this.dyn.specificType(),
      dynBytes: () => this.tlsDynBytesFn(),
      dynArr: () => dynArrX(this.dyn),
      strVec: () => {
        const v = strVec();
        return { struct: v.struct, bufType: v.bufType };
      },
      caSet: this.caSetModule,
      x509: () => this.x509,
    });
    return this.tlsField;
  },

  /** The module's one X509Builder (tls.ts and crypto.ts share it). */
  get x509(): X509Builder {
    this.x509Field ??= new X509Builder(this.mb, {
      strRef: () => this.strRef,
      strType: () => this.strType,
      bufType: () => this.bytesB.bufType(),
      bytesType: () => this.bytesB.bytesType(),
      allocBytes: (c, kind) => this.bytesB.alloc(c, kind),
      utf8Decode: () => this.bytesB.toStrHelper("utf8"),
    });
    return this.x509Field;
  },

  /** node:crypto's builder (crypto.ts). */
  get crypto(): CryptoBuilder {
    this.cryptoField ??= new CryptoBuilder(this.mb, {
      strRef: () => this.strRef,
      strType: () => this.strType,
      bufType: () => this.bytesB.bufType(),
      bytesType: () => this.bytesB.bytesType(),
      allocBytes: (c, kind) => this.bytesB.alloc(c, kind),
      x509: () => this.x509,
      toStr: (enc) => this.bytesB.toStrHelper(enc),
      randomFunc: () => {
        if (this.randomFunc === null) throw new Error("emitter bug: a crypto random key was reached but tsinter.random was never imported");
        return this.randomFunc;
      },
      ensureCapacity: (c, need) => this.emitEnsureCapacity(c, need),
      stageCursor: () => this.cursorGlobal,
    });
    return this.cryptoField;
  },

  /** zlib.deflateSync / zlib.inflateSync's builder (zlib.ts). */
  get zlib(): ZlibBuilder {
    this.zlibField ??= new ZlibBuilder(this.mb, {
      bufType: () => this.bytesB.bufType(),
      bytesType: () => this.bytesB.bytesType(),
      allocBytes: (c, kind) => this.bytesB.alloc(c, kind),
      ensureCapacity: (c, need) => this.emitEnsureCapacity(c, need),
      stageCursor: () => this.cursorGlobal,
    });
    return this.zlibField;
  },

  /** INC-29 U4: the dgram builder (dgram.ts). */
  get dgram(): DgramBuilder {
    this.dgramField ??= new DgramBuilder(this.mb, {
      fence: (c, pushMessage, code) => this.emitFenceFatal(c, pushMessage, code ?? null),
      net: () => this.net,
      strRef: () => this.strRef,
      strType: () => this.strType,
      pushStrLit: (c, value) => this.pushStrLitInto(c, value),
      concat: () => this.concatHelper(),
      f64ToStr: () => this.f64ToStrHelper(),
      netCallFunc: () => this.netCallFuncOrThrow(),
      ensureCapacity: (c, need) => this.emitEnsureCapacity(c, need),
      stageCursor: () => this.cursorGlobal,
      namedTrap: (c, message) => {
        const exc = this.exc();
        this.pushStrLitInto(c, message);
        c.globalSet(exc.refG);
        c.i32Const(EXC_STR);
        c.globalSet(exc.kindG);
        c.call(this.reportUncaughtHelper());
      },
      voidClos: () => this.closPairFor([], []),
      errClos: () => this.closPairFor([{ kind: "ref", nullable: true, typeIndex: this.exc().errT }], []),
      msgClos: () => this.closPairFor([this.bytesB.bytesRef(), this.strVal, this.strVal, F64, F64], []),
      nextTickEnqueue: () => this.nextTick.enqueue(),
      excKind: () => this.exc().kindG,
      errType: () => this.exc().errT,
      newError: (c, className, name, pushMessage, pushCode) => {
        c.globalGet(this.errVtGlobal(className, name));
        this.pushStrLitInto(c, name);
        pushMessage(c);
        pushCode(c);
        c.refNull(EQ_HEAP); // ERR_BOX (GH #146)
        c.structNew(this.exc().errT);
      },
      throwStack: (c) => this.emitThrowStackTop(c),
      bytesType: () => this.bytesB.bytesType(),
      allocBytes: (c, kind) => this.bytesB.alloc(c, kind),
      bufType: () => this.bytesB.bufType(),
      strToBytes: () => this.bytesB.fromStrHelper("utf8", "internal"),
      strToNumber: () => this.strToNumHelper(),
      specificType: () => this.dyn.specificType(),
      dynRef: () => this.dyn.dynRef(),
      dynT: () => this.dyn.dynT(),
      dynBytes: () => this.tlsDynBytesFn(),
      dynArr: () => dynArrX(this.dyn),
    });
    return this.dgramField;
  },

  /** The http builder (http.ts). */
  get http(): HttpBuilder {
    const errRef = (): ValType => ({ kind: "ref", nullable: true, typeIndex: this.exc().errT });
    this.httpField ??= new HttpBuilder(this.mb, {
      fence: (c, pushMessage, code) => this.emitFenceFatal(c, pushMessage, code ?? null),
      net: () => this.net,
      strRef: () => this.strRef,
      strType: () => this.strType,
      pushStrLit: (c, value) => this.pushStrLitInto(c, value),
      concat: () => this.concatHelper(),
      f64ToStr: () => this.f64ToStrHelper(),
      strEq: () => this.strEqHelper(),
      voidClos: () => this.closPairFor([], []),
      errClos: () => this.closPairFor([errRef()], []),
      dataClos: () => this.closPairFor([this.bytesB.bytesRef()], []),
      sockClos: () => this.closPairFor([this.net.sockRef()], []),
      reqResClos: () => this.closPairFor([this.http.incRef(), this.http.resRef()], []),
      incClos: () => this.closPairFor([this.http.incRef()], []),
      nextTickEnqueue: () => this.nextTick.enqueue(),
      excKind: () => this.exc().kindG,
      checkpoint: (c) => this.emitCheckpoint(c),
      errType: () => this.exc().errT,
      newError: (c, className, name, pushMessage, pushCode) => {
        const exc = this.exc();
        c.globalGet(this.errVtGlobal(className, name));
        this.pushStrLitInto(c, name);
        pushMessage(c);
        pushCode(c);
        c.refNull(EQ_HEAP); // ERR_BOX (GH #146)
        c.structNew(exc.errT);
      },
      throwStack: (c) => {
        const exc = this.exc();
        const tmp = this.netThrowTmpGlobal();
        c.globalSet(tmp);
        c.globalGet(tmp);
        c.globalSet(exc.refG);
        c.globalGet(tmp);
        c.structGet(exc.errT, 0);
        c.structGet(this.classes.ci(), CI_PRE);
        c.globalSet(exc.preG);
        c.i32Const(EXC_OBJ);
        c.globalSet(exc.kindG);
      },
      bytesType: () => this.bytesB.bytesType(),
      allocBytes: (c, kind) => this.bytesB.alloc(c, kind),
      bufType: () => this.bytesB.bufType(),
      strToBytes: (enc) => this.bytesB.fromStrHelper(enc, "internal"),
      setTimeoutHandle: () => this.timers.setTimeoutHandle(),
      setInterval: () => this.timers.setInterval(),
      clearTimer: () => this.timers.clear(),
      unrefTimer: () => this.timers.refOp(false),
      now: () => this.nowFuncOrThrow(),
      wallClock: () => this.wallClockFuncOrThrow(),
      inspectStr: () => this.insp.str(),
      inspectStrArr: () => this.httpInspectStrArrFn(),
      numReceived: () => this.bytesB.numReceivedHelper(),
      registerLate: (build) => this.lateBuilds.push(build),
      strToNumber: () => this.strToNumHelper(),
      utf8Decode: () => this.bytesB.toStrHelper("utf8"),
      toLowerCase: () => this.casing.toLowerCase(),
      // INC-29 U4: https's client dials through tls.connect (tls.ts).
      ...(this.tlsModule ? { tls: { agentConnect: () => this.tls.agentConnectFn(), tlsoT: () => this.tls.tlsoT() } } : {}),
    });
    return this.httpField;
  },
} satisfies ThisType<Assembler> & PartAccessors;

declare module "../../emitter.js" {
  interface Assembler {
    readonly fetch: (typeof buildersNetPart)["fetch"];
    readonly net: (typeof buildersNetPart)["net"];
    readonly tls: (typeof buildersNetPart)["tls"];
    readonly x509: (typeof buildersNetPart)["x509"];
    readonly crypto: (typeof buildersNetPart)["crypto"];
    readonly zlib: (typeof buildersNetPart)["zlib"];
    readonly dgram: (typeof buildersNetPart)["dgram"];
    readonly http: (typeof buildersNetPart)["http"];
  }
}
