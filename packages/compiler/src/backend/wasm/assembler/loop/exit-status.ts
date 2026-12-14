/* Assembler part: the program's verdict. The `_status` export, the
 * 0 / 13 code at the exit-listener drains, process.exitCode's globals,
 * and the implicit drains' shared body (INC-26 P1).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { EXPORT_STATUS } from "../../abi.js";
import { PROM_STATE } from "../../promisesb/fields.js";
import { Code } from "../../code.js";
import { I32 } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const loopExitStatusPart = {
  /** `_status` (abi.ts): the module evaluation promise's verdict, read at
   * quiescence. 13 — Node's dedicated unsettled-top-level-await status,
   * minus its stderr warning (SEMANTICS.md S012) — while the root is
   * still pending, 0 once it settled. A REJECTED root never reaches here:
   * it trapped at the checkpoint that observed it. Emitted only for a
   * top-level-await program, so nothing else grows an export. */
  emitStatus(): void {
    const root = this.rootGlobal();
    if (root === null && !this.usesExitCode) return;
    const status = this.mb.declareFunc(this.mb.funcType([], [I32]), "%w.status");
    const c = new Code();
    // A set process.exitCode, else the root's verdict (0 when `_start`
    // never ran: nothing to report on).
    this.emitCurrentStatusCode(c);
    this.mb.setBody(status, [], c.bytes());
    this.mb.exportFunc(EXPORT_STATUS, status);
  },

  /** INC-26 P1 (design §4.3(b)): pushes the SAME 0/13 verdict `emitStatus`
   * exports as `_status`, inlined at a drain site instead of exported —
   * the quiescence drain (`_start`'s tail for a no-`_tick` module, and
   * `%w.tick`'s two -1 sites via `deps.drainAtQuiescence`) must consult
   * the identical state `_status` does, not a copy that can drift from it
   * (rev-26's own P4 pre-read finding: an unsettled top-level-await root
   * drains with code 13). Read verbatim from `emitStatus` above. */
  emitCurrentStatusCode(c: Code): void {
    if (this.usesExitCode) {
      // process.exitCode, when the program set one, is the status (Node's
      // run_main: `process.exitCode ??= kUnsettledTopLevelAwait`).
      const g = this.exitCodeGlobals();
      c.globalGet(g.set);
      c.ifResult(I32);
      c.globalGet(g.val);
      c.else_();
      this.emitRootStatusCode(c);
      c.end();
      return;
    }
    this.emitRootStatusCode(c);
  },

  /** process.exitCode's two globals, minted on first use. */
  exitCodeGlobals(): { set: number; val: number; captured: number } {
    if (this.exitCodeGlobalsField !== null) return this.exitCodeGlobalsField;
    const set = this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41); // i32.const 0
      w.sleb(0);
    });
    const val = this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41); // i32.const 0
      w.sleb(0);
    });
    const captured = this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41); // i32.const 0
      w.sleb(0);
    });
    this.exitCodeGlobalsField = { set, val, captured };
    return this.exitCodeGlobalsField;
  },

  /** The module root's own verdict: 13 while a top-level await is
   * unsettled, else 0. */
  emitRootStatusCode(c: Code): void {
    const root = this.rootGlobal();
    if (root === null) {
      c.i32Const(0);
      return;
    }
    c.globalGet(root);
    c.refIsNull();
    c.ifResult(I32);
    c.i32Const(0);
    c.else_();
    c.globalGet(root);
    c.structGet(this.proms.promT, PROM_STATE);
    c.i32Eqz();
    c.ifResult(I32);
    c.i32Const(13);
    c.else_();
    c.i32Const(0);
    c.end();
    c.end();
  },

  /** INC-26 P1-R2: the shared body of drain sites 2/3/4 (the three
   * IMPLICIT-code exit-listener drains — `%w.tick`'s two quiescence
   * returns via `deps.drainAtQuiescence`, and `_start`'s own tail for a
   * no-`_tick` module) — push the current `_status` verdict, drain, then
   * check whether a listener left its OWN exception behind (process.ts's
   * exitDrainHelper: NOT WAS_FATAL means it does not restore "nothing
   * pending" over it). If so, route it through `reportUncaughtHelper`:
   * that helper's own top-of-function drain call is a no-op re-entry (the
   * guard already latched from the call just above), so it goes straight
   * to rendering whatever the cell now holds and traps — the host reads
   * that trap as status 1, which is exactly Node's measured rule for
   * these three sites (implicit 0 becomes 1; the listener's error is
   * printed as the uncaught reason). A no-op when `needsExitDrain` is
   * false — nothing was ever registered, so nothing can be pending. */
  emitImplicitDrainAndCheck(c: Code): void {
    if (!this.needsExitDrain) return;
    this.emitCurrentStatusCode(c);
    if (this.usesExitCode) {
      // Node captures the status BEFORE the 'exit' listeners run; the exit
      // status is then the exitCode a listener leaves set, else the
      // captured code (a listener clearing it does not make it 0). Nothing
      // runs after this drain, so the held code takes the captured one
      // when the listeners leave none.
      const g = this.exitCodeGlobals();
      c.globalSet(g.captured);
      c.globalGet(g.captured);
      c.call(this.proc.exitDrainHelper());
    } else {
      c.call(this.proc.exitDrainHelper());
    }
    const exc = this.exc();
    c.globalGet(exc.kindG);
    c.i32Const(0);
    c.i32Ne();
    c.ifVoid();
    // A listener threw: the uncaught report exits (with the held code in
    // an exitCode module, else 1) and never returns.
    c.call(this.reportUncaughtHelper());
    c.end();
    if (this.usesExitCode) {
      // No error: the listeners' exitCode, else the captured status.
      const g = this.exitCodeGlobals();
      c.globalGet(g.set);
      c.i32Eqz();
      c.ifVoid();
      c.globalGet(g.captured);
      c.globalSet(g.val);
      c.i32Const(1);
      c.globalSet(g.set);
      c.end();
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitStatus: (typeof loopExitStatusPart)["emitStatus"];
    emitCurrentStatusCode: (typeof loopExitStatusPart)["emitCurrentStatusCode"];
    exitCodeGlobals: (typeof loopExitStatusPart)["exitCodeGlobals"];
    emitRootStatusCode: (typeof loopExitStatusPart)["emitRootStatusCode"];
    emitImplicitDrainAndCheck: (typeof loopExitStatusPart)["emitImplicitDrainAndCheck"];
  }
}
