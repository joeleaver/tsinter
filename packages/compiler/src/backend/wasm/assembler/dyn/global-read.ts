/* Assembler part: a read of an ambient global in one lookup (GH #1416).
 *
 * The frontend reads one as `"k" in globalThis ? globalThis.k : <not
 * defined>` (lowering/ambient-globals.ts globalRead), and `typeof k` alike.
 * Both halves are the same member lookup (hasKey and keyGet over
 * memberLookup, dynb/linked-objects.ts), so it runs once here: no member is
 * the second arm, and a member is the value the read answers, a getter
 * called.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr } from "../../../../ir/nodes.js";
import type { ValType } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

type Ternary = Extract<WExpr, { kind: "ternary" }>;
interface GlobalRead {
  recv: IrExpr;
  name: string;
  crossing: boolean;
  typeOf: boolean;
}

function isGlobalThis(e: WExpr): boolean {
  if (e.kind !== "libCall" || e.fn !== "om.builtinValue") return false;
  const which = e.args[0];
  return which?.kind === "strLit" && which.value === "globalThis";
}

export const dynGlobalReadPart = {
  /** The read of a global `e` is, or null for any other conditional. A name
   * the prototype tables or a special member cover keeps its own reads
   * (emitDynGetProp). */
  globalReadOf(e: Ternary): GlobalRead | null {
    const cond = e.cond as WExpr;
    if (cond.kind !== "libCall" || cond.fn !== "dyn.hasKey") return null;
    const [recv, key] = cond.args;
    if (recv?.kind !== "dynFromJsval" || !isGlobalThis(recv.value as WExpr) || key?.kind !== "strLit") return null;
    let read = e.then as WExpr;
    const typeOf = read.kind === "jsOp" && read.op === "typeof";
    if (read.kind === "jsOp" && typeOf) read = read.args[0]! as WExpr;
    if (read.kind !== "jsOp" || read.op !== "getProp" || read.name !== key.value || !isGlobalThis(read.args[0]! as WExpr)) return null;
    if (read.name === "length" || !this.plainPropName(read.name)) return null;
    return { recv, name: read.name, crossing: read.crossing === true, typeOf };
  },

  /** Emits `g`, of wasm type `t`; `absent` emits the arm of a name nothing
   * defined. */
  emitGlobalRead(g: GlobalRead, t: ValType, absent: () => void): void {
    const code = this.fn.code;
    const dyn = this.dyn;
    const dynRef = dyn.dynRef();
    const d = this.acquireScratch(dynRef);
    const m = this.acquireScratch(dynRef);
    this.walkExpr(g.recv);
    code.localSet(d);
    dyn.objPayload(code, (c) => c.localGet(d));
    this.pushStrLitInto(code, g.name);
    code.call(dyn.memberLookup());
    code.localTee(m);
    code.refIsNull();
    this.openIfResult(t);
    absent();
    code.else_();
    if (g.crossing && this.marksForCrossing()) {
      code.i32Const(1);
      code.globalSet(this.crossingBegunGlobal());
    }
    if (dyn.accessorsLive) {
      code.localGet(d);
      code.localGet(m);
      code.call(dyn.memberValue());
      this.emitPendingCheck();
    } else {
      code.localGet(m);
    }
    if (g.typeOf) code.call(dyn.typeOf());
    this.close();
    this.releaseScratch(dynRef, m);
    this.releaseScratch(dynRef, d);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    globalReadOf: (typeof dynGlobalReadPart)["globalReadOf"];
    emitGlobalRead: (typeof dynGlobalReadPart)["emitGlobalRead"];
  }
}
