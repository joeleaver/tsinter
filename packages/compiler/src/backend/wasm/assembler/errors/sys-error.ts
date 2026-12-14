/* Assembler part: `class:sysErr`, errT with a `syscall`: the type, the
 * cell fill, its members read through the error surface, and its
 * fields written.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr } from "../../../../ir/nodes.js";
import { Code } from "../../code.js";
import { I32 } from "../../module.js";
import { EXC_OBJ, SYSERR_SYSCALL, EQ_HEAP } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const errorsSysErrorPart = {
  /** `class:sysErr` — errT's fields, then the error's own `syscall`
   * (field 5, 6 with ERR_IDH: SYSERR_SYSCALL): the FileHandle's closed-
   * handle Error, whose own properties are code and syscall (Node's
   * fsCall in lib/internal/fs/promises.js; no errno). */
  sysErrT(): number {
    if (this.sysErrType !== null) return this.sysErrType;
    const exc = this.exc();
    this.sysErrType = this.mb.subStructType(
      "class:sysErr",
      [...exc.errFields, { storage: this.strRef, mutable: false }],
      exc.errT,
    );
    return this.sysErrType;
  },

  /** A plain Error with `code` and `syscall` into the pending cell (the
   * caller unwinds or settles), the class:sysErr form. */
  emitSetCellSysErr(c: Code, message: string, code: string, syscall: string): void {
    const exc = this.exc();
    c.globalGet(this.errVtGlobal("%Error", "Error"));
    this.pushStrLitInto(c, "Error");
    this.pushStrLitInto(c, message);
    this.pushStrLitInto(c, code);
    c.refNull(EQ_HEAP); // ERR_BOX (GH #146)
    if (this.idKeys) c.i32Const(0); // ERR_IDH (object keys)
    this.pushStrLitInto(c, syscall);
    c.structNew(this.sysErrT());
    c.globalSet(exc.refG);
    const meta = this.classes.meta("%Error");
    if (meta === undefined) throw new Error("wasm emitter bug: %Error meta");
    c.i32Const(meta.pre);
    c.globalSet(exc.preG);
    c.i32Const(EXC_OBJ);
    c.globalSet(exc.kindG);
  },

  /** `err.syscall` / `err.errno` (IR error.syscall / error.errno): a
   * class:sysErr answers its syscall and no errno; an error whose code is
   * a system errno name (E…, not ERR_…) — one this tier builds without
   * them (GH #205) — stops by name; any other error answers undefined. */
  emitErrorSysMember(code: Code, e: Extract<IrExpr, { kind: "libCall" }>): void {
    if (e.type.kind !== "union") throw new Error(`emitter bug: ${e.fn} type`);
    const unionId = e.type.unionId;
    const def = this.unionDef(unionId);
    const undefTag = def.arms.findIndex((a) => a.kind === "undefinedT");
    const valTag = def.arms.findIndex((a) => a.kind === (e.fn === "error.syscall" ? "string" : "f64"));
    const unionVal = this.mapType(e.type, e.loc);
    const errInfo = this.classInfo("%Error", e.loc);
    const valSt = this.unionArmStruct(unionId, valTag, e.loc);
    if (undefTag < 0 || valTag < 0 || unionVal === null || errInfo === null || valSt === null) {
      code.unreachable();
      return;
    }
    const recvVal = this.classes.ref(errInfo);
    const R = this.acquireScratch(recvVal);
    const C = this.acquireScratch(this.strRef);
    this.walkExpr(e.args[0]!);
    code.localSet(R);
    code.blockResult(unionVal);
    if (this.fhLive) {
      const t = this.sysErrT();
      code.localGet(R);
      code.refTest(t);
      code.ifVoid();
      if (e.fn === "error.syscall") {
        code.i32Const(valTag);
        code.localGet(R);
        code.refCast(t);
        code.structGet(t, SYSERR_SYSCALL + this.errIdhN);
        code.structNew(valSt);
      } else {
        code.globalGet(this.unions.unitGlobal(undefTag));
      }
      code.br(1);
      code.end();
    }
    // code[0] === 'E' && !(code starts with "ERR_")
    code.localGet(R);
    code.structGet(errInfo.struct, 3);
    code.localTee(C);
    code.refIsNull();
    code.ifResult(I32);
    code.i32Const(0);
    code.else_();
    code.localGet(C);
    code.arrayLen();
    code.i32Const(0);
    code.i32GtS();
    code.ifResult(I32);
    code.localGet(C);
    code.i32Const(0);
    code.arrayGetU(this.strType);
    code.i32Const(0x45); // 'E'
    code.i32Eq();
    code.localGet(C);
    code.arrayLen();
    code.i32Const(4);
    code.i32GeS();
    code.ifResult(I32);
    code.localGet(C);
    code.i32Const(1);
    code.arrayGetU(this.strType);
    code.i32Const(0x52); // 'R'
    code.i32Eq();
    code.localGet(C);
    code.i32Const(2);
    code.arrayGetU(this.strType);
    code.i32Const(0x52);
    code.i32Eq();
    code.i32And();
    code.localGet(C);
    code.i32Const(3);
    code.arrayGetU(this.strType);
    code.i32Const(0x5f); // '_'
    code.i32Eq();
    code.i32And();
    code.else_();
    code.i32Const(0);
    code.end();
    code.i32Eqz();
    code.i32And();
    code.else_();
    code.i32Const(0);
    code.end();
    code.end();
    code.ifVoid();
    this.emitFenceFatal(code, (c) => this.pushStrLitInto(c, `the ${e.fn === "error.syscall" ? "syscall" : "errno"} of a system error (only its code and message are carried, GH #205)`), null);
    code.end();
    code.globalGet(this.unions.unitGlobal(undefTag));
    code.end();
    this.releaseScratch(this.strRef, C);
    this.releaseScratch(recvVal, R);
  },

  /** fromError's `syscall` member of a class:sysErr (after `code`, its
   * own key order). */
  emitSysErrPut(c: Code, errLocal: number, objLocal: number): void {
    const t = this.sysErrT();
    c.localGet(errLocal);
    c.refTest(t);
    c.ifVoid();
    c.localGet(objLocal);
    this.pushStrLitInto(c, "syscall");
    this.dynField!.boxStr(c, (x) => {
      x.localGet(errLocal);
      x.refCast(t);
      x.structGet(t, SYSERR_SYSCALL + this.errIdhN);
    });
    c.call(this.dynField!.objPut());
    c.end();
  },

  /** Push the error's own `syscall` (a class:sysErr), or null. */
  emitSysErrSyscallInto(c: Code, errLocal: number): void {
    const t = this.sysErrT();
    c.localGet(errLocal);
    c.refTest(t);
    c.ifResult(this.strRef);
    c.localGet(errLocal);
    c.refCast(t);
    c.structGet(t, SYSERR_SYSCALL + this.errIdhN);
    c.else_();
    c.refNull(this.strType);
    c.end();
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    sysErrT: (typeof errorsSysErrorPart)["sysErrT"];
    emitSetCellSysErr: (typeof errorsSysErrorPart)["emitSetCellSysErr"];
    emitErrorSysMember: (typeof errorsSysErrorPart)["emitErrorSysMember"];
    emitSysErrPut: (typeof errorsSysErrorPart)["emitSysErrPut"];
    emitSysErrSyscallInto: (typeof errorsSysErrorPart)["emitSysErrSyscallInto"];
  }
}
