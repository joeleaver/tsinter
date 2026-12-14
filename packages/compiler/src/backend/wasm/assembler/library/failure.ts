/* Assembler part: library mode (docs/design/wasm-library-mode.md), how a
 * failure ends a call. Setup from the constructor, %lib.write and
 * %lib.trap, staging a failure's text and code, the depth limit
 * (S142) and the fence (S143).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrWasmLib } from "../../../../ir/nodes.js";
import { LibBudget } from "../../lib-budget.js";
import { FD_STDERR } from "../../abi.js";
import { Code } from "../../code.js";
import { setCanonNaNFunc, setTrapHook } from "../../codeb/state.js";
import { F64, I32 } from "../../module.js";
import {
  LIB_ERR_BASE,
  LIB_ERR_CAP,
  LIB_STAGE_BASE,
  LIB_CODE_UNCAUGHT,
  LIB_CODE_FENCE,
  LIB_CODE_DEPTH,
  LIB_FRESH,
  LIB_STOPPED,
} from "../consts/library.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const libFailurePart = {
  /** Set up from the constructor (before any Code can trap). */
  libInit(): void {
    const g = (v: number): number => this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(v);
    });
    this.libStateG = g(LIB_FRESH);
    this.libCodeG = g(LIB_CODE_UNCAUGHT);
    this.libErrLenG = g(0);
    this.libDepthG = g(0);
    this.libReportingG = g(0);
    this.libStageBaseG = g(LIB_STAGE_BASE);
    this.libHeapTopG = g(LIB_STAGE_BASE);
    this.libFreeHeadG = g(0);
    this.libTrapFunc = this.mb.declareFunc(this.mb.funcType([], []), "%lib.trap");
    setTrapHook(this.libTrapFunc);
    if (this.lib!.budget) {
      this.libBudget = new LibBudget(this.mb, {
        stageFailure: (c, code, push) => this.libStageFailure(c, code, push, true),
        pushStrLit: (c, s) => this.pushStrLitInto(c, s),
        stateGlobal: this.libStateG,
        stoppedState: LIB_STOPPED,
      });
    }
    // SEMANTICS.md S146: one NaN payload wherever bits are observable.
    const canon = this.mb.declareFunc(this.mb.funcType([F64], [F64]), "%lib.canonNaN");
    const cc = new Code();
    cc.localGet(0);
    cc.f64Const(NaN);
    cc.localGet(0);
    cc.localGet(0);
    cc.f64Eq();
    cc.select();
    this.mb.setBody(canon, [], cc.bytes());
    setCanonNaNFunc(canon);
  },

  /** `%lib.write(fd, ptr, len)`: what the runtime writes (only failure text
   * reaches it: the console and process refuse) is appended to the error
   * buffer, truncated at its capacity. */
  libBuildWrite(): void {
    const c = new Code();
    const N = 3;
    c.i32Const(LIB_ERR_CAP);
    c.globalGet(this.libErrLenG);
    c.i32Sub();
    c.localSet(N);
    c.localGet(2);
    c.localGet(N);
    c.i32LtU();
    c.ifVoid();
    c.localGet(2);
    c.localSet(N);
    c.end();
    c.globalGet(this.libErrLenG);
    c.i32Const(LIB_ERR_BASE);
    c.i32Add();
    c.localGet(1);
    c.localGet(N);
    c.memoryCopy();
    c.globalGet(this.libErrLenG);
    c.localGet(N);
    c.i32Add();
    c.globalSet(this.libErrLenG);
    this.mb.setBody(this.libWriteFunc!, [I32], c.bytes());
  },

  /** `%lib.trap()`: every trap of a library module runs it first (codeb/state.ts
   * setTrapHook, read by codeb/control.ts unreachable). Report, mark stopped, trap. */
  libBuildTrap(lib: IrWasmLib): void {
    const c = new Code();
    c.noTrapHook = true;
    c.i32Const(LIB_STOPPED);
    c.globalSet(this.libStateG);
    c.globalGet(this.libReportingG);
    c.ifVoid();
    c.unreachable();
    c.end();
    // one trailing newline is the rendering's, not the text's
    c.globalGet(this.libErrLenG);
    c.ifVoid();
    c.globalGet(this.libErrLenG);
    c.i32Const(LIB_ERR_BASE - 1);
    c.i32Add();
    c.i32Load8U();
    c.i32Const(0x0a);
    c.i32Eq();
    c.ifVoid();
    c.globalGet(this.libErrLenG);
    c.i32Const(1);
    c.i32Sub();
    c.globalSet(this.libErrLenG);
    c.end();
    c.end();
    const storeBytes = (at: number, bytes: Uint8Array): void => {
      bytes.forEach((b, i) => {
        c.i32Const(at + i);
        c.i32Const(b);
        c.i32Store8();
      });
    };
    // A trap with no text (an emitter-internal stop) still says something.
    c.globalGet(this.libErrLenG);
    c.i32Eqz();
    c.ifVoid();
    const dflt = new TextEncoder().encode("tsinter: the module trapped");
    storeBytes(LIB_ERR_BASE, dflt);
    c.i32Const(dflt.length);
    c.globalSet(this.libErrLenG);
    c.end();
    if (lib.report !== null) {
      const rep = this.libImports.get(`${lib.report.module}.${lib.report.name}`);
      const imp = lib.imports.find((i) => i.module === lib.report!.module && i.name === lib.report!.name)!;
      if (rep !== undefined) {
        const prefix = new TextEncoder().encode(lib.report.prefix);
        if (prefix.length > LIB_ERR_BASE) throw new Error("library report prefix longer than its area");
        storeBytes(LIB_ERR_BASE - prefix.length, prefix);
        c.i32Const(1);
        c.globalSet(this.libReportingG);
        if (imp.params.length === 2) c.globalGet(this.libCodeG);
        c.i32Const(LIB_ERR_BASE - prefix.length);
        c.globalGet(this.libErrLenG);
        c.i32Const(prefix.length);
        c.i32Add();
        c.call(rep);
        c.i32Const(0);
        c.globalSet(this.libReportingG);
      }
    }
    c.unreachable();
    this.mb.setBody(this.libTrapFunc, [], c.bytes());
  },

  /** Stage a failure's text into the error buffer (via the stderr flush)
   * with its code; the caller traps. `push` stages the text's pieces. */
  libStageFailure(c: Code, code: number, push: (stage: () => void) => void, reset = false): void {
    const out = this.ensureHelpers();
    if (reset) {
      c.i32Const(0);
      c.globalSet(this.libErrLenG);
    }
    this.libFailureBegins(c, code);
    push(() => c.call(out.stage));
    c.i32Const(FD_STDERR);
    c.call(out.flush);
  },

  /** A failure starts reporting: its code, the budget no longer applies
   * (SEMANTICS.md S153: the report is this failure's, never a budget stop
   * inside it), and the scratch arena is the report's. */
  libFailureBegins(c: Code, code: number): void {
    c.i32Const(code);
    c.globalSet(this.libCodeG);
    this.libBudget?.unmeter(c);
    this.libResetScratch(c);
  },

  /** `%lib.depthFail()` — SEMANTICS.md S142: past max_depth. */
  libDepthFail(): number {
    if (this.libDepthFailFunc !== null) return this.libDepthFailFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([], []), "%lib.depthFail");
    this.libDepthFailFunc = idx;
    const c = new Code();
    this.libStageFailure(c, LIB_CODE_DEPTH, (stage) => {
      this.pushStrLitInto(c, "Uncaught RangeError: Maximum call stack size exceeded");
      stage();
    }, true);
    c.unreachable();
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** `%lib.fence(site, cls, value)` — SEMANTICS.md S143: a value that does
   * not fit its boundary class. */
  libFence(): number {
    if (this.libFenceFunc !== null) return this.libFenceFunc;
    const S = this.strRef;
    const idx = this.mb.declareFunc(this.mb.funcType([S, S, S], []), "%lib.fence");
    this.libFenceFunc = idx;
    const c = new Code();
    this.libStageFailure(c, LIB_CODE_FENCE, (stage) => {
      this.pushStrLitInto(c, "tsinter: ");
      stage();
      c.localGet(0);
      stage();
      this.pushStrLitInto(c, " is not a ");
      stage();
      c.localGet(1);
      stage();
      this.pushStrLitInto(c, ": ");
      stage();
      c.localGet(2);
      stage();
    });
    c.unreachable();
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    libInit: (typeof libFailurePart)["libInit"];
    libBuildWrite: (typeof libFailurePart)["libBuildWrite"];
    libBuildTrap: (typeof libFailurePart)["libBuildTrap"];
    libStageFailure: (typeof libFailurePart)["libStageFailure"];
    libFailureBegins: (typeof libFailurePart)["libFailureBegins"];
    libDepthFail: (typeof libFailurePart)["libDepthFail"];
    libFence: (typeof libFailurePart)["libFence"];
  }
}
