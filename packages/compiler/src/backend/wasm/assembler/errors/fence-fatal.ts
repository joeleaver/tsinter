/* Assembler part: GH #86's runtime fence, which ends the program with
 * `tsinter: unsupported: <message>`, and the site tag a fence's code
 * carries.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { EXPORT_FENCED, FD_STDERR } from "../../abi.js";
import { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import { LIB_CODE_FENCE } from "../consts/library.js";
import { FENCE_FATAL_PREFIX } from "../consts/limits.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const errorsFenceFatalPart = {
  /** %w.err.fence(message) — GH #86: a RUNTIME FENCE (a construct this
   * build cannot run, reached) ends the program. Prints `tsinter:
   * unsupported: <message>` to fd 2 and traps: no try/catch, finally,
   * promise reaction, 'uncaughtException' or 'exit' listener runs after it
   * (a trap is uncatchable in this tier — it emits no exception-handling
   * opcodes, abi.ts — and unlike reportUncaughtHelper this never drains
   * the exit listeners). The trap is the tier's exit 1, as for a stack
   * overflow (SEMANTICS.md S117 (b)). Never returns.
   *
   * A program module also exports `_fenced` (abi.ts), answering 1 once the
   * fence's line is out: a host that prints its own text for a trap (the
   * wasm-native runner's `RuntimeError: unreachable`, S117 (d)) asks it
   * and stays quiet, so a fence's one line is all stderr gets (GH #585).
   * A library module reports a fence through its failure code instead
   * (libFailureBegins) and grows no export. */
  fenceFatalHelper(): number {
    if (this.fenceFatalFunc !== null) return this.fenceFatalFunc;
    const strRef: ValType = { kind: "ref", nullable: true, typeIndex: this.strType };
    const idx = this.mb.declareFunc(this.mb.funcType([strRef], []), "%w.err.fence");
    this.fenceFatalFunc = idx;
    const out = this.ensureHelpers();
    const c = new Code();
    if (this.lib !== null) this.libFailureBegins(c, LIB_CODE_FENCE);
    this.pushStrLitInto(c, FENCE_FATAL_PREFIX);
    c.call(out.stage);
    c.localGet(0);
    c.call(out.stage);
    c.i32Const(0x0a);
    c.call(out.putc);
    c.i32Const(FD_STDERR);
    c.call(out.flush);
    if (this.lib === null) {
      const fenced = this.mb.addGlobal(I32, true, (w) => {
        w.u8(0x41); // i32.const 0
        w.sleb(0);
      });
      c.i32Const(1);
      c.globalSet(fenced);
      const read = this.mb.declareFunc(this.mb.funcType([], [I32]), "%w.fenced");
      const r = new Code();
      r.globalGet(fenced);
      this.mb.setBody(read, [], r.bytes());
      this.mb.exportFunc(EXPORT_FENCED, read);
    }
    c.unreachable();
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** GH #86: end the program at a runtime fence — `pushMessage` leaves the
   * fence's text (a flat string) on `c`'s stack; `codeLit`, when the text
   * does not already carry it, is appended as ` [SC####]`. Emits the
   * helper call and an `unreachable`, so whatever the caller emits next
   * (the unwind a catchable throw would have taken) is dead code the
   * validator accepts. */
  emitFenceFatal(c: Code, pushMessage: (c: Code) => void, codeLit: string | null = null): void {
    pushMessage(c);
    // every fence names its code: a named "not supported yet" refusal is
    // SC1090's; "" marks a text that already carries `[<code> …]`
    const code = codeLit ?? "SC1090";
    if (code !== "") {
      this.pushStrLitInto(c, ` [${code}]`);
      c.call(this.concatHelper());
    }
    c.call(this.fenceFatalHelper());
    c.unreachable();
  },

  /** The literal-message form of emitFenceFatal, into the current
   * function — the runtimeFence statement's (its message is pre-rendered
   * with its code and place by the lowerer). */
  emitFenceFatalLit(message: string): void {
    this.emitFenceFatal(this.fn.code, (c) => this.pushStrLitInto(c, message), "");
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    fenceFatalHelper: (typeof errorsFenceFatalPart)["fenceFatalHelper"];
    emitFenceFatal: (typeof errorsFenceFatalPart)["emitFenceFatal"];
    emitFenceFatalLit: (typeof errorsFenceFatalPart)["emitFenceFatalLit"];
  }
}
