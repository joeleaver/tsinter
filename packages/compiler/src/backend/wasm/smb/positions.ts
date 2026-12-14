/* FunctionLowering part: the position check after hoisting (every
 * suspension at a statement's root, nowhere else) and the refusal
 * names it gives.
 *
 * Installed on FunctionLowering.prototype by installPart (function-lowering.ts). */
import type { IrExpr, IrStmt } from "../../../ir/nodes.js";
import { hasSuspension, hasModuleAwait } from "./predicates.js";
import { classifySuspension } from "./suspensions.js";
import type { FunctionLowering } from "./function-lowering.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const smbPositionsPart = {
  /** Every suspension must sit at the ROOT of a simple statement slot.
   * Anywhere else — a call argument, a condition, a for-header — needs
   * order-preserving temp hoisting the pass does not do. */
  checkPositions(this: FunctionLowering, body: IrStmt[]): void {
    for (const s of body) {
      switch (s.kind) {
        case "varDecl":
          this.checkRoot(s.init, s.kind);
          break;
        case "assign":
          this.checkRoot(s.value, s.kind);
          break;
        case "exprStmt":
          this.checkRoot(s.expr, s.kind);
          break;
        case "return":
          this.checkRoot(s.value, s.kind);
          break;
        case "if":
          this.checkClean(s.cond);
          this.checkPositions(s.then);
          if (s.else_ !== null) this.checkPositions(s.else_);
          break;
        case "while":
        case "doWhile":
          this.checkClean(s.cond);
          this.checkPositions(s.body);
          break;
        case "for":
          // The header slots are expressions of the LOOP, not statement
          // roots: an await in any of them needs hoisting.
          this.checkClean(s.init);
          this.checkClean(s.cond);
          this.checkClean(s.update);
          this.checkPositions(s.body);
          break;
        case "block":
          this.checkPositions(s.body);
          break;
        case "forOf":
          if (hasSuspension(s)) this.decline(this.linearizationRefusal("fn:async:await-in-forof", "fn:generator:yield-in-forof"));
          break;
        case "switch":
          // The discriminant already hoisted (hoistStmt's own "switch"
          // case, mirroring "if"'s cond) — this checkClean is a guard at
          // the read site regardless (the F3 pattern: loud if the hoist
          // ever fails to run, a no-op on correct output), not the
          // primary enforcement.
          this.checkClean(s.disc);
          // A case TEST suspending is its own, narrower refusal: unlike
          // the discriminant, tests are the CONDITIONAL part of a switch
          // (a test after the matching one never evaluates — nodes.ts's
          // own contract), so a suspension there would need a multi-state
          // dispatch chain this pass does not build. Named apart from the
          // switch-wide bucket so the census can tell the two apart.
          for (const c of s.cases) {
            if (c.test !== null && hasSuspension(c.test)) {
              this.decline(this.linearizationRefusal("fn:async:await-in-switch-test", "fn:generator:yield-in-switch-test"));
            }
            this.checkPositions(c.body);
          }
          break;
        case "tryCatch":
          // Stage B: a finalizer is completion machinery, not a handler
          // (the header's TRY/CATCH section), but it linearizes the same
          // way the try and catch bodies already did — lowerTry is what
          // actually builds its states now. Every body present is
          // checked like any other list; a null catchBody (a catchless
          // try/finally) is simply skipped.
          this.checkPositions(s.tryBody);
          if (s.catchBody !== null) this.checkPositions(s.catchBody);
          if (s.finallyBody !== null) this.checkPositions(s.finallyBody);
          break;
        default:
          this.checkClean(s);
          break;
      }
    }
  },

  checkRoot(this: FunctionLowering, e: IrExpr | null, host: IrStmt["kind"]): void {
    if (e === null || !hasSuspension(e)) return;
    const susp = classifySuspension(e);
    if (susp === null) this.decline(this.positionRefusal(e));
    // The loader's wait is void-valued and its re-entry produces nothing,
    // so the only slot that can host it is the one that discards.
    if (susp.form === "moduleAwait" && host !== "exprStmt") {
      this.decline("fn:async:module-await-position");
    }
  },

  checkClean(this: FunctionLowering, node: unknown): void {
    if (hasSuspension(node)) this.decline(this.positionRefusal(node));
  },

  /** The census name for a suspension hoisting could not move: the
   * loader's dependency wait and a user `await` sit in the same positions
   * but are different constructs, and a CONDITIONAL position is a
   * different rock again (the header's refusal list says why). Forked on
   * genType (linearizationRefusal) below `module.await` — that one stays
   * unforked: it is frontend-fenced to async module initializers and
   * never reachable from a generator body, so it never needs a
   * generator-flavored name. */
  positionRefusal(node: unknown, conditional = false): string {
    if (hasModuleAwait(node)) return "fn:async:module-await-position";
    return conditional
      ? this.linearizationRefusal("fn:async:await-conditional", "fn:generator:yield-conditional")
      : this.linearizationRefusal("fn:async:await-position", "fn:generator:yield-position");
  },

  /** The census name for a linearization refusal, forked on genType: a
   * generator's YIELD in a position the pass cannot linearize is NOT an
   * async function's AWAIT in that position, even though the underlying
   * hoisting/position-checking machinery is fully shared between the
   * two. A reader seeing `fn:async:await-in-finally` on a program that
   * contains no `await` anywhere is misled — the design doc's own
   * "Conditional/loop-header yield positions decline under mirrored
   * names" requirement, which A2c slice 5's gate-widening is what
   * finally makes OBSERVABLE (a generator could never reach any of
   * these sites before the gate widened, so the wrong name never
   * showed up in a census before now). */
  linearizationRefusal(asyncKind: string, genKind: string): string {
    return this.genType !== null ? genKind : asyncKind;
  },
} satisfies ThisType<FunctionLowering> & PartMethods;

declare module "./function-lowering.js" {
  interface FunctionLowering {
    checkPositions: (typeof smbPositionsPart)["checkPositions"];
    checkRoot: (typeof smbPositionsPart)["checkRoot"];
    checkClean: (typeof smbPositionsPart)["checkClean"];
    positionRefusal: (typeof smbPositionsPart)["positionRefusal"];
    linearizationRefusal: (typeof smbPositionsPart)["linearizationRefusal"];
  }
}
