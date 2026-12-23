/* Assembler part: node:stream's flow and state, the last libCall
 * segment, whose default refuses a `readable.*`, `stream.*` or `sc.*`
 * libCall no segment claims.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr } from "../../../../ir/nodes.js";
import { encTagOf, SC_KIND_TEXT, SC_KIND_BUFFER, SC_KIND_JSON, FIN_KIND_CB, FIN_KIND_DYN, FIN_KIND_PROMISE } from "../../streamb/layout.js";
import { I32, type ValType } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const libcallStreamFlowPart = {
  /** node:stream's flow and state, the last segment of emitStreamLibCall:
   * pause/resume, pipe, destroy, the state properties, encodings,
   * Readable.from, the stream consumers, finished and pipeline. Its
   * default refuses any other `readable.*`, `stream.*` or `sc.*` libCall
   * and returns false for the rest. */
  emitStreamFlowCall(e: Extract<IrExpr, { kind: "libCall" }>): boolean {
    const code = this.fn.code;
    switch (e.fn) {
      case "readable.pause":
      case "readable.resume":
      case "readable.isPaused": {
        const recvT = e.args[0]!.type;
        const recvVal = this.mapType(recvT, e.loc);
        if (recvVal === null) {
          code.unreachable();
          return true;
        }
        if (e.fn === "readable.isPaused") {
          this.walkExpr(e.args[0]!);
          code.call(this.stream.isPausedCore());
          return true;
        }
        const recv = this.acquireScratch(recvVal);
        this.walkExpr(e.args[0]!);
        code.localTee(recv);
        code.call(e.fn === "readable.pause" ? this.stream.pauseCore() : this.stream.resumeCore());
        code.localGet(recv); // chaining: `return this`
        this.releaseScratch(recvVal, recv);
        return true;
      }
      case "readable.pipe": {
        const recvT = e.args[0]!.type;
        const recvVal = this.mapType(recvT, e.loc);
        if (recvVal === null) {
          code.unreachable();
          return true;
        }
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        this.walkExpr(e.args[2]!);
        code.call(this.stream.pipeCore());
        return true;
      }
      case "readable.unpipe": {
        const recvT = e.args[0]!.type;
        const recvVal = this.mapType(recvT, e.loc);
        if (recvVal === null) {
          code.unreachable();
          return true;
        }
        this.walkExpr(e.args[0]!);
        if (e.args[1] !== undefined) {
          this.walkExpr(e.args[1]!);
        } else {
          code.refNull(this.classes.info("%Readable", undefined, false)!.struct);
        }
        code.i32Const(e.args[1] !== undefined ? 1 : 0);
        code.call(this.stream.unpipeCore());
        return true;
      }
      case "stream.destroy":
      case "stream.destroyAborted":
      case "stream.destroyErr": {
        const recvT = e.args[0]!.type;
        const recvVal = this.mapType(recvT, e.loc);
        if (recvVal === null) {
          code.unreachable();
          return true;
        }
        const recv = this.acquireScratch(recvVal);
        this.walkExpr(e.args[0]!);
        code.localTee(recv);
        if (e.fn === "stream.destroyErr") {
          this.walkExpr(e.args[1]!);
          code.call(this.stream.destroyErrCore());
        } else if (e.fn === "stream.destroyAborted") {
          // The end of a for-await loop: the iterator's own cleanup.
          this.walkExpr(e.args[1]!);
          code.call(this.stream.loopCloseCore());
        } else {
          // destroyCore's own signature is ONE param (root) — it fills
          // the null error itself internally (see streamb/destroy.ts). Feeding it
          // an extra refNull here (the bug: an unconditional refNull
          // shared with the destroyErr arm) left a dangling stack value
          // destroyCore's 1-param signature never consumes — invalid
          // wasm, the N2 lesson recurring: an emitted branch with no
          // execution pin (no pass-1 claim calls the no-arg `destroy()`
          // form) shipped unvalidated.
          code.call(this.stream.destroyCore());
        }
        code.localGet(recv);
        this.releaseScratch(recvVal, recv);
        return true;
      }
      case "readable.flowing": {
        // -1/0/1 -> null/false/true, boxed into the declared `boolean |
        // null` union (readableFlowing's own IR return type carries the
        // union id — the SAME box/tag machinery every other nullable
        // union on this backend uses, unions.ts's unitGlobal for the
        // payload-less null arm, structNew for the bool payload arm).
        if (e.type.kind !== "union") {
          this.refuse("libCall:readable.flowing:non-union-type", e.loc);
          code.unreachable();
          return true;
        }
        const unionId = e.type.unionId;
        const def = this.unionDef(unionId);
        const nullTag = def.arms.findIndex((a) => a.kind === "nullT");
        const boolTag = def.arms.findIndex((a) => a.kind === "bool");
        if (nullTag < 0 || boolTag < 0) {
          this.refuse("libCall:readable.flowing:unexpected-union-shape", e.loc);
          code.unreachable();
          return true;
        }
        const boolSt = this.unionArmStruct(unionId, boolTag, e.loc);
        if (boolSt === null) {
          code.unreachable();
          return true;
        }
        const unionVal = this.mapType(e.type, e.loc);
        if (unionVal === null) {
          code.unreachable();
          return true;
        }
        this.walkExpr(e.args[0]!);
        code.call(this.stream.flowingRaw());
        const raw = this.acquireScratch(I32);
        code.localSet(raw);
        code.localGet(raw);
        code.i32Const(-1);
        code.i32Eq();
        this.openIfResult(unionVal);
        code.globalGet(this.unions.unitGlobal(def.arms, nullTag));
        code.else_();
        code.i32Const(boolTag);
        code.localGet(raw);
        code.i32Const(1);
        code.i32Eq();
        code.structNew(boolSt);
        this.close();
        this.releaseScratch(I32, raw);
        return true;
      }
      case "stream.errored": {
        // `stream.errored`'s DECLARED type (lowerStreamProperty/
        // lowerStreamStateProperty) is `%Error | null` — a real 2-arm
        // TAGGED union (the readable.read() precedent, one arm wide) —
        // but `erroredOf()` answers the RAW RS_ERROR field, a plain
        // nullable ref. A latent pre-existing gap (found via 1694's
        // execution, not review: nothing before this stage read
        // `.errored` non-null, so returning the raw ref unwrapped never
        // surfaced) — wrap it here, same as every other nullable-to-
        // union backend site.
        if (e.type.kind !== "union") {
          this.refuse("libCall:stream.errored:non-union-type", e.loc);
          code.unreachable();
          return true;
        }
        const unionId = e.type.unionId;
        const def = this.unionDef(unionId);
        const nullTag = def.arms.findIndex((a) => a.kind === "nullT");
        const errTag = def.arms.findIndex((a) => a.kind === "object");
        if (nullTag < 0 || errTag < 0) {
          this.refuse("libCall:stream.errored:unexpected-union-shape", e.loc);
          code.unreachable();
          return true;
        }
        const errArmSt = this.unionArmStruct(unionId, errTag, e.loc);
        if (errArmSt === null) {
          code.unreachable();
          return true;
        }
        const unionVal = this.mapType(e.type, e.loc);
        if (unionVal === null) {
          code.unreachable();
          return true;
        }
        const raw = this.acquireScratch(({ kind: "ref", nullable: true, typeIndex: this.exc().errT } as ValType));
        this.walkExpr(e.args[0]!);
        code.call(this.stream.erroredOf());
        code.localSet(raw);
        code.localGet(raw);
        code.refIsNull();
        this.openIfResult(unionVal);
        code.globalGet(this.unions.unitGlobal(def.arms, nullTag));
        code.else_();
        code.i32Const(errTag);
        code.localGet(raw);
        code.structNew(errArmSt);
        this.close();
        this.releaseScratch(({ kind: "ref", nullable: true, typeIndex: this.exc().errT } as ValType), raw);
        return true;
      }
      case "stream.prop": {
        const nameArg = e.args[1]!;
        if (nameArg.kind !== "strLit") {
          this.refuse("libCall:stream.prop:dynamic-name", e.loc);
          code.unreachable();
          return true;
        }
        const recvVal = this.mapType(e.args[0]!.type, e.loc);
        if (recvVal === null) {
          code.unreachable();
          return true;
        }
        const propTarget: Record<string, () => number> = {
          readableLength: () => this.stream.lengthOf(),
          readableHighWaterMark: () => this.stream.hwmOf(),
          "rs:emittedReadable": () => this.stream.emittedReadableOf(),
          readableEnded: () => this.stream.readableEndedOf(),
          destroyed: () => this.stream.destroyedOf(),
          readableObjectMode: () => this.stream.readableObjectModeOf(),
          /* ── STAGE C ──────────────────────────────────────────────── */
          readable: () => this.stream.readableAliveOf(),
          writable: () => this.stream.writableOf(),
          writableLength: () => this.stream.wsLengthOf(),
          writableHighWaterMark: () => this.stream.wsHwmOf(),
          writableCorked: () => this.stream.wsCorkedOf(),
          // Node's real `.writableEnded` getter reads `state.ending`
          // (true the instant end() is called, not once fully flushed —
          // `_writableState.ended`, WS_ENDED, is the OTHER bit, below).
          writableEnded: () => this.stream.writableEndingOf(),
          writableFinished: () => this.stream.writableFinishedOf(),
          writableNeedDrain: () => this.stream.writableNeedDrainOf(),
          "rs:length": () => this.stream.lengthOf(),
          "rs:highWaterMark": () => this.stream.hwmOf(),
          "rs:ended": () => this.stream.readableEndedInternalOf(),
          "rs:endEmitted": () => this.stream.readableEndedOf(),
          "ws:length": () => this.stream.wsLengthOf(),
          "ws:highWaterMark": () => this.stream.wsHwmOf(),
          "ws:corked": () => this.stream.wsCorkedOf(),
          "ws:ending": () => this.stream.writableEndingOf(),
          "ws:ended": () => this.stream.writableEndedInternalOf(),
          "ws:finished": () => this.stream.writableFinishedOf(),
          "ws:needDrain": () => this.stream.writableNeedDrainOf(),
          "ws:bufferedRequestCount": () => this.stream.wsBufferedRequestCountOf(),
          // STAGE C PASS 2, Transform (CORRECTION ruling C): read-back
          // fidelity, not the auto-end behavior — WS_ALLOW_HALF_OPEN's
          // own header.
          allowHalfOpen: () => this.stream.allowHalfOpenOf(),
        };
        const target = propTarget[nameArg.value];
        if (target === undefined) {
          this.refuse(`libCall:stream.prop:${nameArg.value}`, e.loc);
          code.unreachable();
          return true;
        }
        this.walkExpr(e.args[0]!);
        code.call(target());
        return true;
      }
      /* ── PASS 2 ─────────────────────────────────────────────────────── */
      case "readable.fromArr": {
        // `Readable.from(array)` — lowering/stream/module-calls.ts's own single-source
        // special case (a bare string/Buffer) already arrives here
        // pre-wrapped as a one-element array, so this ONE path serves
        // both. `strings` is always a compile-time boolLit (lower-
        // stream.ts's own construction).
        const stringsArg = e.args[1]!;
        if (stringsArg.kind !== "boolLit") {
          this.refuse("libCall:readable.fromArr:dynamic-strings-flag", e.loc);
          code.unreachable();
          return true;
        }
        const strings = stringsArg.value;
        const info = this.classInfo("%Readable", e.loc);
        if (info === null) {
          code.unreachable();
          return true;
        }
        const recvVal = this.classes.ref(info);
        this.emitAlloc(code, "%Readable", info);
        const recv = this.acquireScratch(recvVal);
        code.localSet(recv);
        code.localGet(recv);
        this.walkExpr(e.args[0]!);
        code.call(this.stream.fromArrCore(strings));
        code.localGet(recv);
        this.releaseScratch(recvVal, recv);
        return true;
      }
      case "readable.setEncoding": {
        // Always a compile-time strLit (lowering/stream/'s own
        // construction, both the construction-chaining and method-call
        // forms) — dispatched HERE, by literal value, rather than at
        // runtime: utf8 and hex are the two ported encodings (1744's own
        // pin — measured — see streamb/state.ts's RS_ENCODING header), anything
        // else refuses by its own exact name, a compile-time fact, never
        // a runtime branch.
        const encArg = e.args[1]!;
        if (encArg.kind !== "strLit") {
          this.refuse("libCall:readable.setEncoding:dynamic-encoding", e.loc);
          code.unreachable();
          return true;
        }
        if (encArg.value !== "utf8" && encArg.value !== "hex") {
          this.refuse(`libCall:readable.setEncoding:${encArg.value}`, e.loc);
          code.unreachable();
          return true;
        }
        this.walkExpr(e.args[0]!);
        code.call(encArg.value === "hex" ? this.stream.setEncodingHexCore() : this.stream.setEncodingUtf8Core());
        return true;
      }
      case "readable.pushEncoding": {
        // The `defaultEncoding` option's follow-up (construction-chaining
        // or super()) — sets RS_PUSH_ENC. All seven canonical encodings
        // are admitted (pushStrCore's own dispatcher is exhaustive over
        // ENC_NAMES), not just the ones 2628 exercises.
        const encArg = e.args[1]!;
        if (encArg.kind !== "strLit") {
          this.refuse("libCall:readable.pushEncoding:dynamic-encoding", e.loc);
          code.unreachable();
          return true;
        }
        const tag = encTagOf(encArg.value);
        if (tag === null) {
          this.refuse(`libCall:readable.pushEncoding:${encArg.value}`, e.loc);
          code.unreachable();
          return true;
        }
        this.walkExpr(e.args[0]!);
        code.i32Const(tag);
        code.call(this.stream.setPushEncCore());
        return true;
      }
      case "readable.pushStrEnc": {
        // `push(str, enc)`'s explicit per-call encoding — always a
        // compile-time literal (lowering/stream/methods.ts's own construction, lowerStreamMethodCall).
        const encArg = e.args[2]!;
        if (encArg.kind !== "strLit") {
          this.refuse("libCall:readable.pushStrEnc:dynamic-encoding", e.loc);
          code.unreachable();
          return true;
        }
        const tag = encTagOf(encArg.value);
        if (tag === null) {
          this.refuse(`libCall:readable.pushStrEnc:${encArg.value}`, e.loc);
          code.unreachable();
          return true;
        }
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        code.i32Const(tag);
        code.i32Const(0); // front
        code.call(this.stream.pushStrEncCore());
        return true;
      }
      case "readable.nextChunkDyn": {
        // for-await's own primitive (lowerForAwaitReadable) — the
        // receiver's static type is ALWAYS a genuine object type there
        // (its own signature guarantees it), never dyn/jsval.
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        code.call(this.stream.nextChunkDynCore());
        return true;
      }
      case "readable.loopStart": {
        this.walkExpr(e.args[0]!);
        code.call(this.stream.loopStartCore());
        return true;
      }
      case "sc.text":
      case "sc.buffer":
      case "sc.json": {
        // The receiver's static type: at this tier, %Readable is the
        // ONLY constructible stream-rooted class (every other root still
        // refuses at construction — pass 1's own scope note), so a
        // stream-sided "object" type here is always %Readable-compatible;
        // anything else (a dyn/jsval receiver — lowering/stream/methods.ts admits
        // those too, per its own streamSidesOf check) has no lowering yet.
        if (e.args[0]!.type.kind !== "object") {
          this.refuse(`libCall:${e.fn}:non-static-stream-type`, e.loc);
          code.unreachable();
          return true;
        }
        const kind = e.fn === "sc.text" ? SC_KIND_TEXT : e.fn === "sc.buffer" ? SC_KIND_BUFFER : SC_KIND_JSON;
        this.walkExpr(e.args[0]!);
        code.i32Const(kind);
        code.call(this.stream.scRegisterCore());
        return true;
      }
      case "stream.finished": {
        // args: [recv, cb] — RS_SIDES is a construction-time stamp on
        // the receiver's OWN state (RS_SIDES's own header: gate review
        // caught the upcast divergence a call-site-static sides literal
        // would have had), not threaded through the libCall args at all.
        const cbExpr = e.args[1]!;
        if (cbExpr.type.kind !== "func") {
          this.refuse("libCall:stream.finished:non-func-callback", e.loc);
          code.unreachable();
          return true;
        }
        const thunkIdx = this.finThunkFor(cbExpr.type, e.loc);
        if (thunkIdx === null) {
          code.unreachable();
          return true;
        }
        this.mb.declareFuncRef(thunkIdx);
        this.walkExpr(e.args[0]!);
        code.i32Const(FIN_KIND_CB);
        this.walkExpr(cbExpr);
        code.refFunc(thunkIdx);
        code.call(this.stream.finRegisterCbCore());
        return true;
      }
      case "stream.finishedDyn":
        // STAGE D SCOPE CUT: no P1 claim exercises a dyn-boxed finished()
        // callback (1813/2564 are both plain typed closures / the
        // promise form) — dyn.callFn's zero/one-arg calling convention
        // for FIN_KIND_DYN is unbuilt this pass (finEntryT's own header).
        // Refuses by name, never silently mishandled.
        this.refuse("libCall:stream.finishedDyn", e.loc);
        code.unreachable();
        return true;
      case "sp.finished": {
        // args: [recv] — the promise form, no callback at all; RS_SIDES
        // read from the receiver's own state (see stream.finished above).
        this.walkExpr(e.args[0]!);
        code.call(this.stream.finRegisterPromiseCore());
        return true;
      }
      case "stream.pipeline":
      case "stream.pipelineDyn": {
        // args: [count(numLit), stage_0, ..., stage_{n-1}, cb] —
        // lowering/stream/module-calls.ts's own convention (`f64Lit(streams.length,
        // loc)`, count ALWAYS a compile-time literal — validate.ts's own
        // structural check already enforces `n >= 2` and the exact
        // arity, so this trusts it the same way stream.finished trusts
        // its own two-arg shape). Builds the fixed stages array and the
        // fully-populated ctx struct itself — this file's own
        // established pattern for the OTHER fixed-arity dyn arrays
        // (emitData's single-element construction is the template) —
        // `pipelineRegisterCore` only WIRES an already-built ctx, never
        // allocates (its own header).
        const nArg = e.args[0]!;
        if (nArg.kind !== "numLit") {
          this.refuse(`libCall:${e.fn}:dynamic-stage-count`, e.loc);
          code.unreachable();
          return true;
        }
        const n = nArg.value;
        const stageExprs = e.args.slice(1, 1 + n);
        const cbExpr = e.args[e.args.length - 1]!;
        const isDyn = e.fn === "stream.pipelineDyn";
        let thunkIdx: number | null = null;
        if (!isDyn) {
          if (cbExpr.type.kind !== "func") {
            this.refuse(`libCall:${e.fn}:non-func-callback`, e.loc);
            code.unreachable();
            return true;
          }
          // finThunkFor is REUSED VERBATIM — pipeline's callback tuple is
          // `[errorOrNull(L)]`, IDENTICAL to finished()'s own shape
          // (lowering/stream/module-calls.ts's own contract), so no second thunk-
          // building function was needed.
          thunkIdx = this.finThunkFor(cbExpr.type, e.loc);
          if (thunkIdx === null) {
            code.unreachable();
            return true;
          }
          this.mb.declareFuncRef(thunkIdx);
        } else if (cbExpr.type.kind !== "dyn") {
          this.refuse(`libCall:${e.fn}:non-dyn-callback`, e.loc);
          code.unreachable();
          return true;
        }
        const stagesArrRef: ValType = { kind: "ref", nullable: true, typeIndex: this.stream.pipelineStagesArrT() };
        for (const s of stageExprs) this.walkExpr(s);
        code.arrayNewFixed(this.stream.pipelineStagesArrT(), n);
        const stagesLocal = this.acquireScratch(stagesArrRef);
        code.localSet(stagesLocal);
        code.i32Const(n); // PCTX_N
        code.i32Const(0); // PCTX_CLOSED_COUNT
        code.i32Const(0); // PCTX_ERRORSET
        code.i32Const(0); // PCTX_ERROR_IS_PLACEHOLDER
        code.refNull(this.exc().errT); // PCTX_ERROR
        code.i32Const(isDyn ? FIN_KIND_DYN : FIN_KIND_CB); // PCTX_FINAL_KIND
        this.walkExpr(cbExpr); // PCTX_FINAL_CLOS — evaluated LAST (Node's own left-to-right arg order)
        if (isDyn) {
          code.refNull(this.stream.destroyThunkSig()); // PCTX_FINAL_THUNK — unused for DYN
        } else {
          code.refFunc(thunkIdx!); // PCTX_FINAL_THUNK
        }
        code.localGet(stagesLocal); // PCTX_STAGES
        code.structNew(this.stream.pipelineCtxT());
        const ctxLocal = this.acquireScratch(this.stream.pipelineCtxRef());
        code.localSet(ctxLocal);
        code.localGet(ctxLocal);
        code.call(this.stream.pipelineRegisterCore());
        // Return value: the destination (last) stage — Node's own
        // pipeline() return, lowering/stream/module-calls.ts's own `type: last.type`.
        // Re-read from the SAME stagesLocal rather than keeping a
        // separate live copy of the last-walked stage.
        code.localGet(stagesLocal);
        code.i32Const(n - 1);
        code.arrayGet(this.stream.pipelineStagesArrT());
        this.releaseScratch(stagesArrRef, stagesLocal);
        this.releaseScratch(this.stream.pipelineCtxRef(), ctxLocal);
        return true;
      }
      case "sp.pipeline": {
        // args: [count(numLit), stage_0, ..., stage_{n-1}] — no
        // callback; the promise form settles instead (sp.finished's own
        // shape, ported to N stages).
        const nArg = e.args[0]!;
        if (nArg.kind !== "numLit") {
          this.refuse("libCall:sp.pipeline:dynamic-stage-count", e.loc);
          code.unreachable();
          return true;
        }
        const n = nArg.value;
        const stageExprs = e.args.slice(1, 1 + n);
        const stagesArrRef: ValType = { kind: "ref", nullable: true, typeIndex: this.stream.pipelineStagesArrT() };
        for (const s of stageExprs) this.walkExpr(s);
        code.arrayNewFixed(this.stream.pipelineStagesArrT(), n);
        const stagesLocal = this.acquireScratch(stagesArrRef);
        code.localSet(stagesLocal);
        code.call(this.proms.mint());
        const promLocal = this.acquireScratch(this.proms.promRef());
        code.localSet(promLocal);
        code.i32Const(n); // PCTX_N
        code.i32Const(0); // PCTX_CLOSED_COUNT
        code.i32Const(0); // PCTX_ERRORSET
        code.i32Const(0); // PCTX_ERROR_IS_PLACEHOLDER
        code.refNull(this.exc().errT); // PCTX_ERROR
        code.i32Const(FIN_KIND_PROMISE); // PCTX_FINAL_KIND
        code.localGet(promLocal); // PCTX_FINAL_CLOS
        code.refNull(this.stream.destroyThunkSig()); // PCTX_FINAL_THUNK — unused
        code.localGet(stagesLocal); // PCTX_STAGES
        code.structNew(this.stream.pipelineCtxT());
        const ctxLocal = this.acquireScratch(this.stream.pipelineCtxRef());
        code.localSet(ctxLocal);
        code.localGet(ctxLocal);
        code.call(this.stream.pipelineRegisterCore());
        code.localGet(promLocal);
        this.releaseScratch(stagesArrRef, stagesLocal);
        this.releaseScratch(this.proms.promRef(), promLocal);
        this.releaseScratch(this.stream.pipelineCtxRef(), ctxLocal);
        return true;
      }
      default:
        if (e.fn.startsWith("readable.") || e.fn.startsWith("stream.") || e.fn.startsWith("sc.")) {
          this.refuse(`libCall:${e.fn}`, e.loc);
          code.unreachable();
          return true;
        }
        return false;
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitStreamFlowCall: (typeof libcallStreamFlowPart)["emitStreamFlowCall"];
  }
}
