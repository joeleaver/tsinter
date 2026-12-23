/* Assembler part: process.env's record in a dynamic value (GH #30).
 *
 * A typed event argument crosses into the emitter as a dynamic copy, and
 * each listener takes a typed copy of that. process.env's one record
 * (frontend/lowering/builtins/env-live.ts, IrGlobal.envRecord) must arrive
 * as itself: the dynamic object made from it carries a 1 in its number
 * slot, which an object uses for nothing else, and the checked exit into
 * the record's type answers the record where it finds the 1.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { DK, DYN_NUM } from "../../dynb/layout.js";
import type { Code } from "../../code.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const dynEnvRecordPart = {
  /** The wasm global that holds process.env's record, if `shapeId` is its
   * type and the program keeps one. */
  envRecordGlobal(shapeId: string): number | null {
    for (const g of this.globalById.values()) {
      if (g.envRecord === true && g.type.kind === "record" && g.type.shapeId === shapeId) return this.globalIndex(g, undefined);
    }
    return null;
  },

  /** Boxes the dynamic object in local `o`, made from the record of type
   * `shapeId` in local 0. */
  boxRecordObj(c: Code, shapeId: string, o: number): void {
    const env = this.envRecordGlobal(shapeId);
    if (env === null) {
      this.dyn.boxObj(c, (x) => x.localGet(o));
      return;
    }
    c.i32Const(DK.OBJ);
    c.localGet(0);
    c.globalGet(env);
    c.refEq();
    c.f64ConvertI32U();
    c.localGet(o);
    c.structNew(this.dyn.dynT());
  },

  /** In a checked exit into `shapeId`, once local 0 is known to be a
   * dynamic object: returns process.env's record if it was made from it. */
  emitEnvRecordExit(c: Code, shapeId: string): void {
    const env = this.envRecordGlobal(shapeId);
    if (env === null) return;
    c.localGet(0);
    c.structGet(this.dyn.dynT(), DYN_NUM);
    c.f64Const(1);
    c.f64Eq();
    c.ifVoid();
    c.globalGet(env);
    c.return_();
    c.end();
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    envRecordGlobal: (typeof dynEnvRecordPart)["envRecordGlobal"];
    boxRecordObj: (typeof dynEnvRecordPart)["boxRecordObj"];
    emitEnvRecordExit: (typeof dynEnvRecordPart)["emitEnvRecordExit"];
  }
}
