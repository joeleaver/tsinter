/* Has the program made a typed copy that lacks something of its original
 * (GH #961)?
 *
 * A dynamic value that enters typed storage (dynCheck, check.ts) is copied
 * into its type's form, which holds the members the type names. What else
 * the value has is gone: `Object.defineProperty({ a: 1 }, "toString", …)`
 * in a list of `{ a: number }` has no `toString` of its own there. A value
 * read back out of typed storage cannot say whether that happened to it.
 *
 * So the copy says so, in one global of the module, and a borrowed `join` or
 * `slice` (dynb/borrow.ts), which threw before it was built, still does for
 * every object, list and function it meets from then on. check.ts is the one
 * place such copies are made. In a module without a borrowed call nothing
 * of this is emitted. */
import type { IrType, SrcLoc } from "../../../../ir/nodes.js";
import { BORROWED_CALL } from "../../../../ir/borrowed-call.js";
import type { Code } from "../../code.js";
import { DYN_REF, FN_CLOS } from "../../dynb/layout.js";
import { I32 } from "../../module.js";
import type { Assembler } from "../../emitter.js";

function readsCopyLoss(asm: Assembler): boolean {
  asm.readsCopyLossField ??= asm.irNodeReachable(
    asm.mod,
    (rec) => rec["kind"] === "dynInvoke" && typeof rec["method"] === "string" && rec["method"].startsWith(BORROWED_CALL),
  );
  return asm.readsCopyLossField;
}

/** The i32 global that says a copy lost something. */
export function copyLossGlobal(asm: Assembler): number {
  if (!readsCopyLoss(asm)) throw new Error("wasm emitter bug: a borrowed call in a function the module does not reach");
  asm.copyLossField ??= asm.mb.addGlobal(I32, true, (w) => {
    w.u8(0x41); // i32.const 0
    w.sleb(0);
  });
  return asm.copyLossField;
}

/** The constant i32 global that says the module makes such copies at all:
 * 1 where one was emitted by the time the module is written. */
export function copiesTypedGlobal(asm: Assembler): number {
  asm.copiesTypedField ??= asm.mb.addGlobal(I32, false, (w) => {
    w.u8(0x41); // i32.const
    w.sleb(asm.copiesTyped ? 1 : 0);
  });
  return asm.copiesTypedField;
}

/** In the check of a record, a tuple or a list, `d` in local 0: raises the
 * global where the copy will not have all that `d` has. `t`'s form then
 * differs (fits.ts), or `d` has a prototype, hidden members or attributes of
 * its own, which no typed form has. Each part of `d` has a check of its own. */
export function emitCopyLoss(asm: Assembler, c: Code, t: IrType, loc: SrcLoc | undefined): void {
  if (!readsCopyLoss(asm)) return;
  asm.copiesTyped = true;
  const { dyn } = asm;
  const lost = copyLossGlobal(asm);
  const fits = asm.dynFitsHelper(t, loc, true);
  c.globalGet(lost);
  c.i32Eqz();
  c.ifVoid();
  if (fits === null) c.i32Const(1);
  else {
    c.localGet(0);
    c.call(fits);
    c.i32Eqz();
    c.localGet(0);
    c.structGet(dyn.dynT(), DYN_REF);
    c.refTest(dyn.objLinkedT());
    c.i32Or();
  }
  c.globalSet(lost);
  c.end();
}

/** In the check of a function: its closure alone is taken, without what its
 * box says of it (its name). */
export function noteFunctionCopy(asm: Assembler): void {
  if (readsCopyLoss(asm)) asm.copiesTyped = true;
}

/** In the check of a function, the dynamic one in local 0, that is about to
 * wrap it: its own members stay with the wrapped one. */
export function emitWrapLoss(asm: Assembler, c: Code): void {
  if (!readsCopyLoss(asm)) return;
  const { dyn } = asm;
  dyn.fnPayload(c, (x) => x.localGet(0));
  c.structGet(dyn.fnT(), FN_CLOS);
  c.call(dyn.fnPropsFind());
  c.refIsNull();
  c.i32Eqz();
  c.ifVoid();
  c.i32Const(1);
  c.globalSet(copyLossGlobal(asm));
  c.end();
}
