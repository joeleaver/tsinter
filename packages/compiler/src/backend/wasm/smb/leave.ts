/* FunctionLowering part: `return p` of a promise inside a try. JavaScript
 * leaves the try with the promise itself: the finally blocks run at once, no
 * catch sees its rejection, and the function's own promise is resolved with
 * it when the body is over. So the return is parted where the promise is in
 * hand (adoption.ts), and the rest, which awaits it, runs in states no try
 * protects.
 *
 * Installed on FunctionLowering.prototype by installPart (function-lowering.ts). */
import type { IrExpr, IrStmt, SrcLoc } from "../../../ir/nodes.js";
import { DYN, F64 } from "../../../ir/nodes.js";
import { partAdoption } from "./adoption.js";
import { DISPATCH_LABEL, LEAVE_LABEL, PENDING_ANY_FIELD, PENDING_KIND_FIELD, PENDING_LEAVE, PENDING_LEAVE_FIELD, STATE_FIELD } from "./frame-names.js";
import { type TypedDynResolution, isTypedDynResolution } from "../assembler/state.js";
import type { FunctionLowering } from "./function-lowering.js";
import type { WStmt } from "./wir.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

type Block = Extract<IrStmt, { kind: "block" }>;

export const smbLeavePart = {
  /** A statement of a try that adopts a returned promise, parted: what takes
   * the promise, then a LEAVE_LABEL block that resolves the function with it.
   * `finish` makes the block's statements from the value. Null outside a try
   * and for any other statement. */
  hoistLeave(this: FunctionLowering, value: IrExpr, loc: SrcLoc, finish: (value: IrExpr) => IrStmt[]): IrStmt[] | null {
    const parted = this.tryDepth > 0 ? partAdoption(value) : null;
    if (parted === null) return null;
    return [
      ...this.hoistStmt(parted.take),
      { kind: "block", body: this.hoistList(finish(parted.value)), labels: [LEAVE_LABEL], loc },
    ];
  },

  /** The statements a try protects, hoisted: its body, and its catch body if
   * it has a finally. */
  hoistProtected(this: FunctionLowering, body: IrStmt[]): IrStmt[] {
    this.tryDepth++;
    const out = this.hoistList(body);
    this.tryDepth--;
    return out;
  },

  /** Lower a LEAVE_LABEL block into states of its own, outside every open
   * region, and go there from `cur` by way of the finally blocks. */
  lowerLeave(this: FunctionLowering, s: Block, cur: number): null {
    const handlers = this.regions.splice(0);
    const finallys = this.finallyRegions.splice(0);
    const leave = this.newState();
    this.lowerList(s.body, leave); // ends in a return
    this.regions.push(...handlers);
    this.finallyRegions.push(...finallys);
    const entry = this.finallyOf[cur] ?? -1;
    if (entry < 0) {
      this.emit(cur, ...this.goto(leave));
      return null;
    }
    this.pendingFields();
    if (!this.pendingLeaveAdded) {
      this.pendingLeaveAdded = true;
      this.frameFields.push({ name: PENDING_LEAVE_FIELD, type: F64 });
    }
    this.emit(cur, this.set(PENDING_LEAVE_FIELD, this.num(leave)), this.set(PENDING_KIND_FIELD, this.num(PENDING_LEAVE)), ...this.goto(entry));
    return null;
  },

  /** Does `return value` in `cur` leave through a finally with an `any` that
   * may be a promise? Its cast to the result type then waits for the leave. */
  leavesWithAny(this: FunctionLowering, value: IrExpr | null, cur: number): value is TypedDynResolution {
    return this.genType === null && (this.finallyOf[cur] ?? -1) >= 0 && isTypedDynResolution(value);
  },

  lowerAnyLeave(this: FunctionLowering, value: TypedDynResolution, cur: number): null {
    if (!this.pendingAnyAdded) {
      this.pendingAnyAdded = true;
      this.frameFields.push({ name: PENDING_ANY_FIELD, type: DYN });
    }
    this.emit(cur, this.set(PENDING_ANY_FIELD, value.value));
    const cast = { ...value, value: this.get(PENDING_ANY_FIELD, value.value.type) } as IrExpr;
    return this.lowerLeave({ kind: "block", body: [{ kind: "return", value: cast, loc: value.loc }], labels: [LEAVE_LABEL], loc: value.loc }, cur);
  },

  /** A finally's end, `state`, with a leave pending: on to the next finally
   * out, or to the leave's own states. */
  resumeLeave(this: FunctionLowering, state: number): WStmt[] {
    const outer = this.finallyOf[state] ?? -1;
    if (outer >= 0) return this.goto(outer);
    return [this.set(STATE_FIELD, this.get(PENDING_LEAVE_FIELD, F64)), { kind: "continue", label: DISPATCH_LABEL, loc: this.loc }];
  },
} satisfies ThisType<FunctionLowering> & PartMethods;

declare module "./function-lowering.js" {
  interface FunctionLowering {
    hoistLeave: (typeof smbLeavePart)["hoistLeave"];
    hoistProtected: (typeof smbLeavePart)["hoistProtected"];
    lowerLeave: (typeof smbLeavePart)["lowerLeave"];
    leavesWithAny: (typeof smbLeavePart)["leavesWithAny"];
    lowerAnyLeave: (typeof smbLeavePart)["lowerAnyLeave"];
    resumeLeave: (typeof smbLeavePart)["resumeLeave"];
  }
}
