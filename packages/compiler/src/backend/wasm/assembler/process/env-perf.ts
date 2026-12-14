/* Assembler part: process.env writes, which re-read the zone when TZ
 * changes, and perf.now's T0 global.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr } from "../../../../ir/nodes.js";
import { TZ_OP_ZONE } from "../../abi.js";
import { Code } from "../../code.js";
import { F64, I32 } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const processEnvPerfPart = {
  /** The mutable f64 global `perf.now`'s T0 lives in (C-2) — allocated
   * lazily, only in a module that reaches `perf.now` (the constructor's
   * `%w.start` prelude is the ONLY writer; every `perf.now` read is a
   * plain subtraction against it). */
  perfT0Global(): number {
    this.perfT0GlobalField ??= this.mb.addGlobal(F64, true, (w) => {
      w.u8(0x44); // f64.const 0
      w.f64(0);
    });
    return this.perfT0GlobalField;
  },

  /** process.env.NAME = v / delete process.env.NAME in a module that reads
   * local time (SEMANTICS.md S113): the write, then — when NAME is "TZ" —
   * tzCall ZONE with the new value (len -1 for a delete), because Node
   * re-reads its zone when TZ is assigned or deleted. */
  emitEnvWriteWithZone(code: Code, keyExpr: IrExpr, valueExpr: IrExpr | null): void {
    const KEY = this.acquireScratch(this.strRef);
    const VALUE = this.acquireScratch(this.strRef);
    this.walkExpr(keyExpr);
    code.localSet(KEY);
    if (valueExpr !== null) {
      this.walkExpr(valueExpr);
      code.localSet(VALUE);
      code.localGet(KEY);
      code.localGet(VALUE);
      code.call(this.proc.envSet());
    } else {
      code.localGet(KEY);
      code.call(this.proc.envUnset());
    }
    code.localGet(KEY);
    this.pushStrLitInto(code, "TZ");
    code.call(this.strEqHelper());
    code.ifVoid();
    if (valueExpr !== null) {
      const LEN = this.acquireScratch(I32);
      code.localGet(VALUE);
      code.call(this.stageStrUtf16Helper());
      code.localSet(LEN);
      code.i32Const(TZ_OP_ZONE);
      code.f64Const(0);
      code.globalGet(this.cursorGlobal); // the staged value (chdir's shape)
      code.localGet(LEN);
      this.releaseScratch(I32, LEN);
    } else {
      code.i32Const(TZ_OP_ZONE);
      code.f64Const(0);
      code.i32Const(0);
      code.i32Const(-1);
    }
    code.call(this.tzCallFunc!);
    // ZONE answers 0; anything else is the host's failure (abi.ts).
    code.f64Const(0);
    code.f64Ne();
    code.ifVoid();
    this.date.emitTzHostFailure(code);
    code.end();
    code.end();
    this.releaseScratch(this.strRef, VALUE);
    this.releaseScratch(this.strRef, KEY);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    perfT0Global: (typeof processEnvPerfPart)["perfT0Global"];
    emitEnvWriteWithZone: (typeof processEnvPerfPart)["emitEnvWriteWithZone"];
  }
}
