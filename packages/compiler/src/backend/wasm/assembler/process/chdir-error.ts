/* Assembler part: process.chdir's status rendered as Node's fs-shaped
 * error.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { Code } from "../../code.js";
import { I32 } from "../../module.js";
import { CHDIR_CODES } from "../consts/chdir-codes.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const processChdirErrorPart = {
  /** Renders `tsinter.chdir`'s i32 STATUS (already in `statusLocal`) as
   * Node's own two-path fs-shaped message: `"<CODE>: <text>, chdir
   * '<before>' -> '<dir>'"`, `.code` = the bare name. The UNKNOWN arm
   * (anything past -8) renders `E<n>` (n = -status-256) with a
   * non-Node-spelled text and, like `kill`'s own UNKNOWN arm, NO `.code`
   * — `emitSetCellError`'s `codeLit` parameter is compile-time-literal
   * only, and a RUNTIME-rendered code would need a new construction path
   * for one arm this pass measures as unreachable on Linux by
   * construction; the conservative choice is no `.code`, matching kill's
   * own precedent for its structurally identical fallback arm. */
  emitChdirErrorRender(code: Code, statusLocal: number, beforeLocal: number, dirLocal: number): void {
    for (const [value, name, text] of CHDIR_CODES) {
      code.localGet(statusLocal);
      code.i32Const(value);
      code.i32Eq();
      this.openIf();
      this.emitSetCellError(
        code,
        "%Error",
        "Error",
        (c) => {
          this.pushStrLitInto(c, `${name}: ${text}, chdir '`);
          c.localGet(beforeLocal);
          c.call(this.concatHelper());
          this.pushStrLitInto(c, "' -> '");
          c.call(this.concatHelper());
          c.localGet(dirLocal);
          c.call(this.concatHelper());
          this.pushStrLitInto(c, "'");
          c.call(this.concatHelper());
        },
        name,
      );
      this.emitUnwind();
      this.close();
    }
    // UNKNOWN arm: n = -status - 256, code `E<n>`, text NOT a Node
    // spelling (S077's own limitation), no `.code`.
    const n = this.acquireScratch(I32);
    code.localGet(statusLocal);
    code.i32Const(-1);
    code.i32Mul();
    code.i32Const(256);
    code.i32Sub();
    code.localSet(n);
    this.emitSetCellError(
      code,
      "%Error",
      "Error",
      (c) => {
        this.pushStrLitInto(c, "E");
        c.localGet(n);
        c.f64ConvertI32S();
        c.call(this.f64ToStrHelper());
        c.call(this.concatHelper());
        this.pushStrLitInto(c, ": Unknown system error -");
        c.call(this.concatHelper());
        c.localGet(n);
        c.f64ConvertI32S();
        c.call(this.f64ToStrHelper());
        c.call(this.concatHelper());
        this.pushStrLitInto(c, ", chdir '");
        c.call(this.concatHelper());
        c.localGet(beforeLocal);
        c.call(this.concatHelper());
        this.pushStrLitInto(c, "' -> '");
        c.call(this.concatHelper());
        c.localGet(dirLocal);
        c.call(this.concatHelper());
        this.pushStrLitInto(c, "'");
        c.call(this.concatHelper());
      },
      null,
    );
    this.emitUnwind();
    this.releaseScratch(I32, n);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitChdirErrorRender: (typeof processChdirErrorPart)["emitChdirErrorRender"];
  }
}
