/* Assembler part: the statement walk. walkStmt routes each statement
 * kind to its segment (stmt/control, stmt/stores-throw, stmt/seams) and
 * refuses the rest. Every clause returns, so the `this.walkNested(s)`
 * after its switch is unreachable (it was already at the base), and
 * nothing else calls walkNested.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { WStmt } from "../../smb/wir.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const stmtDispatchPart = {
  walkStmtNode(s: WStmt): void {
    if (this.tuplesOpen && this.walkTupleRegion(s)) return;
    switch (s.kind) {
      case "exprStmt":
      case "varDecl":
      case "assign":
      case "return":
      case "if":
      case "while":
      case "doWhile":
      case "for":
      case "block":
      case "break":
      case "continue":
      case "switch":
      case "arraySet":
      case "forOf":
        this.walkStmtControl(s);
        return;

      case "recordSet":
      case "recordKeySet":
      case "recordOrderSet":
      case "recordKeyDelete":
      case "fieldSet":
      case "bytesSet":
      case "runtimeFence":
      case "throw":
      case "rethrow":
      case "tryCatch":
        this.walkStmtStoresThrow(s);
        return;

      case "%async.subscribe":
      case "%async.hop":
      case "%async.subscribeIfPending":
      case "%async.cacheCheck":
      case "%async.boxInit":
      case "%async.markHandled":
      case "%async.settle":
      case "%async.delegate":
      case "%async.reject":
      case "%async.rejectCheck":
      case "%async.subscribeUnion":
      case "%async.rejectCheckUnion":
      case "%gen.suspend":
      case "%gen.complete":
      case "%gen.park":
      case "%gen.injectCheck":
      case "%async.pendingUnwind":
      case "%gen.markDone":
        this.walkStmtSeams(s);
        return;

      default: {
        const rest: never = s;
        this.refuse(`stmt:${(rest as WStmt).kind}`, (rest as WStmt).loc);
        return;
      }
    }
    this.walkNested(s);
  },

  /** Nested statement bodies of REFUSED statements. Only the survey path
   * reaches this — the emit sink threw above. Exhaustive like the dispatch
   * it follows, so a new container kind cannot silently hide its body from
   * the survey. (Implemented containers walk their bodies inline in
   * walkStmt and return before this.) */
  walkNested(s: WStmt): void {
    switch (s.kind) {
      case "tryCatch":
        this.walkBody(s.tryBody);
        if (s.catchBody !== null) this.walkBody(s.catchBody);
        if (s.finallyBody !== null) this.walkBody(s.finallyBody);
        break;
      /* Leaf statements: nothing nested to descend into. */
      case "varDecl":
      case "assign":
      case "exprStmt":
      case "return":
      case "if":
      case "while":
      case "doWhile":
      case "for":
      case "switch":
      case "block":
      case "forOf":
      case "arraySet":
      case "bytesSet":
      case "fieldSet":
      case "recordSet":
      case "recordKeySet":
      case "recordKeyDelete":
      case "recordOrderSet":
      case "break":
      case "continue":
      case "throw":
      case "rethrow":
      case "runtimeFence":
      /* The async seam's statements carry EXPRESSIONS only — no nested
       * statement bodies for the survey to descend into. */
      case "%async.subscribe":
      case "%async.hop":
      case "%async.subscribeIfPending":
      case "%async.subscribeUnion":
      case "%async.settle":
      case "%async.delegate":
      case "%async.reject":
      case "%async.rejectCheck":
      case "%async.rejectCheckUnion":
      case "%async.cacheCheck":
      case "%async.markHandled":
      case "%async.boxInit":
      case "%async.pendingUnwind":
      case "%gen.suspend":
      case "%gen.injectCheck":
      case "%gen.complete":
      case "%gen.park":
      case "%gen.markDone":
        break;
      default: {
        const rest: never = s;
        void rest;
      }
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    walkStmtNode: (typeof stmtDispatchPart)["walkStmtNode"];
    walkNested: (typeof stmtDispatchPart)["walkNested"];
  }
}
