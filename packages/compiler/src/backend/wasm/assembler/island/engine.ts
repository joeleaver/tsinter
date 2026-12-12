/* Assembler part: the engine island. Attaching the engine image and its
 * link, the reactor initializer, and the eval, out and checkpoint
 * helpers.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { FD_STDERR } from "../../abi.js";
import { Code } from "../../code.js";
import { ENGINE_MEMORY } from "../../codeb/state.js";
import { loadEngine } from "../../engine.js";
import { I32 } from "../../module.js";
import { EXC_STR, EXC_OBJ, EQ_HEAP } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const islandEnginePart = {
  attachIslandEngine(): void {
    const img = loadEngine();
    const link = this.mb.attachEngine(img, (imp) => this.islandWasiShim(img, imp));
    this.engineLink = {
      initialize: link.func("_initialize"),
      alloc: link.func("isl_alloc"),
      free: link.func("isl_free"),
      eval16: link.func("isl_eval16"),
      outNum: link.func("isl_out_num"),
      outPtr: link.func("isl_out_ptr"),
      outLen: link.func("isl_out_len"),
      outDone: link.func("isl_out_done"),
      drain: link.func("isl_drain_jobs"),
      rejection: link.func("isl_rejection"),
    };
    this.islInitField = this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41); // i32.const 0
      w.sleb(0);
    });
  },

  /** Runs the engine's reactor initializer once (wasi-libc's constructors);
   * the engine creates its runtime and context lazily on first entry. */
  emitIslandEnsureInit(c: Code): void {
    const e = this.engine();
    c.globalGet(this.islInitField!);
    c.i32Eqz();
    c.ifVoid();
    c.i32Const(1);
    c.globalSet(this.islInitField!);
    c.call(e.initialize);
    c.end();
  },

  /** %isl.out(i) -> string: the engine's answer string `i`, copied out of
   * engine memory code unit by code unit (faithful UTF-16 — lone
   * surrogates survive, as S002 stores them). */
  islandOutHelper(): number {
    if (this.islOutFunc !== null) return this.islOutFunc;
    const e = this.engine();
    const idx = this.mb.declareFunc(this.mb.funcType([I32], [this.strRef]), "%isl.out");
    this.islOutFunc = idx;
    const c = new Code();
    const IX = 0, N = 1, P = 2, J = 3, R = 4;
    c.localGet(IX);
    c.call(e.outLen);
    c.localSet(N);
    c.localGet(IX);
    c.call(e.outPtr);
    c.localSet(P);
    c.localGet(N);
    c.arrayNewDefault(this.strType);
    c.localSet(R);
    c.i32Const(0);
    c.localSet(J);
    c.block();
    c.loop();
    c.localGet(J);
    c.localGet(N);
    c.i32GeU();
    c.brIf(1);
    c.localGet(R);
    c.localGet(J);
    c.localGet(P);
    c.localGet(J);
    c.i32Const(1);
    c.i32Shl();
    c.i32Add();
    c.load16UIn(ENGINE_MEMORY, 0);
    c.arraySet(this.strType);
    c.localGet(J);
    c.i32Const(1);
    c.i32Add();
    c.localSet(J);
    c.br(0);
    c.end();
    c.end();
    c.localGet(R);
    this.mb.setBody(idx, [I32, I32, I32, this.strRef], c.bytes());
    return idx;
  },

  /** %isl.eval(code) -> String(result) — native scr_island_eval. The
   * source is staged into an engine-heap buffer as UTF-16; a number or
   * boolean result is formatted by the tier's OWN formatter (native's
   * scr_f64_to_scrstr arm); an engine exception becomes the pending
   * exception: an engine Error crosses as a builtin error picked by NAME
   * (TypeError / RangeError / SyntaxError, any other name riding an
   * Error-rooted instance — scr_throw_error_named), anything else as
   * String(v), a string payload. On an exception the answer is a dummy
   * empty string the caller's pending check never lets anyone read. */
  islandEvalHelper(): number {
    if (this.islEvalFunc !== null) return this.islEvalFunc;
    const e = this.engine();
    const idx = this.mb.declareFunc(this.mb.funcType([this.strRef], [this.strRef]), "%isl.eval");
    this.islEvalFunc = idx;
    const out = this.islandOutHelper();
    const exc = this.exc();
    const c = new Code();
    const S = 0, N = 1, P = 2, I = 3, K = 4, A = 5, B = 6, CODE = 7;
    this.emitIslandEnsureInit(c);
    c.localGet(S);
    c.arrayLen();
    c.localSet(N);
    c.localGet(N);
    c.i32Const(1);
    c.i32Shl();
    c.call(e.alloc);
    c.localSet(P);
    c.i32Const(0);
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(N);
    c.i32GeU();
    c.brIf(1);
    c.localGet(P);
    c.localGet(I);
    c.i32Const(1);
    c.i32Shl();
    c.i32Add();
    c.localGet(S);
    c.localGet(I);
    c.arrayGetU(this.strType);
    c.store16In(ENGINE_MEMORY, 0);
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    c.localGet(P);
    c.localGet(N);
    c.call(e.eval16);
    c.localSet(K);
    c.localGet(P);
    c.call(e.free);
    // ISL_K_STR
    c.localGet(K);
    c.i32Eqz();
    c.ifVoid();
    c.i32Const(0);
    c.call(out);
    c.call(e.outDone);
    c.return_();
    c.end();
    // ISL_K_NUM
    c.localGet(K);
    c.i32Const(1);
    c.i32Eq();
    c.ifVoid();
    c.call(e.outNum);
    c.call(this.f64ToStrHelper());
    c.return_();
    c.end();
    // ISL_K_BOOL
    c.localGet(K);
    c.i32Const(2);
    c.i32Eq();
    c.ifVoid();
    c.call(e.outNum);
    c.f64Const(0);
    c.f64Ne();
    c.ifResult(this.strRef);
    this.pushStrLitInto(c, "true");
    c.else_();
    this.pushStrLitInto(c, "false");
    c.end();
    c.return_();
    c.end();
    // A thrown value: answer string 0 is the name or String(v).
    c.i32Const(0);
    c.call(out);
    c.localSet(A);
    c.localGet(K);
    c.i32Const(3);
    c.i32Eq();
    c.ifVoid();
    // ISL_K_THROW_ERROR: name in A, message in B.
    c.i32Const(1);
    c.call(out);
    c.localSet(B);
    // An Error's string `code` (slot 2; -1 = none) rides the error's own
    // code field.
    c.i32Const(2);
    c.call(e.outLen);
    c.i32Const(0);
    c.i32GeS();
    c.ifVoid();
    c.i32Const(2);
    c.call(out);
    c.localSet(CODE);
    c.end();
    c.call(e.outDone);
    const named = (cls: string): void => {
      // GH #141: a plain Error rebuilt from the engine's name: tagged by it.
      if (cls === "%Error") this.emitPlainErrVtByName(c, A, "foreign");
      else c.globalGet(this.classes.vtGlobal(cls));
      c.localGet(A);
      c.localGet(B);
      c.localGet(CODE);
      c.refNull(EQ_HEAP); // ERR_BOX (GH #146)
      c.structNew(exc.errT);
      c.globalSet(exc.refG);
      const meta = this.classes.meta(cls);
      if (meta === undefined) throw new Error(`wasm emitter bug: island error of unknown class ${cls}`);
      c.i32Const(meta.pre);
      c.globalSet(exc.preG);
    };
    const builtin = ["TypeError", "RangeError", "SyntaxError"];
    for (const name of builtin) {
      c.localGet(A);
      this.pushStrLitInto(c, name);
      c.call(this.strEqHelper());
      c.ifVoid();
      named(`%${name}`);
      c.else_();
    }
    named("%Error");
    for (let i = 0; i < builtin.length; i++) c.end();
    c.i32Const(EXC_OBJ);
    c.globalSet(exc.kindG);
    c.else_();
    // ISL_K_THROW_VALUE: String(v), a string payload.
    c.call(e.outDone);
    c.localGet(A);
    c.globalSet(exc.refG);
    c.i32Const(EXC_STR);
    c.globalSet(exc.kindG);
    c.end();
    c.i32Const(0);
    c.arrayNewDefault(this.strType);
    this.mb.setBody(idx, [I32, I32, I32, I32, this.strRef, this.strRef, this.strRef], c.bytes());
    return idx;
  },

  /** After every static checkpoint in an engine-carrying module: run the
   * engine's pending jobs (promise reactions inside the island), then
   * answer for an engine rejection nobody handled — native's report hook
   * (drain first, so a same-checkpoint handler rescinds), its exact line,
   * and the tier's exit-1 trap (S010). A module whose program never
   * entered the engine skips both. */
  emitIslandCheckpoint(c: Code): void {
    if (!this.engineLive) return;
    c.call(this.islandCheckpointHelper());
  },

  islandCheckpointHelper(): number {
    if (this.islCheckpointFunc !== null) return this.islCheckpointFunc;
    const e = this.engine();
    const idx = this.mb.declareFunc(this.mb.funcType([], []), "%isl.checkpoint");
    this.islCheckpointFunc = idx;
    const out = this.ensureHelpers();
    const exc = this.exc();
    const c = new Code();
    c.globalGet(this.islInitField!);
    c.i32Eqz();
    c.ifVoid();
    c.return_();
    c.end();
    c.call(e.drain);
    c.i32Const(0);
    c.i32LtS();
    c.ifVoid();
    // A job the engine itself could not complete: native prints
    // "Uncaught <String(exc)>" and exits 1 — the uncaught reporter, over
    // a string payload.
    c.i32Const(0);
    c.call(this.islandOutHelper());
    c.globalSet(exc.refG);
    c.call(e.outDone);
    c.i32Const(EXC_STR);
    c.globalSet(exc.kindG);
    c.call(this.reportUncaughtHelper());
    c.end();
    c.call(e.rejection);
    c.ifVoid();
    if (this.needsUnhandledRejectionDispatch) {
      // Node hands the rejection to the program's 'unhandledRejection'
      // listener; the engine's ledger does not reach the tier's dispatch
      // yet — a named error instead of a silently different stop.
      c.call(e.outDone);
      this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, "an island promise rejection with an 'unhandledRejection' listener registered is not supported yet (SEMANTICS.md S103)"), null);
      c.call(this.reportUncaughtHelper());
    }
    // The static report's own order (promises.ts emitReport): 'exit'
    // listeners with code 1 first, then the line, then the trap.
    if (this.needsExitDrain) {
      c.i32Const(1);
      c.call(this.proc.exitDrainHelper());
    }
    this.pushStrLitInto(c, "Unhandled promise rejection: ");
    c.call(out.stage);
    c.i32Const(0);
    c.call(this.islandOutHelper());
    c.call(out.stage);
    c.call(e.outDone);
    c.i32Const(0x0a);
    c.call(out.putc);
    c.i32Const(FD_STDERR);
    c.call(out.flush);
    c.unreachable();
    c.end();
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    attachIslandEngine: (typeof islandEnginePart)["attachIslandEngine"];
    emitIslandEnsureInit: (typeof islandEnginePart)["emitIslandEnsureInit"];
    islandOutHelper: (typeof islandEnginePart)["islandOutHelper"];
    islandEvalHelper: (typeof islandEnginePart)["islandEvalHelper"];
    emitIslandCheckpoint: (typeof islandEnginePart)["emitIslandCheckpoint"];
    islandCheckpointHelper: (typeof islandEnginePart)["islandCheckpointHelper"];
  }
}
