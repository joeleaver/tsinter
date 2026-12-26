/* ProcessBuilder part: process.onWarning / offWarning and emitWarning's
 * dispatch list, and emitWarning's deferral (L5): the pending-warning
 * list and the raw nextTick marker that drains it.
 *
 * Installed on ProcessBuilder.prototype by installPart (process.ts). */
import { Code } from "../code.js";
import { I32, type ValType } from "../module.js";
import type { ProcessBuilder } from "../process.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const processWarningPart = {
  warnListHeadG(): number {
    if (this.warnListHeadGlobal === null) {
      this.warnListHeadGlobal = this.mb.addGlobal(this.rejListenerRef(), true, (w) => {
        w.u8(0xd0);
        w.sleb(this.rejListenerT());
      });
    }
    return this.warnListHeadGlobal;
  },

  warnListTailG(): number {
    if (this.warnListTailGlobal === null) {
      this.warnListTailGlobal = this.mb.addGlobal(this.rejListenerRef(), true, (w) => {
        w.u8(0xd0);
        w.sleb(this.rejListenerT());
      });
    }
    return this.warnListTailGlobal;
  },

  onWarningAppend(): number {
    return this.cached("onWarning", [this.deps.dynRef()], [], (idx) => {
      const c = new Code();
      const CB = 0;
      const NODE = 1;
      c.localGet(CB);
      c.i32Const(0); // "once" — unused for this list
      c.refNull(this.rejListenerT());
      c.structNew(this.rejListenerT());
      c.localSet(NODE);
      c.globalGet(this.warnListTailG());
      c.refIsNull();
      c.ifVoid();
      c.localGet(NODE);
      c.globalSet(this.warnListHeadG());
      c.else_();
      c.globalGet(this.warnListTailG());
      c.localGet(NODE);
      c.structSet(this.rejListenerT(), 2);
      c.end();
      c.localGet(NODE);
      c.globalSet(this.warnListTailG());
      this.mb.setBody(idx, [this.rejListenerRef()], c.bytes());
    });
  },

  /** Identity removal, `offUnhandledRejectionRemove`'s exact shape,
   * scoped to the warning list. */
  offWarningRemove(): number {
    return this.cached("offWarning", [this.deps.dynRef()], [], (idx) => {
      const strictEq = this.deps.dynStrictEq();
      const c = new Code();
      const CB = 0;
      const PREV = 1;
      const CUR = 2;
      c.refNull(this.rejListenerT());
      c.localSet(PREV);
      c.globalGet(this.warnListHeadG());
      c.localSet(CUR);
      c.block();
      c.loop();
      c.localGet(CUR);
      c.refIsNull();
      c.brIf(1);
      c.localGet(CUR);
      c.structGet(this.rejListenerT(), 0);
      c.localGet(CB);
      c.call(strictEq);
      c.ifVoid();
      c.localGet(PREV);
      c.refIsNull();
      c.ifVoid();
      c.localGet(CUR);
      c.structGet(this.rejListenerT(), 2);
      c.globalSet(this.warnListHeadG());
      c.else_();
      c.localGet(PREV);
      c.localGet(CUR);
      c.structGet(this.rejListenerT(), 2);
      c.structSet(this.rejListenerT(), 2);
      c.end();
      c.globalGet(this.warnListTailG());
      c.localGet(CUR);
      c.refEq();
      c.ifVoid();
      c.localGet(PREV);
      c.globalSet(this.warnListTailG());
      c.end();
      c.return_();
      c.end();
      c.localGet(CUR);
      c.localSet(PREV);
      c.localGet(CUR);
      c.structGet(this.rejListenerT(), 2);
      c.localSet(CUR);
      c.br(0);
      c.end();
      c.end();
      this.mb.setBody(idx, [this.rejListenerRef(), this.rejListenerRef()], c.bytes());
    });
  },

  /** Calls every registered `process.on('warning', ...)` listener, in
   * registration order, with the ONE warning object — `dispatchRejection
   * Handled`'s own shape, one caller-supplied unwrap helper substituted
   * for another (both are `(dyn)=>void`, so `deps.rejHandledCheckHelper`
   * is reused verbatim rather than building a THIRD identical checker). */
  dispatchWarning(): number {
    return this.cached("dispatchWarning", [this.deps.dynRef()], [], (idx) => {
      const checkIdx = this.deps.rejHandledCheckHelper();
      const c = new Code();
      const WARNING = 0;
      const CUR = 1;
      const CLOS = 2;
      c.globalGet(this.warnListHeadG());
      c.localSet(CUR);
      c.block();
      c.loop();
      c.localGet(CUR);
      c.refIsNull();
      c.brIf(1);
      c.localGet(CUR);
      c.structGet(this.rejListenerT(), 0);
      c.refNull(this.deps.dynPathT());
      c.call(checkIdx);
      c.localSet(CLOS);
      c.localGet(CLOS);
      c.localGet(WARNING);
      c.localGet(CLOS);
      c.structGet(this.rejHandledClosT(), 0);
      c.callRef(this.rejHandledClosFnT());
      c.localGet(CUR);
      c.structGet(this.rejListenerT(), 2);
      c.localSet(CUR);
      c.br(0);
      c.end();
      c.end();
      this.mb.setBody(idx, [this.rejListenerRef(), this.rejHandledClosRefForLocal()], c.bytes());
    });
  },

  pendingWarnNodeT(): number {
    if (this.pendingWarnNodeType === null) {
      const dynRef = this.deps.dynRef();
      this.pendingWarnNodeType = this.mb.selfStructType("%w.proc.pendingWarn", (self) => [
        { storage: dynRef, mutable: false }, // the warning value
        { storage: { kind: "ref", nullable: true, typeIndex: self }, mutable: true }, // next
        // Unchecked: was it given a code that Node refuses?
        ...(this.deps.checked ? [] : [{ storage: I32, mutable: false }]),
      ]);
    }
    return this.pendingWarnNodeType;
  },

  pendingWarnNodeRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.pendingWarnNodeT() };
  },

  pendingWarnHeadG(): number {
    if (this.pendingWarnHeadGlobal === null) {
      this.pendingWarnHeadGlobal = this.mb.addGlobal(this.pendingWarnNodeRef(), true, (w) => {
        w.u8(0xd0);
        w.sleb(this.pendingWarnNodeT());
      });
    }
    return this.pendingWarnHeadGlobal;
  },

  pendingWarnTailG(): number {
    if (this.pendingWarnTailGlobal === null) {
      this.pendingWarnTailGlobal = this.mb.addGlobal(this.pendingWarnNodeRef(), true, (w) => {
        w.u8(0xd0);
        w.sleb(this.pendingWarnNodeT());
      });
    }
    return this.pendingWarnTailGlobal;
  },

  /** `%w.proc.enqueueWarning(warning: dyn) -> void` (in an unchecked module
   * also `codeRefused: i32`, see refusedCodeCasts) — appends to the
   * pending list, then posts ONE raw marker (`dispatchWarnings`, below)
   * onto nexttick.ts's own queue via `deps.enqueueRaw()`. `ref.func`
   * requires the target in the module's declared-functions element
   * segment (streamb/tick.ts's `scheduleTick` header, verbatim reasoning) —
   * `dispatchWarnings` is taken BY REFERENCE here, so it needs the
   * explicit declaration a plain `call` site gets for free. */
  enqueueWarning(): number {
    const { checked } = this.deps;
    return this.cached("enqueueWarning", checked ? [this.deps.dynRef()] : [this.deps.dynRef(), I32], [], (idx) => {
      const c = new Code();
      const W = 0;
      const N = checked ? 1 : 2;
      c.localGet(W);
      c.refNull(this.pendingWarnNodeT());
      if (!checked) c.localGet(1);
      c.structNew(this.pendingWarnNodeT());
      c.localSet(N);
      c.globalGet(this.pendingWarnTailG());
      c.refIsNull();
      c.ifVoid();
      c.localGet(N);
      c.globalSet(this.pendingWarnHeadG());
      c.else_();
      c.globalGet(this.pendingWarnTailG());
      c.localGet(N);
      c.structSet(this.pendingWarnNodeT(), 1);
      c.end();
      c.localGet(N);
      c.globalSet(this.pendingWarnTailG());
      this.mb.declareFuncRef(this.dispatchWarnings());
      c.refFunc(this.dispatchWarnings());
      c.call(this.deps.enqueueRaw());
      this.mb.setBody(idx, [this.pendingWarnNodeRef()], c.bytes());
    });
  },

  /** `() -> ()` — the raw marker's target (nexttick.ts's bare-funcref
   * seam, `deps.rawFnType()`): pops ONE warning off this file's private
   * list — ONE MARKER PER `process.emitWarning` CALL (delta-3e E-1,
   * rev-26 measured, warn-order-vs-report.mjs — a drain-all marker would
   * print `emitWarning(A); process.nextTick(T); emitWarning(B)` as A, B,
   * T where Node's own A, T, B interleaving needs one marker per call,
   * matching nexttick.ts:92-95's own stated reason for `enqueueRaw`
   * existing at all) — and prints the DEFAULT REPORT FIRST, THEN
   * dispatches to registered listeners (`dispatchWarning`, above): Node's
   * bootstrap 'warning' listener is registered at bootstrap, ahead of any
   * user listener in ordinary EventEmitter order. nexttick.ts's own
   * `drain()` already checks the exception cell after calling this and
   * traps if either step left one set. Unlinked before either call
   * (streamb/tick.ts's `dispatchOne` / nexttick's own `drain()` rationale:
   * the node is dead, and a live `next` would keep the whole drained
   * prefix reachable for the GC). */
  dispatchWarnings(): number {
    return this.cached("dispatchWarnings", [], [], (idx) => {
      const c = new Code();
      const N = 0;
      const W = 1;
      const PENDING = 2;
      c.globalGet(this.pendingWarnHeadG());
      c.localSet(N);
      c.localGet(N);
      c.structGet(this.pendingWarnNodeT(), 1);
      c.globalSet(this.pendingWarnHeadG());
      c.globalGet(this.pendingWarnHeadG());
      c.refIsNull();
      c.ifVoid();
      c.refNull(this.pendingWarnNodeT());
      c.globalSet(this.pendingWarnTailG());
      c.end();
      c.localGet(N);
      c.refNull(this.pendingWarnNodeT());
      c.structSet(this.pendingWarnNodeT(), 1);
      c.localGet(N);
      c.structGet(this.pendingWarnNodeT(), 0);
      c.localSet(W);
      // E-1 (delta-3e, rev-26 measured, warn-order-vs-report.mjs): THE
      // DEFAULT REPORT PRINTS FIRST, THEN the user listeners — Node's
      // bootstrap 'warning' listener is registered at bootstrap, so
      // ordinary EventEmitter registration order puts it ahead of every
      // user listener.
      if (!this.deps.checked) {
        c.localGet(N);
        c.structGet(this.pendingWarnNodeT(), 2);
        c.ifVoid();
        c.localGet(W);
        c.call(this.deps.refusedCodeCasts());
        c.end();
      }
      const { kindG } = this.deps.excCell();
      c.globalGet(kindG);
      c.localSet(PENDING);
      c.localGet(W);
      c.call(this.deps.defaultReportHelper());
      // The report can run code of the Error's own (a getter). As with any
      // listener that throws, those after it don't run.
      c.localGet(PENDING);
      c.i32Eqz();
      c.globalGet(kindG);
      c.i32Const(0);
      c.i32Ne();
      c.i32And();
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(W);
      c.call(this.dispatchWarning());
      this.mb.setBody(idx, [this.pendingWarnNodeRef(), this.deps.dynRef(), I32], c.bytes());
    });
  },
} satisfies ThisType<ProcessBuilder> & PartMethods;

declare module "../process.js" {
  interface ProcessBuilder {
    warnListHeadG: (typeof processWarningPart)["warnListHeadG"];
    warnListTailG: (typeof processWarningPart)["warnListTailG"];
    onWarningAppend: (typeof processWarningPart)["onWarningAppend"];
    offWarningRemove: (typeof processWarningPart)["offWarningRemove"];
    dispatchWarning: (typeof processWarningPart)["dispatchWarning"];
    pendingWarnNodeT: (typeof processWarningPart)["pendingWarnNodeT"];
    pendingWarnNodeRef: (typeof processWarningPart)["pendingWarnNodeRef"];
    pendingWarnHeadG: (typeof processWarningPart)["pendingWarnHeadG"];
    pendingWarnTailG: (typeof processWarningPart)["pendingWarnTailG"];
    enqueueWarning: (typeof processWarningPart)["enqueueWarning"];
    dispatchWarnings: (typeof processWarningPart)["dispatchWarnings"];
  }
}
