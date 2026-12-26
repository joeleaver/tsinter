/* Assembler part: the one place that writes the pending-exception check of a
 * runtime call (GH #1051). Every expression and every statement of a user
 * function is emitted through one of the two methods here, which know the
 * calls that node made since its last check (Code.openCalls). A node declared
 * able to throw (shared/runtime-throws.ts) that still has one open gets its
 * check before the next thing of the program runs: before an operand that it
 * evaluates after the call, and at its end.
 *
 * So while a user function runs, an exception is pending only between a
 * runtime call and the check directly after it, and a check can only raise the
 * exception of the call just made. An emitter may still write its own check
 * with emitPendingCheck(), where the code after it must not run.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { nodeThrows, SHARED_CHECKS } from "../../../shared/runtime-throws.js";
import type { WExpr, WStmt } from "../../smb/wir.js";
import type { Code } from "../../code.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const errorsRuntimeCallsPart = {
  /** Is every runtime call of this module checked? Not where a thrown value
   * must stay pending (thrown-consumers.ts). */
  sharedChecks(): boolean {
    return SHARED_CHECKS.on && this.thrownToStreams !== "pending";
  },

  walkExprValue(e: WExpr): void {
    const code = this.fn.code;
    this.checkOpenCalls(code);
    const { nodeFrom, nodeThrows: outerThrows } = code;
    code.nodeFrom = code.openCalls.length;
    code.nodeThrows = this.sharedChecks() && nodeThrows(e);
    this.walkExprNode(e);
    this.closeNode(code, nodeFrom, outerThrows);
  },

  walkStmt(s: WStmt): void {
    const code = this.fn.code;
    this.checkOpenCalls(code);
    const { nodeFrom, nodeThrows: outerThrows } = code;
    code.nodeFrom = code.openCalls.length;
    code.nodeThrows = this.sharedChecks() && nodeThrows(s);
    this.walkStmtNode(s);
    this.closeNode(code, nodeFrom, outerThrows);
  },

  /** The end of a node: its check, if it needs one, and back to the node
   * around it, which answers for its own calls alone. */
  closeNode(code: Code, outerFrom: number, outerThrows: boolean): void {
    this.checkOpenCalls(code);
    code.openCalls.length = code.nodeFrom;
    code.nodeFrom = outerFrom;
    code.nodeThrows = outerThrows;
  },

  /** The check of the calls that the node has open, if it can throw. */
  checkOpenCalls(code: Code): void {
    if (code.nodeThrows && code.openCalls.length > code.nodeFrom) this.emitPendingCheck();
  },

  /** A check was written here: the calls it covers are no longer open. Inside
   * an arm of an emitted `if`, or a block that can be left early, those are
   * the ones made in it: the way around it meets no check. */
  callsChecked(code: Code): void {
    const from = Math.max(code.nodeFrom, code.armFrom.at(-1) ?? 0);
    if (code.openCalls.length > from) code.openCalls.length = from;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    sharedChecks: (typeof errorsRuntimeCallsPart)["sharedChecks"];
    walkExprValue: (typeof errorsRuntimeCallsPart)["walkExprValue"];
    walkStmt: (typeof errorsRuntimeCallsPart)["walkStmt"];
    closeNode: (typeof errorsRuntimeCallsPart)["closeNode"];
    checkOpenCalls: (typeof errorsRuntimeCallsPart)["checkOpenCalls"];
    callsChecked: (typeof errorsRuntimeCallsPart)["callsChecked"];
  }
}
