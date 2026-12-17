/* The run-time half of ir/member-test.ts: does the record a union box holds
 * have the field values its member requires? */
import type { MemberTest } from "../../../ir/member-test.js";
import type { IrType, SrcLoc } from "../../../ir/nodes.js";
import type { Assembler } from "../emitter.js";
import { I32, type ValType } from "../module.js";
import { emitFlat } from "../stringsb/flat.js";

/** Replaces the payload of an arm of type `arm` on the stack by 1 or 0.
 * Only plain slots are read. A record slot's undefined passes, as it passes
 * the tag test (SEMANTICS.md S119); a field's undefined is none of the
 * values. */
export function emitMemberTest(a: Assembler, test: MemberTest, arm: IrType, loc: SrcLoc | undefined): void {
  const code = a.fn.code;
  const info = arm.kind === "record" ? a.recordInfo(arm.shapeId, loc, false) : null;
  if (info === null) {
    code.unreachable();
    return;
  }
  const t: ValType = { kind: "ref", nullable: true, typeIndex: info.struct };
  const rec = a.acquireScratch(t);
  code.localTee(rec);
  code.refIsNull();
  a.openIfResult(I32);
  code.i32Const(1);
  code.else_();
  code.i32Const(1);
  for (const { name, values } of test.fields) {
    const slot = info.fieldIndex.get(name);
    if (slot === undefined) throw new Error(`member test field ${name} not on its arm's shape`);
    values.forEach((v, i) => {
      code.localGet(rec);
      code.structGet(info.struct, slot);
      if (typeof v === "string") {
        emitFlat(code, a.strType);
        a.pushStrLitInto(code, v);
        code.call(a.strEqHelper());
      } else if (typeof v === "number") {
        code.f64Const(v);
        code.f64Eq();
      } else {
        code.i32Const(v ? 1 : 0);
        code.i32Eq();
      }
      if (i > 0) code.i32Or();
    });
    code.i32And();
  }
  a.close();
  a.releaseScratch(t, rec);
}
