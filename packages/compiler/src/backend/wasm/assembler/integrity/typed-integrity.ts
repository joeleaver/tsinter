/* Assembler part: SEMANTICS.md S156, the integrity level of a typed record,
 * tuple or class instance.
 *
 * A live representation (live.ts) carries the level in one i32 slot: a
 * record's is its struct's last field (past the identity-hash slot, both
 * zeroed by code.ts's zero tail), a class instance's sits in its
 * hierarchy's prefix, past `vt` and `idh` (classes.ts). The slot packs two
 * numbers: the level in its top two bits (0 extensible, 1 non-extensible,
 * 2 sealed, 3 frozen) and, below them, how many of a class hierarchy's
 * public fields are properties so far (DEFINED_MASK; always 0 on a
 * record). "Not 0" is then one unsigned compare, as cheap as the plain
 * level's test, and the count costs no extra field. The count only grows
 * while the level is 0 (a define on a non-extensible object throws), so
 * it is fixed by the time anything reads it.
 *
 * Only three IR nodes touch the slot: `typedIntegrity` raises the level,
 * `typedLevel` reads the level or the count, and `typedDefined` records
 * the count. Everything Node does with them (refusing a write, composing
 * an isFrozen answer, the messages) is IR the frontend built
 * (frontend/lowering/integrity-writes.ts, integrity-presence.ts and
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

/** Where the level starts in the slot; the bits below it hold the count. */
const LEVEL_SHIFT = 30;
const DEFINED_MASK = (1 << LEVEL_SHIFT) - 1;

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
    // A level only rises: compare the packed slot with the new level over
    // a zero count (unsigned), then keep the count below it.
    c.localGet(v);
    c.structGet(slot.struct, slot.field);
    c.i32Const(((e.level + 1) << LEVEL_SHIFT) | 0);
    c.i32LtU();
    this.openIf();
    c.localGet(v);
    c.localGet(v);
    c.structGet(slot.struct, slot.field);
    c.i32Const(DEFINED_MASK);
    c.i32And();
    c.i32Const(((e.level + 1) << LEVEL_SHIFT) | 0);
    c.i32Or();
    c.structSet(slot.struct, slot.field);
    this.close();
    this.close();
    c.localGet(v);
    this.releaseScratch(t, v);
  },

  /** `typedLevel`: the operand's level as an f64 (or with `nonzero`, the
   * bool "not 0"; with `defined`, its count of public fields that are
   * properties); 0 for a representation nothing freezes. */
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
      c.i32Const(DEFINED_MASK);
      c.i32GtU();
      return;
    }
    if (e.defined === true) {
      c.i32Const(DEFINED_MASK);
      c.i32And();
    } else {
      c.i32Const(LEVEL_SHIFT);
      c.i32ShrU();
    }
    c.f64ConvertI32U();
  },

  /** `typedDefined`: the instance's count set to `count`: unconditionally
   * right after a define (the level is 0 there), else only when the
   * packed slot is `count - 1` (the level is 0 and the field just written
   * was the next to become a property). Nothing on a hierarchy that is
   * not live. */
  emitTypedDefined(e: WExpr & { kind: "typedDefined" }): void {
    const c = this.fn.code;
    const slot = this.levelSlotOf(e.value);
    if (slot === null) return;
    if (e.afterAdd === true) {
      this.walkExpr(e.value);
      c.i32Const(e.count);
      c.structSet(slot.struct, slot.field);
      return;
    }
    const t = this.mapType(e.value.type, e.loc);
    if (t === null) throw new Error("wasm emitter bug: typedDefined on a live class with no storage");
    const v = this.acquireScratch(t);
    this.walkExpr(e.value);
    c.localTee(v);
    c.structGet(slot.struct, slot.field);
    c.i32Const(e.count - 1);
    c.i32Eq();
    this.openIf();
    c.localGet(v);
    c.i32Const(e.count);
    c.structSet(slot.struct, slot.field);
    this.close();
    this.releaseScratch(t, v);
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
    emitTypedDefined: (typeof typedIntegrityPart)["emitTypedDefined"];
  }
}
