/* Assembler part: the lazy builders of the checked-dynamic surface,
 * JSON.parse and util.inspect.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { DynBuilder } from "../../dyn.js";
import { InspectBuilder } from "../../inspect.js";
import { FETCH_CLASS_NAMES } from "../../fetchb/layout.js";
import { JsonBuilder } from "../../json.js";
import { Code } from "../../code.js";
import { I32 } from "../../module.js";
import { EXC_STR, ERR_NAME, ERR_MESSAGE, ERR_CODE, ERR_BOX, FETCH_CAUSE } from "../consts/layout.js";
import { NULL_PROTO_TOSTR_REFUSAL, ACCESSOR_READ_REFUSAL, PROTO_LINK_REFUSAL } from "../consts/limits.js";
import type { BytesMethodDeps } from "../../dynb/deps.js";
import type { Assembler } from "../../emitter.js";
import type { PartAccessors } from "../../../../partial-class/install-part.js";

export const buildersDynPart = {
  get dyn(): DynBuilder {
    const bytesMethods = (): BytesMethodDeps | undefined => this.bytesDyn.live
      ? { bytes: this.bytesB, toNumber: () => this.dynToNumberFn(), inspectS: () => this.insp.dynS() }
      : undefined;
    this.dynField ??= new DynBuilder(this.mb, {
      idSlot: this.idKeys,
      undefSlots: this.undefSlots,
      ...(this.vouching() ? { handsOnArgs: (c: Code, from: number, to: number) => this.emitHandsOnArgs(c, from, to) } : {}),
      // ctorPlaceholderHelper's boxes; run() builds what needs them last
      builtinCtorBoxes: true,
      ...(this.extrasLive.arrays.size > 0 || this.extrasLive.shapes.size > 0 ? { extras: { of: () => this.extrasOfHelper(), ensure: () => this.extrasEnsureHelper(), count: () => this.extrasCountHelper() } } : {}),
      ...(this.symModule
        ? {
            sym: {
              symType: () => this.syms.structType(),
              toStr: () => this.syms.toStringHelper(),
              descField: () => this.syms.descField(),
              keyStr: () => this.syms.keyStr(),
              fromKey: () => this.syms.fromKey(),
              isGenuineKey: () => this.syms.isGenuineKey(),
            },
          }
        : {}),
      ...(this.bigModule
        ? {
            big: {
              bigType: () => this.big.bigType,
              truthy: () => this.big.truthy(),
              eq: () => this.big.eq(),
              toStr10: () => this.big.toStr10(),
              toStrRadix: () => this.big.toStrRadix(),
              hash: () => this.big.hash(),
            },
          }
        : {}),
      // INC-29 U1: a net module boxes its Sockets and Servers as HANDLEs.
      // A module holding process.stdout/stderr as values boxes those as
      // HANDLEs too (PS_TAG_*), composed in front of the family's surface.
      ...this.composeProcStreamHandle(this.netModule
        ? {
            handle: this.httpModule
              ? {
                  // INC-29 U2: http's handles (tags 3..6) beside net's.
                  keyGet: () => this.httpTopKeyGetFn(),
                  invoke: (m: string) => this.httpTopInvokeFn(m),
                  keySet: () => this.httpTopKeySetFn(),
                  classNames: [
                    [3, "IncomingMessage"],
                    [4, "ServerResponse"],
                    [5, "ClientRequest"],
                    [6, "Agent"],
                  ] as const,
                }
              : { keyGet: () => this.netHandleKeyGetFn(), invoke: (m: string) => this.netHandleInvokeFn(m) },
          }
        : this.fetchModule
          ? {
              // #227: a fetch module boxes its Responses, Headers,
              // AbortSignals and ArrayBuffers as HANDLEs (tags 7..10).
              handle: {
                keyGet: () => this.fetch.keyGetFn(),
                invoke: (m: string) => this.fetch.invokeFn(m),
                classNames: FETCH_CLASS_NAMES,
                noun: "fetch value",
                toStringTags: true,
              },
            }
          : {}),
      // Asked where a method is emitted, so a module that never does is not
      // built twice (dynb/bytes-dyn.ts).
      get bytesMethods() {
        return bytesMethods();
      },
      strRef: () => this.strRef,
      strType: () => this.strType,
      strEq: () => this.strEqHelper(),
      concat: () => this.concatHelper(),
      f64ToStr: () => this.f64ToStrHelper(),
      lit: (c, s) => this.pushStrLitInto(c, s),
      throwTypeError: (c, pushMessage) =>
        this.emitSetCellError(c, "%TypeError", "TypeError", pushMessage, null),
      arrVec: () => this.dynVecInfo(),
      arrPush: () => this.vecs.pushOne(this.dynVecInfo()),
      arrNewLen: () => this.vecs.newLen(this.dynVecInfo()),
      arraySort: () => this.arraySort,
      strCpAt: () => this.strs.cpAt(),
      errT: () => this.exc().errT,
      errName: () => ERR_NAME,
      errMessage: () => ERR_MESSAGE,
      errCode: () => ERR_CODE,
      errBox: () => ERR_BOX,
      throwError: (c, className, name, pushMessage) =>
        this.emitSetCellError(c, className, name, pushMessage, null),
      fence: (c, pushMessage, code) => this.emitFenceFatal(c, pushMessage, code ?? null),
      errStopTest: (c, pushErr) => this.emitErrStopTest(c, pushErr),
      ...(this.mod.errViews !== undefined ? { errView: (c: Code, op: "kind" | "get" | "set" | "keys", pushArgs: (c: Code) => void) => this.errViewCall(c, op, pushArgs) } : {}),
      ...(this.errNamePres().length > 0 ? { errNameTest: (c: Code, pushErr: (c: Code) => void) => this.emitErrStopTest(c, pushErr, true) } : {}),
      ...(this.domexLive ? { errIsDomex: (c: Code, pushErr: (c: Code) => void) => this.emitIsDomexOf(c, pushErr) } : {}),
      ...(this.errProtoNames().size > 0 ? { errProtoDeclares: () => this.errProtoDeclares() } : {}),
      ...(this.classes.meta("%Error") !== undefined ? { errExactKind: () => this.errExactKind(), errClassName: () => this.errClassNameHelper() } : {}),
      ...(this.undefSlots ? { holesMade: () => this.holesMadeGlobal() } : {}),
      excKind: () => this.exc().kindG,
      envViewName: (c) => this.cutEnvViewName(c),
      boxViewSnap: (c, pushSnap) => this.boxEnvViewSnap(c, pushSnap),
      strCmpU16: () => this.strCmpHelper(true),
      strSlice: () => this.strs.slice(),
      strIndexOf: () => this.strs.indexOf(),
      strMatchAt: () => this.strs.matchAt(),
      jsonQuoteStr: () => this.json.quoteStr(),
      toPrecision: () => this.json.toPrecision(),
      toFixed: () => this.json.toFixed(),
      toRadix: () => this.toRadixHelper(),
      bytesRefU8: () => this.bytesB.bytesRef(),
      bytesTypeU8: () => this.bytesB.bytesType(),
      bytesEquals: () => this.bytesB.equalsHelper("u8"),
      bytesLen: () => this.bytesB.length(),
      bytesGet: () => this.bytesB.get("u8"),
      bytesSet: () => this.bytesB.setElem("u8"),
      bytesToStrUtf8: () => this.bytesB.toStrHelper("utf8"),
      jsToNumber: () => this.jsToNumberHelper(),
      sameValueF64: () => this.sameValueF64Helper(),
      deqEnter: () => this.deqEnterHelper(),
      deqLeave: () => this.deqLeaveHelper(),
      ...(!this.domexLive && this.fhLive
        ? { fromErrorExtra: (c: Code, errLocal: number, objLocal: number): void => this.emitSysErrPut(c, errLocal, objLocal) }
        : {}),
      ...(this.domexLive
        ? {
            fromErrorExtra: (c: Code, errLocal: number, objLocal: number): void => {
              // A DOMException's `code` crosses as its derived legacy
              // NUMBER and its `cause` crosses as itself (board #187).
              this.emitIsDomexInto(c, errLocal);
              c.ifVoid();
              c.localGet(objLocal);
              this.pushStrLitInto(c, "code");
              this.dynField!.boxSureNum(c, (x) => {
                x.localGet(errLocal);
                x.structGet(this.exc().errT, ERR_NAME);
                x.call(this.domexCodeHelper());
              });
              c.call(this.dynField!.objPut());
              this.emitDomexHasCauseInto(c, errLocal);
              c.ifVoid();
              c.localGet(objLocal);
              this.pushStrLitInto(c, "cause");
              this.emitDomexCauseInto(c, errLocal);
              c.call(this.dynField!.objPut());
              c.end();
              c.end();
              // #227: "fetch failed" and its kin carry the host's cause
              // (class:fetchCause), which crosses as itself.
              if (this.fhLive) this.emitSysErrPut(c, errLocal, objLocal);
              if (this.fetchModule) {
                const causeT = this.fetchCauseT();
                c.localGet(errLocal);
                c.refTest(causeT);
                c.ifVoid();
                c.localGet(objLocal);
                this.pushStrLitInto(c, "cause");
                c.localGet(errLocal);
                c.refCast(causeT);
                c.structGet(causeT, FETCH_CAUSE + this.errIdhN);
                c.call(this.dynField!.fromError());
                c.call(this.dynField!.objPut());
                c.end();
              }
            },
            // Object.assign's member put onto a DOMException view: the
            // same named refusal as the dyn member write (board #198).
            domexPut: {
              isDomex: (c: Code, dynLocal: number, errLocal: number): void => {
                c.localGet(dynLocal);
                c.call(this.dynField!.toError());
                c.localTee(errLocal);
                c.refIsNull();
                c.ifResult(I32);
                c.i32Const(0);
                c.else_();
                this.emitIsDomexInto(c, errLocal);
                c.end();
              },
              refuseKey: (c: Code, keyLocal: number): void => this.emitDomexMemberRefusalInto(c, keyLocal),
            },
          }
        : {}),
      ...(this.builtinObjLive ? { builtinObjs: true as const } : {}),
      ...(this.builtinObjLive
        ? {
            builtinTables: {
              mapT: (): number => this.builtinTableInfo(false).struct,
              setT: (): number => this.builtinTableInfo(true).struct,
              mapFn: (op: "new" | "size" | "get" | "set" | "has" | "delete" | "clear" | "iterCount" | "iterLive" | "iterKey" | "iterValue" | "iterEnter" | "iterExit"): number => {
                const i = this.builtinTableInfo(false);
                return op === "new" ? this.maps.new_(i) : op === "delete" ? this.maps.deleteM(i) : this.maps[op](i);
              },
              setFn: (op: "new" | "set" | "has" | "delete" | "size"): number => {
                const i = this.builtinTableInfo(true);
                return op === "new" ? this.maps.new_(i) : op === "delete" ? this.maps.deleteM(i) : this.maps[op](i);
              },
            },
          }
        : {}),
      ...(this.viewsLive ? { views: true as const, classViewText: () => this.classViewTextHelper() } : {}),
      ...(this.viewIntegLive ? { viewInteg: true as const } : {}),
      ...(this.viewInhLive ? { viewInh: true as const } : {}),
      ...(this.iterCursorsLive ? { iterCursors: true as const } : {}),
      ...(this.nullProtoLive
        ? {
            nullProtoToStr: (c: Code): void => {
              this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, NULL_PROTO_TOSTR_REFUSAL), null);
            },
          }
        : {}),
      ...(this.accessorsLive
        ? {
            accessors: {
              refuse: (c: Code): void => {
                this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, ACCESSOR_READ_REFUSAL), null);
              },
            },
          }
        : {}),
      ...(this.objCreateLive
        ? {
            protoLink: {
              refuse: (c: Code): void => {
                this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, PROTO_LINK_REFUSAL), null);
              },
            },
          }
        : {}),
      ...(this.tplLive ? { tpl: true as const } : {}),
      bytesDyn: this.bytesDyn,
      bytesMarksLive: () => this.bytesB.marks.live,
      boxU8: (c, pushBytes, how) => this.bytesMarks.boxU8(c, pushBytes, how),
      ...(this.objModelLive ? { objModel: true as const } : {}),
      ...(this.bytesB.levelField() !== null ? { bytesLevel: this.bytesB.levelField()! } : {}),
      ...(this.bytesB.protoField() !== null ? { bytesProto: this.bytesB.protoField()!, objectCtor: () => this.builtinValueHelper("Object", []), instanceCtor: () => this.instanceCtorHelper() } : {}),
      ...(this.regexIslandLive
        ? { regex: { reType: () => this.regex.regexType, test: () => this.dynRegexTestHelper() } }
        : {}),
      ...(this.typedDynLive
        ? {
            typed: {
              get: (elem: "u32" | "i32" | "f32" | "f64") => this.bytesB.get(elem),
              set: (elem: "u32" | "i32" | "f32" | "f64") => this.bytesB.setElem(elem),
              refuse: (c: Code, what: string): void => {
                this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, what), null);
              },
            },
          }
        : {}),
      ...(this.bytesCtorLive
        ? {
            bytesCtor: {
              newLen: (elem: "u8" | "u32" | "i32" | "f32" | "f64") => this.bytesB.newLen(elem, "Uint8Array"),
              get: (elem: "u8" | "u32" | "i32" | "f32" | "f64") => this.bytesB.get(elem),
              set: (elem: "u8" | "u32" | "i32" | "f32" | "f64") => this.bytesB.setElem(elem),
            },
          }
        : {}),
      ...(this.urlDynLive
        ? {
            url: {
              urlType: () => this.urlEngine.urlType(),
              getters: [
                ["href", () => this.urlEngine.hrefFn()],
                ["protocol", () => this.urlEngine.protocolFn()],
                ["host", () => this.urlEngine.hostFn()],
                ["hostname", () => this.urlEngine.hostnameFn()],
                ["pathname", () => this.urlEngine.pathnameFn()],
                ["search", () => this.urlEngine.searchFn()],
              ] as const,
              refuse: (c: Code): void => {
                this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, "deep equality over a URL held in a dynamic value is not supported yet"), null);
              },
            },
          }
        : {}),
    });
    if (this.globalBoxLive) {
      this.dynField.globalBoxLive = true;
      this.dynField.consoleDefine = () => this.consoleSwap.defineFn();
    }
    // GH #238: the Error-family prototype objects (identity only)
    if (this.objModelLive) this.dynField.errProtoLive = true;
    if (this.fnAdaptersLive) this.dynField.fnIdentOf = () => this.universalUnwrapFn();
    // the object store's reserved-key check (dyn.storeKeyGuard)
    if (this.reservedKeysLive) this.dynField.storeGuardLive = true;
    return this.dynField;
  },

  get json(): JsonBuilder {
    this.jsonField ??= new JsonBuilder(this.mb, {
      ...(this.bigModule ? { bigLive: true } : {}),
      strEq: () => this.strEqHelper(),
      strRef: () => this.strRef,
      strType: () => this.strType,
      concat: () => this.concatHelper(),
      f64ToStr: () => this.f64ToStrHelper(),
      lit: (c, s) => this.pushStrLitInto(c, s),
      throwError: (c, className, name, pushMessage) =>
        this.emitSetCellError(c, className, name, pushMessage, null),
      fence: (c, pushMessage, code) => this.emitFenceFatal(c, pushMessage, code ?? null),
      excKind: () => this.exc().kindG,
      clearExc: (c) => this.emitCellClearInto(c),
      newDynVec: (c) => {
        c.f64Const(0);
        c.call(this.vecs.newLen(this.dynVecInfo()));
      },
      dyn: () => this.dyn,
      bytesRefU8: () => this.bytesB.bytesRef(),
      bytesGet: () => this.bytesB.get("u8"),
    });
    return this.jsonField;
  },

  get insp(): InspectBuilder {
    this.inspField ??= new InspectBuilder(this.mb, {
      ...(this.undefSlots ? { holesMade: () => this.holesMadeGlobal() } : {}),
      ...(this.bigModule ? { big: { bigType: () => this.big.bigType, inspect: () => this.big.inspect() } } : {}),
      strRef: () => this.strRef,
      strType: () => this.strType,
      lit: (c, s) => this.pushStrLitInto(c, s),
      f64ToStr: () => this.f64ToStrHelper(),
      errT: () => this.exc().errT,
      errName: () => ERR_NAME,
      errMessage: () => ERR_MESSAGE,
      errCode: () => ERR_CODE,
      errHead: () => this.errTypedHeadHelper(),
      errCtor: () => this.errTypedCtorHelper(),
      ...(this.fhLive ? { syscall: (c: Code, errLocal: number) => this.emitSysErrSyscallInto(c, errLocal) } : {}),
      dyn: () => this.dyn,
      inspF64: () => this.inspF64Helper(),
      throwError: (c, className, name, pushMessage) =>
        this.emitSetCellError(c, className, name, pushMessage, null),
      fence: (c, pushMessage, code) => this.emitFenceFatal(c, pushMessage, code ?? null),
      excKind: () => this.exc().kindG,
      checked: this.checksCalls,
      clearExc: (c) => this.emitCellClearInto(c),
      bytesRefU8: () => this.bytesB.bytesRef(),
      bytesLen: () => this.bytesB.length(),
      bytesGet: () => this.bytesB.get("u8"),
      strCmpU16: () => this.strCmpHelper(true),
      strTrimEnd: () => this.strs.trim("end"),
      namedTrap: (c, message) => {
        // S058's cycle trap (increment 23 P2b): reuse S007's own
        // "print the reason, then trap" reporter directly on a fresh
        // EXC_STR cell — never returns, uncatchable (nothing checks or
        // rethrows; this call sits deep inside cfValue's own recursion
        // and simply ends the program right here).
        const exc = this.exc();
        this.pushStrLitInto(c, message);
        c.globalSet(exc.refG);
        c.i32Const(EXC_STR);
        c.globalSet(exc.kindG);
        c.call(this.reportUncaughtHelper());
      },
      ...(this.inspHiddenLive ? { showHidden: true as const } : {}),
      ...(this.extrasLive.arrays.size > 0 || this.extrasLive.shapes.size > 0
        ? { extras: { of: () => this.extrasOfHelper(), count: () => this.extrasCountHelper() } }
        : {}),
      ...(this.domexLive
        ? {
            domex: {
              isDomex: (c: Code, slot: number) => this.emitIsDomexInto(c, slot),
              hasCause: (c: Code, slot: number) => this.emitDomexHasCauseInto(c, slot),
              cause: (c: Code, slot: number) => this.emitDomexCauseInto(c, slot),
              head: () => this.domexInspHeadHelper(),
              pending: (c: Code) => c.call(this.reportUncaughtHelper()),
            },
          }
        : {}),
      ...(this.dynValuesLive && this.classes.meta("%Error") !== undefined
        ? {
            errDyn: {
              head: () => this.errInspectHeadHelper(),
              ctorName: () => this.errDynCtorNameHelper(),
              vt: (c: Code) => c.globalGet(this.classes.vtGlobal("%Error")),
              strEq: () => this.strEqHelper(),
              concat: () => this.concatHelper(),
            },
          }
        : {}),
    });
    return this.inspField;
  },
} satisfies ThisType<Assembler> & PartAccessors;

declare module "../../emitter.js" {
  interface Assembler {
    readonly dyn: (typeof buildersDynPart)["dyn"];
    readonly json: (typeof buildersDynPart)["json"];
    readonly insp: (typeof buildersDynPart)["insp"];
  }
}
