/* Assembler part: the uncaught exception's report (S010's pattern):
 * the report helper and the rendering of an uncaught payload.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { FD_STDERR } from "../../abi.js";
import { DK, DYN_KIND, DYN_NUM, DYN_REF } from "../../dynb/layout.js";
import { emitFlatCast } from "../../stringsb/flat.js";
import { Code } from "../../code.js";
import { I32 } from "../../module.js";
import { EXC_F64, EXC_BOOL, EXC_STR, EXC_REF, EXC_OBJ, ERR_NAME, ERR_MESSAGE, ANY_REF } from "../consts/layout.js";
import { LIB_CODE_UNCAUGHT } from "../consts/library.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const errorsUncaughtPart = {
  /** %w.err.reportUncaught() — the wasm tier's missing half of S010's
   * pattern: an unhandled promise rejection already prints "Unhandled
   * promise rejection: <reason>" to fd 2 before its trap (promises.ts's
   * emitReport); an uncaught THROW (S007) only ever traps, bare, no
   * report at all — the native tier's own uncaught printer ("name:
   * message") has no wasm-side counterpart. GATE FIX C5 (BLOCKING):
   * confirmed general, not stream-specific — a bare unrelated fence
   * (`debugger;` in a JS source) swallows identically, so this is the
   * shared uncaught-report site, not a per-construct patch. Renders the
   * pending exception cell exactly like emitReport renders a rejection
   * reason — same tag encoding (EXC_F64/EXC_BOOL/EXC_STR/EXC_OBJ IS
   * PROM_KIND's f64/bool/str/obj, wired from the same constants), same
   * fallback spellings ("[object Object]" / "[object]") — labeled
   * "Uncaught " instead of "Unhandled promise rejection: ". Both
   * `_start`'s post-entry check (run(), below) and `_tick`'s per-callback
   * death check (timers.ts's emitDeathCheck, via `deps.reportUncaught`)
   * call this instead of a bare `unreachable` — a fence's pre-rendered,
   * SC-coded message (e.g. "union types must match exactly: ... [SC2003
   * at ...]") is exactly as worth printing as an unhandled rejection's
   * reason already is, and a genuine user throw gets the same courtesy
   * the native tier already extends it. Never returns. */
  reportUncaughtHelper(): number {
    if (this.reportUncaughtFunc !== null) return this.reportUncaughtFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([], []), "%w.err.reportUncaught");
    this.reportUncaughtFunc = idx;
    const c = new Code();
    // INC-26 P1 drain site 5/6 (design §4.4): INSIDE the reporter, at the
    // top, before anything renders — covers every one of this helper's
    // nine direct-emission call sites plus its four DI hand-offs BY
    // CONSTRUCTION, not by enumerating them. Gated on `needsExitDrain`, a
    // STATIC prescan fact (NOT the mutable `procField`/
    // `hasExitListenerSurface()` state) — this helper is memoized and
    // built on its FIRST reference from anywhere in the walk, which can
    // be before a LATER process.onExit call is ever reached; a
    // runtime-state gate checked at that moment would wrongly and
    // permanently skip the drain. Fatal path: code is always 1 — a
    // pending exception (this is what got us here) is already sitting in
    // the cell, so exitDrainHelper's P1-R2 branch restores it unchanged
    // over any throwing listener's own error rather than leaving that
    // behind (see process.ts's exitDrainHelper doc comment: WAS_FATAL).
    // A module that writes process.exitCode: Node's fatal-exception
    // handler sets exitCode = 1 unless the process is already exiting (an
    // error thrown by an 'exit' listener keeps the held code), the
    // listeners run, and the exit status is the code they leave -- a trap
    // can only say 1, so such a module exits through the exit import.
    const viaExit = this.usesExitCode && this.lib === null;
    if (viaExit) {
      const g = this.exitCodeGlobals();
      c.globalGet(this.proc.exitingFlagGlobal());
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(1);
      c.globalSet(g.val);
      c.i32Const(1);
      c.globalSet(g.set);
      c.end();
    }
    if (this.needsExitDrain) {
      c.i32Const(1);
      c.call(this.proc.exitDrainHelper());
    }
    if (this.lib !== null) this.libFailureBegins(c, LIB_CODE_UNCAUGHT);
    c.call(this.renderUncaughtHelper());
    if (viaExit) {
      const g = this.exitCodeGlobals();
      c.globalGet(g.set);
      c.ifResult(I32);
      c.globalGet(g.val);
      c.else_();
      c.i32Const(1);
      c.end();
      c.call(this.exitFuncOrThrow());
    }
    c.unreachable();
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** `%w.err.renderUncaughtRef(anyref)` — GH #155: stages the text of an
   * uncaught EXC_REF payload. A dynamic primitive renders as its String()
   * (undefined, null, a boolean, a number, a string raw — the scalar arms'
   * own spellings); anything else stays S007's "[object]". Its body is
   * built LATE (after every function is walked): only then is it known
   * whether the module boxes dynamic values at all, and a module that
   * never does cannot hold one in the cell. */
  renderUncaughtRefHelper(): number {
    if (this.renderUncaughtRefFunc !== null) return this.renderUncaughtRefFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([ANY_REF], []), "%w.err.renderUncaughtRef");
    this.renderUncaughtRefFunc = idx;
    const build = (): void => {
      const out = this.ensureHelpers();
      const c = new Code();
      const lit = (s: string): void => {
        this.pushStrLitInto(c, s);
        c.call(out.stage);
      };
      if (this.dynField === null) {
        lit("[object]");
        this.mb.setBody(idx, [], c.bytes());
        return;
      }
      const dyn = this.dynField;
      const dynT = dyn.dynT();
      const D = 1;
      const K = 2;
      c.localGet(0);
      c.refTest(dynT);
      c.ifVoid();
      c.localGet(0);
      c.refCast(dynT);
      c.localSet(D);
      c.localGet(D);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      const arm = (k: number, body: () => void): void => {
        c.localGet(K);
        c.i32Const(k);
        c.i32Eq();
        c.ifVoid();
        body();
        c.return_();
        c.end();
      };
      arm(DK.UNDEF, () => lit("undefined"));
      arm(DK.NULL, () => lit("null"));
      arm(DK.BOOL, () => {
        c.localGet(D);
        c.structGet(dynT, DYN_NUM);
        c.f64Const(0);
        c.f64Ne();
        c.ifVoid();
        lit("true");
        c.else_();
        lit("false");
        c.end();
      });
      arm(DK.NUM, () => {
        c.localGet(D);
        c.structGet(dynT, DYN_NUM);
        c.call(this.f64ToStrHelper());
        c.call(out.stage);
      });
      arm(DK.STR, () => {
        c.localGet(D);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.strType);
        c.call(out.stage);
      });
      c.end();
      lit("[object]");
      this.mb.setBody(idx, [dyn.dynRef(), I32], c.bytes());
    };
    if (this.lateBuildsDone) build();
    else this.lateBuilds.push(build);
    return idx;
  },

  renderUncaughtHelper(): number {
    if (this.renderUncaughtFunc !== null) return this.renderUncaughtFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([], []), "%w.err.renderUncaught");
    this.renderUncaughtFunc = idx;
    const exc = this.exc();
    const out = this.ensureHelpers();
    const c = new Code();
    const K = 0;
    const E = 1;
    this.pushStrLitInto(c, "Uncaught ");
    c.call(out.stage);
    c.globalGet(exc.kindG);
    c.localSet(K);
    c.localGet(K);
    c.i32Const(EXC_F64);
    c.i32Eq();
    c.ifVoid();
    c.globalGet(exc.f64G);
    c.call(this.f64ToStrHelper());
    c.call(out.stage);
    c.else_();
    c.localGet(K);
    c.i32Const(EXC_BOOL);
    c.i32Eq();
    c.ifVoid();
    c.globalGet(exc.f64G);
    c.f64Const(0);
    c.f64Ne();
    c.ifVoid();
    this.pushStrLitInto(c, "true");
    c.call(out.stage);
    c.else_();
    this.pushStrLitInto(c, "false");
    c.call(out.stage);
    c.end();
    c.else_();
    c.localGet(K);
    c.i32Const(EXC_STR);
    c.i32Eq();
    c.ifVoid();
    c.globalGet(exc.refG);
    emitFlatCast(c, this.strType);
    c.call(out.stage);
    c.else_();
    c.localGet(K);
    c.i32Const(EXC_OBJ);
    c.i32Eq();
    c.ifVoid();
    // %Error may be absent from the class graph entirely (a low-level
    // unit test's hand-built IR with no error hierarchy at all — real
    // frontend-emitted programs always have it, %Error is a builtin);
    // emitErrIntervalTest would throw an emitter-bug Error asking for a
    // class that was never planned, so skip straight to the same
    // fallback an unrelated OBJ payload gets when the interval test
    // itself answers false.
    if (this.classes.meta("%Error") !== undefined) {
      c.globalGet(exc.preG);
      this.emitErrIntervalTest(c);
    } else {
      c.i32Const(0);
    }
    c.ifVoid();
    if (this.domexLive) {
      // GH #86 review: Node prints `DOMException [<name>]: <message>`
      c.globalGet(exc.refG);
      c.refCast(exc.errT);
      c.localSet(E);
      this.emitIsDomexInto(c, E);
      c.ifVoid();
      this.pushStrLitInto(c, "DOMException [");
      c.call(out.stage);
      c.localGet(E);
      c.structGet(exc.errT, ERR_NAME);
      emitFlatCast(c, this.strType);
      c.call(out.stage);
      this.pushStrLitInto(c, "]: ");
      c.call(out.stage);
      c.localGet(E);
      c.structGet(exc.errT, ERR_MESSAGE);
      emitFlatCast(c, this.strType);
      c.call(out.stage);
      c.else_();
      c.localGet(E);
      c.call(this.errToStrHelper());
      c.call(out.stage);
      c.end();
    } else {
      c.globalGet(exc.refG);
      c.refCast(exc.errT);
      c.call(this.errToStrHelper());
      c.call(out.stage);
    }
    c.else_();
    this.pushStrLitInto(c, "[object Object]");
    c.call(out.stage);
    c.end();
    c.else_();
    c.localGet(K);
    c.i32Const(EXC_REF);
    c.i32Eq();
    c.ifVoid();
    // GH #155: a dynamic value rides the ref arm (`throw undefined`,
    // `throw null`, a thrown JSON.parse result): its primitives render as
    // the other arms render theirs.
    c.globalGet(exc.refG);
    c.call(this.renderUncaughtRefHelper());
    c.else_();
    this.pushStrLitInto(c, "[object]");
    c.call(out.stage);
    c.end();
    c.end(); // closes EXC_OBJ's ifVoid [E]
    c.end(); // closes EXC_STR's ifVoid [D]
    c.end(); // closes EXC_BOOL's ifVoid [B]
    c.end(); // closes EXC_F64's ifVoid [A]
    c.i32Const(0x0a);
    c.call(out.putc);
    c.i32Const(FD_STDERR);
    c.call(out.flush);
    this.mb.setBody(idx, [I32, { kind: "ref", nullable: true, typeIndex: exc.errT }], c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    reportUncaughtHelper: (typeof errorsUncaughtPart)["reportUncaughtHelper"];
    renderUncaughtRefHelper: (typeof errorsUncaughtPart)["renderUncaughtRefHelper"];
    renderUncaughtHelper: (typeof errorsUncaughtPart)["renderUncaughtHelper"];
  }
}
