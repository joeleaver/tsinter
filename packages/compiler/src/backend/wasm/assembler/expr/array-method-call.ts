/* dynInvoke's arm for `.call` and `.apply` on a method of Array.prototype
 * read as a value (dynb/array-method-value.ts). */
import type { IrExpr } from "../../../../ir/nodes.js";
import { invokeUnlooked } from "../../dynb/bytes-proto.js";
import { arrayMethodStop, pushUnansweredMethod } from "../../dynb/array-method-value.js";
import { I32 } from "../../module.js";
import type { Assembler } from "../../emitter.js";

type DynInvoke = Extract<IrExpr, { kind: "dynInvoke" }>;

/** Leaves the call's answer. The read of a missing member that is no array's
 * method still throws before the arguments run; an array's runs them first,
 * as Node does, and then stops. */
export function emitArrayMethodCall(a: Assembler, e: DynInvoke, member: NonNullable<DynInvoke["arrayMember"]>): void {
  const code = a.fn.code;
  const dynRef = a.dyn.dynRef();
  const arrRef = a.dyn.arrRef();
  const recv = a.acquireScratch(dynRef);
  // The value the method was read off; for a binding, the method itself.
  const holder = a.acquireScratch(dynRef);
  const stops = a.acquireScratch(I32);
  if (!member.proven && e.recv.kind === "dynKeyGet") {
    a.walkExpr(e.recv.value);
    code.localTee(holder);
    a.emitIcGet(code, member.name, false, a.scratchLocals());
    a.emitPendingCheck();
    code.localSet(recv);
    pushUnansweredMethod(a.dyn, code, recv, holder);
  } else {
    a.walkExpr(e.recv);
    code.localSet(recv);
    if (member.proven) pushUnansweredMethod(a.dyn, code, recv, null);
    else code.i32Const(0); // a later pass rewrote the read: no array to test
  }
  code.localSet(stops);
  code.localGet(stops);
  code.i32Eqz();
  code.ifVoid();
  code.localGet(recv);
  code.call(a.dyn.nullishRecv(e.method));
  code.end();
  a.emitPendingCheck();
  const args = a.acquireScratch(arrRef);
  a.newArgVec(code);
  code.localSet(args);
  for (const arg of e.args) {
    code.localGet(args);
    a.walkExpr(arg);
    code.call(a.dyn.arrPush());
  }
  code.localGet(stops);
  code.ifVoid();
  code.localGet(args);
  code.call(arrayMethodStop(a.dyn, member.name, e.method));
  code.localGet(recv);
  code.call(a.dyn.nullishRecv(e.method));
  code.end();
  a.emitPendingCheck();
  code.localGet(recv);
  code.localGet(args);
  a.pushStrLitInto(code, e.calleeName);
  code.call(invokeUnlooked(a.dyn, e.method));
  a.releaseScratch(arrRef, args);
  a.releaseScratch(I32, stops);
  a.releaseScratch(dynRef, holder);
  a.releaseScratch(dynRef, recv);
}
