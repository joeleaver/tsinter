/* Assembler part: a record that keeps the keys its type does not name
 * (GH #1428, SEMANTICS.md S115 (d); IrRecordShape.carries, set by
 * frontend/lowering/carried-keys.ts).
 *
 * A checked conversion copies a dynamic value into its target's struct $S,
 * which has a place for the declared fields only. Where such a shape's keys
 * can be read, a value with keys becomes $S_extra instead: a WasmGC subtype
 * of $S with one more slot, the last. Every use typed $S takes it as it is.
 * (So does one without keys, and one written `{}`: keys can be added later.)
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
import { DK, DYN_KIND } from "../../dynb/layout.js";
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
   * object. */
  emitCarriedCheck(w: WalkerCtx, shape: IrRecordShape, loc: SrcLoc | undefined): boolean {
    const c = w.c;
    const { struct, slot } = this.carriedStruct(shape, loc);
    const r = this.wlocal(w, { kind: "ref", nullable: true, typeIndex: struct });
    c.structNewDefault(struct);
    c.localTee(r);
    c.localGet(0);
    c.structSet(struct, slot);
    c.localGet(r);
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

  /** The JSON writer hands such a value to the dynamic one. Its callers have
   * written the key and the comma by now, and have not kept the key: a value
   * whose toJSON would ask for it, or answer undefined, stops by name. */
  emitCarriedJson(w: WalkerCtx, shape: IrRecordShape, loc: SrcLoc | undefined): void {
    const c = w.c;
    const { struct, slot } = this.carriedStruct(shape, loc);
    const dyn = this.dyn;
    const object = (): void => {
      c.localGet(0);
      c.refCast(struct);
      c.structGet(struct, slot);
    };
    const member = this.wlocal(w, dyn.dynRef());
    c.localGet(0);
    c.refTest(struct);
    c.ifVoid();
    dyn.objPayload(c, object);
    this.pushStrLitInto(c, "toJSON");
    c.call(dyn.memberLookup());
    c.localTee(member);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(member);
    c.structGet(dyn.dynT(), DYN_KIND);
    c.i32Const(DK.FUNC);
    c.i32Eq();
    c.localGet(member);
    dyn.isAccessorCell(c);
    c.i32Or();
    c.ifVoid();
    this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, "JSON.stringify of a value with a toJSON method whose type names no keys is not supported yet (SEMANTICS.md S115)"), null);
    c.end();
    c.end();
    this.pushStrLitInto(c, "");
    c.globalSet(this.json.jbToJsonKey());
    c.i32Const(1);
    c.globalSet(this.json.jbSkipToJson());
    object();
    c.call(this.json.putDyn());
    c.drop();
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
