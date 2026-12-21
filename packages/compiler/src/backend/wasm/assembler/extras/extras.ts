/* Assembler part: the extras table of an array-extending interface's
 * value (live.ts has the representation; frontend/lowering/array-extras/
 * builds everything Node does with it).
 *
 * The slot is the core struct's last field, a `(ref null eq)` that starts
 * null (codeb/state.ts addNullTailType): a vector's past its idh and level
 * slots (arrays.ts VecBuilder.info), a tuple record's past its own tail
 * (record/layout.ts). It holds the table, a dynamic object (jsval), once
 * the value has a named property. `arrExtras` reads it (undefined when
 * null) or, with `table`, stores one.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrRecordShape, IrType } from "../../../../ir/nodes.js";
import { recordOrderSlot } from "../state.js";
import { EQ_HEAP } from "../../dynb/layout.js";
import { I32, type FieldType } from "../../module.js";
import { Code } from "../../code.js";
import type { WExpr } from "../../smb/wir.js";
import { openedArrayType } from "../record/tuple-open.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";
import { LEVEL_SHIFT, plainVecKey } from "../integrity/typed-integrity.js";

/** Per Assembler: the vector keys that carry an extras slot, as far as
 * they are known yet. */
const vecKeys = new WeakMap<object, Set<string>>();

/** Per Assembler: the `%w.extrasOf` / `%w.extrasCount` function indices. */
const helpers = new WeakMap<object, { of?: number; count?: number; countStr?: number; ensure?: number }>();

/** extrasEnsure's i32 local: the level less one. */
const LV = 2;

export const extrasPart = {
  /** VecBuilder's `extrasLive`: does vector `key` carry an extras slot?
   * Named as vecLevelLive names its keys: a vector interned without the
   * slot before its key was known cannot be given one, and that program
   * refuses by name. */
  vecExtrasLive(key: string): boolean {
    const live = this.extrasLive.arrays;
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
        if (this.vecs.infos.get(k)?.extras === null) this.refuse(`arrExtras:vec-interned-before-live:${k}`);
        keys.add(k);
      }
    }
    return known.has(key);
  },

  /** A tuple record shape's extras slot: its struct's last field, past
   * every other (recordTailN's i32 slots included), on a live shape only. */
  recordExtrasSlot(shape: IrRecordShape): number | null {
    // An opening tuple's is its vector's own.
    if (shape.opens !== undefined) return this.vecInfoFor(openedArrayType(shape)!, undefined)?.extras ?? null;
    if (!this.extrasLive.shapes.has(shape.id)) return null;
    return shape.fields.length + (shape.indexValue !== undefined ? 1 : 0) + (recordOrderSlot(shape) !== null ? 2 : 0) + this.recordTailN(shape);
  },

  /** Whether a record struct ends in a null-started reference: a tuple's
   * extras table, or a copy's original (record/copy-origin.ts). */
  recordRefTail(shape: IrRecordShape): boolean {
    return this.recordExtrasSlot(shape) !== null || this.recordCopyOriginSlot(shape) !== null;
  },

  /** Appends that slot to a record struct's fields (after pushRecordTail). */
  pushRecordRefTail(shape: IrRecordShape, fields: FieldType[]): void {
    if (this.recordRefTail(shape)) fields.push({ storage: { kind: "ref", nullable: true, typeIndex: EQ_HEAP }, mutable: true });
  },

  /** Where a value of `e`'s type keeps its extras table, or null. */
  extrasSlotOf(e: WExpr): { struct: number; field: number } | null {
    const t = e.type;
    if (t.kind === "record") {
      const info = this.recordInfo(t.shapeId, e.loc, false);
      const shape = this.recordShapes.get(t.shapeId);
      const field = shape === undefined ? null : this.recordExtrasSlot(shape);
      return info === null || field === null ? null : { struct: info.struct, field };
    }
    if (t.kind === "array") {
      const info = this.vecInfoFor(t, e.loc);
      return info === null || info.extras === null ? null : { struct: info.struct, field: info.extras };
    }
    return null;
  },

  /** `arrExtras`: the table (jsval; undefined while the slot is null), or
   * with `table`, its store (void). */
  emitArrExtras(e: WExpr & { kind: "arrExtras" }): void {
    const c = this.fn.code;
    const slot = this.extrasSlotOf(e.value);
    if (slot === null) {
      this.refuse(`arrExtras:no-slot:${e.value.type.kind}`, e.loc);
      return;
    }
    this.walkExpr(e.value);
    if (e.table !== undefined) {
      this.walkExpr(e.table);
      c.structSet(slot.struct, slot.field);
      return;
    }
    const eq = { kind: "ref" as const, nullable: true, typeIndex: EQ_HEAP };
    const t = this.acquireScratch(eq);
    c.structGet(slot.struct, slot.field);
    c.localTee(t);
    c.refIsNull();
    c.ifResult(this.dyn.dynRef());
    c.globalGet(this.dyn.undefinedGlobal());
    c.else_();
    c.localGet(t);
    c.refCastNull(this.dyn.dynT());
    c.end();
    this.releaseScratch(eq, t);
  },

  /** Under typedIntegrity: the operand (on the stack, left there) raises
   * its extras table, when it has one, to the same level (%w.om.integrity:
   * 0 preventExtensions, 1 seal, 2 freeze), so a write to a frozen
   * value's named member meets the table's own TypeError. */
  raiseExtrasTable(value: WExpr, slot: { struct: number; field: number }, level: 0 | 1 | 2): void {
    const c = this.fn.code;
    const t = this.mapType(value.type, value.loc);
    if (t === null) throw new Error("wasm emitter bug: an extras-carrying value with no storage");
    const v = this.acquireScratch(t);
    const eq = { kind: "ref" as const, nullable: true, typeIndex: EQ_HEAP };
    const tbl = this.acquireScratch(eq);
    c.localTee(v);
    c.refIsNull();
    c.i32Eqz();
    this.openIf();
    c.localGet(v);
    c.structGet(slot.struct, slot.field);
    c.localTee(tbl);
    c.refIsNull();
    c.i32Eqz();
    this.openIf();
    c.localGet(tbl);
    c.refCastNull(this.dyn.dynT());
    c.i32Const(level);
    c.call(this.dyn.om.integrity());
    c.drop();
    this.close();
    this.close();
    c.localGet(v);
    this.releaseScratch(eq, tbl);
    this.releaseScratch(t, v);
  },

  /** Every live extras slot, one per struct type. */
  extrasSlots(): { struct: number; field: number; level: number | null }[] {
    const out = new Map<number, { struct: number; field: number; level: number | null }>();
    for (const t of this.extrasLive.arrays.values()) {
      const info = this.vecInfoFor(t, undefined);
      if (info !== null && info.extras !== null) out.set(info.struct, { struct: info.struct, field: info.extras, level: info.level });
    }
    for (const id of this.extrasLive.shapes) {
      const info = this.recordInfo(id, undefined, false);
      const shape = this.recordShapes.get(id);
      const field = shape === undefined ? null : this.recordExtrasSlot(shape);
      if (info !== null && field !== null) out.set(info.struct, { struct: info.struct, field, level: info.level });
    }
    return [...out.values()];
  },

  /** `%w.extrasEnsure(eqref) → (ref null $dyn)`: the extras table of the
   * static value `eqref` is (a view's token), made empty first when it has
   * none yet, at the core's integrity level (S156's level slot: a table
   * is only ever as extensible as its core), so a write through a view
   * meets the object model's [[Set]] with Node's rejections. Null when
   * the value is of no core that carries a table. */
  extrasEnsureHelper(): number {
    let h = helpers.get(this);
    if (h === undefined) helpers.set(this, (h = {}));
    if (h.ensure !== undefined) return h.ensure;
    const dyn = this.dyn;
    const eq = { kind: "ref" as const, nullable: true, typeIndex: EQ_HEAP };
    const idx = this.mb.declareFunc(this.mb.funcType([eq], [dyn.dynRef()]), "%w.extrasEnsure");
    h.ensure = idx;
    const T = 1;
    const c = new Code();
    for (const slot of this.extrasSlots()) {
      c.localGet(0);
      c.refTest(slot.struct);
      c.ifVoid();
      c.localGet(0);
      c.refCast(slot.struct);
      c.structGet(slot.struct, slot.field);
      c.refCastNull(dyn.dynT());
      c.localTee(T);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(T);
      c.return_();
      c.end();
      dyn.boxObj(c, (x) => dyn.pushNewObj(x, false));
      c.localSet(T);
      if (slot.level !== null) {
        // levels 1, 2, 3 (not extensible, sealed, frozen) are om.integrity's 0, 1, 2
        c.localGet(0);
        c.refCast(slot.struct);
        c.structGet(slot.struct, slot.level);
        c.i32Const(LEVEL_SHIFT);
        c.i32ShrU();
        c.i32Const(1);
        c.i32Sub();
        c.localTee(LV);
        c.i32Const(0);
        c.i32GeS();
        c.ifVoid();
        c.localGet(T);
        c.localGet(LV);
        c.call(dyn.om.integrity());
        c.drop();
        c.end();
      }
      c.localGet(0);
      c.refCast(slot.struct);
      c.localGet(T);
      c.structSet(slot.struct, slot.field);
      c.localGet(T);
      c.return_();
      c.end();
    }
    c.refNull(dyn.dynT());
    this.mb.setBody(idx, [dyn.dynRef(), I32], c.bytes());
    return idx;
  },

  /** `%w.extrasOf(eqref) → (ref null $dyn)`: the extras table of the
   * static value `eqref` is (a view's token), null when it is no value of
   * a core that carries one, or has none yet (the dynamic printer's
   * lookup, inspb/extras-entries.ts). */
  extrasOfHelper(): number {
    let h = helpers.get(this);
    if (h === undefined) helpers.set(this, (h = {}));
    if (h.of !== undefined) return h.of;
    const eq = { kind: "ref" as const, nullable: true, typeIndex: EQ_HEAP };
    const idx = this.mb.declareFunc(this.mb.funcType([eq], [this.dyn.dynRef()]), "%w.extrasOf");
    h.of = idx;
    const c = new Code();
    for (const slot of this.extrasSlots()) {
      c.localGet(0);
      c.refTest(slot.struct);
      c.ifVoid();
      c.localGet(0);
      c.refCast(slot.struct);
      c.structGet(slot.struct, slot.field);
      c.refCastNull(this.dyn.dynT());
      c.return_();
      c.end();
    }
    c.refNull(this.dyn.dynT());
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** `%w.extrasCount(eqref) → i32`: how many enumerable named members,
   * string- or symbol-keyed, the static value `eqref` has (0 with no
   * table): what Node's object spread, Object.assign, deep equality and
   * printing see. With `stringsOnly` (`%w.extrasCountStr`), the
   * string-keyed ones only: structuredClone's, which drops symbol keys. */
  extrasCountHelper(stringsOnly = false): number {
    let h = helpers.get(this);
    if (h === undefined) helpers.set(this, (h = {}));
    const cached = stringsOnly ? h.countStr : h.count;
    if (cached !== undefined) return cached;
    const eq = { kind: "ref" as const, nullable: true, typeIndex: EQ_HEAP };
    const idx = this.mb.declareFunc(this.mb.funcType([eq], [I32]), stringsOnly ? "%w.extrasCountStr" : "%w.extrasCount");
    if (stringsOnly) h.countStr = idx;
    else h.count = idx;
    const dyn = this.dyn;
    const c = new Code();
    c.localGet(0);
    c.call(this.extrasOfHelper());
    c.localTee(1);
    c.refIsNull();
    c.ifResult(I32);
    c.i32Const(0);
    c.else_();
    c.localGet(1);
    // bit 8 adds the enumerable symbol-keyed members
    c.i32Const(dyn.symLive && !stringsOnly ? 2 | 8 : 2);
    c.call(dyn.objWalk());
    c.localSet(1);
    dyn.arrLen(c, (x) => {
      dyn.arrPayload(x, (y) => y.localGet(1));
    });
    c.end();
    this.mb.setBody(idx, [dyn.dynRef()], c.bytes());
    return idx;
  },

  /** Does a value of static type `t` carry an extras slot (an array or a
   * tuple record whose representation is extras-live)? */
  typeCarriesExtras(t: IrType): boolean {
    if (t.kind === "array") return this.extrasLive.arrays.size > 0 && this.vecInfoFor(t, undefined)?.extras != null;
    if (t.kind !== "record" || !this.extrasLive.shapes.has(t.shapeId)) return false;
    const shape = this.recordShapes.get(t.shapeId);
    return shape !== undefined && this.recordExtrasSlot(shape) !== null;
  },

  /** In a static→dyn copy of a value of type `t` (param 0, dyn/from.ts):
   * a value with named members stops by name. A dynamic array holds no
   * named members on this tier, so the copy (structuredClone,
   * assert.deepStrictEqual, …) could not keep them, where Node's would
   * (SEMANTICS.md S159). Nothing for a type that carries no table. */
  emitExtrasCopyFence(c: Code, t: IrType): void {
    if (!this.typeCarriesExtras(t)) return;
    c.localGet(0);
    c.call(this.extrasCountHelper());
    c.ifVoid();
    this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, "a dynamic copy of an array with named members is not supported yet (SEMANTICS.md S159)"), null);
    c.unreachable();
    c.end();
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    vecExtrasLive: (typeof extrasPart)["vecExtrasLive"];
    recordExtrasSlot: (typeof extrasPart)["recordExtrasSlot"];
    recordRefTail: (typeof extrasPart)["recordRefTail"];
    pushRecordRefTail: (typeof extrasPart)["pushRecordRefTail"];
    extrasSlotOf: (typeof extrasPart)["extrasSlotOf"];
    emitArrExtras: (typeof extrasPart)["emitArrExtras"];
    raiseExtrasTable: (typeof extrasPart)["raiseExtrasTable"];
    extrasSlots: (typeof extrasPart)["extrasSlots"];
    extrasOfHelper: (typeof extrasPart)["extrasOfHelper"];
    extrasCountHelper: (typeof extrasPart)["extrasCountHelper"];
    extrasEnsureHelper: (typeof extrasPart)["extrasEnsureHelper"];
    typeCarriesExtras: (typeof extrasPart)["typeCarriesExtras"];
    emitExtrasCopyFence: (typeof extrasPart)["emitExtrasCopyFence"];
  }
}
