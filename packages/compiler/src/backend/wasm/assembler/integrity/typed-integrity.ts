/* Assembler part: SEMANTICS.md S156, the integrity level of a typed record,
 * tuple or class instance.
 *
 * A live representation (live.ts) carries the level as one i32 slot, 0
 * extensible, 1 non-extensible, 2 sealed, 3 frozen: a record's is its
 * struct's last field (past the identity-hash slot, both zeroed by code.ts's
 * zero tail), a class instance's sits in its hierarchy's prefix, past `vt`
 * and `idh` (classes.ts). Only two IR nodes touch it: `typedIntegrity`
 * raises it, `typedLevel` reads it. Everything Node does with the level
 * (refusing a write, composing an isFrozen answer, the messages) is IR the
 * frontend built (frontend/lowering/integrity-writes.ts and
 * lower-integrity.ts), so no other emitter path knows the slot exists.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrRecordShape } from "../../../../ir/nodes.js";
import { FRAME_SHAPE_PREFIX } from "../consts/layout.js";
import { type FieldType, I32 } from "../../module.js";
import type { WExpr } from "../../statemachine.js";
import { recordOrderSlot } from "../state.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../install-part.js";

export const typedIntegrityPart = {
  /** The S156 level slot of a record shape: the struct's last field, past
   * the fields, the overflow, the order pair and the identity-hash slot —
   * on a live shape only (frames never carry one). */
  recordLevelSlot(shape: IrRecordShape): number | null {
    if (!this.integrityLive.shapes.has(shape.id) || shape.id.startsWith(FRAME_SHAPE_PREFIX)) return null;
    return shape.fields.length + (shape.indexValue !== undefined ? 1 : 0) + (recordOrderSlot(shape) !== null ? 2 : 0) +
      (this.recordIdhSlot(shape) !== null ? 1 : 0);
  },

  /** How many zero-started i32 slots end a record shape's struct: its
   * identity-hash slot and its level slot, each where it exists. */
  recordTailN(shape: IrRecordShape): number {
    return (this.recordIdhSlot(shape) !== null ? 1 : 0) + (this.recordLevelSlot(shape) !== null ? 1 : 0);
  },

  /** Appends a record struct's tail slots (recordTailN) to its fields. */
  pushRecordTail(shape: IrRecordShape, fields: FieldType[]): void {
    for (let n = this.recordTailN(shape); n > 0; n--) fields.push({ storage: I32, mutable: true });
  },

  /** Where a value of `e`'s type keeps its level: the struct and the field,
   * or null when the representation is not live. */
  levelSlotOf(e: WExpr): { struct: number; field: number } | null {
    const t = e.type;
    if (t.kind === "record") {
      const info = this.recordInfo(t.shapeId, e.loc, false);
      return info === null || info.level === null ? null : { struct: info.struct, field: info.level };
    }
    if (t.kind === "object") {
      const info = this.classInfo(t.className, e.loc);
      return info === null || info.level === undefined ? null : { struct: info.struct, field: info.level };
    }
    return null;
  },

  /** `typedIntegrity`: the operand, its level first raised to at least
   * `level + 1` on a live representation (a slot holding its undefined, a
   * null reference, is left as it is, as freeze leaves a primitive). A
   * representation that is not live answers the operand alone. */
  emitTypedIntegrity(e: WExpr & { kind: "typedIntegrity" }): void {
    const c = this.fn.code;
    const slot = this.levelSlotOf(e.value);
    this.walkExpr(e.value);
    if (slot === null) return;
    const t = this.mapType(e.value.type, e.loc);
    if (t === null) throw new Error("wasm emitter bug: typedIntegrity on a live representation with no storage");
    const v = this.acquireScratch(t);
    c.localTee(v);
    c.refIsNull();
    c.i32Eqz();
    this.openIf();
    c.localGet(v);
    c.structGet(slot.struct, slot.field);
    c.i32Const(e.level + 1);
    c.i32LtS();
    this.openIf();
    c.localGet(v);
    c.i32Const(e.level + 1);
    c.structSet(slot.struct, slot.field);
    this.close();
    this.close();
    c.localGet(v);
    this.releaseScratch(t, v);
  },

  /** `typedLevel`: the operand's level as an f64 (or with `nonzero`, the
   * bool "not 0"); 0 for a representation nothing freezes. */
  emitTypedLevel(e: WExpr & { kind: "typedLevel" }): void {
    const c = this.fn.code;
    const slot = this.levelSlotOf(e.value);
    this.walkExpr(e.value);
    if (slot === null) {
      c.drop();
      if (e.nonzero === true) c.i32Const(0);
      else c.f64Const(0);
      return;
    }
    c.structGet(slot.struct, slot.field);
    if (e.nonzero === true) {
      c.i32Eqz();
      c.i32Eqz();
    } else {
      c.f64ConvertI32S();
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    recordLevelSlot: (typeof typedIntegrityPart)["recordLevelSlot"];
    recordTailN: (typeof typedIntegrityPart)["recordTailN"];
    pushRecordTail: (typeof typedIntegrityPart)["pushRecordTail"];
    levelSlotOf: (typeof typedIntegrityPart)["levelSlotOf"];
    emitTypedIntegrity: (typeof typedIntegrityPart)["emitTypedIntegrity"];
    emitTypedLevel: (typeof typedIntegrityPart)["emitTypedLevel"];
  }
}
