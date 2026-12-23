/* Assembler part: node:events' libCalls (events.ts). The dispatcher over
 * emitEmitterLibCall's segments (unit E5 cut its one switch into them,
 * in order), and the core segment.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrExpr, RUNTIME_EMITTER_CLASS } from "../../../../ir/nodes.js";
import { I32, type ValType } from "../../module.js";
import { EQ_HEAP } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const libcallEventsPart = {
  /** node:events (events.ts's registry) — STAGE-A SCOPE: construction,
   * plain on/addListener (no once/prepend yet), emit (the general
   * dyn-array tuple, not 'error'/'data'), count/countFn, and the NAMED
   * removeAllListeners form. Every other member refuses by its own name
   * (never silently drops behavior) until a later pass — see events.ts's
   * header and the stage-A final report for the exact list. */
  emitEmitterLibCall(e: Extract<IrExpr, { kind: "libCall" }>): boolean {
    return (
      this.emitEmitterCoreCall(e) ||
      this.emitEmitterMaxListenersCall(e) ||
      this.emitEmitterDynCall(e)
    );
  },

  /** node:events over a typed registry, a segment of emitEmitterLibCall:
   * construction, on/addListener, emit, the listener counts and lists,
   * off, removeAllListeners, eventNames and the 'error' emit. Returns
   * false, emitting nothing, for any other libCall. */
  emitEmitterCoreCall(e: Extract<IrExpr, { kind: "libCall" }>): boolean {
    const code = this.fn.code;
    switch (e.fn) {
      case "emitter.new": {
        const info = this.classInfo(RUNTIME_EMITTER_CLASS, e.loc);
        if (info === null) {
          code.unreachable();
          return true;
        }
        this.emitAlloc(code, RUNTIME_EMITTER_CLASS, info);
        return true;
      }
      case "emitter.ctor": {
        // A no-op placeholder (scr_emitter_init): the allocation already
        // seeded the prefix. The receiver still evaluates (JS argument
        // evaluation order), its result simply unused — a bare upcast of
        // a variable reference is effect-free, so dropping it is exact.
        this.walkExpr(e.args[0]!);
        code.drop();
        return true;
      }
      // emitter.onData: lowering/events/methods.ts's OWN special case for a
      // stream-rooted receiver's 'data' listener (a chunk param typed
      // `bytes<u8>` or `string`, never the general dyn-array tuple) —
      // args are the IDENTICAL [receiver, "data" strLit, cb, once,
      // prepend] shape `emitter.on` already takes (line 663's own
      // construction), so it rides the exact same body; the stream-
      // rooted 'data'-name hook below already keys off `nameArg0.value`
      // generically and needs no separate case to find it.
      case "emitter.onData":
      case "emitter.on": {
        const nameArg0 = e.args[1]!;
        const onceArg = e.args[3]!;
        const prependArg = e.args[4]!;
        if (onceArg.kind !== "boolLit" || prependArg.kind !== "boolLit") {
          this.refuse("libCall:emitter.on:dynamic-once-or-prepend", e.loc);
          code.unreachable();
          return true;
        }
        const cbExpr = e.args[2]!;
        if (cbExpr.type.kind !== "func") {
          this.refuse("libCall:emitter.on:non-func", e.loc);
          code.unreachable();
          return true;
        }
        // 'error': the dedicated direct-reference bucket (the ABI note's
        // one exception) — a SEPARATE registration path, never the
        // general dyn-array thunk.
        if (nameArg0.kind === "strLit" && nameArg0.value === "error") {
          const errThunkIdx = this.errThunkFor(cbExpr.type, e.loc);
          if (errThunkIdx === null) {
            code.unreachable();
            return true;
          }
          const recvT0 = e.args[0]!.type;
          const recvVal0 = this.mapType(recvT0, e.loc);
          if (recvVal0 === null) {
            code.unreachable();
            return true;
          }
          this.mb.declareFuncRef(errThunkIdx);
          const recv0 = this.acquireScratch(recvVal0);
          this.walkExpr(e.args[0]!);
          code.localTee(recv0);
          this.walkExpr(cbExpr);
          code.refFunc(errThunkIdx);
          code.i32Const(onceArg.value ? 1 : 0);
          code.i32Const(prependArg.value ? 1 : 0);
          code.call(this.events.errEntryAppend());
          this.emitPendingCheck(); // a newListener meta handler may have thrown
          code.localGet(recv0);
          this.releaseScratch(recvVal0, recv0);
          return true;
        }
        const thunkIdx = this.dynFnThunk(cbExpr.type, e.loc);
        if (thunkIdx === null) {
          code.unreachable();
          return true;
        }
        const recvT = e.args[0]!.type;
        const recvVal = this.mapType(recvT, e.loc);
        if (recvVal === null) {
          code.unreachable();
          return true;
        }
        this.mb.declareFuncRef(thunkIdx);
        const recv = this.acquireScratch(recvVal);
        this.walkExpr(e.args[0]!);
        code.localTee(recv);
        this.walkExpr(e.args[1]!); // name
        this.walkExpr(cbExpr); // closure
        code.refFunc(thunkIdx);
        code.refNull(EQ_HEAP); // orig: null (identity is `clos` itself — the plain, non-dyn-adapted path)
        code.i32Const(onceArg.value ? 1 : 0);
        code.i32Const(prependArg.value ? 1 : 0);
        code.call(this.events.entryAppend());
        this.emitPendingCheck(); // a newListener meta handler may have thrown
        // Readable's `.on('data'/'readable', cb)` side effect (Node's own
        // `Readable.prototype.on` override) — a STREAM-rooted receiver
        // only (classes.ts's gate-lift predicate; %Writable/%Duplex/...
        // stay refused before ANY libCall reaches here, so this can only
        // ever see %Readable or a subclass). A dynamic (non-literal) name
        // on a stream receiver refuses by name rather than silently
        // skipping the side effect — no claim needs it, and guessing
        // would be a silent miscompile risk.
        if (recvT.kind === "object" && this.classes.streamRooted(recvT.className)) {
          if (nameArg0.kind !== "strLit") {
            this.refuse("libCall:emitter.on:stream-dynamic-name", e.loc);
            code.unreachable();
            return true;
          }
          if (nameArg0.value === "data") {
            code.localGet(recv);
            code.call(this.stream.onDataAdded());
          } else if (nameArg0.value === "readable") {
            code.localGet(recv);
            code.call(this.stream.onReadableAdded());
          }
        }
        code.localGet(recv); // chaining: `return this`
        this.releaseScratch(recvVal, recv);
        return true;
      }
      case "emitter.emit": {
        const nameArg = e.args[1]!;
        if (nameArg.kind !== "strLit") {
          this.refuse("libCall:emitter.emit:dynamic-name", e.loc);
          code.unreachable();
          return true;
        }
        const payload = e.args.slice(2);
        const boxed: number[] = [];
        for (const a of payload) {
          const from = this.dynFromHelper(a.type, e.loc);
          if (from === null) {
            code.unreachable();
            return true;
          }
          boxed.push(from);
        }
        const dynArrRef = this.dyn.arrRef();
        const argsLocal = this.acquireScratch(dynArrRef);
        const dynBufType = this.dynArgsBufType();
        code.i32Const(payload.length);
        for (let i = 0; i < payload.length; i++) {
          this.walkExpr(payload[i]!);
          code.call(boxed[i]!);
        }
        code.arrayNewFixed(dynBufType, payload.length);
        code.structNew(this.dynArrStructType());
        code.localSet(argsLocal);
        this.walkExpr(e.args[0]!); // receiver
        this.walkExpr(nameArg);
        code.localGet(argsLocal);
        code.call(this.events.emitDispatch());
        this.releaseScratch(dynArrRef, argsLocal);
        this.emitPendingCheck();
        return true;
      }
      case "emitter.count": {
        const nameArgC = e.args[1]!;
        if (nameArgC.kind === "strLit" && nameArgC.value === "error") {
          this.walkExpr(e.args[0]!);
          const recvValC = this.mapType(e.args[0]!.type, e.loc);
          if (recvValC !== null && this.classes.info("%Readable", undefined, true) !== null) {
            const recvC = this.acquireScratch(recvValC);
            code.localTee(recvC);
            code.call(this.events.errCountOf());
            this.emitAddLoopErrorListeners(recvC);
            this.releaseScratch(recvValC, recvC);
          } else {
            code.call(this.events.errCountOf());
          }
          return true;
        }
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        this.emitCountOf(this.mapType(e.args[0]!.type, e.loc));
        return true;
      }
      /* ── DYN-ADAPTER PHASE: listeners()/rawListeners() ─────────────────
       * lowering/events/methods.ts's own comment: BOTH members lower to this ONE
       * libCall (`entryIdentity()` answers the SAME thing for either —
       * events.ts's `listenersOf` header has the Draft B / SEMANTICS.md
       * story). SCOPED to the general bucket (matching `listenersOf`'s
       * own contract): `.listeners('error')`/`.rawListeners('error')`
       * refuse by name — the dedicated error-bucket family is a
       * genuinely different representation this method does not walk,
       * and no claim in this phase's scope reaches it (1677's own three
       * calls are 'evt'/'plain'/'never-registered'). */
      case "emitter.listeners": {
        const nameArgL = e.args[1]!;
        if (nameArgL.kind === "strLit" && nameArgL.value === "error") {
          this.refuse("libCall:emitter.listeners:error-bucket", e.loc);
          code.unreachable();
          return true;
        }
        if (e.type.kind !== "array") {
          this.refuse("libCall:emitter.listeners:non-array-type", e.loc);
          code.unreachable();
          return true;
        }
        const vecInfo = this.vecInfoFor(e.type, e.loc);
        if (vecInfo === null || vecInfo.elemVal.kind !== "ref" || vecInfo.elemVal.typeIndex === undefined) {
          code.unreachable();
          return true;
        }
        // Board #75: the array's element IS the event's own unified
        // tuple func type (checked here, not assumed — vecInfoFor above
        // already proved it maps to a real ref type; this recovers the
        // ORIGINAL IrType so the per-k adapter cascade can be built —
        // events.ts's own listenersOf stays IrType-free, this is the
        // one call site that resolves types for it, same division of
        // labor the file's header already documents).
        const elemFuncType = e.type.elem;
        if (elemFuncType.kind !== "func") {
          this.refuse("libCall:emitter.listeners:non-func-elem", e.loc);
          code.unreachable();
          return true;
        }
        const elemClosPair = this.closSigFor(elemFuncType, e.loc);
        if (elemClosPair === null) {
          code.unreachable();
          return true;
        }
        const adapterParams: ValType[] = [];
        for (const p of elemFuncType.params) {
          const v = this.mapType(p, e.loc);
          if (v === null) {
            code.unreachable();
            return true;
          }
          adapterParams.push(v);
        }
        let adapterResults: ValType[];
        if (elemFuncType.ret.kind === "void") {
          adapterResults = [];
        } else {
          const r = this.mapType(elemFuncType.ret, e.loc);
          if (r === null) {
            code.unreachable();
            return true;
          }
          adapterResults = [r];
        }
        const N = adapterParams.length;
        const adapterBase = this.fnAdapterBase(elemClosPair.clos, elemClosPair.fn);
        const adapters: { prefixClos: number; adapterFn: number }[] = [];
        for (let k = N - 1; k >= 0; k--) {
          const prefixPair = this.closPairFor(adapterParams.slice(0, k), adapterResults);
          const adapterFn = this.listenerAdapterFn(elemClosPair.clos, elemClosPair.fn, adapterParams, adapterResults, k);
          adapters.push({ prefixClos: prefixPair.clos, adapterFn });
        }
        const fn = this.events.listenersOf(
          this.vecs.vecRef(vecInfo),
          this.vecs.newLen(vecInfo),
          this.vecs.pushOne(vecInfo),
          vecInfo.elemVal.typeIndex,
          adapterBase,
          adapters,
        );
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        code.call(fn);
        return true;
      }
      case "emitter.countFn": {
        const cbExpr = e.args[2]!;
        if (cbExpr.type.kind !== "func" && cbExpr.type.kind !== "dyn") {
          this.refuse("libCall:emitter.countFn:non-func", e.loc);
          code.unreachable();
          return true;
        }
        const nameArgCf = e.args[1]!;
        if (nameArgCf.kind === "strLit" && nameArgCf.value === "error") {
          this.walkExpr(e.args[0]!);
          this.walkExpr(cbExpr);
          code.call(this.events.errCountFnOf());
          return true;
        }
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        this.walkExpr(cbExpr);
        // Board #75's identity-transparency rule: `countFnOf` (events.ts)
        // now unwraps BOTH the incoming cb and each stored entry's own
        // identity internally, through the universal unwrap threaded via
        // EventsDeps.listenerUnwrap — nothing to do at this call site.
        // (A `dyn`-typed cb, the checked-dynamic path, is a DIFFERENT
        // representation an adapter can never be — the universal unwrap
        // is a no-op on it either way, so no branch is needed here for
        // that case specifically.)
        code.call(this.events.countFnOf());
        return true;
      }
      case "emitter.off": {
        const cbExpr = e.args[2]!;
        if (cbExpr.type.kind !== "func" && cbExpr.type.kind !== "dyn") {
          this.refuse("libCall:emitter.off:non-func", e.loc);
          code.unreachable();
          return true;
        }
        const recvT = e.args[0]!.type;
        const recvVal = this.mapType(recvT, e.loc);
        if (recvVal === null) {
          code.unreachable();
          return true;
        }
        const nameArgOff = e.args[1]!;
        const recv = this.acquireScratch(recvVal);
        if (nameArgOff.kind === "strLit" && nameArgOff.value === "error") {
          this.walkExpr(e.args[0]!);
          code.localTee(recv);
          this.walkExpr(cbExpr);
          code.call(this.events.errRemoveLast());
          this.emitPendingCheck(); // a removeListener meta handler may have thrown
          code.localGet(recv);
          this.releaseScratch(recvVal, recv);
          return true;
        }
        this.walkExpr(e.args[0]!);
        code.localTee(recv);
        this.walkExpr(e.args[1]!); // name
        this.walkExpr(cbExpr); // closure identity
        // Board #75's identity-transparency rule: `removeLast` (events.ts)
        // now unwraps BOTH the incoming cb and each stored entry's own
        // identity internally, through the universal unwrap threaded via
        // EventsDeps.listenerUnwrap — nothing to do at this call site
        // (same reasoning as emitter.countFn above).
        code.call(this.events.removeLast());
        this.emitPendingCheck(); // a removeListener meta handler may have thrown
        code.localGet(recv); // chaining
        this.releaseScratch(recvVal, recv);
        return true;
      }
      case "emitter.removeAll": {
        const allArg = e.args[2]!;
        if (allArg.kind !== "boolLit") {
          this.refuse("libCall:emitter.removeAll:dynamic-all", e.loc);
          code.unreachable();
          return true;
        }
        const recvT = e.args[0]!.type;
        const recvVal = this.mapType(recvT, e.loc);
        if (recvVal === null) {
          code.unreachable();
          return true;
        }
        const nameArgRa = e.args[1]!;
        const recv = this.acquireScratch(recvVal);
        this.walkExpr(e.args[0]!);
        code.localTee(recv);
        if (allArg.value) {
          this.emitDropLoopErrorListeners(recv);
          // The whole-emitter wipe clears BOTH families — Node's
          // `_events = Object.create(null)` takes 'error' with it too.
          // NAMED GAP: errRemoveAll does not fire 'removeListener' for
          // any error-family entries it wipes (a wholesale reset, no
          // per-entry meta pass) — unexercised by any claim here (none
          // register an 'error' listener before a whole-emitter
          // removeAllListeners()), but a real simplification versus the
          // general family's own meta-aware removeAllNamedMeta.
          code.call(this.events.removeAllWhole());
          this.emitPendingCheck(); // a removeListener meta handler may have thrown
          code.localGet(recv);
          code.call(this.events.errRemoveAll());
        } else if (nameArgRa.kind === "strLit" && nameArgRa.value === "error") {
          this.emitDropLoopErrorListeners(recv);
          code.call(this.events.errRemoveAll());
        } else {
          this.walkExpr(e.args[1]!); // name
          if (nameArgRa.kind !== "strLit") this.emitDropLoopErrorListenersIfNamed(recv);
          code.call(this.events.removeAllNamed());
          this.emitPendingCheck(); // a removeListener meta handler may have thrown
        }
        code.localGet(recv);
        this.releaseScratch(recvVal, recv);
        return true;
      }
      case "emitter.names": {
        this.walkExpr(e.args[0]!);
        code.call(this.events.namesArr());
        return true;
      }
      case "emitter.emitError": {
        // scr_emitter_emit_error: no listener ⇒ the payload THROWS
        // (catchable; uncaught exits 1 — S007's trap channel); a
        // listener ⇒ dispatch through the direct-reference bucket.
        // `emitThrowValue`+`emitUnwind()` is exactly the ordinary
        // `throw` statement's own pair (emit-stmts.ts's ported "case
        // throw"): `emitUnwind()`'s no-try-handler path does a REAL
        // `return_()`, so the branch's stack shape is validator-
        // polymorphic regardless of this expression's own BOOL type —
        // the SAME reasoning genResume's throw-mode arm already relies
        // on at an expression position (assembler/expr/generators-regex.ts's genResume "throw").
        const errExpr = e.args[2]!;
        const recvT = e.args[0]!.type;
        const recvVal = this.mapType(recvT, e.loc);
        if (recvVal === null) {
          code.unreachable();
          return true;
        }
        const recv = this.acquireScratch(recvVal);
        this.walkExpr(e.args[0]!);
        code.localTee(recv);
        code.call(this.events.hasErrorListeners());
        // TRACKED open/close (this.openIfResult/this.close), not the raw
        // Code methods: emitUnwind()'s branch-to-try-handler computes its
        // relative depth off `this.fn.depth`, which only the tracked
        // open/close pair maintains — a raw `code.ifResult` here left
        // that counter one short and mis-targeted the branch (caught by
        // 1648's own try/catch around emit('error', ...), which a bare
        // top-level call never would have exercised).
        this.openIfResult(I32);
        code.localGet(recv);
        this.walkExpr(errExpr);
        code.call(this.events.errDispatch());
        code.i32Const(1);
        code.else_();
        this.emitThrowValue(errExpr);
        this.emitUnwind();
        this.close();
        // Reached only via the THEN path (the ELSE path already
        // returned or branched to a try handler): a listener inside
        // errDispatch may itself have thrown — the ordinary post-call
        // pending check.
        this.emitPendingCheck();
        this.releaseScratch(recvVal, recv);
        return true;
      }
      default:
        return false;
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitEmitterLibCall: (typeof libcallEventsPart)["emitEmitterLibCall"];
    emitEmitterCoreCall: (typeof libcallEventsPart)["emitEmitterCoreCall"];
  }
}
