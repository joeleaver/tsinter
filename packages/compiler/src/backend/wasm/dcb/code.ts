/* DcBuilder part: the inline code helpers: undefined and null values, a
 * dyn value's kind, the pending exception (test, early return,
 * snapshot and restore), vector reads and the not-a-function
 * argument error.
 *
 * Installed on DcBuilder.prototype by installPart (dc.ts). */
import { Code } from "../code.js";
import { DYN_KIND, DYN_REF } from "../dynb/layout.js";
import type { ValType } from "../module.js";
import type { DcBuilder } from "../dc.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dcCodePart = {
  undef(c: Code): void {
    c.globalGet(this.dyn.undefinedGlobal());
  },

  kindOf(c: Code, local: number): void {
    c.localGet(local);
    c.structGet(this.dyn.dynT(), DYN_KIND);
  },

  pending(c: Code): void {
    c.globalGet(this.deps.exc().kindG);
  },

  /** if (pending) return <dummy>; */
  returnIfPending(c: Code, dummy: ((c: Code) => void) | null): void {
    this.pending(c);
    c.ifVoid();
    if (dummy !== null) dummy(c);
    c.return_();
    c.end();
  },

  nullDyn(c: Code): void {
    c.refNull(this.dyn.dynT());
  },

  newVec(c: Code): void {
    c.f64Const(0);
    c.call(this.deps.vecNewLen());
  },

  /** Element `i` of the vector in `vecLocal`, undefined past its end. */
  argAt(c: Code, vecLocal: number, i: number): void {
    this.dyn.arrLen(c, (x) => x.localGet(vecLocal));
    c.i32Const(i);
    c.i32GtS();
    c.ifResult(this.dynRef);
    this.dyn.arrOwn(c, (x) => x.localGet(vecLocal), (x) => x.i32Const(i), "arg");
    c.else_();
    this.undef(c);
    c.end();
  },

  /** Snapshot the pending exception into a caught struct and clear the
   * cell; leaves the snapshot on the stack. */
  snap(c: Code): void {
    const exc = this.deps.exc();
    c.globalGet(exc.kindG);
    c.globalGet(exc.f64G);
    c.globalGet(exc.refG);
    c.globalGet(exc.preG);
    c.structNew(exc.caughtT);
    this.deps.cellClear(c);
  },

  snapRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.deps.exc().caughtT };
  },

  /** Re-raise the snapshot in `local` into the cell (kind last). */
  restore(c: Code, local: number): void {
    const exc = this.deps.exc();
    c.localGet(local);
    c.structGet(exc.caughtT, 1);
    c.globalSet(exc.f64G);
    c.localGet(local);
    c.structGet(exc.caughtT, 2);
    c.globalSet(exc.refG);
    c.localGet(local);
    c.structGet(exc.caughtT, 3);
    c.globalSet(exc.preG);
    c.localGet(local);
    c.structGet(exc.caughtT, 0);
    c.globalSet(exc.kindG);
  },

  /** ERR_INVALID_ARG_TYPE for a non-function `argName` argument (Node's
   * validateFunction): `The "<argName>" argument must be of type
   * function. Received ...`. */
  throwNotFunctionArg(c: Code, argName: string, valueLocal: number): void {
    this.deps.setCellError(
      c,
      "%TypeError",
      "TypeError",
      (x) => {
        this.deps.lit(x, `The "${argName}" argument must be of type function. Received `);
        x.localGet(valueLocal);
        x.call(this.dyn.specificType());
        x.call(this.deps.concat());
      },
      "ERR_INVALID_ARG_TYPE",
    );
  },

  /** Vector payload of a dyn ARR box on the stack (the IR's rest
   * argument lists are dynArrLit values). */
  vecOf(c: Code): void {
    c.structGet(this.dyn.dynT(), DYN_REF);
    c.refCast(this.deps.vec().struct);
  },
} satisfies ThisType<DcBuilder> & PartMethods;

declare module "../dc.js" {
  interface DcBuilder {
    undef: (typeof dcCodePart)["undef"];
    kindOf: (typeof dcCodePart)["kindOf"];
    pending: (typeof dcCodePart)["pending"];
    returnIfPending: (typeof dcCodePart)["returnIfPending"];
    nullDyn: (typeof dcCodePart)["nullDyn"];
    newVec: (typeof dcCodePart)["newVec"];
    argAt: (typeof dcCodePart)["argAt"];
    snap: (typeof dcCodePart)["snap"];
    snapRef: (typeof dcCodePart)["snapRef"];
    restore: (typeof dcCodePart)["restore"];
    throwNotFunctionArg: (typeof dcCodePart)["throwNotFunctionArg"];
    vecOf: (typeof dcCodePart)["vecOf"];
  }
}
