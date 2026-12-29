/* Assembler part: the view request of a dynamic call (GH #713).
 *
 * A compiled function boxed into the dynamic world answers with a COPY of a
 * typed-composite result (dyn/fn-boundary.ts), which the frontend accepts
 * only where no dynamic reader could tell it from the original. A call
 * marked `viewResult` (a use of an ambient global, ambient-globals.ts) takes
 * its result back into typed storage by reference, so it needs the result's
 * live view. The thunk is per signature and serves both kinds of caller, so
 * the request names the one function it is for: a module global holds the
 * closure of the call's callee (the identity of a JS function value, as
 * dynb/equality.ts compares them), or null.
 *
 *   - The call site sets it after its callee is read and its arguments are
 *     evaluated, directly before the invocation, and clears it directly
 *     after, so no other code of the caller runs under it. A callee that is
 *     no function box, or one read only inside the invocation (invoke's own
 *     lookup), posts no request: its result comes back as the copy.
 *   - Every function thunk takes the request on entry, before its
 *     parameter checks and its body: it answers the view only when the
 *     request names its own closure, and clears it either way.
 *
 * So the view goes only to the function the call targets, entered as that
 * call. A callee that is a builtin or host function posts its own closure
 * (or none), which no compiled callback it runs has: the first thunk it
 * enters clears the request and answers its caller the copy, as to any
 * dynamic caller (a builtin may store anything in a copy, where a write of
 * another type into a view stops with S115). A call the callee makes
 * itself, an ambient call included, starts after the take: it posts its
 * own request or none. Errors are pending values, not unwinding, so a
 * throw returns through the clear after the invocation. A trap does not
 * return at all, but it ends the program, so no later call can see the
 * stale request. If traps ever become catchable, the clear must move into
 * a finally around the invocation.
 *
 * Programs without IrModule.viewResults emit none of this. The same calls
 * may take a value parsed for them (dyn/new-results.ts).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import { DYN_REF, EQ_HEAP, FN_CLOS } from "../../dynb/layout.js";
import type { WalkerCtx } from "../state.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

const EQ_REF: ValType = { kind: "ref", nullable: true, typeIndex: EQ_HEAP };

export const viewRequestPart = {
  /** The request: the closure of the callee asked for its result's view,
   * or null. */
  viewRequestGlobal(): number {
    this.viewRequestG ??= this.mb.addGlobal(EQ_REF, true, (w) => {
      w.u8(0xd0); // ref.null eq
      w.sleb(EQ_HEAP);
    });
    return this.viewRequestG;
  },

  /** `invoke` emits one dynamic call whose operands are already in place
   * (it runs no other program code); `asks` is the call's `viewResult`,
   * `callee` the local holding the callee box the call runs (null: the
   * call reads its callee itself, and asks nothing). */
  emitAskingView(c: Code, asks: true | "orNew" | undefined, callee: number | null, invoke: () => void): void {
    if (asks === undefined) {
      invoke();
      return;
    }
    this.emitTakingNewValue(c, asks === "orNew" ? callee : null, () => {
      if (callee === null || this.mod.viewResults === undefined) {
        invoke();
        return;
      }
      this.pushCalleeClosure(c, callee);
      c.globalSet(this.viewRequestGlobal());
      invoke();
      c.refNull(EQ_HEAP);
      c.globalSet(this.viewRequestGlobal());
    });
  },

  /** The closure of the callee box in local `callee` when it is a function
   * box (only a FUNC box holds a $dynFn payload), else null. */
  pushCalleeClosure(c: Code, callee: number): void {
    const dyn = this.dyn;
    c.localGet(callee);
    c.refIsNull();
    c.ifResult(EQ_REF);
    c.refNull(EQ_HEAP);
    c.else_();
    c.localGet(callee);
    c.structGet(dyn.dynT(), DYN_REF);
    c.refTest(dyn.fnT());
    c.ifResult(EQ_REF);
    dyn.fnPayload(c, (x) => x.localGet(callee));
    c.structGet(dyn.fnT(), FN_CLOS);
    c.else_();
    c.refNull(EQ_HEAP);
    c.end();
    c.end();
  },

  /** A thunk's entry (its closure in local 0): takes the request into a
   * local (its index), 1 when it names this closure, or answers -1 in a
   * program where no call makes one. */
  emitTakeViewRequest(w: WalkerCtx): number {
    if (this.mod.viewResults === undefined) return -1;
    const c = w.c;
    const g = this.viewRequestGlobal();
    const asked = this.wlocal(w, I32);
    c.globalGet(g);
    c.refIsNull();
    c.i32Eqz();
    c.globalGet(g);
    c.localGet(0);
    c.refEq();
    c.i32And();
    c.localSet(asked);
    c.refNull(EQ_HEAP);
    c.globalSet(g);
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
    pushCalleeClosure: (typeof viewRequestPart)["pushCalleeClosure"];
    emitTakeViewRequest: (typeof viewRequestPart)["emitTakeViewRequest"];
    callLiftedHelper: (typeof viewRequestPart)["callLiftedHelper"];
  }
}
