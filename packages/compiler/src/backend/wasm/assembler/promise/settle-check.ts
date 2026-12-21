/* Assembler part: what a promise is resolved with is asked for a `then`
 * (SEMANTICS.md S083, IrModule.settleChecks; frontend/lowering/thenables/
 * settle-points.ts).
 *
 * Every place that writes a value of a program type into a promise goes
 * through here: an async function's return (stmt/seams.ts), the resolve
 * functions (promise/constructor.ts), `Promise.resolve` (expr/chains-
 * async.ts), and the reaction of a Promise.race entry (promise/race.ts). The
 * helper answers the value, or ends the program by name; it never throws.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrType, SrcLoc } from "../../../../ir/nodes.js";
import { typeKey } from "../../../../ir/nodes.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";
import type { Code } from "../../code.js";
import type { WExpr } from "../../smb/wir.js";

export const promiseSettleCheckPart = {
  /** The helper for a value of `t`, or null: none can have a `then`. A type
   * the frontend did not judge refuses by name. */
  settleCheckOf(t: IrType, loc: SrcLoc | undefined): string | null {
    const checks = this.mod.settleChecks;
    if (checks === undefined || (t.kind !== "record" && t.kind !== "object" && t.kind !== "union")) return null;
    const helper = checks[typeKey(t)];
    if (helper === undefined) this.refuse(`promise:settle-unjudged:${t.kind}`, loc);
    return helper ?? null;
  },

  /** `v`, checked, where a promise is about to be resolved with it. */
  settled(v: WExpr | null, loc: SrcLoc): WExpr | null {
    const helper = v === null ? null : this.settleCheckOf(v.type, loc);
    return v === null || helper === null ? v : { kind: "call", callee: helper, args: [v], type: v.type, loc } as WExpr;
  },

  /** The same over the value `push` leaves on the stack of a raw body. */
  pushSettled(c: Code, t: IrType, push: () => void, loc: SrcLoc | undefined): void {
    const helper = this.settleCheckOf(t, loc);
    if (helper !== null) c.refNull(this.fnClosPair(this.funcByName.get(helper)!).clos);
    push();
    if (helper !== null) c.call(this.funcIndexByName.get(helper)!);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    settleCheckOf: (typeof promiseSettleCheckPart)["settleCheckOf"];
    settled: (typeof promiseSettleCheckPart)["settled"];
    pushSettled: (typeof promiseSettleCheckPart)["pushSettled"];
  }
}
