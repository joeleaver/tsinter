/* Assembler part: node:events over dyn and generic listeners, the last
 * libCall segment, whose default refuses an `emitter.*` libCall no
 * segment claims.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr } from "../../../../ir/nodes.js";
import { DK, DYN_KIND, FN_CLOS } from "../../dynb/layout.js";
import { EQ_HEAP, EQ_REF } from "../consts/layout.js";
import { F64, type ValType } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const libcallEventsDynPart = {
  /** node:events over dyn and generic listeners, the last segment of
   * emitEmitterLibCall. Its default refuses any other `emitter.*`
   * libCall and returns false for the rest. */
  emitEmitterDynCall(e: Extract<IrExpr, { kind: "libCall" }>): boolean {
    const code = this.fn.code;
    switch (e.fn) {
      // emitter.onDataDyn: PASS 2 (stream increment 22) — lowering/events/
      // listeners.ts's own stream-'data' special case for a checked-dynamic
      // listener (an unannotated `.on('data', cb)` in a JS source): the
      // SAME registration body as onDyn (below), plus the stream-rooted
      // onDataAdded/onReadableAdded side effect `emitter.on`/`emitter.
      // onData` already share (line 14525's own check) — mirrored here
      // since 'data'/'readable' are the only two names a dyn-adapted
      // registration on a stream-rooted receiver needs (streamRooted
      // gates it exactly like the plain path).
      case "emitter.onDataDyn":
      case "emitter.onDyn": {
        // The lifted helper already ran emitter.checkListener AND built
        // `a` (the adapter) via dynCheck before this call — this arm is
        // purely the insert, structurally the plain path's twin except
        // `orig` extracts the ORIGINAL closure out of `cb`'s FUNC
        // payload (dyn.ts's fnPayload/FN_CLOS) rather than null, so off/
        // removeListener and listenerCount(name, fn) match on Node's own
        // identity (the box's underlying closure, never the adapter).
        const nameArgD = e.args[1]!;
        if (nameArgD.kind === "strLit" && (nameArgD.value === "newListener" || nameArgD.value === "removeListener")) {
          this.refuse("libCall:emitter.onDyn:meta-event", e.loc);
          code.unreachable();
          return true;
        }
        if (nameArgD.kind === "strLit" && nameArgD.value === "error") {
          // The 'error' bucket's direct-reference thunk has no dyn-
          // adapted registration path built this pass — named gap.
          this.refuse("libCall:emitter.onDyn:error", e.loc);
          code.unreachable();
          return true;
        }
        const adapterExpr = e.args[3]!;
        if (adapterExpr.type.kind !== "func") {
          this.refuse("libCall:emitter.onDyn:non-func-adapter", e.loc);
          code.unreachable();
          return true;
        }
        // once/prepend are the LIFTED HELPER's own parameters (o.0/p.0)
        // — the helper is shared across every registration site of one
        // (receiver, adapter) shape, so these are genuinely RUNTIME
        // values here (never boolLit), unlike the plain `emitter.on`
        // path where the frontend bakes a literal at each call site.
        const onceArgD = e.args[4]!;
        const prependArgD = e.args[5]!;
        if (onceArgD.type.kind !== "bool" || prependArgD.type.kind !== "bool") {
          this.refuse("libCall:emitter.onDyn:non-bool-once-or-prepend", e.loc);
          code.unreachable();
          return true;
        }
        const thunkIdxD = this.dynFnThunk(adapterExpr.type, e.loc);
        if (thunkIdxD === null) {
          code.unreachable();
          return true;
        }
        const recvTD = e.args[0]!.type;
        const recvValD = this.mapType(recvTD, e.loc);
        if (recvValD === null) {
          code.unreachable();
          return true;
        }
        this.mb.declareFuncRef(thunkIdxD);
        const recvD = this.acquireScratch(recvValD);
        const cbLocalD = this.acquireScratch(this.dyn.dynRef());
        this.walkExpr(e.args[0]!);
        code.localTee(recvD);
        this.walkExpr(nameArgD);
        this.walkExpr(e.args[2]!); // cb: the original dyn value
        code.localSet(cbLocalD);
        this.walkExpr(adapterExpr); // clos: the adapter closure — what emit invokes
        code.refFunc(thunkIdxD);
        this.dyn.fnPayload(code, (x) => x.localGet(cbLocalD));
        code.structGet(this.dyn.fnT(), FN_CLOS); // orig: the box's underlying closure — the entry's identity
        this.walkExpr(onceArgD);
        this.walkExpr(prependArgD);
        code.call(this.events.entryAppend());
        this.emitPendingCheck(); // a newListener meta handler may have thrown
        // PASS 2 CORRECTION (found via execution, not assumed): unlike
        // the plain `emitter.on`/`onData` path, `nameArgD` here is NEVER
        // a strLit — lowering/events/listeners.ts's `lowerDynListenerCall` compiles
        // ONE lifted helper function PER (receiver, adapter) type SHAPE,
        // shared across every literal event name that shape reaches, so
        // the name arrives as a plain runtime string parameter (`n.0`)
        // inside that helper, not a per-call-site literal. A compile-time
        // `nameArgD.kind === "strLit"` check (mirroring emitter.on's own)
        // silently never fires, which is why the FIRST wasm build of this
        // (before this fix) compiled and ran clean but produced NO 'data'
        // output at all — the stream never left paused mode. Runtime
        // string-equality against "data"/"readable" is the correct form.
        if (recvTD.kind === "object" && this.classes.streamRooted(recvTD.className)) {
          const nameLocalD = this.acquireScratch(this.strRef);
          this.walkExpr(nameArgD);
          code.localSet(nameLocalD);
          code.localGet(nameLocalD);
          this.pushStrLitInto(code, "data");
          code.call(this.strEqHelper());
          this.openIf();
          code.localGet(recvD);
          code.call(this.stream.onDataAdded());
          code.else_();
          code.localGet(nameLocalD);
          this.pushStrLitInto(code, "readable");
          code.call(this.strEqHelper());
          this.openIf();
          code.localGet(recvD);
          code.call(this.stream.onReadableAdded());
          this.close();
          this.close();
          this.releaseScratch(this.strRef, nameLocalD);
        }
        code.localGet(recvD);
        this.releaseScratch(recvValD, recvD);
        this.releaseScratch(this.dyn.dynRef(), cbLocalD);
        return true;
      }
      /* ── DYNAMIC-MODE EMITTERS (lowering/events/dynamic.ts's family rule) ───────
       * A class family with any computed event name keeps ONE general
       * table keyed by the name string — 'error' included (no dedicated
       * bucket), which is why every arm below ignores the name's value.
       * The lifted helpers (lowering/events/dynamic.ts) already ran checkListener
       * and the root-receiver stream guard; the 'error' no-listener throw
       * is theirs too. */
      case "emitter.onGen": {
        const recvT = e.args[0]!.type;
        const recvVal = this.mapType(recvT, e.loc);
        if (recvVal === null) {
          code.unreachable();
          return true;
        }
        const thunk = this.events.listenerEnvThunk();
        this.mb.declareFuncRef(thunk);
        const envT = this.events.listenerEnvT();
        const recv = this.acquireScratch(recvVal);
        const cbL = this.acquireScratch(this.dyn.dynRef());
        this.walkExpr(e.args[0]!);
        code.localTee(recv);
        this.walkExpr(e.args[1]!); // name
        this.walkExpr(e.args[2]!); // cb (a FUNC: checkListener ran)
        code.localTee(cbL);
        this.walkExpr(e.args[3]!); // self: the dyn `this`
        code.i32Const(0);
        code.structNew(envT); // clos: the listener env
        code.refFunc(thunk);
        this.dyn.fnPayload(code, (x) => x.localGet(cbL));
        code.structGet(this.dyn.fnT(), FN_CLOS); // orig: the listener's identity
        this.walkExpr(e.args[4]!);
        this.walkExpr(e.args[5]!);
        code.call(this.events.entryAppend());
        this.emitPendingCheck(); // a newListener meta handler may have thrown
        code.localGet(recv);
        this.releaseScratch(this.dyn.dynRef(), cbL);
        this.releaseScratch(recvVal, recv);
        return true;
      }
      case "emitter.emitGen": {
        const payload = e.args.slice(2);
        const dynArrRef = this.dyn.arrRef();
        const argsLocal = this.acquireScratch(dynArrRef);
        code.i32Const(payload.length);
        for (const a of payload) this.walkExpr(a);
        code.arrayNewFixed(this.dynArgsBufType(), payload.length);
        code.structNew(this.dynArrStructType());
        code.localSet(argsLocal);
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        code.localGet(argsLocal);
        code.call(this.events.emitDispatch());
        this.releaseScratch(dynArrRef, argsLocal);
        this.emitPendingCheck();
        return true;
      }
      case "emitter.countGen": {
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        this.emitCountOf(this.mapType(e.args[0]!.type, e.loc));
        return true;
      }
      case "emitter.countFnGen": {
        // Identity: a FUNC's own closure; any other value matches nothing
        // (Node compares `listener === fn`).
        const cbL = this.acquireScratch(this.dyn.dynRef());
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        this.walkExpr(e.args[2]!);
        code.localTee(cbL);
        code.structGet(this.dyn.dynT(), DYN_KIND);
        code.i32Const(DK.FUNC);
        code.i32Eq();
        this.openIfResult(EQ_REF);
        this.dyn.fnPayload(code, (x) => x.localGet(cbL));
        code.structGet(this.dyn.fnT(), FN_CLOS);
        code.else_();
        code.refNull(EQ_HEAP);
        this.close();
        code.call(this.events.countFnOf());
        this.releaseScratch(this.dyn.dynRef(), cbL);
        return true;
      }
      case "emitter.removeAllGen": {
        const allArg = e.args[2]!;
        if (allArg.kind !== "boolLit") {
          this.refuse("libCall:emitter.removeAllGen:dynamic-all", e.loc);
          code.unreachable();
          return true;
        }
        const recvT = e.args[0]!.type;
        const recvVal = this.mapType(recvT, e.loc);
        if (recvVal === null) {
          code.unreachable();
          return true;
        }
        const recv = this.acquireScratch(recvVal);
        this.walkExpr(e.args[0]!);
        code.localTee(recv);
        if (allArg.value) {
          this.emitDropLoopErrorListeners(recv);
          code.call(this.events.removeAllWhole());
        } else {
          this.walkExpr(e.args[1]!);
          this.emitDropLoopErrorListenersIfNamed(recv);
          code.call(this.events.removeAllNamed());
        }
        this.emitPendingCheck(); // a removeListener meta handler may have thrown
        code.localGet(recv);
        this.releaseScratch(recvVal, recv);
        return true;
      }
      case "emitter.offGen":
      case "emitter.offDyn": {
        // off/removeListener with a dyn-adapted listener: identity is
        // the box's underlying closure (checkListener already ran) —
        // the SAME extraction onDyn's registration uses, matching
        // Node's own `cb->v.fn.clo` identity rule.
        const nameArgOd = e.args[1]!;
        if (e.fn === "emitter.offDyn" && nameArgOd.kind === "strLit" && nameArgOd.value === "error") {
          this.refuse("libCall:emitter.offDyn:error", e.loc);
          code.unreachable();
          return true;
        }
        const recvTOd = e.args[0]!.type;
        const recvValOd = this.mapType(recvTOd, e.loc);
        if (recvValOd === null) {
          code.unreachable();
          return true;
        }
        const recvOd = this.acquireScratch(recvValOd);
        const cbLocalOd = this.acquireScratch(this.dyn.dynRef());
        this.walkExpr(e.args[0]!);
        code.localTee(recvOd);
        this.walkExpr(nameArgOd);
        this.walkExpr(e.args[2]!);
        code.localSet(cbLocalOd);
        this.dyn.fnPayload(code, (x) => x.localGet(cbLocalOd));
        code.structGet(this.dyn.fnT(), FN_CLOS);
        code.call(this.events.removeLast());
        this.emitPendingCheck(); // a removeListener meta handler may have thrown
        code.localGet(recvOd);
        this.releaseScratch(recvValOd, recvOd);
        this.releaseScratch(this.dyn.dynRef(), cbLocalOd);
        return true;
      }
      default:
        if (e.fn.startsWith("emitter.")) {
          this.refuse(`libCall:${e.fn}`, e.loc);
          code.unreachable();
          return true;
        }
        return false;
    }
  },

  /** The emitter in local `recv`, if it is a stream: `each` runs with the
   * stream on the stack. Its for-await loops have 'error' listeners that are
   * in no listener list (streamb/state.ts's RS_LOOP_LISTENERS). Emits
   * nothing in a program without streams. */
  emitIfStream(recv: number, each: () => void): void {
    const code = this.fn.code;
    const stream = this.classes.info("%Readable", undefined, true);
    if (stream === null) return;
    code.localGet(recv);
    code.refTest(stream.struct);
    this.openIf();
    code.localGet(recv);
    code.refCast(stream.struct);
    each();
    this.close();
  },

  /** removeAllListeners on the emitter in local `recv`: drop its for-await
   * loops' 'error' listeners too. */
  emitDropLoopErrorListeners(recv: number): void {
    this.emitIfStream(recv, () => this.fn.code.call(this.stream.loopsDropErrorListeners()));
  },

  /** `[name] -> [name]` — the same, for a name known only at run time. */
  emitDropLoopErrorListenersIfNamed(recv: number): void {
    if (this.classes.info("%Readable", undefined, true) === null) return;
    const code = this.fn.code;
    const name = this.acquireScratch(this.strRef);
    code.localTee(name);
    code.localGet(name);
    this.pushStrLitInto(code, "error");
    code.call(this.strEqHelper());
    this.openIf();
    this.emitDropLoopErrorListeners(recv);
    this.close();
    this.releaseScratch(this.strRef, name);
  },

  /** `[count] -> [count]` — listenerCount('error') on the emitter in local
   * `recv`: add its for-await loops' listeners. */
  emitAddLoopErrorListeners(recv: number): void {
    const code = this.fn.code;
    const count = this.acquireScratch(F64);
    code.localSet(count);
    this.emitIfStream(recv, () => {
      code.call(this.stream.loopErrorListeners());
      code.localGet(count);
      code.f64Add();
      code.localSet(count);
    });
    code.localGet(count);
    this.releaseScratch(F64, count);
  },

  /** `[emitter, name] -> [count]` — listenerCount for a name known only at
   * run time. `recvVal`: the emitter's wasm type. countOf does not know the
   * 'error' listeners; for a stream they are added here. */
  emitCountOf(recvVal: ValType | null): void {
    const code = this.fn.code;
    if (recvVal === null || this.classes.info("%Readable", undefined, true) === null) {
      code.call(this.events.countOf());
      return;
    }
    const name = this.acquireScratch(this.strRef);
    const recv = this.acquireScratch(recvVal);
    const count = this.acquireScratch(F64);
    code.localSet(name);
    code.localTee(recv);
    code.localGet(name);
    code.call(this.events.countOf());
    code.localSet(count);
    code.localGet(name);
    this.pushStrLitInto(code, "error");
    code.call(this.strEqHelper());
    this.openIf();
    this.emitIfStream(recv, () => {
      code.call(this.stream.loopErrorListeners());
      code.localGet(recv);
      code.call(this.events.errCountOf());
      code.f64Add();
      code.localGet(count);
      code.f64Add();
      code.localSet(count);
    });
    this.close();
    code.localGet(count);
    this.releaseScratch(F64, count);
    this.releaseScratch(recvVal, recv);
    this.releaseScratch(this.strRef, name);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitEmitterDynCall: (typeof libcallEventsDynPart)["emitEmitterDynCall"];
    emitIfStream: (typeof libcallEventsDynPart)["emitIfStream"];
    emitDropLoopErrorListeners: (typeof libcallEventsDynPart)["emitDropLoopErrorListeners"];
    emitDropLoopErrorListenersIfNamed: (typeof libcallEventsDynPart)["emitDropLoopErrorListenersIfNamed"];
    emitAddLoopErrorListeners: (typeof libcallEventsDynPart)["emitAddLoopErrorListeners"];
    emitCountOf: (typeof libcallEventsDynPart)["emitCountOf"];
  }
}
