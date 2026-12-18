/* Assembler part: node:diagnostics_channel and AsyncLocalStorage
 * (dc.ts). Their libCalls and %w.dc.cellToDyn.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr } from "../../../../ir/nodes.js";
import { emitFlatCast } from "../../stringsb/flat.js";
import { Code } from "../../code.js";
import { I32 } from "../../module.js";
import { EXC_F64, EXC_BOOL, EXC_STR, EXC_OBJ } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const libcallDiagnosticsChannelPart = {
  dcCellToDynHelper(): number {
    if (this.dcCellToDynField !== null) return this.dcCellToDynField;
    const dynRef = this.dyn.dynRef();
    const idx = this.mb.declareFunc(this.mb.funcType([], [dynRef]), "%w.dc.cellToDyn");
    this.dcCellToDynField = idx;
    const exc = this.exc();
    const c = new Code();
    const K = 0;
    c.globalGet(exc.kindG);
    c.localSet(K);
    const kindIs = (tag: number): void => {
      c.localGet(K);
      c.i32Const(tag);
      c.i32Eq();
    };
    kindIs(EXC_F64);
    c.ifResult(dynRef);
    this.dyn.boxNum(c, (x) => x.globalGet(exc.f64G));
    c.else_();
    kindIs(EXC_BOOL);
    c.ifResult(dynRef);
    this.dyn.boxBool(c, (x) => {
      x.globalGet(exc.f64G);
      x.f64Const(0);
      x.f64Ne();
    });
    c.else_();
    kindIs(EXC_STR);
    c.ifResult(dynRef);
    this.dyn.boxStr(c, (x) => {
      x.globalGet(exc.refG);
      emitFlatCast(x, this.strType);
    });
    c.else_();
    kindIs(EXC_OBJ);
    c.ifResult(I32);
    c.globalGet(exc.preG);
    this.emitErrIntervalTest(c);
    c.else_();
    c.i32Const(0);
    c.end();
    c.ifResult(dynRef);
    c.globalGet(exc.refG);
    c.refCast(exc.errT);
    c.call(this.dyn.fromError());
    c.else_();
    c.globalGet(exc.refG);
    c.refTest(this.dyn.dynT());
    c.ifResult(dynRef);
    c.globalGet(exc.refG);
    c.refCast(this.dyn.dynT());
    c.else_();
    this.emitThrownLift(c, (x) => x.localGet(K), (x) => x.globalGet(exc.refG), (x) => x.globalGet(exc.preG));
    c.end();
    c.end();
    c.end();
    c.end();
    c.end();
    this.mb.setBody(idx, [I32], c.bytes());
    return idx;
  },

  /** The dc.* / als.* libCalls, and the two setImmediate shapes the
   * tracing surface brings (dc.ts). Handles (f64) are registry indices. */
  emitDcLibCall(e: Extract<IrExpr, { kind: "libCall" }>): boolean {
    const fn = e.fn as string;
    if (!fn.startsWith("dc.") && !fn.startsWith("als.") &&
        fn !== "timers.setImmediateFnValue" && fn !== "timers.immediatePromise") {
      return false;
    }
    const code = this.fn.code;
    this.dcLoc = e.loc;
    const dc = this.dc;
    const handle = (i: number): void => {
      this.walkExpr(e.args[i]!);
      code.i32TruncF64S();
    };
    const val = (i: number): void => this.walkExpr(e.args[i]!);
    const vec = (i: number): void => {
      this.walkExpr(e.args[i]!);
      dc.vecOf(code);
    };
    const toF64 = (): void => code.f64ConvertI32S();
    switch (fn) {
      case "dc.channel":
        val(0);
        code.call(dc.channelIdx());
        toF64();
        return true;
      case "dc.subscribe":
      case "dc.unsubscribe": {
        // `channel(name).subscribe(fn)`: both arguments evaluate first.
        const n = this.acquireScratch(this.strRef);
        const f = this.acquireScratch(this.dyn.dynRef());
        val(0);
        code.localSet(n);
        val(1);
        code.localSet(f);
        code.localGet(n);
        code.call(dc.channelIdx());
        code.localGet(f);
        code.call(fn === "dc.subscribe" ? dc.subscribe() : dc.unsubscribe());
        this.releaseScratch(this.dyn.dynRef(), f);
        this.releaseScratch(this.strRef, n);
        if (fn === "dc.subscribe") this.emitPendingCheck();
        return true;
      }
      case "dc.hasSubscribers":
        val(0);
        code.call(dc.hasSubscribersName());
        return true;
      case "dc.publish":
        handle(0);
        val(1);
        code.call(dc.publish());
        return true;
      case "dc.chanSubscribe":
        handle(0);
        val(1);
        code.call(dc.subscribe());
        this.emitPendingCheck();
        return true;
      case "dc.chanUnsubscribe":
        handle(0);
        val(1);
        code.call(dc.unsubscribe());
        return true;
      case "dc.chanHasSubscribers":
        handle(0);
        code.call(dc.active());
        return true;
      case "dc.chanName":
        handle(0);
        code.call(dc.name());
        return true;
      case "dc.chanBindStore":
        handle(0);
        handle(1);
        val(2);
        code.call(dc.bindStore());
        return true;
      case "dc.chanUnbindStore":
        handle(0);
        handle(1);
        code.call(dc.unbindStore());
        return true;
      case "dc.chanRunStores":
        handle(0);
        val(1);
        val(2);
        val(3);
        vec(4);
        code.call(dc.runStoresApply());
        this.emitPendingCheck();
        return true;
      case "dc.tracingChannel":
        val(0);
        code.call(dc.tracingChannel());
        toF64();
        return true;
      case "dc.tracingChannelOf":
        for (let i = 0; i < 5; i++) handle(i);
        code.call(dc.tracingChannelOf());
        toF64();
        return true;
      case "dc.tcChannel":
        handle(0);
        handle(1);
        code.call(dc.tcChannel());
        toF64();
        return true;
      case "dc.tcHasSubscribers":
        handle(0);
        code.call(dc.tcHas());
        return true;
      case "dc.tcSubscribe":
        handle(0);
        val(1);
        code.call(dc.tcSubscribe());
        this.emitPendingCheck();
        return true;
      case "dc.tcUnsubscribe":
        handle(0);
        val(1);
        code.call(dc.tcUnsubscribe());
        this.emitPendingCheck();
        return true;
      case "dc.tcTraceSync":
        handle(0);
        val(1);
        val(2);
        val(3);
        vec(4);
        code.call(dc.traceSync());
        this.emitPendingCheck();
        return true;
      case "dc.tcTracePromise":
        handle(0);
        val(1);
        val(2);
        val(3);
        vec(4);
        code.call(dc.tracePromise());
        this.emitPendingCheck();
        return true;
      case "dc.tcTraceCallback":
        handle(0);
        val(1);
        val(2);
        val(3);
        val(4);
        vec(5);
        code.call(dc.traceCallback());
        this.emitPendingCheck();
        return true;
      case "als.new":
        code.call(dc.alsNew());
        return true;
      case "als.get":
        handle(0);
        code.call(dc.alsGetI());
        return true;
      case "als.run":
        handle(0);
        val(1);
        val(2);
        vec(3);
        code.call(dc.alsRunI());
        this.emitPendingCheck();
        return true;
      case "als.exitRun": {
        // exit(fn, ...args) is run(undefined, fn, ...args).
        handle(0);
        code.globalGet(this.dyn.undefinedGlobal());
        val(1);
        vec(2);
        code.call(dc.alsRunI());
        this.emitPendingCheck();
        return true;
      }
      case "als.enterWith":
        handle(0);
        val(1);
        code.call(dc.alsEnterWithI());
        return true;
      case "als.disable":
        handle(0);
        code.call(dc.alsDisableI());
        return true;
      case "timers.setImmediateFnValue":
        code.call(dc.setImmediateValue());
        return true;
      case "timers.immediatePromise":
        code.call(dc.immediatePromise());
        return true;
      default:
        // A dc.* / als.* key this unit does not serve refuses by name.
        return false;
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    dcCellToDynHelper: (typeof libcallDiagnosticsChannelPart)["dcCellToDynHelper"];
    emitDcLibCall: (typeof libcallDiagnosticsChannelPart)["emitDcLibCall"];
  }
}
