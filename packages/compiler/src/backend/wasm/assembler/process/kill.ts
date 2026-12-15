/* Assembler part: process.kill's checks (INC-26 P3): the pid check
 * before any kill(2), and the result render with its named errors.
 * Also process.cpuUsage's check of its `prev` argument.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { Code } from "../../code.js";
import { I32 } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const processKillPart = {
  /** INC-26 P3 (design-host-v7.txt §2.7, scr_kill_pid_check ported): Node
   * validates `pid` as an int32 BEFORE any kill(2) call and throws this
   * exact (odd) wording — "must be of type number" even though the
   * received VALUE literally is one; that is Node's own template for
   * this check, not a paraphrase (independently re-measured CP1 §0:
   * `.code` = "ERR_INVALID_ARG_TYPE", confirmed via a written probe).
   * NaN fails BOTH range comparisons, so no separate NaN check is
   * needed — matches scr_kill_pid_check's own comment verbatim. Leaves
   * `pidLocal` UNCHANGED; the caller converts to i32 only after this
   * passes. */
  emitKillPidCheck(code: Code, pidLocal: number): void {
    code.localGet(pidLocal);
    code.f64Const(-2147483648);
    code.f64Ge();
    code.localGet(pidLocal);
    code.f64Const(2147483647);
    code.f64Le();
    code.i32And();
    code.localGet(pidLocal);
    code.localGet(pidLocal);
    code.f64Trunc();
    code.f64Eq();
    code.i32And();
    code.i32Eqz();
    this.openIf();
    this.emitSetCellError(
      code,
      "%TypeError",
      "TypeError",
      (c) => {
        this.pushStrLitInto(c, 'The "pid" argument must be of type number. Received type number (');
        c.localGet(pidLocal);
        c.call(this.f64ToStrHelper());
        c.call(this.concatHelper());
        this.pushStrLitInto(c, ")");
        c.call(this.concatHelper());
      },
      "ERR_INVALID_ARG_TYPE",
    );
    this.emitUnwind();
    this.close();
  },

  /** INC-26 P3 (design-host-v7.txt §2.7, B-3/C-3): renders `tsinter.kill`'s
   * i32 STATUS already on the stack — 0 (success, Node's constant `true`
   * pushed), -1/-2/-3 (ESRCH/EPERM/EINVAL, `Error("kill <NAME>")` with
   * `.code` = the bare name), or <= -256 (`Error("kill E<n>")`, n =
   * -status-256, NO `.code` — the former C runtime's own asymmetry
   * reproduced INCLUDING its number, never merged into a later pass's fs
   * enumeration). Pushes the BOOL `true` result on the success path;
   * every failure path unwinds and never returns to the caller. */
  emitKillResultRender(code: Code): void {
    const status = this.acquireScratch(I32);
    code.localSet(status);
    code.localGet(status);
    code.i32Const(0);
    code.i32Ne();
    this.openIf();
    this.emitKillNamedErrorCheck(code, status, -1, "ESRCH");
    this.emitKillNamedErrorCheck(code, status, -2, "EPERM");
    this.emitKillNamedErrorCheck(code, status, -3, "EINVAL");
    // Fallback: anything else is <= -256 by the host's own contract
    // (abi.ts: 256 is a BASE, not a code). n = -status - 256.
    const n = this.acquireScratch(I32);
    code.localGet(status);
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
        this.pushStrLitInto(c, "kill E");
        c.localGet(n);
        c.f64ConvertI32S();
        c.call(this.f64ToStrHelper());
        c.call(this.concatHelper());
      },
      null,
    );
    this.emitUnwind();
    this.releaseScratch(I32, n);
    this.close();
    code.i32Const(1); // Node's constant `true`
    this.releaseScratch(I32, status);
  },

  /** INC-26 P3 (design §3.2, the former C runtime's
   * scr_cpu_prev_check_field ported verbatim): one RangeError check for `cpuPrevValidate`'s
   * `user`/`system` field. Node's own two-comparison test — `v >= 0 && v
   * <= Number.MAX_VALUE` — rejects negative values, NaN (fails both
   * comparisons under IEEE754) and +Infinity (finite upper bound, not a
   * separate isFinite check) in one shot; the caller checks `user` BEFORE
   * `system`, matching the C's own call order exactly. */
  emitCpuPrevFieldCheck(code: Code, valLocal: number, propName: string): void {
    code.localGet(valLocal);
    code.f64Const(0);
    code.f64Ge();
    code.localGet(valLocal);
    code.f64Const(1.7976931348623157e308); // Number.MAX_VALUE (DBL_MAX)
    code.f64Le();
    code.i32And();
    code.i32Eqz();
    this.openIf();
    this.emitSetCellError(
      code,
      "%RangeError",
      "RangeError",
      (c) => {
        this.pushStrLitInto(c, `The property 'prevValue.${propName}' is invalid. Received `);
        c.localGet(valLocal);
        c.call(this.f64ToStrHelper());
        c.call(this.concatHelper());
      },
      "ERR_INVALID_ARG_VALUE",
    );
    this.emitUnwind();
    this.close();
  },

  /** One named ESRCH/EPERM/EINVAL check for `emitKillResultRender` — a
   * void-if that either throws (unreachable after) or falls through to
   * the NEXT sequential check, never an else-chain (matching the
   * date.toISO-style "throw then continue" idiom already in this file). */
  emitKillNamedErrorCheck(code: Code, statusLocal: number, value: number, name: string): void {
    code.localGet(statusLocal);
    code.i32Const(value);
    code.i32Eq();
    this.openIf();
    this.emitSetCellError(code, "%Error", "Error", (c) => this.pushStrLitInto(c, `kill ${name}`), name);
    this.emitUnwind();
    this.close();
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitKillPidCheck: (typeof processKillPart)["emitKillPidCheck"];
    emitKillResultRender: (typeof processKillPart)["emitKillResultRender"];
    emitCpuPrevFieldCheck: (typeof processKillPart)["emitCpuPrevFieldCheck"];
    emitKillNamedErrorCheck: (typeof processKillPart)["emitKillNamedErrorCheck"];
  }
}
