/* Assembler part: process.env's record in a dynamic value (GH #30).
 *
 * A typed event argument crosses into the emitter as a dynamic copy, and
 * each listener takes a typed copy of that. process.env's one record
 * (frontend/lowering/builtins/env-live.ts, IrGlobal.envRecord) must arrive
 * as itself: the dynamic object made from it carries a 1 in its number
 * slot, which an object uses for nothing else, and the checked exit into
 * the record's type answers the record where it finds the 1.
 *
 * A value of the record's own type read as `any` is a view that shows the
 * record itself, which holds each variable under its name up to a NUL
 * (envCut): a lookup through the view asks for that name.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { DK, DYN_KIND, DYN_NUM, VIEW_TOKEN } from "../../dynb/layout.js";
import type { Code } from "../../code.js";
import { I32 } from "../../module.js";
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

  /** The wasm global that holds process.env's record, if the program
   * keeps one and reads typed values through views. */
  envViewGlobal(): number | null {
    const env = this.dyn.viewsLive ? [...this.globalById.values()].find((g) => g.envRecord === true) : undefined;
    return env === undefined ? null : this.globalIndex(env, undefined);
  },

  /** Is the dynamic value in local `d` process.env's record (`env`, its
   * global): a view of it, or an object with its mark? */
  pushIsEnvValue(c: Code, env: number, d: number): void {
    const dynT = this.dyn.dynT();
    this.dyn.isView(c, (x) => x.localGet(d));
    c.ifResult(I32);
    this.dyn.viewField(c, (x) => x.localGet(d), VIEW_TOKEN);
    c.globalGet(env);
    c.refEq();
    c.else_();
    c.localGet(d);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.OBJ);
    c.i32Eq();
    c.localGet(d);
    c.structGet(dynT, DYN_NUM);
    c.f64Const(1);
    c.f64Eq();
    c.i32And();
    c.end();
  },

  /** In a function (value, name, …): see DynDeps.envViewName. */
  cutEnvViewName(c: Code): void {
    const env = this.envViewGlobal();
    if (env === null) return;
    this.pushIsEnvValue(c, env, 0);
    c.ifVoid();
    c.localGet(1);
    c.call(this.proc.envCut());
    c.localSet(1);
    c.end();
  },

  /** A snapshot of a view of process.env's record carries the record's
   * mark (boxRecordObj): see DynDeps.boxViewSnap. */
  boxEnvViewSnap(c: Code, pushSnap: (c: Code) => void): void {
    const env = this.envViewGlobal();
    if (env === null) {
      this.dyn.boxObj(c, pushSnap);
      return;
    }
    c.i32Const(DK.OBJ);
    this.dyn.viewField(c, (x) => x.localGet(0), VIEW_TOKEN);
    c.globalGet(env);
    c.refEq();
    c.f64ConvertI32U();
    pushSnap(c);
    c.structNew(this.dyn.dynT());
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    envRecordGlobal: (typeof dynEnvRecordPart)["envRecordGlobal"];
    boxRecordObj: (typeof dynEnvRecordPart)["boxRecordObj"];
    envViewGlobal: (typeof dynEnvRecordPart)["envViewGlobal"];
    pushIsEnvValue: (typeof dynEnvRecordPart)["pushIsEnvValue"];
    cutEnvViewName: (typeof dynEnvRecordPart)["cutEnvViewName"];
    boxEnvViewSnap: (typeof dynEnvRecordPart)["boxEnvViewSnap"];
    emitEnvRecordExit: (typeof dynEnvRecordPart)["emitEnvRecordExit"];
  }
}
