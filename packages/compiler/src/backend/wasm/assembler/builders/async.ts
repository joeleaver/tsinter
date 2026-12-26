/* Assembler part: the lazy builders of the asynchronous runtime:
 * promises, generators, timers, the console swap, process.nextTick,
 * EventEmitter and streams.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { ConsoleSwap } from "../../console-swap.js";
import { type IrType, RUNTIME_EMITTER_CLASS, arrayOf, STRING, BYTES_U8 } from "../../../../ir/nodes.js";
import { CI_PRE, CLASS_VT } from "../../classes.js";
import { DK } from "../../dynb/layout.js";
import { PromiseBuilder } from "../../promises.js";
import { PROM_OBSERVED, PROM_REPORTED_UNHANDLED } from "../../promisesb/fields.js";
import { GeneratorBuilder } from "../../generators.js";
import { TimerBuilder } from "../../timers.js";
import { NextTickBuilder } from "../../nexttick.js";
import { EventsBuilder } from "../../events.js";
import { StreamBuilder } from "../../stream.js";
import { ENC_NAMES } from "../../streamb/layout.js";
import { Code } from "../../code.js";
import { emitFlatCast } from "../../stringsb/flat.js";
import { I32, type ValType } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import { EXC_F64, EXC_BOOL, EXC_STR, EXC_REF, EXC_OBJ, ANY_REF, EQ_HEAP, EQ_REF } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartAccessors } from "../../../../partial-class/install-part.js";

export const buildersAsyncPart = {
  get proms(): PromiseBuilder {
    this.promsField ??= new PromiseBuilder(this.mb, this.strType, {
      frameBase: () => this.frameBaseType(),
      resumeClos: () => this.resumeClosPair(),
      tags: { f64: EXC_F64, bool: EXC_BOOL, str: EXC_STR, obj: EXC_OBJ },
      errInterval: (c) => this.emitErrIntervalTest(c),
      anyRef: ANY_REF,
      errT: () => this.exc().errT,
      f64ToStr: () => this.f64ToStrHelper(),
      errToStr: () => this.errToStrHelper(),
      stageUncaughtRef: () => this.renderUncaughtRefHelper(),
      out: () => this.ensureHelpers(),
      lit: (c, s) => this.pushStrLitInto(c, s),
      exitDrainFatal: (c) => {
        // library mode: the failure text starts on a clean scratch arena
        if (this.lib !== null) this.libResetScratch(c);
        if (!this.needsExitDrain) return;
        c.i32Const(1);
        c.call(this.proc.exitDrainHelper());
      },
      dispatchOrReport: (c, p, k, fallback) => {
        if (!this.needsUnhandledRejectionDispatch) {
          fallback();
          return;
        }
        this.proc.emitHasUnhandledRejectionListeners(c);
        c.ifVoid();
        // A listener takes over: mark observed (Node's own contract — a
        // rejection is answered for ONCE, whichever channel answers it),
        // box (reason, promise) as dyn, dispatch, and do NOT trap.
        c.localGet(p);
        c.i32Const(1);
        c.structSet(this.proms.promT, PROM_OBSERVED);
        // RULING P1-R3: this IS the "reported unhandled" moment for a
        // module with a listener registered (the ONLY path that doesn't
        // trap, so the only one where a LATER handler could ever attach)
        // — mark it so promises.ts's subscribe/subscribeHandled can fire
        // rejectionHandled if one attaches later.
        c.localGet(p);
        c.i32Const(1);
        c.structSet(this.proms.promT, PROM_REPORTED_UNHANDLED);
        this.boxPromiseReasonToDyn(c, p, k);
        // Board #140 (INC-26 B1): S076 RETIRED — box the ACTUAL promise
        // `p` as a DK.PROMISE-kind dyn value (dyn.ts's strictEq already
        // compares DK.PROMISE by DYN_REF — the SAME comparison FUNC-kind
        // dyn values get for their boxed closure; this arm existed,
        // unreached from here, before this fix), never a fresh generic
        // object — two fires of the SAME promise now box to two DIFFERENT
        // $dyn wrappers (boxing is not interned) around the SAME
        // underlying ref, exactly like FUNC's own boundary-artifact
        // shape, so strictEq/Map/WeakMap/Set all see the same identity
        // Node does. The construction is the SAME sequence
        // %w.async's own `Promise.resolve()` dyn-boxing uses
        // (emitter.ts, jsOp:callMethod's "then" receiver path).
        c.i32Const(DK.PROMISE);
        c.f64Const(0);
        c.localGet(p);
        c.structNew(this.dyn.dynT());
        c.call(this.proc.dispatchUnhandledRejection());
        c.else_();
        fallback();
        c.end();
      },
      // RULING P1-R5: called from `drainPendingHandled` (promises.ts),
      // once per queued promise, AFTER the turn's microtask/nextTick
      // drain and BEFORE the unhandled report — Node's own checkpoint-
      // relative rule (measured; supersedes P1-R3's inline-at-attach
      // shape — a register entry was drafted for that shape and then
      // retired, since this is IMPLEMENTED, not a divergence). The
      // read-and-clear of
      // `PROM_REPORTED_UNHANDLED` and the FIFO enqueue both now live in
      // promises.ts itself (pure `promT` field work, no DI needed). A
      // no-op unless `needsRejectionHandledDispatch` (the static prescan).
      fireRejectionHandled: (c, promiseLocal) => {
        if (!this.needsRejectionHandledDispatch) return;
        // Board #140 (INC-26 B1): S076 RETIRED — same DK.PROMISE boxing
        // as dispatchOrReport's own "promise" argument above (dyn.ts's
        // strictEq already compares DK.PROMISE by DYN_REF). `promiseLocal`
        // is promises.ts's own CUR-node-field-0 extraction, passed in.
        c.i32Const(DK.PROMISE);
        c.f64Const(0);
        c.localGet(promiseLocal);
        c.structNew(this.dyn.dynT());
        c.call(this.proc.dispatchRejectionHandled());
      },
      needsRejectionHandled: () => this.needsRejectionHandledDispatch,
      needsListenerLoopTerm: () => this.needsListenerLoopTerm,
      alsCtx: () => (this.alsLive ? this.dc.alsCurGlobal() : null),
    });
    return this.promsField;
  },

  get gens(): GeneratorBuilder {
    this.gensField ??= new GeneratorBuilder(this.mb, {
      frameBase: () => this.frameBaseType(),
      resumeClos: () => this.resumeClosPair(),
      dynRef: () => this.dyn.dynRef(),
      unionBaseRef: () => this.unions.baseRef(),
      mapTypeSoft: (t) => this.mapTypeSoft(t),
      unionArms: (id) => this.unionDef(id).arms,
    });
    return this.gensField;
  },

  get timers(): TimerBuilder {
    this.timersField ??= new TimerBuilder(this.mb, {
      voidClos: () => this.closPairFor([], []),
      now: () => {
        if (this.nowFunc === null) {
          // The constructor's prescan and the walk disagreed, which can
          // only mean the scan stopped seeing an IR shape it must see.
          throw new Error("emitter bug: a timer was armed but tsinter.now was never imported");
        }
        return this.nowFunc;
      },
      excKind: () => this.exc().kindG,
      reportUncaught: () => this.reportUncaughtHelper(),
      checkpoint: (c) => this.emitCheckpoint(c),
      // INC-26 P1 (design §4.3(b)): a no-op unless `needsExitDrain` (the
      // static prescan) is true for this module — never `this.proc`'s own
      // lazily-built state, which `tick()`'s construction point happens
      // to make safe to read but which the OTHER three gate sites do not.
      // P1-R2: emitImplicitDrainAndCheck also covers the throwing-listener
      // report (its own needsExitDrain check makes this one redundant but
      // harmless).
      drainAtQuiescence: (c) => this.emitImplicitDrainAndCheck(c),
      // INC-28 U2: an event module's poll phase and its third liveness
      // term (read only when `_loop` is built).
      // INC-29 U1: a net module's poll phase, liveness and closing phase
      // are net.ts's instead (a module with both surfaces refuses).
      ...(this.netModule
        ? {
            poll: (c: Code) => c.call(this.net.pollHelper()),
            netAlive: (c: Code) => c.call(this.net.aliveHelper()),
            closing: (c: Code) => c.call(this.net.closingHelper()),
            closingPending: (c: Code) => c.call(this.net.closingPendingHelper()),
            pending: (c: Code) => c.call(this.net.pendingHelper()),
            pendingQueued: (c: Code) => c.call(this.net.pendingQueuedHelper()),
          }
        : this.cpEventModule
          ? {
              poll: (c: Code) => c.call(this.cpa.pollHelper()),
              childRefLive: () => this.cpa.refLiveGlobal(),
            }
          : this.fetchEvents
            ? {
                // #227: a fetch module's poll phase and liveness (fetch.ts):
                // a request in flight holds the loop.
                poll: (c: Code) => c.call(this.fetch.pollHelper()),
                childRefLive: () => this.fetch.liveGlobal(),
              }
            : {
                // Units G1-G3: neither children nor net handles — the host-
                // event builder's own poll phase and liveness.
                poll: (c: Code) => c.call(this.hev.pollHelper()),
                netAlive: (c: Code) => this.hev.emitAlive(c),
              }),
      // Units G1-G3: a host-event surface beside children, net handles or
      // fetch requests holds the loop too (OR'd into their liveness).
      ...(this.hevModule && (this.netModule || this.cpEventModule || this.fetchEvents)
        ? { extraAlive: (c: Code) => this.hev.emitAlive(c) }
        : {}),
    });
    return this.timersField;
  },

  get consoleSwap(): ConsoleSwap {
    this.consoleSwapField ??= new ConsoleSwap({
      dyn: this.dyn,
      mb: this.mb,
      code: () => this.fn.code,
      walkExpr: (e) => this.walkExpr(e as WExpr),
      openIf: () => this.openIf(),
      close: () => this.close(),
      emitPendingCheck: () => this.emitPendingCheck(),
      emitFenceFatal: (c, push) => this.emitFenceFatal(c, push, null),
      emitFenceFatalLit: (m) => this.emitFenceFatalLit(m),
      emitSetCellErrorLit: (cls, name, m) => this.emitSetCellErrorLit(cls, name, m, null),
      pushStrLitInto: (c, v) => this.pushStrLitInto(c, v),
      thunk: (name, locals, body) => this.omThunk(name, locals, body),
      boxThunk: (c, th) => this.dyn.boxFn(c, (x) => { x.structNew(this.fnEvalClosMarkerType()); }, (y) => y.refFunc(th), -9, (y) => y.refNull(this.strType), 1, undefined, (y) => y.i32Const(2)),
      acquireScratch: (t) => this.acquireScratch(t),
      releaseScratch: (t, i) => this.releaseScratch(t, i),
      library: this.lib !== null,
      refuse: (kind, loc) => this.refuse(kind, loc),
    });
    return this.consoleSwapField;
  },

  get nextTick(): NextTickBuilder {
    this.nextTickField ??= new NextTickBuilder(this.mb, {
      voidClos: () => this.closPairFor([], []),
      excKind: () => this.exc().kindG,
      reportUncaught: () => this.reportUncaughtHelper(),
    });
    return this.nextTickField;
  },

  get events(): EventsBuilder {
    this.eventsField ??= new EventsBuilder(this.mb, {
      fence: (c, pushMessage, code) => this.emitFenceFatal(c, pushMessage, code ?? null),
      strRef: () => this.strRef,
      strEq: () => this.strEqHelper(),
      thunkSig: () => this.dyn.thunkSig(),
      dynArrRef: () => this.dyn.arrRef(),
      rootRef: () => this.classes.ref(this.classes.info(RUNTIME_EMITTER_CLASS, undefined, false)!),
      rootStruct: () => this.classes.info(RUNTIME_EMITTER_CLASS, undefined, false)!.struct,
      excKind: () => this.exc().kindG,
      stringVecRef: () => this.vecs.vecRef(this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!),
      stringVecNewLen: () => this.vecs.newLen(this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!),
      stringVecPushOne: () => this.vecs.pushOne(this.vecInfoFor(arrayOf(STRING) as IrType & { kind: "array" }, undefined)!),
      errRef: () => ({ kind: "ref", nullable: true, typeIndex: this.exc().errT }),
      f64ToStr: () => this.f64ToStrHelper(),
      concat: () => this.concatHelper(),
      lit: (c, s) => this.pushStrLitInto(c, s),
      throwCoded: (c, className, name, pushMessage, code) => this.emitSetCellError(c, className, name, pushMessage, code),
      boxStr: (c, pushValue) => this.dyn.boxStr(c, pushValue),
      dynArrBufType: () => this.dynArgsBufType(),
      dynArrStructType: () => this.dynArrStructType(),
      reportUncaught: (c, className, name, pushMessage) => {
        this.emitSetCellError(c, className, name, pushMessage, null);
        c.call(this.reportUncaughtHelper());
      },
      listenerUnwrap: () => this.universalUnwrapFn(),
      dynRef: () => this.dyn.dynRef(),
      thisPush: () => this.dyn.thisPush(),
      thisPop: () => this.dyn.thisPop(),
      callFn: () => this.dyn.callFn(),
    });
    return this.eventsField;
  },

  get stream(): StreamBuilder {
    this.streamField ??= new StreamBuilder(this.mb, {
      fence: (c, pushMessage, code) => this.emitFenceFatal(c, pushMessage, code ?? null),
      rootRef: () => this.classes.ref(this.classes.info("%Readable", undefined, false)!),
      rootStruct: () => this.classes.info("%Readable", undefined, false)!.struct,
      bytesRef: () => this.bytesB.bytesRef(),
      strRef: () => this.strRef,
      bytesLength: () => this.bytesB.length(),
      bytesSlice: (kind) => this.bytesB.sliceHelper("u8", kind),
      bytesFromStrUtf8: (kind) => this.bytesB.fromStrHelper("utf8", kind),
      bytesNewLen: (kind) => this.bytesB.newLen("u8", kind),
      toBufferInPlace: (c, v, unless) => this.bytesB.toBufferInPlace(c, v, unless),
      bytesKindSuffix: (kind) => this.bytesB.marks.suffix(kind),
      bytesBufType: () => this.bytesB.bufType(),
      bytesStructType: () => this.bytesB.bytesType(),
      allocBytes: (c, kind) => this.bytesB.alloc(c, kind),
      errRef: () => ({ kind: "ref", nullable: true, typeIndex: this.exc().errT }),
      excKind: () => this.exc().kindG,
      dynArrRef: () => this.dyn.arrRef(),
      dynArrBufType: () => this.dynArgsBufType(),
      dynArrStructType: () => this.dynArrStructType(),
      dynArrOwn: (c, v, i, why) => this.dyn.arrOwn(c, v, i, why),
      boxBytes: (c, pushBytes) => this.bytesMarks.boxU8(c, pushBytes, { proven: "yes" }),
      emitDispatch: () => this.events.emitDispatch(),
      countOf: () => this.events.countOf(),
      hasErrorListeners: () => this.events.hasErrorListeners(),
      errDispatch: () => this.events.errDispatch(),
      lit: (c, s) => this.pushStrLitInto(c, s),
      buildErrorLit: (c, className, name, pushMessage, codeLit) => {
        // The construction half of emitSetCellError, WITHOUT the cell
        // commit — leaves a fresh error VALUE on the stack (streamb/'s
        // own errors, e.g. ERR_STREAM_PUSH_AFTER_EOF, which route through
        // destroy rather than throwing at the push() call site).
        const exc = this.exc();
        c.globalGet(this.errVtGlobal(className, name));
        this.pushStrLitInto(c, name);
        pushMessage(c);
        if (codeLit !== null) this.pushStrLitInto(c, codeLit);
        else c.refNull(this.strType);
        c.refNull(EQ_HEAP); // ERR_BOX (GH #146)
        c.structNew(exc.errT);
      },
      setUncaughtError: (c, pushErr) => {
        // Commits an already-DYNAMICALLY-typed error reference to the
        // exception cell as an uncaught throw — emitDynamicPre's shape,
        // hand-inlined (that method reads `this.fn.code` implicitly and
        // cannot be reused from a standalone helper's own Code buffer).
        // NO SCRATCH LOCAL: this dep is called from streamb/'s own
        // hand-built functions (opError), which have their OWN Code
        // buffer and local numbering — `acquireScratch` allocates against
        // whatever `this.fn` happens to be at MODULE-BUILD time, an
        // unrelated function, which is exactly the "invalid local index"
        // bug this fixes. `pushErr` is always a cheap, side-effect-free
        // field read at every call site (streamb/'s own contract), so
        // evaluating it twice is both safe and avoids the local entirely.
        const exc = this.exc();
        const errInfo = this.classInfo("%Error", undefined);
        if (errInfo === null) throw new Error("wasm emitter bug: %Error has no shape for stream.setUncaughtError");
        pushErr(c);
        c.structGet(errInfo.struct, CLASS_VT);
        c.structGet(this.classes.ci(), CI_PRE);
        c.globalSet(exc.preG);
        pushErr(c);
        c.globalSet(exc.refG);
        c.i32Const(EXC_OBJ);
        c.globalSet(exc.kindG);
      },
      tryCatchAsError: (c) => {
        // D2: `callRead`'s try/catch equivalent — no scratch locals (the
        // SAME gotcha `setUncaughtError` documents above: this runs
        // inside streamb/'s own hand-built functions, whose local
        // numbering is unrelated to `this.fn` at module-build time).
        // Every intermediate value stays on the wasm operand stack; the
        // cell-clearing globalSets below are self-contained (their own
        // push+store pairs) and never disturb whatever's already
        // sitting on the stack beneath them.
        const exc = this.exc();
        const errRefType: ValType = { kind: "ref", nullable: true, typeIndex: exc.errT };
        c.globalGet(exc.kindG);
        c.i32Const(EXC_OBJ);
        c.i32Eq();
        c.ifResult(I32);
        c.globalGet(exc.preG);
        this.emitErrIntervalTest(c);
        c.else_();
        c.i32Const(0);
        c.end();
        c.ifResult(errRefType);
        c.globalGet(exc.refG);
        c.refCast(exc.errT);
        this.emitCellClearInto(c);
        c.else_();
        c.refNull(exc.errT);
        c.end();
      },
      takeThrown: (c) => {
        const { kindG, f64G, refG, preG, caughtT } = this.exc();
        const kindIs = (kind: number): void => {
          c.globalGet(kindG);
          c.i32Const(kind);
          c.i32Eq();
        };
        // Is it a false value? A number or a boolean stands in f64G.
        kindIs(EXC_F64);
        kindIs(EXC_BOOL);
        c.i32Or();
        c.ifResult(I32);
        c.globalGet(f64G);
        c.f64Const(0);
        c.f64Eq();
        c.globalGet(f64G);
        c.globalGet(f64G);
        c.f64Ne();
        c.i32Or();
        c.else_();
        c.globalGet(refG);
        c.refIsNull();
        c.ifResult(I32);
        c.i32Const(1);
        c.else_();
        kindIs(EXC_STR);
        c.ifResult(I32);
        c.globalGet(refG);
        emitFlatCast(c, this.strType);
        c.arrayLen();
        c.i32Eqz();
        c.else_();
        c.globalGet(refG);
        c.refTest(this.dyn.dynT());
        c.ifResult(I32);
        c.globalGet(refG);
        c.refCast(this.dyn.dynT());
        c.call(this.dyn.truthy());
        c.i32Eqz();
        c.else_();
        c.i32Const(0);
        c.end();
        c.end();
        c.end();
        c.end();
        c.ifResult(EQ_REF);
        c.refNull(EQ_HEAP);
        c.else_();
        for (const g of [kindG, f64G, refG, preG]) c.globalGet(g);
        c.structNew(caughtT);
        c.end();
        this.emitCellClearInto(c);
      },
      raiseThrown: (c, pushThrown) => {
        const { kindG, f64G, refG, preG, caughtT } = this.exc();
        // The kind last: with it the exception is pending.
        for (const [field, g] of [[1, f64G], [2, refG], [3, preG], [0, kindG]] as const) {
          pushThrown(c);
          c.refCast(caughtT);
          c.structGet(caughtT, field);
          c.globalSet(g);
        }
      },
      enqueueRaw: () => this.nextTick.enqueueRaw(),
      rawFnType: () => this.nextTick.rawFnType(),
      dynRef: () => this.dyn.dynRef(),
      toStrUtf8: () => this.bytesB.toStrHelper("utf8"),
      fromStrByEnc: (encTag, kind) => this.bytesB.fromStrHelper(ENC_NAMES[encTag]!, kind),
      boxStr: (c, pushValue) => this.dyn.boxStr(c, pushValue),
      undefinedDynGlobal: () => this.dyn.undefinedGlobal(),
      promRef: () => this.proms.promRef(),
      promMint: () => this.proms.mint(),
      promSettle: () => this.proms.settle(),
      thrownToStreams: this.thrownToStreams === "listeners",
      carryThrown: () => this.carryThrownHelper(),
      raiseCarried: () => this.raiseCarriedHelper(),
      excTag: { f64: EXC_F64, bool: EXC_BOOL, str: EXC_STR, ref: EXC_REF, obj: EXC_OBJ },
      errPreOf: (c, pushErr) => {
        // The SAME generic vtable read setUncaughtError's inline body
        // above uses — any Error-hierarchy struct (which is all RS_ERROR
        // can ever hold) shares %Error's CLASS_VT/CI_PRE field layout
        // prefix, so reading through %Error's own struct type index is
        // valid for every dynamic subclass too.
        const errInfo = this.classInfo("%Error", undefined);
        if (errInfo === null) throw new Error("wasm emitter bug: %Error has no shape for stream.errPreOf");
        pushErr(c);
        c.structGet(errInfo.struct, CLASS_VT);
        c.structGet(this.classes.ci(), CI_PRE);
      },
      jsonParse: () => this.json.parse(),
      vecStruct: (strings) => this.vecInfoFor(arrayOf(strings ? STRING : BYTES_U8) as IrType & { kind: "array" }, undefined)!.struct,
      vecBufType: (strings) => this.vecInfoFor(arrayOf(strings ? STRING : BYTES_U8) as IrType & { kind: "array" }, undefined)!.bufType,
      vecElemVal: (strings) => this.vecInfoFor(arrayOf(strings ? STRING : BYTES_U8) as IrType & { kind: "array" }, undefined)!.elemVal,
      voidClos: () => this.closPairFor([], []),
      entryAppend: () => this.events.entryAppend(),
      removeLast: () => this.events.removeLast(),
      dynT: () => this.dyn.dynT(),
      strType: () => this.strType,
      bytesPayloadBytes: (c, pushDyn) => this.dyn.bytesPayloadBytes(c, pushDyn),
      thunkSig: () => this.dyn.thunkSig(),
      reportUncaught: () => this.reportUncaughtHelper(),
      callFn: () => this.dyn.callFn(),
      fromError: () => this.dyn.fromError(),
      toError: () => this.dyn.toError(),
      errThunkSig: () => this.events.errThunkSig(),
      errEntryAppend: () => this.events.errEntryAppend(),
    });
    return this.streamField;
  },
} satisfies ThisType<Assembler> & PartAccessors;

declare module "../../emitter.js" {
  interface Assembler {
    readonly proms: (typeof buildersAsyncPart)["proms"];
    readonly gens: (typeof buildersAsyncPart)["gens"];
    readonly timers: (typeof buildersAsyncPart)["timers"];
    readonly consoleSwap: (typeof buildersAsyncPart)["consoleSwap"];
    readonly nextTick: (typeof buildersAsyncPart)["nextTick"];
    readonly events: (typeof buildersAsyncPart)["events"];
    readonly stream: (typeof buildersAsyncPart)["stream"];
  }
}
