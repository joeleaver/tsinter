/* Assembler part: values parsed for a dynamic call (GH #1056, SEMANTICS.md
 * S115's ambient-global note).
 *
 * A call marked `viewResult: "orNew"` takes back the callee's answer as its
 * declared type. Parsed JSON is no view of that type, but when nothing else
 * holds it the typed value can be built from it, unseen. IrModule.newResults lists
 * the functions that answer only such values; which one answered is known
 * only as the program runs, so two module globals carry a NOTE from the
 * function's return to the call:
 *
 *   - A listed function entered with a closure (as every function box
 *     enters it) notes its result and that closure as it returns.
 *   - A marked call clears the note before it invokes its callee, and
 *     approves it afterwards only when the closure is the callee's own and
 *     the value is the very answer the call got. An approved note is the
 *     value with a null closure; anything else clears it. So a function
 *     that keeps what another one parsed, and answers it, approves nothing:
 *     the note names the other one. After a throw the call has no answer,
 *     and the note goes too. (Two locks are doubled: a listed function notes
 *     at every return, so no older note of the callee is left to clear
 *     first, and the exit compares the value again.) A call marked only
 *     `viewResult` approves nothing and clears the note.
 *   - The exit of the call's result, which comes directly after it, takes
 *     the note and clears it.
 *
 * An approved value is built as the slot's type when it fits exactly
 * (dyn/misfit.ts); when it does not, the stop names where.
 *
 * Programs without IrModule.newResults emit none of this.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr } from "../../../../ir/nodes.js";
import type { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import { DK, DYN_KIND, EQ_HEAP } from "../../dynb/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

const EQ_REF: ValType = { kind: "ref", nullable: true, typeIndex: EQ_HEAP };

type Unview = Extract<IrExpr, { kind: "jsUnview" }>;

export const newResultsPart = {
  /** The noted value, or null. */
  newValueGlobal(): number {
    const t = this.dyn.dynT();
    this.newValueG ??= this.mb.addGlobal(this.dyn.dynRef(), true, (w) => {
      w.u8(0xd0); // ref.null $dyn
      w.sleb(t);
    });
    return this.newValueG;
  },

  /** The closure of the function that noted it; null for no note, and for
   * an approved one. */
  newMakerGlobal(): number {
    this.newMakerG ??= this.mb.addGlobal(EQ_REF, true, (w) => {
      w.u8(0xd0); // ref.null eq
      w.sleb(EQ_HEAP);
    });
    return this.newMakerG;
  },

  /** Clears the noted value. */
  emitDropNewValue(c: Code): void {
    c.refNull(this.dyn.dynT());
    c.globalSet(this.newValueGlobal());
  },

  /** A return of the current function, its value on the stack: noted when
   * the function is a listed one entered with its closure. (A direct call
   * passes none, and is no call the note could be for.) */
  emitNoteNewValue(): void {
    const listed = this.mod.newResults;
    if (listed === undefined) return;
    this.newResultFnsMemo ??= new Set(listed.fns);
    if (!this.newResultFnsMemo.has(this.fn.fn.name)) return;
    const c = this.fn.code;
    const dynRef = this.dyn.dynRef();
    const v = this.acquireScratch(dynRef);
    c.localSet(v);
    c.localGet(0);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(v);
    c.globalSet(this.newValueGlobal());
    c.localGet(0);
    c.globalSet(this.newMakerGlobal());
    c.end();
    c.localGet(v);
    this.releaseScratch(dynRef, v);
  },

  /** A marked call: `invoke` emits it into the current function's code `c`,
   * leaving its answer; `callee` as emitAskingView's, null also for a call
   * that takes no new value. */
  emitTakingNewValue(c: Code, callee: number | null, invoke: () => void): void {
    if (this.mod.newResults === undefined) {
      invoke();
      return;
    }
    const clear = (): void => {
      this.emitDropNewValue(c);
      c.refNull(EQ_HEAP);
      c.globalSet(this.newMakerGlobal());
    };
    if (callee === null) {
      invoke();
      clear();
      return;
    }
    const dyn = this.dyn;
    const dynRef = dyn.dynRef();
    const target = this.acquireScratch(EQ_REF);
    const answer = this.acquireScratch(dynRef);
    this.pushCalleeClosure(c, callee);
    c.localSet(target);
    clear();
    invoke();
    c.localSet(answer);
    c.globalGet(this.newMakerGlobal());
    c.refIsNull();
    c.i32Eqz();
    c.globalGet(this.newMakerGlobal());
    c.localGet(target);
    c.refEq();
    c.i32And();
    c.globalGet(this.newValueGlobal());
    c.localGet(answer);
    c.refEq();
    c.i32And();
    c.ifResult(I32);
    // Only an object or a list has an identity to lose.
    c.localGet(answer);
    c.structGet(dyn.dynT(), DYN_KIND);
    c.i32Const(DK.OBJ);
    c.i32Eq();
    c.localGet(answer);
    c.structGet(dyn.dynT(), DYN_KIND);
    c.i32Const(DK.ARR);
    c.i32Eq();
    c.i32Or();
    c.else_();
    c.i32Const(0);
    c.end();
    c.i32Eqz();
    c.ifVoid();
    this.emitDropNewValue(c);
    c.end();
    c.refNull(EQ_HEAP);
    c.globalSet(this.newMakerGlobal());
    c.localGet(answer);
    this.releaseScratch(dynRef, answer);
    this.releaseScratch(EQ_REF, target);
  },

  /** An own-view exit's entry, its value in local `d`: takes the note into
   * a local (its index), 1 when it is approved and names `d`. Null in a
   * program without notes, and for an exit of another kind. */
  emitTakeNewValue(e: Unview, d: number): number | null {
    if (this.mod.newResults === undefined || (e.type.kind !== "record" && e.type.kind !== "array")) return null;
    const c = this.fn.code;
    const approved = this.acquireScratch(I32);
    c.globalGet(this.newMakerGlobal());
    c.refIsNull();
    c.globalGet(this.newValueGlobal());
    c.localGet(d);
    c.refEq();
    c.i32And();
    c.localSet(approved);
    this.emitDropNewValue(c);
    return approved;
  },

  /** Inside the innermost open block, whose result `vt` is the exit's: when
   * `approved`, leaves it with the typed value built from `d`, or ends the
   * program where `d` does not fit the type. Falls through otherwise. */
  emitNewValueExit(d: number, approved: number, e: Unview, vt: ValType): void {
    if (e.takesNew === undefined || this.mod.newResults?.types.includes(e.typeKey) !== true) return;
    const misfit = this.dynMisfitHelper(e.type, e.loc);
    const build = this.dynCheckHelper(e.type, e.loc);
    if (misfit === null || build === null) return;
    const c = this.fn.code;
    const exit = this.fn.depth - 1;
    const where = this.acquireScratch(this.strRef);
    c.localGet(approved);
    this.openIf();
    c.localGet(d);
    c.refNull(this.dyn.pathT());
    c.call(misfit);
    c.localTee(where);
    c.refIsNull();
    this.openIfResult(vt);
    c.localGet(d);
    c.refNull(this.dyn.pathT());
    c.call(build);
    c.else_();
    this.emitFenceFatal(c, (x) => {
      // (An approved value is an object or a list: `typeof` "object".)
      this.pushStrLitInto(x, `Cannot store object into ${e.takesNew}: it was parsed for this call, but does not fit the type exactly: `);
      x.localGet(where);
      x.call(this.concatHelper());
      this.pushStrLitInto(x, " (SEMANTICS.md S115)");
      x.call(this.concatHelper());
    });
    this.close();
    this.brTo(exit, false);
    this.close();
    this.releaseScratch(this.strRef, where);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    newValueGlobal: (typeof newResultsPart)["newValueGlobal"];
    newMakerGlobal: (typeof newResultsPart)["newMakerGlobal"];
    emitDropNewValue: (typeof newResultsPart)["emitDropNewValue"];
    emitNoteNewValue: (typeof newResultsPart)["emitNoteNewValue"];
    emitTakingNewValue: (typeof newResultsPart)["emitTakingNewValue"];
    emitTakeNewValue: (typeof newResultsPart)["emitTakeNewValue"];
    emitNewValueExit: (typeof newResultsPart)["emitNewValueExit"];
  }
}
