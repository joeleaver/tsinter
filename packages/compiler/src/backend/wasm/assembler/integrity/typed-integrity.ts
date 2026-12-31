/* Assembler part: SEMANTICS.md S156, the integrity level of a typed record,
 * tuple, class instance or array.
 *
 * A live representation (live.ts) carries the level in one i32 slot: a
 * record's is its struct's last field (past the identity-hash slot, both
 * zeroed by codeb/gc.ts's zero tail), a class instance's sits in its
 * hierarchy's prefix, past `vt` and `idh` (classes.ts), and an array's is
 * its vector's last field (arrays.ts VecBuilder.info, past VEC_IDH). An
 * array's level belongs to its vector type, which every array type of one
 * element representation shares (vecKeyFor), so a vector carries the slot
 * when ANY live array type maps to it (vecLevelLive). The slot packs two
 * numbers: the level in its top two bits (0 extensible, 1 non-extensible,
 * 2 sealed, 3 frozen) and, below them, a class instance's PRESENCE word:
 * which of its hierarchy's public fields are properties so far, as a
 * count and a few bits whose layout the frontend chooses
 * (frontend/lowering/integrity-presence.ts; DEFINED_MASK). On a record
 * those bits hold its prototype literal's id instead (SEMANTICS.md S161,
 * frontend/types/proto-literal.ts): 0 until `Object.setPrototypeOf` gives
 * it one. A raise keeps them, and the level reads never see them. "Not 0" is then one unsigned compare, as cheap as the plain
 * level's test, and the word costs no extra field. It only grows while
 * the level is 0 (an add or a define on a non-extensible object throws or
 * is skipped), so it is fixed by the time anything reads it. A hierarchy
 * whose presence bits do not all fit carries SPILL words, i32 slots right
 * past the level slot holding the rest (live.ts counts them); only such a
 * hierarchy pays for them.
 *
 * A Map, Set or byte array keeps its level where typed-containers.ts
 * says; a byte array's holds 0/1 (a `bit` slot), set to 1 by any raise.
 *
 * Only four IR nodes touch the slot: `typedIntegrity` raises the level,
 * `typedLevel` reads the level or the word, `typedDefined` stores into
 * the word, and `recordProto` reads or stores a record's prototype id. Everything Node does with them (refusing a write, composing
 * an isFrozen answer, the messages) is IR the frontend built
 * (frontend/lowering/integrity-writes.ts, integrity-presence.ts and
 * lower-integrity.ts), so no other emitter path knows the slot exists.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrRecordShape, IrType } from "../../../../ir/nodes.js";
import { FRAME_SHAPE_PREFIX } from "../consts/layout.js";
import { markDefined } from "../dyn/message-marks.js";
import { type FieldType, I32 } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import { recordOrderSlot } from "../state.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

/** Where the level starts in the slot; the bits below it hold the count. */
export const LEVEL_SHIFT = 30;
const DEFINED_MASK = (1 << LEVEL_SHIFT) - 1;
/** A level slot holding level 3, frozen, over no presence bits. */
export const FROZEN_SLOT = (3 << LEVEL_SHIFT) | 0;

/** Per Assembler: the vector keys that carry a level slot, as far as they
 * are known yet. */
const vecKeys = new WeakMap<object, Set<string>>();

/** Can `t`'s vector key be named without interning a type (vecKeyFor's
 * func and classval arms map the type first)? */
export function plainVecKey(t: IrType): boolean {
  switch (t.kind) {
    case "func":
    case "classval":
      return false;
    case "array":
    case "set":
      return plainVecKey(t.elem);
    case "map":
      return plainVecKey(t.key) && plainVecKey(t.value);
    default:
      return true;
  }
}

export const typedIntegrityPart = {
  /** VecBuilder's `levelLive`: does vector `key` carry a level slot? The
   * keys of the live array types (live.ts) are named once, on the first
   * question: the plain ones first, then those whose naming maps a
   * function or class type, which can intern other vectors on the way
   * (they are answered from the keys known so far). A vector interned
   * without the slot before its key was known cannot be given one: that
   * program refuses by name. */
  vecLevelLive(key: string): boolean {
    const live = this.integrityLive.arrays;
    if (live.size === 0) return false;
    let known = vecKeys.get(this);
    if (known === undefined) {
      const keys = new Set<string>();
      known = keys;
      vecKeys.set(this, keys);
      const types = [...live.values()];
      for (const t of types) if (plainVecKey(t)) keys.add(this.vecKeyFor(t));
      for (const t of types) {
        if (plainVecKey(t)) continue;
        const k = this.vecKeyFor(t);
        if (this.vecs.infos.get(k)?.level === null) this.refuse(`typedIntegrity:vec-interned-before-live:${k}`);
        keys.add(k);
      }
    }
    return known.has(key);
  },

  /** The S156 level slot of a record shape: the struct's last field, past
   * the fields, the overflow, the order pair and the identity-hash slot —
   * on a live shape only (frames never carry one). */
  recordLevelSlot(shape: IrRecordShape): number | null {
    if (!this.integrityLive.shapes.has(shape.id) || shape.id.startsWith(FRAME_SHAPE_PREFIX)) return null;
    return shape.fields.length + (shape.indexValue !== undefined ? 1 : 0) + (recordOrderSlot(shape) !== null ? 2 : 0) +
      (this.recordIdhSlot(shape) !== null ? 1 : 0);
  },

  /** How many zero-started i32 slots end a record shape's struct: its
   * identity-hash slot, its level slot and its copy-origin
   * number (record/copy-origin.ts), each where it exists. */
  recordTailN(shape: IrRecordShape): number {
    return (this.recordIdhSlot(shape) !== null ? 1 : 0) + (this.recordLevelSlot(shape) !== null ? 1 : 0) + (this.recordCopyOriginSlot(shape) !== null ? 1 : 0);
  },

  /** Appends a record struct's tail slots (recordTailN) to its fields. */
  pushRecordTail(shape: IrRecordShape, fields: FieldType[]): void {
    for (let n = this.recordTailN(shape); n > 0; n--) fields.push({ storage: I32, mutable: true });
  },

  /** Where a value of `e`'s type keeps its level: the struct, the field,
   * and how many spill words follow it (a class hierarchy whose presence
   * bits do not all fit in the slot; live.ts), or null when the
   * representation is not live. */
  levelSlotOf(e: WExpr): { struct: number; field: number; spill: number; bit?: true } | null {
    const t = e.type;
    if (t.kind === "map" || t.kind === "set" || t.kind === "bytes") return this.containerLevelSlot(e);
    if (t.kind === "record") {
      const info = this.recordInfo(t.shapeId, e.loc, false);
      return info === null || info.level === null ? null : { struct: info.struct, field: info.level, spill: 0 };
    }
    if (t.kind === "object") {
      const info = this.classInfo(t.className, e.loc);
      return info === null || info.level === undefined ? null : { struct: info.struct, field: info.level, spill: info.spill ?? 0 };
    }
    if (t.kind === "array") {
      const info = this.vecInfoFor(t, e.loc);
      return info === null || info.level === null ? null : { struct: info.struct, field: info.level, spill: 0 };
    }
    return null;
  },

  /** The field of presence word `word` (0 or absent: the level slot's own,
   * n > 0: the n-th spill word, which sits right past it). */
  presenceField(slot: { field: number; spill: number }, word: number | undefined): number {
    if (word === undefined || word === 0) return slot.field;
    if (word > slot.spill) throw new Error(`wasm emitter bug: spill word ${word} of a hierarchy with ${slot.spill}`);
    return slot.field + word;
  },

  /** `typedIntegrity`: the operand, its level first raised to at least
   * `level + 1` on a live representation (a slot holding its undefined, a
   * null reference, is left as it is, as freeze leaves a primitive). A
   * representation that is not live answers the operand alone. */
  emitTypedIntegrity(e: WExpr & { kind: "typedIntegrity" }): void {
    const c = this.fn.code;
    const slot = this.levelSlotOf(e.value);
    const extras = this.extrasSlotOf(e.value);
    this.walkExpr(e.value);
    // An array-extending interface's value raises its extras table with it.
    // An index-signature record's table holds attributes, not members: its
    // level stays in the record's own slot, which the define reads
    // (frontend/lowering/record-attrs/define.ts).
    const shape = e.value.type.kind === "record" ? this.recordShapes.get(e.value.type.shapeId) : undefined;
    const attrs = shape !== undefined && this.recordAttrSlot(shape) !== null;
    if (extras !== null && !attrs) this.raiseExtrasTable(e.value, extras, e.level);
    if (slot === null) return;
    const t = this.mapType(e.value.type, e.loc);
    if (t === null) throw new Error("wasm emitter bug: typedIntegrity on a live representation with no storage");
    const v = this.acquireScratch(t);
    c.localTee(v);
    c.refIsNull();
    c.i32Eqz();
    this.openIf();
    if (slot.bit === true) {
      // A byte array's 0/1: any raise makes it non-extensible.
      c.localGet(v);
      c.i32Const(1);
      c.structSet(slot.struct, slot.field);
      this.close();
      c.localGet(v);
      this.releaseScratch(t, v);
      return;
    }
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
   * bool "not 0"; with `defined`, presence word `word` and'd with that
   * mask; with `anyDefined`, the bool "some presence bit is set"); 0 for
   * a representation nothing freezes. */
  emitTypedLevel(e: WExpr & { kind: "typedLevel" }): void {
    const c = this.fn.code;
    const slot = this.levelSlotOf(e.value);
    if (e.anyDefined === true && slot !== null && slot.spill > 0) {
      // The slot's presence bits, or'd with every spill word.
      const t = this.mapType(e.value.type, e.loc);
      if (t === null) throw new Error("wasm emitter bug: typedLevel on a live class with no storage");
      const v = this.acquireScratch(t);
      this.walkExpr(e.value);
      c.localTee(v);
      c.structGet(slot.struct, slot.field);
      c.i32Const(DEFINED_MASK);
      c.i32And();
      for (let w = 1; w <= slot.spill; w++) {
        c.localGet(v);
        c.structGet(slot.struct, slot.field + w);
        c.i32Or();
      }
      c.i32Eqz();
      c.i32Eqz();
      this.releaseScratch(t, v);
      return;
    }
    this.walkExpr(e.value);
    if (slot === null) {
      c.drop();
      if (e.nonzero === true || e.anyDefined === true) c.i32Const(0);
      else c.f64Const(0);
      return;
    }
    c.structGet(slot.struct, this.presenceField(slot, e.defined !== undefined ? e.word : undefined));
    if (slot.bit === true) {
      // A byte array's 0/1 is the level itself, and "not 0" as it is.
      if (e.nonzero !== true) c.f64ConvertI32U();
      return;
    }
    if (e.anyDefined === true) {
      c.i32Const(DEFINED_MASK);
      c.i32And();
      c.i32Eqz();
      c.i32Eqz();
      return;
    }
    if (e.nonzero === true) {
      c.i32Const(DEFINED_MASK);
      c.i32GtU();
      return;
    }
    if (e.defined !== undefined) {
      c.i32Const(e.defined & DEFINED_MASK);
      c.i32And();
    } else {
      c.i32Const(LEVEL_SHIFT);
      c.i32ShrU();
    }
    c.f64ConvertI32U();
  },

  /** `typedDefined`: the instance's presence word becomes
   * `(word & keep) | set`: unconditionally right after a define (the level
   * is 0 there, so the word is the whole slot), or with `guarded` only
   * while the level is 0. A store that keeps nothing is one constant
   * store. With `word`, the store goes to that spill word (the guard still
   * reads the level slot). Nothing on a hierarchy that is not live. With
   * `member`, that field's own mark is set instead (dyn/message-marks.ts);
   * nothing where it has none. */
  emitTypedDefined(e: WExpr & { kind: "typedDefined" }): void {
    const c = this.fn.code;
    if (e.member !== undefined) {
      const info = e.value.type.kind === "object" ? this.classInfo(e.value.type.className, e.loc) : null;
      if (info?.marks?.has(e.member) !== true) return;
      const o = this.acquireScratch(this.classes.ref(info));
      this.walkExpr(e.value);
      c.localSet(o);
      markDefined(c, info, e.member, o);
      this.releaseScratch(this.classes.ref(info), o);
      return;
    }
    const slot = this.levelSlotOf(e.value);
    if (slot === null) return;
    const field = this.presenceField(slot, e.word);
    if (e.guarded !== true && e.keep === 0) {
      this.walkExpr(e.value);
      c.i32Const(e.set);
      c.structSet(slot.struct, field);
      return;
    }
    const t = this.mapType(e.value.type, e.loc);
    if (t === null) throw new Error("wasm emitter bug: typedDefined on a live class with no storage");
    const v = this.acquireScratch(t);
    this.walkExpr(e.value);
    c.localSet(v);
    if (e.guarded === true) {
      c.localGet(v);
      c.structGet(slot.struct, slot.field);
      c.i32Const(1 << LEVEL_SHIFT);
      c.i32LtU();
      this.openIf();
    }
    c.localGet(v);
    c.localGet(v);
    c.structGet(slot.struct, field);
    // The level is 0 here, so the slot is the word (a spill word holds
    // presence bits alone).
    if ((e.keep & DEFINED_MASK) !== DEFINED_MASK) {
      c.i32Const(e.keep);
      c.i32And();
    }
    c.i32Const(e.set);
    c.i32Or();
    c.structSet(slot.struct, field);
    if (e.guarded === true) this.close();
    this.releaseScratch(t, v);
  },

  /** SEMANTICS.md S161: a record's prototype literal. The id sits in the
   * level slot's low bits (a record has no presence bits there). Reading
   * answers whether it is `proto`; a shape whose slot nothing made live
   * never had one, so it answers false. Setting keeps the level. */
  emitRecordProto(e: WExpr & { kind: "recordProto" }): void {
    const c = this.fn.code;
    const slot = this.levelSlotOf(e.value);
    if (e.set !== true) {
      this.walkExpr(e.value);
      if (slot === null) {
        c.drop();
        c.i32Const(0);
        return;
      }
      c.structGet(slot.struct, slot.field);
      c.i32Const(DEFINED_MASK);
      c.i32And();
      c.i32Const(e.proto);
      c.i32Eq();
      return;
    }
    if (slot === null) throw new Error("wasm emitter bug: recordProto set on a shape with no level slot");
    const t = this.mapType(e.value.type, e.loc);
    if (t === null) throw new Error("wasm emitter bug: recordProto on a record with no storage");
    const v = this.acquireScratch(t);
    this.walkExpr(e.value);
    c.localTee(v);
    c.localGet(v);
    c.structGet(slot.struct, slot.field);
    c.i32Const(~DEFINED_MASK);
    c.i32And();
    c.i32Const(e.proto);
    c.i32Or();
    c.structSet(slot.struct, slot.field);
    this.releaseScratch(t, v);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    vecLevelLive: (typeof typedIntegrityPart)["vecLevelLive"];
    recordLevelSlot: (typeof typedIntegrityPart)["recordLevelSlot"];
    recordTailN: (typeof typedIntegrityPart)["recordTailN"];
    pushRecordTail: (typeof typedIntegrityPart)["pushRecordTail"];
    levelSlotOf: (typeof typedIntegrityPart)["levelSlotOf"];
    presenceField: (typeof typedIntegrityPart)["presenceField"];
    emitTypedIntegrity: (typeof typedIntegrityPart)["emitTypedIntegrity"];
    emitTypedLevel: (typeof typedIntegrityPart)["emitTypedLevel"];
    emitTypedDefined: (typeof typedIntegrityPart)["emitTypedDefined"];
    emitRecordProto: (typeof typedIntegrityPart)["emitRecordProto"];
  }
}
