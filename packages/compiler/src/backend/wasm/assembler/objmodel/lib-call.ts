/* Assembler part: the om.* libCalls (objmodel.ts, units U3 + U4) and
 * the thunk builder they share.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { Code } from "../../code.js";
import type { ValType } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const objmodelLibCallPart = {
  /** Units U3 + U4: the `om.*` libCalls (objmodel.ts). */
  emitObjModelLibCall(e: Extract<WExpr, { kind: "libCall" }>): void {
    const code = this.fn.code;
    const om = this.dyn.om;
    const walk = (): void => {
      for (const a of e.args) this.walkExpr(a);
    };
    switch (e.fn) {
      case "om.defineProperty":
        walk();
        code.call(om.defineProperty());
        break;
      case "om.defineProperties":
        walk();
        code.call(om.defineProperties());
        break;
      case "om.getOwnPropertyDescriptor":
        walk();
        code.call(om.getOwnPropertyDescriptor());
        break;
      case "om.getOwnPropertyDescriptors":
        walk();
        code.call(om.getOwnPropertyDescriptors());
        break;
      case "om.getOwnPropertyNames":
        walk();
        code.call(om.ownNames());
        break;
      case "om.getPrototypeOf":
        walk();
        code.call(om.getProto());
        break;
      case "om.setPrototypeOf":
        walk();
        code.call(om.setProto());
        break;
      case "om.create":
        walk();
        code.call(om.create());
        break;
      case "om.integrity":
      case "om.isIntegrity": {
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        code.i32TruncF64S();
        code.call(e.fn === "om.integrity" ? om.integrity() : om.isIntegrity());
        break;
      }
      case "om.delete":
      case "om.deleteDyn":
        walk();
        // om.deleteDyn's key is a dynamic value, checked where it is
        // converted (om/delete.ts deleteDynKey)
        if (e.fn === "om.delete") this.guardDynKeyTop(e.args[1]!, code);
        if ((e as { sloppy?: boolean }).sloppy === true) {
          code.i32Const(1);
          code.globalSet(om.sloppyGlobal());
        }
        code.call(e.fn === "om.delete" ? om.deleteKey() : om.deleteDynKey());
        code.i32Const(0);
        code.globalSet(om.sloppyGlobal());
        break;
      case "om.forInKeys":
        walk();
        code.call(om.forInKeys());
        break;
      case "om.objectProto":
        code.call(om.objectProto());
        return;
      case "om.codegenFn":
        code.call(this.codegenFnHelper());
        return;
      case "om.dynClass":
        walk();
        code.call(om.dynClass());
        break;
      case "om.builtinValue": {
        const a = e.args[0]!;
        const names = e.args[1];
        if (a.kind !== "strLit") throw new Error("emitter bug: om.builtinValue takes a literal name");
        code.call(this.builtinValueHelper(a.value, names !== undefined && names.kind === "strLit" ? names.value.split("\n").filter((x) => x !== "") : []));
        return;
      }
      case "om.instanceOf":
        walk();
        code.call(om.instanceOf());
        break;
      case "om.sloppy": {
        const a = e.args[0]!;
        code.i32Const(a.kind === "numLit" && a.value !== 0 ? 1 : 0);
        code.globalSet(om.sloppyGlobal());
        return;
      }
      default:
        this.refuse(`expr:libCall:${e.fn}`, e.loc);
        code.unreachable();
        return;
    }
    this.emitPendingCheck();
  },

  /** A thunk that builds its body into `c` (params: the closure as eq, the
   * argument vector; extra locals after them). */
  omThunk(name: string, locals: ValType[], body: (c: Code) => void): number {
    const idx = this.mb.declareFunc(this.dyn.thunkSig(), `%w.om.${name}`);
    const c = new Code();
    body(c);
    this.mb.setBody(idx, locals, c.bytes());
    this.mb.declareFuncRef(idx);
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitObjModelLibCall: (typeof objmodelLibCallPart)["emitObjModelLibCall"];
    omThunk: (typeof objmodelLibCallPart)["omThunk"];
  }
}
