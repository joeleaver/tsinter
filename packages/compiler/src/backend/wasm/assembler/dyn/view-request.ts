/* Assembler part: the view request of a dynamic call (GH #713).
 *
 * A compiled function boxed into the dynamic world answers with a COPY of a
 * typed-composite result (dyn/fn-boundary.ts), which the frontend accepts
 * only where no dynamic reader could tell it from the original. A call
 * marked `viewResult` (a use of an ambient global, ambient-globals.ts) takes
 * its result back into typed storage by reference, so it needs the result's
 * live view. The thunk is per signature and serves both kinds of caller;
 * the caller says which it is in one module flag:
 *
 *   - the call site raises it after its arguments are evaluated, directly
 *     before the invocation, and lowers it directly after, so no other code
 *     of the caller runs under it;
 *   - every function thunk takes it (reads and lowers it) on entry, before
 *     its parameter checks and its body, so a call the function makes
 *     itself starts without it.
 *
 * A callee that is no thunk (a builtin running a compiled callback) can
 * leave it for the callback's thunk: that answers the live view, the object
 * Node would hand over, where it would have copied.
 *
 * Programs without IrModule.viewResults emit none of this.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { Code } from "../../code.js";
import { I32 } from "../../module.js";
import type { WalkerCtx } from "../state.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const viewRequestPart = {
  viewRequestGlobal(): number {
    this.viewRequestG ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
    return this.viewRequestG;
  },

  /** `invoke` emits one dynamic call whose operands are already in place
   * (it runs no other program code); `asks` is the call's `viewResult`. */
  emitAskingView(c: Code, asks: true | undefined, invoke: () => void): void {
    if (asks !== true || this.mod.viewResults === undefined) {
      invoke();
      return;
    }
    c.i32Const(1);
    c.globalSet(this.viewRequestGlobal());
    invoke();
    c.i32Const(0);
    c.globalSet(this.viewRequestGlobal());
  },

  /** A thunk's entry: takes the request into a local (its index), or
   * answers -1 in a program where no call makes one. */
  emitTakeViewRequest(w: WalkerCtx): number {
    if (this.mod.viewResults === undefined) return -1;
    const asked = this.wlocal(w, I32);
    w.c.globalGet(this.viewRequestGlobal());
    w.c.localSet(asked);
    w.c.i32Const(0);
    w.c.globalSet(this.viewRequestGlobal());
    return asked;
  },

  /** Calls a frontend-built, capture-free helper function by name: the
   * uniform ABI's null closure, then the arguments `pushArgs` leaves. */
  callLiftedHelper(c: Code, name: string, pushArgs: (c: Code) => void): void {
    const fn = this.funcByName.get(name);
    const idx = this.funcIndexByName.get(name);
    if (fn === undefined || idx === undefined) throw new Error(`emitter bug: the helper ${name} is not emitted`);
    c.refNull(this.fnClosPair(fn).clos);
    pushArgs(c);
    c.call(idx);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    viewRequestGlobal: (typeof viewRequestPart)["viewRequestGlobal"];
    emitAskingView: (typeof viewRequestPart)["emitAskingView"];
    emitTakeViewRequest: (typeof viewRequestPart)["emitTakeViewRequest"];
    callLiftedHelper: (typeof viewRequestPart)["callLiftedHelper"];
  }
}
