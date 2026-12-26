/* Assembler part: a call checked by how its callee returned (GH #1051).
 *
 * The ordinary check after a call asks whether an exception is pending. Some
 * runtime calls leave one pending that nobody ever looks at (the calls not
 * yet checked in shared/runtime-throws/), and a check added behind such a
 * call raises that exception, where the program ran on before. So the calls
 * that are checked only since SWITCHED_ALONE's (shared/runtime-throws.ts)
 * throw do not ask that. They ask whether the callee was left by an error
 * which one of those calls raised: `%w.unwound`, which every function writes
 * when it returns, 1 on that way and 0 on any other.
 *
 * The other half is not to leave one pending oneself. A function of the
 * program that runs inside a runtime call may have nobody above it who looks,
 * so it learns from its caller, in `%w.heard`, whether an error that leaves it
 * is certain to end in a handler, or to end the program. Where it isn't,
 * emitWarning raises its error when the warning is reported. Whoever calls
 * without saying so (a listener's caller in the runtime) says no.
 *
 * Only a module with such a call has any of this (`checkedBefore`). Once every
 * runtime call is checked nothing can be left pending, and it can go.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { Code } from "../../code.js";
import { I32 } from "../../module.js";
import { nodeThrows, RUNTIME_THROWS, SWITCHED_ALONE } from "../../../shared/runtime-throws.js";
import { THROWS } from "../../../shared/runtime-throws/entry.js";
import type { WExpr, WStmt } from "../../smb/wir.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

/** How a call is checked: not at all, for a pending exception, or for its
 * callee's having been left by an error. */
export type CalleeCheck = "none" | "pending" | "unwound";

export const errorsUnwoundPart = {
  /** `%w.unwound`: was the function that returned last left by an error of
   * SWITCHED_ALONE's? */
  unwoundG(): number {
    this.unwoundGlobal ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
    return this.unwoundGlobal;
  },

  /** `%w.unwound` = `value`; nothing in a module without it. */
  emitUnwound(c: Code, value: 0 | 1): void {
    if (this.checkedBefore === null) return;
    c.i32Const(value);
    c.globalSet(this.unwoundG());
  },

  heardG(): number {
    this.heardGlobal ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
    return this.heardGlobal;
  },

  /** `%w.heard` = `value`; nothing in a module without it. */
  emitHeard(c: Code, value: 0 | 1): void {
    if (this.checkedBefore === null) return;
    c.i32Const(value);
    c.globalSet(this.heardG());
  },

  /** A function's start: takes what its caller said, for itself alone. */
  emitTakeHeard(): void {
    if (this.checkedBefore === null) return;
    const { code, fn } = this.fn;
    if (this.mayThrow.has(fn.name)) {
      this.fn.heard = this.acquireScratch(I32); // kept until the function ends
      code.globalGet(this.heardG());
      code.localSet(this.fn.heard);
    }
    this.emitHeard(code, 0);
  },

  /** Pushes i32: is an error raised here certain to be handled, or to end the
   * program as an uncaught one? */
  pushHeard(): void {
    const { code, fn, catches, heard } = this.fn;
    if (catches > 0 || fn.name === this.mod.entry) code.i32Const(1);
    else if (heard === null) code.i32Const(0);
    else code.localGet(heard);
  },

  /** Does whatever a `catch` body does stay in it? Not if it may throw: the
   * error it raises goes where the caught one would have gone. Printing is
   * taken not to throw. */
  handlesAll(body: readonly WStmt[]): boolean {
    const mayThrow = (n: unknown): boolean => {
      if (Array.isArray(n)) return n.some(mayThrow);
      if (n === null || typeof n !== "object") return false;
      const r = n as Record<string, unknown>;
      switch (r["kind"]) {
        case "throw":
        case "rethrow":
          return true;
        case "call":
          if (this.mayThrow.has(r["callee"] as string)) return true;
          break;
        case "new":
          if (this.mayThrow.has(`%${r["className"] as string}.constructor`)) return true;
          break;
        case "newValue":
          return true;
        case "virtualCall":
          if (this.mayThrowMethods.has(r["method"] as string)) return true;
          break;
        case "callValue":
          if (this.mayThrowIndirect) return true;
          break;
        case "libCall":
          if (!/^(insp|console)\./.test(r["fn"] as string) && nodeThrows(n as { kind: string })) return true;
          break;
      }
      return Object.keys(r).some((k) => k !== "loc" && k !== "type" && mayThrow(r[k]));
    };
    return !mayThrow(body);
  },

  /** A runtime call that has its check right behind it (THROWS) may tell the
   * function of the program it runs what holds here. An argument that calls
   * one takes the word away again, which errs on the safe side. */
  tellsHeard(e: WExpr | WStmt): boolean {
    return this.checkedBefore !== null && e.kind === "libCall" && RUNTIME_THROWS[e.fn] === THROWS && !SWITCHED_ALONE.has(e.fn);
  },

  checkOfFunction(name: string): CalleeCheck {
    if (!this.mayThrow.has(name)) return "none";
    return this.checkedBefore === null || this.checkedBefore.fns.has(name) ? "pending" : "unwound";
  },

  /** A virtual call: any class's method of that name. */
  checkOfMethod(method: string): CalleeCheck {
    if (!this.mayThrowMethods.has(method)) return "none";
    return this.checkedBefore === null || this.checkedBefore.methods.has(method) ? "pending" : "unwound";
  },

  /** A call through a function value: any function there is a closure of. */
  checkOfValue(): CalleeCheck {
    if (!this.mayThrowIndirect) return "none";
    return this.checkedBefore === null || this.checkedBefore.indirect ? "pending" : "unwound";
  },

  /** Right before the call: tells the callee whether it is heard. One that
   * isn't a function of the program (a promise's resolver) leaves
   * `%w.unwound` as it finds it. */
  emitBeforeCallee(check: CalleeCheck): void {
    if (this.checkedBefore === null || check === "none") return;
    const { code } = this.fn;
    if (check === "unwound") this.emitUnwound(code, 0);
    this.pushHeard();
    code.globalSet(this.heardG());
  },

  /** Right after it. */
  emitCalleeCheck(check: CalleeCheck): void {
    if (check !== "none") this.emitHeard(this.fn.code, 0);
    if (check === "pending") this.emitPendingCheck();
    if (check !== "unwound") return;
    const { name } = this.fn.fn;
    this.pendingChecks.set(name, (this.pendingChecks.get(name) ?? 0) + 1);
    this.pushThrown(this.fn.code, check);
    this.openIf();
    this.emitUnwind(true);
    this.close();
  },

  /** Pushes i32: did the function just called end in an exception? Something
   * is pending in both cases: a function of the runtime may have called one
   * of the program's and dealt with its error, which leaves `%w.unwound` 1. */
  pushThrown(c: Code, check: "pending" | "unwound"): void {
    c.globalGet(this.exc().kindG);
    if (check === "pending") return;
    c.i32Const(0);
    c.i32Ne();
    c.globalGet(this.unwoundG());
    c.i32And();
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    unwoundG: (typeof errorsUnwoundPart)["unwoundG"];
    emitUnwound: (typeof errorsUnwoundPart)["emitUnwound"];
    checkOfFunction: (typeof errorsUnwoundPart)["checkOfFunction"];
    checkOfMethod: (typeof errorsUnwoundPart)["checkOfMethod"];
    checkOfValue: (typeof errorsUnwoundPart)["checkOfValue"];
    heardG: (typeof errorsUnwoundPart)["heardG"];
    emitHeard: (typeof errorsUnwoundPart)["emitHeard"];
    emitTakeHeard: (typeof errorsUnwoundPart)["emitTakeHeard"];
    pushHeard: (typeof errorsUnwoundPart)["pushHeard"];
    handlesAll: (typeof errorsUnwoundPart)["handlesAll"];
    tellsHeard: (typeof errorsUnwoundPart)["tellsHeard"];
    emitBeforeCallee: (typeof errorsUnwoundPart)["emitBeforeCallee"];
    emitCalleeCheck: (typeof errorsUnwoundPart)["emitCalleeCheck"];
    pushThrown: (typeof errorsUnwoundPart)["pushThrown"];
  }
}
