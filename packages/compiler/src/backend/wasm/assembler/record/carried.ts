/* Assembler part: a record that keeps the keys its type does not name
 * (GH #1428, SEMANTICS.md S115 (d); IrRecordShape.carries, set by
 * frontend/lowering/carried-keys.ts).
 *
 * A checked conversion copies a dynamic value into its target's struct $S,
 * which has a place for the declared fields only. Where such a shape's keys
 * can be read, a value with keys becomes $S_extra instead: a WasmGC subtype
 * of $S with one more slot, the last. Every use typed $S takes it as it is.
 *
 * The slot holds the dynamic object the conversion read. So far only shapes
 * without fields are marked: none of that object's keys is declared, so it is
 * the whole value, and handing it on keeps its identity, key order, integrity
 * level and later writes.
 *
 * A reader asks with `ref.test $S_extra`, never whether a value is of "an
 * empty struct type": types of equal layout are one type at run time, and $S
 * of a shape without fields shares its with other things.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrRecordShape, SrcLoc } from "../../../../ir/nodes.js";
import type { Code } from "../../code.js";
import { OBJ_LEN } from "../../dynb/layout.js";
import type { ValType } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { WalkerCtx } from "../state.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const carriedPart = {
  /** THE subtype of a shape that carries keys, and its slot. */
  carriedStruct(shape: IrRecordShape, loc: SrcLoc | undefined): { struct: number; slot: number; plain: number } {
    const info = this.recordInfo(shape.id, loc, false);
    if (info === null || info.tuple || shape.carries !== true || shape.fields.length > 0) throw new Error(`wasm emitter bug: shape ${shape.id} carries no keys`);
    const own = this.mb.structFields(info.struct);
    const key = `carried:${info.struct}`;
    this.mb.openStruct(info.struct);
    const struct = this.mb.subStructType(key, [...own, { storage: this.dyn.dynRef(), mutable: true }], info.struct, false);
    return { struct, slot: own.length, plain: info.struct };
  },

  /** The checked conversion's end for such a shape: local 0 is a dynamic
   * object. One without keys is the plain record it always was. */
  emitCarriedCheck(w: WalkerCtx, shape: IrRecordShape, val: ValType, loc: SrcLoc | undefined): boolean {
    const c = w.c;
    const { struct, slot, plain } = this.carriedStruct(shape, loc);
    const r = this.wlocal(w, { kind: "ref", nullable: true, typeIndex: struct });
    this.dyn.objPayload(c, (x) => x.localGet(0));
    c.structGet(this.dyn.objT(), OBJ_LEN);
    c.ifResult(val);
    c.structNewDefault(struct);
    c.localTee(r);
    c.localGet(0);
    c.structSet(struct, slot);
    c.localGet(r);
    c.else_();
    c.structNewDefault(plain);
    c.end();
    return true;
  },

  /** In a walker whose local 0 is a value of the shape: opens a block for
   * one that carries keys and leaves the dynamic object on the stack. */
  emitIfCarried(c: Code, shape: IrRecordShape, loc: SrcLoc | undefined): void {
    const { struct, slot } = this.carriedStruct(shape, loc);
    c.localGet(0);
    c.refTest(struct);
    c.ifVoid();
    c.localGet(0);
    c.refCast(struct);
    c.structGet(struct, slot);
  },

  /** A walker to a dynamic value answers the object itself. */
  emitCarriedReturn(c: Code, shape: IrRecordShape, loc: SrcLoc | undefined): void {
    this.emitIfCarried(c, shape, loc);
    c.return_();
    c.end();
  },

  /** The JSON writer hands such a value to the dynamic one, which runs its
   * toJSON. One that answers undefined is null here, as an array element. */
  emitCarriedJson(c: Code, shape: IrRecordShape, loc: SrcLoc | undefined): void {
    this.pushStrLitInto(c, "");
    c.globalSet(this.json.jbToJsonKey());
    c.i32Const(0);
    c.globalSet(this.json.jbSkipToJson());
    this.emitIfCarried(c, shape, loc);
    c.call(this.json.putDyn());
    c.i32Eqz();
    c.ifVoid();
    this.pushStrLitInto(c, "null");
    c.call(this.json.jbPuts());
    c.end();
    c.return_();
    c.end();
  },

  /** IR `recordExtras`: the record on the stack → its dynamic object, or
   * the dynamic undefined. */
  emitCarriedOrUndef(c: Code, shape: IrRecordShape, loc: SrcLoc | undefined): void {
    const { struct, slot, plain } = this.carriedStruct(shape, loc);
    const t: ValType = { kind: "ref", nullable: true, typeIndex: plain };
    const r = this.acquireScratch(t);
    c.localTee(r);
    c.refTest(struct);
    this.openIfResult(this.dyn.dynRef());
    c.localGet(r);
    c.refCast(struct);
    c.structGet(struct, slot);
    c.else_();
    c.globalGet(this.dyn.undefinedGlobal());
    this.close();
    this.releaseScratch(t, r);
  },
} satisfies ThisType<Assembler> & PartMethods;

type Part = typeof carriedPart;
declare module "../../emitter.js" {
  interface Assembler {
    carriedStruct: Part["carriedStruct"];
    emitCarriedCheck: Part["emitCarriedCheck"];
    emitIfCarried: Part["emitIfCarried"];
    emitCarriedReturn: Part["emitCarriedReturn"];
    emitCarriedJson: Part["emitCarriedJson"];
    emitCarriedOrUndef: Part["emitCarriedOrUndef"];
  }
}
