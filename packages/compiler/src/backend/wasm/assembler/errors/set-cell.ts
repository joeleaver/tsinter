/* Assembler part: filling the exception cell with a builtin error, from
 * literals, a pushed message, or a pushed message and code.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { Code } from "../../code.js";
import { EXC_OBJ, EQ_HEAP } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const errorsSetCellPart = {
  /** Build a builtin error instance from literals and store it into the
   * cell (kind OBJ). Fences and TDZ reads throw this shape; the caller
   * emits the unwind. */
  emitSetCellErrorLit(className: string, name: string, message: string, codeLit: string | null): void {
    this.emitSetCellError(this.fn.code, className, name, (c) => this.pushStrLitInto(c, message), codeLit);
  },

  /** The same fill into ANY `Code`, with the MESSAGE left to the caller:
   * dynCheck's failure renders its message at runtime (dyn.ts's
   * check_fail), while fences and TDZ reads have theirs as a literal. */
  emitSetCellError(
    c: Code,
    className: string,
    name: string,
    pushMessage: (c: Code) => void,
    codeLit: string | null,
  ): void {
    const exc = this.exc();
    c.globalGet(this.errVtGlobal(className, name));
    this.pushStrLitInto(c, name);
    pushMessage(c);
    if (codeLit !== null) this.pushStrLitInto(c, codeLit);
    else c.refNull(this.strType);
    c.refNull(EQ_HEAP); // ERR_BOX (GH #146)
    c.structNew(exc.errT);
    c.globalSet(exc.refG);
    // The class is known exactly here, so the cell's interval position is
    // a constant — no vt read.
    const meta = this.classes.meta(className);
    if (meta === undefined) throw new Error(`wasm emitter bug: cell error literal of unknown class ${className}`);
    c.i32Const(meta.pre);
    c.globalSet(exc.preG);
    c.i32Const(EXC_OBJ);
    c.globalSet(exc.kindG);
  },

  /** INC-26 P4 (design §6.1, brief §7/CP1 delta (a), rev-26's own N-1 pre-
   * read confirmation): `emitSetCellError`'s MINIMAL SIBLING — the message
   * half was ALREADY data (`pushMessage` is a callback there too); this
   * one replaces the ONE `if (codeLit !== null) this.pushStrLitInto(c,
   * codeLit); else c.refNull(this.strType);` line with a bare `pushCode(c)`
   * call, because fs's `.code` is NEVER a compile-time literal — the
   * UNKNOWN arm alone forces this (an `E<n>` string assembled from a
   * runtime number), and every ordinary fs error ALSO has a real `.code`
   * (never null, unlike kill's/chdir's occasional codeless UNKNOWN arm),
   * so there is no null branch to preserve here. NOT a new "throw an
   * already-built value" primitive (fromError/emitThrowValue stays the
   * listener-OBJECT route, brief-p3-delta-3e E-2 — never the throw route,
   * "P3-E-2" as a citation form is withdrawn). */
  emitSetCellErrorCoded(c: Code, className: string, name: string, pushMessage: (c: Code) => void, pushCode: (c: Code) => void): void {
    const exc = this.exc();
    c.globalGet(this.errVtGlobal(className, name));
    this.pushStrLitInto(c, name);
    pushMessage(c);
    pushCode(c);
    c.refNull(EQ_HEAP); // ERR_BOX (GH #146)
    c.structNew(exc.errT);
    c.globalSet(exc.refG);
    const meta = this.classes.meta(className);
    if (meta === undefined) throw new Error(`wasm emitter bug: cell error literal of unknown class ${className}`);
    c.i32Const(meta.pre);
    c.globalSet(exc.preG);
    c.i32Const(EXC_OBJ);
    c.globalSet(exc.kindG);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitSetCellErrorLit: (typeof errorsSetCellPart)["emitSetCellErrorLit"];
    emitSetCellError: (typeof errorsSetCellPart)["emitSetCellError"];
    emitSetCellErrorCoded: (typeof errorsSetCellPart)["emitSetCellErrorCoded"];
  }
}
