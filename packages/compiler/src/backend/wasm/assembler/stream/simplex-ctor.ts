/* Assembler part: node:stream's Readable and Writable construction, with
 * static and dyn options, a segment of emitStreamLibCall.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrExpr, type IrType, DYN, VOID } from "../../../../ir/nodes.js";
import { DK, DYN_KIND } from "../../dynb/layout.js";
import { RS_HWM, RS_AUTO_DESTROY, RS_EMIT_CLOSE, RS_READ_CLOS, RS_READ_THUNK, WS_HWM, WS_WRITE_CLOS, WS_WRITE_THUNK, WS_FINAL_CLOS, WS_FINAL_THUNK, RS_DESTROY_CLOS, RS_DESTROY_THUNK, RS_SIDES } from "../../streamb/state.js";
import { FIN_SIDE_R, FIN_SIDE_W } from "../../streamb/layout.js";
import { F64, I32, type ValType } from "../../module.js";
import { READABLE_RESERVED, WRITABLE_RESERVED } from "../consts/stream-reserved.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const streamSimplexCtorPart = {
  /** node:stream's Readable and Writable construction, static and dyn
   * options, a segment of emitStreamLibCall. Returns false, emitting
   * nothing, for any other libCall. */
  emitStreamSimplexCtorCall(e: Extract<IrExpr, { kind: "libCall" }>): boolean {
    const code = this.fn.code;
    switch (e.fn) {
      case "readable.new":
      case "readable.init": {
        const isInit = e.fn === "readable.init";
        const base = isInit ? 1 : 0;
        const flagsArg = e.args[base + 3]!;
        if (flagsArg.kind !== "numLit") {
          this.refuse(`libCall:${e.fn}:dynamic-flags`, e.loc);
          code.unreachable();
          return true;
        }
        const flags = flagsArg.value;
        const hasRead = (flags & 1) !== 0;
        const hasDestroy = (flags & 2) !== 0;
        // Construct-WITHOUT-read (2312/2313's underscore-assign shape,
        // 1810's bare `new Readable(undefined)`): `_read`/`stream.
        // setRead` binds it later, or it's never bound at all — Node's
        // OWN default `_read` throws ERR_METHOD_NOT_IMPLEMENTED, but
        // `callRead`'s existing null-RS_READ_CLOS guard is a silent
        // no-op instead (a NAMED divergence, unexercised by any claim:
        // every claim this stage either binds `_read` before the stream
        // could ever need one, or never triggers a real read cycle at
        // all — `push(null)` before any `.read()`/'data' consumption).
        let readCbExpr: Extract<IrExpr, { kind: "libCall" }>["args"][number] | null = null;
        let readThunkIdx: number | null = null;
        if (hasRead) {
          readCbExpr = e.args[base + 4]!;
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
        // streamCtorShape("%Readable").accepted = ["read", "destroy"] —
        // destroy trails read in the cbs tail when both are present; its
        // index shifts left by one when `read` itself is absent.
        let destroyCbExpr: Extract<IrExpr, { kind: "libCall" }>["args"][number] | null = null;
        let destroyThunkIdx: number | null = null;
        if (hasDestroy) {
          destroyCbExpr = e.args[base + 4 + (hasRead ? 1 : 0)]!;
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
          const info = this.classInfo("%Readable", e.loc);
          if (info === null) {
            code.unreachable();
            return true;
          }
          recvVal = this.classes.ref(info);
          this.emitAlloc(code, "%Readable", info);
        }
        const recv = this.acquireScratch(recvVal);
        code.localSet(recv);
        code.localGet(recv);
        code.call(this.stream.stateEnsure());
        const st = this.acquireScratch(this.stream.stateRef());
        code.localSet(st);
        code.localGet(st);
        // hwm: lowering/stream/construct.ts's OWN "no explicit highWaterMark" sentinel
        // is -1 (measured: the head's hwm slot carries -1 when the
        // options record omits the field) — this file resolves it to
        // Node's real default (65536 on non-Windows since node#52037,
        // v24's own runtime default — measured directly:
        // `new Readable({read(){}}).readableHighWaterMark === 65536`;
        // objectMode is always-false per the frontend's own fence, so the
        // object-mode default of 16 never applies) rather than storing
        // the sentinel verbatim, which would otherwise poison every
        // `length < hwm` comparison downstream. Windows' 16384 is a
        // platform split this tier does not model (no win32 target).
        const hwmLocal = this.acquireScratch(F64);
        this.walkExpr(e.args[base + 0]!);
        code.localSet(hwmLocal);
        code.localGet(hwmLocal);
        code.f64Const(0);
        code.f64Lt();
        this.openIfResult(F64);
        this.os.emitDefaultHwmF64(code);
        code.else_();
        code.localGet(hwmLocal);
        this.close();
        this.releaseScratch(F64, hwmLocal);
        code.structSet(this.stream.stateT(), RS_HWM);
        code.localGet(st);
        this.walkExpr(e.args[base + 1]!); // autoDestroy
        code.structSet(this.stream.stateT(), RS_AUTO_DESTROY);
        code.localGet(st);
        this.walkExpr(e.args[base + 2]!); // emitClose
        code.structSet(this.stream.stateT(), RS_EMIT_CLOSE);
        // STAGE D: RS_SIDES — a %Readable-rooted construction (new OR a
        // subclass's init) is readable-only, unconditionally (RS_SIDES's
        // own header: construction-time stamp, tracks the RUNTIME
        // object like Node's isReadableNodeStream/isWritableNodeStream
        // do, not any call-site's declared type).
        code.localGet(st);
        code.i32Const(FIN_SIDE_R);
        code.structSet(this.stream.stateT(), RS_SIDES);
        if (readCbExpr !== null && readThunkIdx !== null) {
          code.localGet(st);
          this.walkExpr(readCbExpr);
          code.structSet(this.stream.stateT(), RS_READ_CLOS);
          code.localGet(st);
          code.refFunc(readThunkIdx);
          code.structSet(this.stream.stateT(), RS_READ_THUNK);
        }
        if (destroyCbExpr !== null && destroyThunkIdx !== null) {
          code.localGet(st);
          this.walkExpr(destroyCbExpr);
          code.structSet(this.stream.stateT(), RS_DESTROY_CLOS);
          code.localGet(st);
          code.refFunc(destroyThunkIdx);
          code.structSet(this.stream.stateT(), RS_DESTROY_THUNK);
        }
        // STAGE C PASS 2, shape-mode: pre-create Readable's own reserved
        // eventNames() keys, canonical order (Assembler.READABLE_RESERVED's
        // own header).
        this.emitReservedShapeCreate(code, recv, READABLE_RESERVED);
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
      /* ── DYN-ADAPTER PHASE (1812) ─────────────────────────────────────
       * `super(options)` where `options` is checked-dynamic (a subclass
       * constructor parameter forwarded, not an inline literal) —
       * lowerStreamSuperCall's `.initDyn` twin. Args: [thisRef, dynOpts,
       * flagsLit, ...fallbackCbs] — `flags`/the cbs tail carry ONLY the
       * class's OWN declared fallback overrides (streamCtorShape's
       * `accepted` order), never the options record's own values, which
       * are runtime data read via `dyn.objGet` below. emitInitDynSlot's
       * own header has the full per-slot dispatch story. Scalars (hwm/
       * encoding/autoDestroy) measured directly against Node
       * (m-initdyn-scalars.cjs): hwm undefined/null defaults to 65536
       * (matching readable.new's own resolved sentinel), a valid
       * non-negative integer is used as-is, anything else (string/bool/
       * negative/non-integer/object) THROWS in real Node — scoped OUT
       * here (1812's own three constructions never pass an invalid
       * value) to a named runtime trap, not Node's own catchable
       * TypeError+util.inspect-rendered message, which has zero corpus
       * payoff to replicate exactly right now. encoding: undefined
       * skips; an unrecognized name ALSO throws in real Node — same
       * scope cut, same reasoning (1812 only ever passes 'utf8').
       * autoDestroy: built to the FULL measured rule despite zero
       * exercise (`!== false`, not truthiness — a literal `false` is
       * the only value that flips it) since it is cheap, reusing the
       * exact DK-check shape the err-truthiness work already needed.
       * emitClose is never read from the record at all — no claim
       * touches it, defaulted true unconditionally, matching
       * parseStreamOptions' own STATIC default. */
      case "readable.initDyn": {
        const flagsArg = e.args[2]!;
        if (flagsArg.kind !== "numLit") {
          this.refuse("libCall:readable.initDyn:dynamic-flags", e.loc);
          code.unreachable();
          return true;
        }
        const flags = flagsArg.value;
        // streamCtorShape("%Readable").accepted = ["read", "destroy"].
        const hasReadFallback = (flags & 1) !== 0;
        const hasDestroyFallback = (flags & 2) !== 0;
        let cbIdx = 3;
        let readFallbackExpr: Extract<IrExpr, { kind: "libCall" }>["args"][number] | null = null;
        if (hasReadFallback) {
          readFallbackExpr = e.args[cbIdx]!;
          cbIdx++;
        }
        let destroyFallbackExpr: Extract<IrExpr, { kind: "libCall" }>["args"][number] | null = null;
        if (hasDestroyFallback) {
          destroyFallbackExpr = e.args[cbIdx]!;
          cbIdx++;
        }
        let readFallbackThunkIdx: number | null = null;
        if (readFallbackExpr !== null) {
          if (readFallbackExpr.type.kind !== "func") {
            this.refuse("libCall:readable.initDyn:non-func-read", e.loc);
            code.unreachable();
            return true;
          }
          readFallbackThunkIdx = this.readThunkFor(readFallbackExpr.type, e.loc);
          if (readFallbackThunkIdx === null) {
            code.unreachable();
            return true;
          }
          this.mb.declareFuncRef(readFallbackThunkIdx);
        }
        let destroyFallbackThunkIdx: number | null = null;
        if (destroyFallbackExpr !== null) {
          if (destroyFallbackExpr.type.kind !== "func") {
            this.refuse("libCall:readable.initDyn:non-func-destroy", e.loc);
            code.unreachable();
            return true;
          }
          destroyFallbackThunkIdx = this.destroyThunkFor(destroyFallbackExpr.type, e.loc);
          if (destroyFallbackThunkIdx === null) {
            code.unreachable();
            return true;
          }
          this.mb.declareFuncRef(destroyFallbackThunkIdx);
        }
        const readAdapterT: IrType & { kind: "func" } = { kind: "func", params: [DYN], ret: VOID };
        const readAdapterThunkIdx = this.readThunkFor(readAdapterT, e.loc);
        if (readAdapterThunkIdx === null) {
          code.unreachable();
          return true;
        }
        this.mb.declareFuncRef(readAdapterThunkIdx);
        const readAdapter = this.dynFnAdapter(readAdapterT, e.loc);
        if (readAdapter === null) {
          code.unreachable();
          return true;
        }
        const destroyAdapterT: IrType & { kind: "func" } = { kind: "func", params: [DYN, DYN], ret: VOID };
        const destroyAdapterThunkIdx = this.destroyThunkFor(destroyAdapterT, e.loc);
        if (destroyAdapterThunkIdx === null) {
          code.unreachable();
          return true;
        }
        this.mb.declareFuncRef(destroyAdapterThunkIdx);
        const destroyAdapter = this.dynFnAdapter(destroyAdapterT, e.loc);
        if (destroyAdapter === null) {
          code.unreachable();
          return true;
        }
        const recvVal = this.mapType(e.args[0]!.type, e.loc);
        if (recvVal === null) {
          code.unreachable();
          return true;
        }
        this.walkExpr(e.args[0]!);
        const recv = this.acquireScratch(recvVal);
        code.localSet(recv);
        code.localGet(recv);
        code.call(this.stream.stateEnsure());
        const st = this.acquireScratch(this.stream.stateRef());
        code.localSet(st);
        const dynRefT = this.dyn.dynRef();
        const dynOpts = this.acquireScratch(dynRefT);
        this.walkExpr(e.args[1]!);
        code.localSet(dynOpts);
        const hasOpts = this.acquireScratch(I32);
        code.localGet(dynOpts);
        code.structGet(this.dyn.dynT(), DYN_KIND);
        code.i32Const(DK.OBJ);
        code.i32Eq();
        code.localSet(hasOpts);
        this.emitInitDynScalars(code, recv, st, hasOpts, dynOpts, RS_HWM, FIN_SIDE_R);
        this.emitInitDynSlot(code, st, hasOpts, dynOpts, "read", readFallbackExpr, RS_READ_CLOS, RS_READ_THUNK, readAdapterThunkIdx, readAdapter.fn, readAdapter.env, readFallbackThunkIdx);
        this.emitInitDynSlot(code, st, hasOpts, dynOpts, "destroy", destroyFallbackExpr, RS_DESTROY_CLOS, RS_DESTROY_THUNK, destroyAdapterThunkIdx, destroyAdapter.fn, destroyAdapter.env, destroyFallbackThunkIdx);
        this.releaseScratch(I32, hasOpts);
        this.releaseScratch(dynRefT, dynOpts);
        this.emitReservedShapeCreate(code, recv, READABLE_RESERVED);
        this.releaseScratch(this.stream.stateRef(), st);
        this.releaseScratch(recvVal, recv);
        return true; // void
      }
      /* ── STAGE C ────────────────────────────────────────────────────── */
      case "writable.new":
      case "writable.init": {
        const isInit = e.fn === "writable.init";
        const base = isInit ? 1 : 0;
        const flagsArg = e.args[base + 3]!;
        if (flagsArg.kind !== "numLit") {
          this.refuse(`libCall:${e.fn}:dynamic-flags`, e.loc);
          code.unreachable();
          return true;
        }
        const flags = flagsArg.value;
        // streamCtorShape("%Writable").accepted = ["write", "final", "destroy"].
        const hasWrite = (flags & 1) !== 0;
        const hasFinal = (flags & 2) !== 0;
        const hasDestroy = (flags & 4) !== 0;
        // Construct-WITHOUT-write (2313's underscore-assign shape,
        // readable.new's `no-read` precedent exactly): `stream.setWrite`
        // binds it later, always BEFORE any claimed program's first real
        // `write()` call — `doWriteCore`'s `callRef` against a still-null
        // WS_WRITE_THUNK would trap otherwise, unexercised by any claim.
        let cbIdx = base + 4;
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
          const info = this.classInfo("%Writable", e.loc);
          if (info === null) {
            code.unreachable();
            return true;
          }
          recvVal = this.classes.ref(info);
          this.emitAlloc(code, "%Writable", info);
        }
        const recv = this.acquireScratch(recvVal);
        code.localSet(recv);
        code.localGet(recv);
        code.call(this.stream.stateEnsure());
        const st = this.acquireScratch(this.stream.stateRef());
        code.localSet(st);
        code.localGet(st);
        // hwm: the readable.new/init precedent exactly, WS_HWM's own slot.
        const hwmLocal = this.acquireScratch(F64);
        this.walkExpr(e.args[base + 0]!);
        code.localSet(hwmLocal);
        code.localGet(hwmLocal);
        code.f64Const(0);
        code.f64Lt();
        this.openIfResult(F64);
        this.os.emitDefaultHwmF64(code);
        code.else_();
        code.localGet(hwmLocal);
        this.close();
        this.releaseScratch(F64, hwmLocal);
        code.structSet(this.stream.stateT(), WS_HWM);
        code.localGet(st);
        this.walkExpr(e.args[base + 1]!); // autoDestroy
        code.structSet(this.stream.stateT(), RS_AUTO_DESTROY);
        code.localGet(st);
        this.walkExpr(e.args[base + 2]!); // emitClose
        code.structSet(this.stream.stateT(), RS_EMIT_CLOSE);
        // STAGE D: RS_SIDES — a %Writable-rooted construction (new OR a
        // subclass's init) is writable-only, unconditionally (readable.
        // new/init's own RS_SIDES stamp, mirror-imaged).
        code.localGet(st);
        code.i32Const(FIN_SIDE_W);
        code.structSet(this.stream.stateT(), RS_SIDES);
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
        // STAGE C PASS 2, shape-mode: pre-create Writable's own reserved
        // eventNames() keys, canonical order (Assembler.WRITABLE_RESERVED's
        // own header).
        this.emitReservedShapeCreate(code, recv, WRITABLE_RESERVED);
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
      /* ── DYN-ADAPTER PHASE (1812) ─────────────────────────────────────
       * `writable.initDyn` — readable.initDyn's own header has the full
       * mechanism story (emitInitDynSlot's per-slot dispatch,
       * emitInitDynScalars' measured scalar rules). Three slots this
       * time (streamCtorShape("%Writable").accepted = ["write", "final",
       * "destroy"]) instead of two; `destroyAdapterT` is the SAME
       * `funcOf([DYN, DYN], VOID)` shape readable.initDyn already
       * builds — destroy's own tuple arity does not vary by class, so
       * this is a guaranteed cache hit against that SAME thunk, not a
       * second build. */
      case "writable.initDyn": {
        const flagsArg = e.args[2]!;
        if (flagsArg.kind !== "numLit") {
          this.refuse("libCall:writable.initDyn:dynamic-flags", e.loc);
          code.unreachable();
          return true;
        }
        const flags = flagsArg.value;
        const hasWriteFallback = (flags & 1) !== 0;
        const hasFinalFallback = (flags & 2) !== 0;
        const hasDestroyFallback = (flags & 4) !== 0;
        let cbIdx = 3;
        let writeFallbackExpr: Extract<IrExpr, { kind: "libCall" }>["args"][number] | null = null;
        if (hasWriteFallback) {
          writeFallbackExpr = e.args[cbIdx]!;
          cbIdx++;
        }
        let finalFallbackExpr: Extract<IrExpr, { kind: "libCall" }>["args"][number] | null = null;
        if (hasFinalFallback) {
          finalFallbackExpr = e.args[cbIdx]!;
          cbIdx++;
        }
        let destroyFallbackExpr: Extract<IrExpr, { kind: "libCall" }>["args"][number] | null = null;
        if (hasDestroyFallback) {
          destroyFallbackExpr = e.args[cbIdx]!;
          cbIdx++;
        }
        let writeFallbackThunkIdx: number | null = null;
        if (writeFallbackExpr !== null) {
          if (writeFallbackExpr.type.kind !== "func") {
            this.refuse("libCall:writable.initDyn:non-func-write", e.loc);
            code.unreachable();
            return true;
          }
          writeFallbackThunkIdx = this.writeThunkFor(writeFallbackExpr.type, e.loc);
          if (writeFallbackThunkIdx === null) {
            code.unreachable();
            return true;
          }
          this.mb.declareFuncRef(writeFallbackThunkIdx);
        }
        let finalFallbackThunkIdx: number | null = null;
        if (finalFallbackExpr !== null) {
          if (finalFallbackExpr.type.kind !== "func") {
            this.refuse("libCall:writable.initDyn:non-func-final", e.loc);
            code.unreachable();
            return true;
          }
          finalFallbackThunkIdx = this.finalThunkFor(finalFallbackExpr.type, e.loc);
          if (finalFallbackThunkIdx === null) {
            code.unreachable();
            return true;
          }
          this.mb.declareFuncRef(finalFallbackThunkIdx);
        }
        let destroyFallbackThunkIdx: number | null = null;
        if (destroyFallbackExpr !== null) {
          if (destroyFallbackExpr.type.kind !== "func") {
            this.refuse("libCall:writable.initDyn:non-func-destroy", e.loc);
            code.unreachable();
            return true;
          }
          destroyFallbackThunkIdx = this.destroyThunkFor(destroyFallbackExpr.type, e.loc);
          if (destroyFallbackThunkIdx === null) {
            code.unreachable();
            return true;
          }
          this.mb.declareFuncRef(destroyFallbackThunkIdx);
        }
        const writeAdapterT: IrType & { kind: "func" } = { kind: "func", params: [DYN, DYN, DYN], ret: VOID };
        const writeAdapterThunkIdx = this.writeThunkFor(writeAdapterT, e.loc);
        if (writeAdapterThunkIdx === null) {
          code.unreachable();
          return true;
        }
        this.mb.declareFuncRef(writeAdapterThunkIdx);
        const writeAdapter = this.dynFnAdapter(writeAdapterT, e.loc);
        if (writeAdapter === null) {
          code.unreachable();
          return true;
        }
        const finalAdapterT: IrType & { kind: "func" } = { kind: "func", params: [DYN], ret: VOID };
        const finalAdapterThunkIdx = this.finalThunkFor(finalAdapterT, e.loc);
        if (finalAdapterThunkIdx === null) {
          code.unreachable();
          return true;
        }
        this.mb.declareFuncRef(finalAdapterThunkIdx);
        const finalAdapter = this.dynFnAdapter(finalAdapterT, e.loc);
        if (finalAdapter === null) {
          code.unreachable();
          return true;
        }
        const destroyAdapterT: IrType & { kind: "func" } = { kind: "func", params: [DYN, DYN], ret: VOID };
        const destroyAdapterThunkIdx = this.destroyThunkFor(destroyAdapterT, e.loc);
        if (destroyAdapterThunkIdx === null) {
          code.unreachable();
          return true;
        }
        this.mb.declareFuncRef(destroyAdapterThunkIdx);
        const destroyAdapter = this.dynFnAdapter(destroyAdapterT, e.loc);
        if (destroyAdapter === null) {
          code.unreachable();
          return true;
        }
        const recvVal = this.mapType(e.args[0]!.type, e.loc);
        if (recvVal === null) {
          code.unreachable();
          return true;
        }
        this.walkExpr(e.args[0]!);
        const recv = this.acquireScratch(recvVal);
        code.localSet(recv);
        code.localGet(recv);
        code.call(this.stream.stateEnsure());
        const st = this.acquireScratch(this.stream.stateRef());
        code.localSet(st);
        const dynRefT = this.dyn.dynRef();
        const dynOpts = this.acquireScratch(dynRefT);
        this.walkExpr(e.args[1]!);
        code.localSet(dynOpts);
        const hasOpts = this.acquireScratch(I32);
        code.localGet(dynOpts);
        code.structGet(this.dyn.dynT(), DYN_KIND);
        code.i32Const(DK.OBJ);
        code.i32Eq();
        code.localSet(hasOpts);
        this.emitInitDynScalars(code, recv, st, hasOpts, dynOpts, WS_HWM, FIN_SIDE_W);
        this.emitInitDynSlot(code, st, hasOpts, dynOpts, "write", writeFallbackExpr, WS_WRITE_CLOS, WS_WRITE_THUNK, writeAdapterThunkIdx, writeAdapter.fn, writeAdapter.env, writeFallbackThunkIdx);
        this.emitInitDynSlot(code, st, hasOpts, dynOpts, "final", finalFallbackExpr, WS_FINAL_CLOS, WS_FINAL_THUNK, finalAdapterThunkIdx, finalAdapter.fn, finalAdapter.env, finalFallbackThunkIdx);
        this.emitInitDynSlot(code, st, hasOpts, dynOpts, "destroy", destroyFallbackExpr, RS_DESTROY_CLOS, RS_DESTROY_THUNK, destroyAdapterThunkIdx, destroyAdapter.fn, destroyAdapter.env, destroyFallbackThunkIdx);
        this.releaseScratch(I32, hasOpts);
        this.releaseScratch(dynRefT, dynOpts);
        this.emitReservedShapeCreate(code, recv, WRITABLE_RESERVED);
        this.releaseScratch(this.stream.stateRef(), st);
        this.releaseScratch(recvVal, recv);
        return true; // void
      }
      default:
        return false;
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitStreamSimplexCtorCall: (typeof streamSimplexCtorPart)["emitStreamSimplexCtorCall"];
  }
}
