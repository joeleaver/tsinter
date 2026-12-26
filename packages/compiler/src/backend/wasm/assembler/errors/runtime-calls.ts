/* Assembler part: the one place that will write the pending-exception check
 * of a runtime call (GH #1051). Every expression and every statement of a
 * user function is emitted through one of the two methods here, which know
 * the calls that node made since its last check (Code.openCalls). A node
 * declared able to throw (shared/runtime-throws.ts) that still has one open
 * gets its check at its end, before anything else of the program runs.
 *
 * Until SHARED_CHECKS is on it only keeps count, and writes nothing: the
 * checks are the ones written by hand beside each call.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { nodeThrows, SHARED_CHECKS } from "../../../shared/runtime-throws.js";
import type { WExpr, WStmt } from "../../smb/wir.js";
import type { Code } from "../../code.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const errorsRuntimeCallsPart = {
  walkExprValue(e: WExpr): void {
    const code = this.fn.code;
    const outer = code.nodeFrom;
    code.nodeFrom = code.openCalls.length;
    const tells = this.tellsHeard(e);
    if (tells) {
      this.pushHeard();
      code.globalSet(this.heardG());
    }
    this.walkExprNode(e);
    if (tells) this.emitHeard(code, 0);
    this.closeNode(e, code, outer);
  },

  walkStmt(s: WStmt): void {
    const code = this.fn.code;
    const outer = code.nodeFrom;
    code.nodeFrom = code.openCalls.length;
    this.walkStmtNode(s);
    this.closeNode(s, code, outer);
  },

  /** The end of a node: its check, if it needs one, and back to the node
   * around it, whose own calls began at `outer`. */
  closeNode(n: WExpr | WStmt, code: Code, outer: number): void {
    if (code.openCalls.length > code.nodeFrom) {
      if (SHARED_CHECKS.on && nodeThrows(n)) this.emitPendingCheck();
      code.openCalls.length = code.nodeFrom;
    }
    code.nodeFrom = outer;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    walkExprValue: (typeof errorsRuntimeCallsPart)["walkExprValue"];
    walkStmt: (typeof errorsRuntimeCallsPart)["walkStmt"];
    closeNode: (typeof errorsRuntimeCallsPart)["closeNode"];
  }
}
