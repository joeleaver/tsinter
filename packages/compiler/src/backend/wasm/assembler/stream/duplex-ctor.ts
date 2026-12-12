/* Assembler part: node:stream's Duplex, Transform and PassThrough
 * construction, a segment of emitStreamLibCall.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr } from "../../../../ir/nodes.js";
import { RS_HWM, RS_AUTO_DESTROY, RS_EMIT_CLOSE, RS_READ_CLOS, RS_READ_THUNK, WS_HWM, WS_WRITE_CLOS, WS_WRITE_THUNK, WS_FINAL_CLOS, WS_FINAL_THUNK, RS_DESTROY_CLOS, RS_DESTROY_THUNK, RS_SYNC, WS_ALLOW_HALF_OPEN, WS_DUPLEX_SHAPED, RS_SIDES } from "../../streamb/state.js";
import { FIN_SIDE_RW } from "../../streamb/layout.js";
import { F64, type ValType } from "../../module.js";
import { EQ_HEAP } from "../consts/layout.js";
import { DUPLEX_RESERVED } from "../consts/stream-reserved.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const streamDuplexCtorPart = {
  /** node:stream's Duplex, Transform and PassThrough construction, a
   * segment of emitStreamLibCall. Returns false, emitting nothing, for
   * any other libCall. */
  emitStreamDuplexCtorCall(e: Extract<IrExpr, { kind: "libCall" }>): boolean {
    const code = this.fn.code;
    switch (e.fn) {
      case "duplex.new":
      case "duplex.init": {
        // STAGE C PASS 2: the combined-sides construction — Duplex needs
        // BOTH readable-side (RS_*) and writable-side (WS_*) state
        // initialized together (readable.new/writable.new precedents,
        // fused), not the single-sided cases pass 1 built. Args
        // (streamCtorArgs's own duplexShape head): [hwmR, hwmW,
        // autoDestroy, emitClose, allowHalfOpen, readableSide,
        // writableSide, flags, ...cbs] — streamCtorShape("%Duplex").
        // accepted = ["read", "write", "final", "destroy"].
        const isInit = e.fn === "duplex.init";
        const base = isInit ? 1 : 0;
        const readableSideArg = e.args[base + 5]!;
        const writableSideArg = e.args[base + 6]!;
        // readableSide/writableSide are ALWAYS compile-time literals
        // (lowering/stream/construct.ts's own `boolean`-typed parse, never a general
        // expression — only Duplex even parses these, the frontend's own
        // "Duplex option toggles: compile-time literals only" gate).
        // `{readable: false}`/`{writable: false}` (a one-sided Duplex) is
        // real Node machinery this round never measured — refuse by name
        // rather than silently build a normal two-sided instance a
        // one-sided caller never asked for.
        if (
          readableSideArg.kind !== "boolLit" || !readableSideArg.value ||
          writableSideArg.kind !== "boolLit" || !writableSideArg.value
        ) {
          this.refuse(`libCall:${e.fn}:one-sided`, e.loc);
          code.unreachable();
          return true;
        }
        // GATE FIX (C2S-1, remedy iteration 3 — built, not refused): a
        // literal OR non-literal `allowHalfOpen: false` is fully
        // supported now — stored truthfully and wired to a real auto-end
        // mechanism (opEnd/OP_AUTO_END's own header has the full story).
        // No compile-time gate on this value at all any more.
        const allowHalfOpenArg = e.args[base + 4]!;
        const flagsArg = e.args[base + 7]!;
        if (flagsArg.kind !== "numLit") {
          this.refuse(`libCall:${e.fn}:dynamic-flags`, e.loc);
          code.unreachable();
          return true;
        }
        const flags = flagsArg.value;
        const hasRead = (flags & 1) !== 0;
        const hasWrite = (flags & 2) !== 0;
        const hasFinal = (flags & 4) !== 0;
        const hasDestroy = (flags & 8) !== 0;
        let cbIdx = base + 8;
        let readCbExpr: Extract<IrExpr, { kind: "libCall" }>["args"][number] | null = null;
        let readThunkIdx: number | null = null;
        if (hasRead) {
          readCbExpr = e.args[cbIdx]!;
          cbIdx++;
          if (readCbExpr.type.kind !== "func") {
            this.refuse(`libCall:${e.fn}:non-func-read`, e.loc);
            code.unreachable();
            return true;
          }
          readThunkIdx = this.readThunkFor(readCbExpr.type, e.loc);
          if (readThunkIdx === null) {
            code.unreachable();
            return true;
          }
          this.mb.declareFuncRef(readThunkIdx);
        }
        let writeCbExpr: Extract<IrExpr, { kind: "libCall" }>["args"][number] | null = null;
        let writeThunkIdx: number | null = null;
        if (hasWrite) {
          writeCbExpr = e.args[cbIdx]!;
          cbIdx++;
          if (writeCbExpr.type.kind !== "func") {
            this.refuse(`libCall:${e.fn}:non-func-write`, e.loc);
            code.unreachable();
            return true;
          }
          writeThunkIdx = this.writeThunkFor(writeCbExpr.type, e.loc);
          if (writeThunkIdx === null) {
            code.unreachable();
            return true;
          }
          this.mb.declareFuncRef(writeThunkIdx);
        }
        let finalCbExpr: Extract<IrExpr, { kind: "libCall" }>["args"][number] | null = null;
        let finalThunkIdx: number | null = null;
        if (hasFinal) {
          finalCbExpr = e.args[cbIdx]!;
          cbIdx++;
          if (finalCbExpr.type.kind !== "func") {
            this.refuse(`libCall:${e.fn}:non-func-final`, e.loc);
            code.unreachable();
            return true;
          }
          finalThunkIdx = this.finalThunkFor(finalCbExpr.type, e.loc);
          if (finalThunkIdx === null) {
            code.unreachable();
            return true;
          }
          this.mb.declareFuncRef(finalThunkIdx);
        }
        let destroyCbExpr: Extract<IrExpr, { kind: "libCall" }>["args"][number] | null = null;
        let destroyThunkIdx: number | null = null;
        if (hasDestroy) {
          destroyCbExpr = e.args[cbIdx]!;
          cbIdx++;
          if (destroyCbExpr.type.kind !== "func") {
            this.refuse(`libCall:${e.fn}:non-func-destroy`, e.loc);
            code.unreachable();
            return true;
          }
          destroyThunkIdx = this.destroyThunkFor(destroyCbExpr.type, e.loc);
          if (destroyThunkIdx === null) {
            code.unreachable();
            return true;
          }
          this.mb.declareFuncRef(destroyThunkIdx);
        }
        let recvVal: ValType;
        if (isInit) {
          const rv = this.mapType(e.args[0]!.type, e.loc);
          if (rv === null) {
            code.unreachable();
            return true;
          }
          recvVal = rv;
          this.walkExpr(e.args[0]!);
        } else {
          const info = this.classInfo("%Duplex", e.loc);
          if (info === null) {
            code.unreachable();
            return true;
          }
          recvVal = this.classes.ref(info);
          this.emitAlloc(code, "%Duplex", info);
        }
        const recv = this.acquireScratch(recvVal);
        code.localSet(recv);
        code.localGet(recv);
        code.call(this.stream.stateEnsure());
        const st = this.acquireScratch(this.stream.stateRef());
        code.localSet(st);
        // RS_HWM (readable.new/init's own -1-sentinel resolution).
        code.localGet(st);
        const hwmRLocal = this.acquireScratch(F64);
        this.walkExpr(e.args[base + 0]!);
        code.localSet(hwmRLocal);
        code.localGet(hwmRLocal);
        code.f64Const(0);
        code.f64Lt();
        this.openIfResult(F64);
        this.os.emitDefaultHwmF64(code);
        code.else_();
        code.localGet(hwmRLocal);
        this.close();
        this.releaseScratch(F64, hwmRLocal);
        code.structSet(this.stream.stateT(), RS_HWM);
        // WS_HWM — the SAME resolution, the second hwm slot.
        code.localGet(st);
        const hwmWLocal = this.acquireScratch(F64);
        this.walkExpr(e.args[base + 1]!);
        code.localSet(hwmWLocal);
        code.localGet(hwmWLocal);
        code.f64Const(0);
        code.f64Lt();
        this.openIfResult(F64);
        this.os.emitDefaultHwmF64(code);
        code.else_();
        code.localGet(hwmWLocal);
        this.close();
        this.releaseScratch(F64, hwmWLocal);
        code.structSet(this.stream.stateT(), WS_HWM);
        code.localGet(st);
        this.walkExpr(e.args[base + 2]!); // autoDestroy
        code.structSet(this.stream.stateT(), RS_AUTO_DESTROY);
        code.localGet(st);
        this.walkExpr(e.args[base + 3]!); // emitClose
        code.structSet(this.stream.stateT(), RS_EMIT_CLOSE);
        // allowHalfOpen: STORED (WS_ALLOW_HALF_OPEN) so `stream.prop:
        // allowHalfOpen` answers truthfully, AND fully wired — a `false`
        // value (literal or runtime) auto-ends the writable side once the
        // readable side ends, matching Node (opEnd/OP_AUTO_END's own
        // header has the full mechanism story; GATE FIX C2S-1, remedy
        // iteration 3 — refuse/trap came out once measurement showed the
        // wiring itself was cheap, the pipe()-onend-shaped machinery this
        // pass already built and proved).
        code.localGet(st);
        this.walkExpr(allowHalfOpenArg);
        code.structSet(this.stream.stateT(), WS_ALLOW_HALF_OPEN);
        // CORRECTION (1690, both-sides autoDestroy): duplex-shaped —
        // WS_DUPLEX_SHAPED's own header.
        code.localGet(st);
        code.i32Const(1);
        code.structSet(this.stream.stateT(), WS_DUPLEX_SHAPED);
        // STAGE D: RS_SIDES — a Duplex watches BOTH sides, unconditionally
        // (the upcast probe in RS_SIDES's own header pins this exactly:
        // Node waits for both even when the call site's static type only
        // exposes one).
        code.localGet(st);
        code.i32Const(FIN_SIDE_RW);
        code.structSet(this.stream.stateT(), RS_SIDES);
        if (readCbExpr !== null && readThunkIdx !== null) {
          code.localGet(st);
          this.walkExpr(readCbExpr);
          code.structSet(this.stream.stateT(), RS_READ_CLOS);
          code.localGet(st);
          code.refFunc(readThunkIdx);
          code.structSet(this.stream.stateT(), RS_READ_THUNK);
        }
        if (writeCbExpr !== null && writeThunkIdx !== null) {
          code.localGet(st);
          this.walkExpr(writeCbExpr);
          code.structSet(this.stream.stateT(), WS_WRITE_CLOS);
          code.localGet(st);
          code.refFunc(writeThunkIdx);
          code.structSet(this.stream.stateT(), WS_WRITE_THUNK);
        }
        if (finalCbExpr !== null && finalThunkIdx !== null) {
          code.localGet(st);
          this.walkExpr(finalCbExpr);
          code.structSet(this.stream.stateT(), WS_FINAL_CLOS);
          code.localGet(st);
          code.refFunc(finalThunkIdx);
          code.structSet(this.stream.stateT(), WS_FINAL_THUNK);
        }
        if (destroyCbExpr !== null && destroyThunkIdx !== null) {
          code.localGet(st);
          this.walkExpr(destroyCbExpr);
          code.structSet(this.stream.stateT(), RS_DESTROY_CLOS);
          code.localGet(st);
          code.refFunc(destroyThunkIdx);
          code.structSet(this.stream.stateT(), RS_DESTROY_THUNK);
        }
        // STAGE C PASS 2, shape-mode: pre-create Duplex's own reserved
        // eventNames() keys — the union, writable trio before readable
        // trio (Assembler.DUPLEX_RESERVED's own header; UNMEASURED for
        // Transform/PassThrough, named there and deferred).
        this.emitReservedShapeCreate(code, recv, DUPLEX_RESERVED);
        if (isInit) {
          this.releaseScratch(this.stream.stateRef(), st);
          this.releaseScratch(recvVal, recv);
          return true; // void
        }
        code.localGet(recv);
        this.releaseScratch(this.stream.stateRef(), st);
        this.releaseScratch(recvVal, recv);
        return true;
      }
      case "transform.new":
      case "transform.init":
      case "passthrough.new":
      case "passthrough.init": {
        // STAGE C PASS 2, Transform: duplex.new's own combined-sides
        // construction, fused with the write-bridge-to-_transform and
        // final-bridge-to-_flush (this file's design paragraph — measured
        // against Node directly, p3a-p3k). Args (streamCtorArgs's own
        // duplexShape head, unchanged): [hwmR, hwmW, autoDestroy,
        // emitClose, allowHalfOpen, readableSide, writableSide, flags,
        // ...cbs] — readableSide/writableSide are ALWAYS true for these
        // two classes (only Duplex's own options ever set them false;
        // parseStreamOptions's default), so unlike duplex.new this never
        // reads or validates them. streamCtorShape("%Transform"/
        // "%PassThrough").accepted = ["transform", "flush", "destroy"].
        const isInit = e.fn === "transform.init" || e.fn === "passthrough.init";
        const isPassThrough = e.fn.startsWith("passthrough");
        const clsName = isPassThrough ? "%PassThrough" : "%Transform";
        const base = isInit ? 1 : 0;
        // GATE FIX (C2S-1, remedy iteration 3): duplex.new's own header —
        // fully supported, no compile-time gate.
        const allowHalfOpenArg = e.args[base + 4]!;
        const flagsArg = e.args[base + 7]!;
        if (flagsArg.kind !== "numLit") {
          this.refuse(`libCall:${e.fn}:dynamic-flags`, e.loc);
          code.unreachable();
          return true;
        }
        const flags = flagsArg.value;
        const hasTransform = (flags & 1) !== 0;
        const hasFlush = (flags & 2) !== 0;
        const hasDestroy = (flags & 4) !== 0;
        // A bare `%Transform` with NEITHER an override NOR an option
        // callback has no `_transform` at all — Node's real one THROWS
        // ERR_METHOD_NOT_IMPLEMENTED lazily, on the first write (machinery
        // this tier does not have); refuse loudly at compile time instead
        // of an unverified silent path (BUILD RULING: the standard
        // conservative treatment — "constructs but never writes" is a
        // corner no claim occupies, named in the report). `%PassThrough`
        // is DIFFERENT: Node's own class always has a working identity
        // `_transform` (checked against @types/node's structural shape
        // and measured, p3d/p3e), so it never needs this refusal.
        if (!hasTransform && !isPassThrough) {
          this.refuse(`libCall:transform.new:missing-transform`, e.loc);
          code.unreachable();
          return true;
        }
        let cbIdx = base + 8;
        let transformCbExpr: Extract<IrExpr, { kind: "libCall" }>["args"][number] | null = null;
        let transformThunkIdx: number | null = null;
        if (hasTransform) {
          transformCbExpr = e.args[cbIdx]!;
          cbIdx++;
          if (transformCbExpr.type.kind !== "func") {
            this.refuse(`libCall:${e.fn}:non-func-transform`, e.loc);
            code.unreachable();
            return true;
          }
          transformThunkIdx = this.writeThunkFor(transformCbExpr.type, e.loc, "transform");
          if (transformThunkIdx === null) {
            code.unreachable();
            return true;
          }
          this.mb.declareFuncRef(transformThunkIdx);
        }
        let flushCbExpr: Extract<IrExpr, { kind: "libCall" }>["args"][number] | null = null;
        let flushThunkIdx: number | null = null;
        if (hasFlush) {
          flushCbExpr = e.args[cbIdx]!;
          cbIdx++;
          if (flushCbExpr.type.kind !== "func") {
            this.refuse(`libCall:${e.fn}:non-func-flush`, e.loc);
            code.unreachable();
            return true;
          }
          flushThunkIdx = this.finalThunkFor(flushCbExpr.type, e.loc, "flush");
          if (flushThunkIdx === null) {
            code.unreachable();
            return true;
          }
          this.mb.declareFuncRef(flushThunkIdx);
        }
        let destroyCbExpr: Extract<IrExpr, { kind: "libCall" }>["args"][number] | null = null;
        let destroyThunkIdx: number | null = null;
        if (hasDestroy) {
          destroyCbExpr = e.args[cbIdx]!;
          cbIdx++;
          if (destroyCbExpr.type.kind !== "func") {
            this.refuse(`libCall:${e.fn}:non-func-destroy`, e.loc);
            code.unreachable();
            return true;
          }
          destroyThunkIdx = this.destroyThunkFor(destroyCbExpr.type, e.loc);
          if (destroyThunkIdx === null) {
            code.unreachable();
            return true;
          }
          this.mb.declareFuncRef(destroyThunkIdx);
        }
        let recvVal: ValType;
        if (isInit) {
          const rv = this.mapType(e.args[0]!.type, e.loc);
          if (rv === null) {
            code.unreachable();
            return true;
          }
          recvVal = rv;
          this.walkExpr(e.args[0]!);
        } else {
          const info = this.classInfo(clsName, e.loc);
          if (info === null) {
            code.unreachable();
            return true;
          }
          recvVal = this.classes.ref(info);
          this.emitAlloc(code, clsName, info);
        }
        const recv = this.acquireScratch(recvVal);
        code.localSet(recv);
        code.localGet(recv);
        code.call(this.stream.stateEnsure());
        const st = this.acquireScratch(this.stream.stateRef());
        code.localSet(st);
        // RS_SYNC: Node's real Transform constructor (fetched directly,
        // v24.18.1's lib/internal/streams/transform.js) explicitly clears
        // this EARLY — "We have implemented the _read method, and done
        // the other things that Readable wants before the first _read
        // call, so unset the sync guard flag" (`this._readableState.sync
        // = false`) — RIGHT after `Duplex.call(this, options)`, well
        // before any real `_read()` ever runs. A plain Readable/Duplex
        // only clears RS_SYNC inside its OWN first `callRead()` (this
        // file's existing behavior, unchanged there) — Transform/
        // PassThrough is the one class that does it at CONSTRUCTION,
        // enabling pushCore's direct-emit fast path (RS_SYNC's own gate)
        // on the very FIRST push from the very first write, not just
        // subsequent ones. Found by execution (p3a/p3e/p3f/p3g all
        // showed 'data' deferred past its correct synchronous position
        // until this landed), not anticipated by the design paragraph.
        code.localGet(st);
        code.i32Const(0);
        code.structSet(this.stream.stateT(), RS_SYNC);
        // RS_HWM (readable.new/init's own -1-sentinel resolution).
        code.localGet(st);
        const hwmRLocal = this.acquireScratch(F64);
        this.walkExpr(e.args[base + 0]!);
        code.localSet(hwmRLocal);
        code.localGet(hwmRLocal);
        code.f64Const(0);
        code.f64Lt();
        this.openIfResult(F64);
        this.os.emitDefaultHwmF64(code);
        code.else_();
        code.localGet(hwmRLocal);
        this.close();
        this.releaseScratch(F64, hwmRLocal);
        code.structSet(this.stream.stateT(), RS_HWM);
        // WS_HWM — the SAME resolution, the second hwm slot.
        code.localGet(st);
        const hwmWLocal = this.acquireScratch(F64);
        this.walkExpr(e.args[base + 1]!);
        code.localSet(hwmWLocal);
        code.localGet(hwmWLocal);
        code.f64Const(0);
        code.f64Lt();
        this.openIfResult(F64);
        this.os.emitDefaultHwmF64(code);
        code.else_();
        code.localGet(hwmWLocal);
        this.close();
        this.releaseScratch(F64, hwmWLocal);
        code.structSet(this.stream.stateT(), WS_HWM);
        code.localGet(st);
        this.walkExpr(e.args[base + 2]!); // autoDestroy
        code.structSet(this.stream.stateT(), RS_AUTO_DESTROY);
        code.localGet(st);
        this.walkExpr(e.args[base + 3]!); // emitClose
        code.structSet(this.stream.stateT(), RS_EMIT_CLOSE);
        // allowHalfOpen: STORED (duplex.new's own header — ruling C),
        // fully supported and wired (opEnd/OP_AUTO_END).
        code.localGet(st);
        this.walkExpr(allowHalfOpenArg);
        code.structSet(this.stream.stateT(), WS_ALLOW_HALF_OPEN);
        // CORRECTION (1690, both-sides autoDestroy): duplex-shaped —
        // WS_DUPLEX_SHAPED's own header (streamb/state.ts).
        code.localGet(st);
        code.i32Const(1);
        code.structSet(this.stream.stateT(), WS_DUPLEX_SHAPED);
        // STAGE D: RS_SIDES — Transform/PassThrough are duplex-shaped too
        // (duplex.new/init's own RS_SIDES stamp, same reasoning).
        code.localGet(st);
        code.i32Const(FIN_SIDE_RW);
        code.structSet(this.stream.stateT(), RS_SIDES);
        // WS_WRITE_CLOS/THUNK: the write-bridge-to-_transform. hasTransform
        // ⇒ the user's own override/option (writeThunkFor's "transform"
        // kind, doneClosFor's new 2-param arm). !hasTransform ⇒ only
        // reachable for PassThrough (the refusal above already excluded
        // bare Transform) — the canned identity bridge; WS_WRITE_CLOS is
        // left at stateEnsure's own default null (identityTransformThunk's
        // own body never reads its CLOS param at all, so there is nothing
        // for it to point at).
        if (transformCbExpr !== null && transformThunkIdx !== null) {
          code.localGet(st);
          this.walkExpr(transformCbExpr);
          code.structSet(this.stream.stateT(), WS_WRITE_CLOS);
          code.localGet(st);
          code.refFunc(transformThunkIdx);
          code.structSet(this.stream.stateT(), WS_WRITE_THUNK);
        } else {
          this.mb.declareFuncRef(this.stream.identityTransformThunk());
          code.localGet(st);
          code.refFunc(this.stream.identityTransformThunk());
          code.structSet(this.stream.stateT(), WS_WRITE_THUNK);
        }
        // WS_FINAL_CLOS/THUNK: the final-bridge-to-_flush — ALWAYS
        // populated (unlike a plain Writable/Duplex's optional `_final`):
        // Node's own internal `_final` (`final` in transform.js) always
        // runs the push(null)-then-finish sequence, with or without a
        // user `_flush` (p3e's own pin). hasFlush ⇒ the user's bridge
        // (finalThunkFor's "flush" kind); !hasFlush ⇒ the canned identity
        // bridge (flushDoneCore with null data — pushes nothing extra,
        // still ends the readable side and finishes).
        //
        // CORRECTION (A), root-caused via instrumentation: WS_FINAL_CLOS
        // must be NON-NULL here too, unlike the write side — maybeFinishCore
        // (this file's OWN shared dispatch, unchanged, used by every
        // Writable/Duplex/Transform/PassThrough) branches on WS_FINAL_CLOS
        // being null to decide "is there a _final AT ALL", calling
        // finalDoneCore(root,null) DIRECTLY and skipping WS_FINAL_THUNK
        // entirely when it's null (the correct, EXISTING behavior for a
        // plain Writable/Duplex with no user _final at all). Leaving it
        // null here (matching the write side's own "CLOS unused" pattern,
        // which has NO such fast-path check — doWriteCore always calls
        // through WS_WRITE_THUNK unconditionally) silently routed EVERY
        // Transform/PassThrough's own end() around identityFlushThunk/
        // flushDoneCore/pushNullCore entirely — 'prefinish'/'finish' still
        // fired (finalDoneCore ran either way), but the readable side's
        // 'end' never did (p3o/p3t/p3u/p3w's own shared symptom — none of
        // them ever reached pushNullCore's synchronous branch, confirmed
        // by instrumentation, not the RS_SYNC-consumed-flag hypothesis).
        // `recv` (the instance itself) is a harmless non-null placeholder
        // — identityFlushThunk's own body never reads its CLOS param.
        if (flushCbExpr !== null && flushThunkIdx !== null) {
          code.localGet(st);
          this.walkExpr(flushCbExpr);
          code.structSet(this.stream.stateT(), WS_FINAL_CLOS);
          code.localGet(st);
          code.refFunc(flushThunkIdx);
          code.structSet(this.stream.stateT(), WS_FINAL_THUNK);
        } else {
          this.mb.declareFuncRef(this.stream.identityFlushThunk());
          code.localGet(st);
          code.localGet(recv);
          code.structSet(this.stream.stateT(), WS_FINAL_CLOS);
          code.localGet(st);
          code.refFunc(this.stream.identityFlushThunk());
          code.structSet(this.stream.stateT(), WS_FINAL_THUNK);
        }
        if (destroyCbExpr !== null && destroyThunkIdx !== null) {
          code.localGet(st);
          this.walkExpr(destroyCbExpr);
          code.structSet(this.stream.stateT(), RS_DESTROY_CLOS);
          code.localGet(st);
          code.refFunc(destroyThunkIdx);
          code.structSet(this.stream.stateT(), RS_DESTROY_THUNK);
        }
        // STAGE C PASS 2, shape-mode: pre-create Transform/PassThrough's
        // own reserved eventNames() keys — MEASURED (not assumed) against
        // Node directly (p3i, the reverse-registration technique): IDENTICAL
        // order to Duplex's, close/error/prefinish/finish/drain/data/end/
        // readable.
        this.emitReservedShapeCreate(code, recv, DUPLEX_RESERVED);
        // BUILD RULING: the genuine no-op 'prefinish' listener Node's own
        // construction registers (internal/streams/transform.js's own
        // backward-compat shim — streamb/transform.ts's `prefinishShimThunk` header
        // has the full story, PROVABLY dead code in this tier, built
        // anyway so eventNames()/listenerCount/removeAllListeners('prefinish')
        // all agree with Node for free). Registered AFTER the reserved-
        // shape creation so it lands in the pre-created bucket at its
        // reserved rank, not a fresh one.
        this.mb.declareFuncRef(this.stream.prefinishShimThunk());
        code.localGet(recv);
        this.pushStrLitInto(code, "prefinish");
        code.refNull(EQ_HEAP);
        code.refFunc(this.stream.prefinishShimThunk());
        code.refNull(EQ_HEAP);
        code.i32Const(0); // once
        code.i32Const(0); // prepend
        code.call(this.events.entryAppend());
        if (isInit) {
          this.releaseScratch(this.stream.stateRef(), st);
          this.releaseScratch(recvVal, recv);
          return true; // void
        }
        code.localGet(recv);
        this.releaseScratch(this.stream.stateRef(), st);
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
    emitStreamDuplexCtorCall: (typeof streamDuplexCtorPart)["emitStreamDuplexCtorCall"];
  }
}
