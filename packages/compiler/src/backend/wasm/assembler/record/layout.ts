/* Assembler part: a record shape's struct layout. The structural edges
 * between shapes, a recursive SCC resolved as one rec group, the cached
 * record info and its refusal, the overflow store's MapInfo, and the
 * identity-hash slot.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrRecordShape, type IrType, type SrcLoc, arrayOf, F64 as IR_F64 } from "../../../../ir/nodes.js";
import type { MapInfo } from "../../maps.js";
import type { VecInfo } from "../../arrays.js";
import type { Code } from "../../code.js";
import { addNullTailType, addZeroTailType } from "../../codeb/state.js";
import { F64, I32, type ValType } from "../../module.js";
import { VEC_IDH } from "../../vec/layout.js";
import { FRAME_SHAPE_PREFIX } from "../consts/layout.js";
import { type PlainRecordInfo, type RecordInfo, recordOrderSlot } from "../state.js";
import { TupleElems } from "./fields.js";
import { openedArrayType, type TupleOpenLayout } from "./tuple-open.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const recordLayoutPart = {
  /** The shapes a type's wasm representation NAMES — through record
   * fields, array elements and a function type's signature (a closure's
   * function type spells its parameters' and result's refs, so a record
   * whose function field takes or returns the record itself is on a
   * cycle: `slice(): R`). Unions, promises and dyn route through a shared
   * struct, so they end the walk. */
  structRefs(t: IrType, out: Set<string>): void {
    if (t.kind === "record") {
      out.add(t.shapeId);
      return;
    }
    if (t.kind === "array") this.structRefs(t.elem, out);
    if (t.kind === "func") {
      for (const p of t.params) this.structRefs(p, out);
      this.structRefs(t.ret, out);
    }
  },

  /** Every shape reachable from `shapeId` along those edges. */
  structReach(shapeId: string): Set<string> {
    const seen = new Set<string>();
    const stack = [shapeId];
    while (stack.length > 0) {
      const id = stack.pop()!;
      const shape = this.recordShapes.get(id);
      if (shape === undefined) continue;
      const next = new Set<string>();
      for (const f of shape.fields) this.structRefs(f.type, next);
      if (shape.indexValue !== undefined) this.structRefs(shape.indexValue, next);
      for (const n of next) {
        if (seen.has(n)) continue;
        seen.add(n);
        stack.push(n);
      }
    }
    return seen;
  },

  /** `shapeId`'s strongly-connected component, or an EMPTY set when the
   * shape is not on a struct-level cycle. Memoized for every member at
   * once — they all share one answer. */
  recordScc(shapeId: string): ReadonlySet<string> {
    const hit = this.recordSccs.get(shapeId);
    if (hit !== undefined) return hit;
    const forward = this.structReach(shapeId);
    const scc = new Set<string>();
    if (forward.has(shapeId)) {
      scc.add(shapeId);
      for (const id of forward) {
        if (id !== shapeId && this.structReach(id).has(shapeId)) scc.add(id);
      }
    }
    for (const id of scc) this.recordSccs.set(id, scc);
    if (scc.size === 0) this.recordSccs.set(shapeId, scc);
    return scc;
  },

  /** Resolve a whole SCC as one rec group. Every member ends up in
   * `recordInfos` — with a struct on success, null on refusal, and never
   * a half-built mixture. */
  resolveRecGroup(scc: ReadonlySet<string>, loc: SrcLoc | undefined, soft: boolean): void {
    // Spans do not nest, and a second group opening inside one would
    // silently merge into it — every entry between begin and end joins
    // whoever opened first, so the group would stop being the SCC and
    // two shapes would acquire an identity no unbracketed twin can
    // match. Nothing reaches here re-entrantly today (`structRefs` stops
    // at unions, and mapTypeSoft answers a union with the shared base
    // rather than mapping arms), which is precisely why this is an
    // assert: the property should fail loudly if it stops holding rather
    // than survive on the accident that identical groups canonicalize.
    if (this.recGroupOpen) {
      throw new Error(`wasm emitter bug: rec group for ${[...scc].sort().join(",")} opened inside another`);
    }
    const members = [...scc].sort();
    for (const id of members) {
      if (this.recordShapes.get(id) === undefined) {
        for (const m of members) this.recordInfos.set(m, null);
        if (!soft) this.refuseRecord(id, loc);
        return;
      }
    }
    // PRE-RESOLVE everything the members need that is NOT in the SCC,
    // OUTSIDE the span — otherwise it would be interned inside and join
    // the group. A field (or indexValue) type that reaches the SCC at all
    // is itself on a cycle through this member and so is already a
    // member, which is why this test is exactly "touches the SCC".
    for (const id of members) {
      const shape = this.recordShapes.get(id)!;
      const preResolve = (t: IrType): void => {
        const refs = new Set<string>();
        this.structRefs(t, refs);
        const reachesScc = [...refs].some((r) => scc.has(r) || [...this.structReach(r)].some((s) => scc.has(s)));
        if (!reachesScc) {
          this.mapTypeSoft(t);
          return;
        }
        // A function type on the cycle: its closure pair interns inside
        // the span (it names a member), but the parts of its signature
        // that do not reach the SCC still resolve outside it.
        if (t.kind === "func") {
          for (const p of t.params) preResolve(p);
          if (t.ret.kind !== "void") preResolve(t.ret);
        }
      };
      for (const f of shape.fields) preResolve(f.type);
      if (shape.indexValue !== undefined) preResolve(shape.indexValue);
    }
    this.recGroupOpen = true;
    this.mb.beginRecGroup();
    // An opening tuple extends its array's vector struct, and a supertype
    // must come first in the type section: those claim their indices ahead
    // of every member (the vector's fields may name the members).
    const supers = members.filter((id) => this.recordShapes.get(id)!.opens !== undefined).map((id) => this.mb.reserveType(`vec-super:${id}`));
    for (const id of members) {
      // A frame shape subtypes frameBase, and a reservation cannot carry
      // a supertype — no corpus program puts a frame on a cycle, so this
      // asserts rather than handles.
      if (id.startsWith(FRAME_SHAPE_PREFIX)) {
        throw new Error(`wasm emitter bug: resumable frame shape ${id} on a struct-level cycle`);
      }
      this.recordReserved.set(id, this.mb.reserveType(`record:${id}`));
    }
    this.defineOpenTuples(members, supers);
    const built: { id: string; fields: { storage: ValType; mutable: boolean }[]; overflow: MapInfo | null }[] = [];
    for (const id of members) {
      const shape = this.recordShapes.get(id)!;
      if (shape.opens !== undefined) {
        built.push({ id, fields: [], overflow: null }); // defineOpenTuples
        continue;
      }
      // The in-SCC members now resolve to their reservations, and the
      // vector types an array field needs intern HERE — inside the span,
      // which is where they belong: a vec of an SCC member is on the
      // cycle too (vec struct -> buffer array -> member struct). A
      // hybrid member's overflow map is exactly the same story: its
      // valsBuf element type may itself be the reservation being defined
      // right now (`{ [k: string]: Self }`), so it must resolve HERE too
      // — never before beginRecGroup, never after endRecGroup.
      const fields = shape.fields.map((f) => ({ storage: this.mapTypeSoft(f.type), mutable: true }));
      let overflow: MapInfo | null = null;
      if (shape.indexValue !== undefined) {
        overflow = this.overflowInfoFor(shape, undefined, true);
        fields.push({ storage: overflow === null ? I32 : this.maps.mapRef(overflow), mutable: true });
      }
      if (recordOrderSlot(shape) !== null) fields.push({ storage: this.mapTypeSoft(arrayOf(IR_F64)), mutable: true }, { storage: F64, mutable: true });
      this.pushRecordTail(shape, fields);
      this.pushRecordRefTail(shape, fields);
      built.push({ id, fields, overflow });
    }
    for (const { id, fields } of built) {
      if (this.recordShapes.get(id)!.opens !== undefined) continue;
      this.mb.defineType(this.recordReserved.get(id)!, { kind: "struct", fields });
      const tail = this.recordTailN(this.recordShapes.get(id)!);
      if (tail > 0) addZeroTailType(this.recordReserved.get(id)!, tail);
      if (this.recordRefTail(this.recordShapes.get(id)!)) addNullTailType(this.recordReserved.get(id)!);
    }
    this.mb.endRecGroup();
    this.recGroupOpen = false;
    // DEFENSIVE: a member whose indexValue type mapType/mapTypeSoft has no
    // arm for (regex/child/secureCtx — isSupportedIndexValue permits them,
    // but they never got a wasm representation) would get the I32
    // placeholder above instead of a real overflow, and the WHOLE GROUP
    // must refuse rather than hand back a struct silently missing its
    // overflow's real shape (the type-section entries all still exist —
    // defineType already ran, unavoidable inside an open span — harmless
    // bloat, the existing self-recursion-poisons-the-cache path tolerates
    // the same). No known corpus or probe reaches this branch today: it
    // needs a bare regex/child/secureCtx index VALUE inside a genuinely
    // RECURSIVE (SCC) shape specifically — a union-wrapped one dodges it
    // via unions.baseRef() instead of the leaf type — and no such shape is
    // known to exist. Kept for the same reason the non-recursive
    // `recordInfo` path (below) keeps its twin: an unmappable index value
    // is a real, if currently unconstructed, failure mode.
    const anyOverflowFailed = built.some(
      ({ id, overflow }) => this.recordShapes.get(id)!.indexValue !== undefined && overflow === null,
    );
    if (anyOverflowFailed) {
      for (const { id } of built) {
        this.recordInfos.set(id, null);
        this.recordReserved.delete(id);
      }
      if (!soft) this.refuse("record:index-signature-value", loc);
      return;
    }
    for (const { id, overflow } of built) {
      const shape = this.recordShapes.get(id)!;
      this.recordInfos.set(id, this.makeRecordInfo(shape, this.recordReserved.get(id)!, overflow));
      this.recordReserved.delete(id);
    }
  },

  /** The shape's overflow store's MapInfo — a synthetic `{ kind: "map",
   * key: { kind: "string" }, value: shape.indexValue }` fed through the
   * SAME `mapInfoFor` a user `Map<string, V>` uses (maps.ts's "ONE
   * compact-dict backs all three surfaces" thesis, increment-17 brief
   * §0 — a `Record<string, number>`'s overflow and a user
   * `Map<string, number>` intern the IDENTICAL struct + helper family,
   * since `mapInfoFor`'s key never distinguishes their origin). */
  overflowInfoFor(shape: IrRecordShape, loc: SrcLoc | undefined, soft: boolean): MapInfo | null {
    if (shape.indexValue === undefined) {
      throw new Error(`wasm emitter bug: overflowInfoFor on shape ${shape.id} without an index signature`);
    }
    const synthetic: IrType = { kind: "map", key: { kind: "string" }, value: shape.indexValue };
    return this.mapInfoFor(synthetic, loc, soft);
  },

  /** Object keys: the record's identity-hash slot index — past the fields,
   * the overflow and the order pair — in a module with identity-keyed
   * containers; frames (never values) carry none. */
  recordIdhSlot(shape: IrRecordShape): number | null {
    if (!this.idKeys || shape.id.startsWith(FRAME_SHAPE_PREFIX)) return null;
    return shape.fields.length + (shape.indexValue !== undefined ? 1 : 0) + (recordOrderSlot(shape) !== null ? 2 : 0);
  },

  /** The record's info over its struct. A tuple's element slots go into
   * `TupleElems`, the one accessor for them (record/fields.ts); a plain
   * record's into `fieldIndex`. Slots follow the shape's field order. */
  makeRecordInfo(shape: IrRecordShape, struct: number, overflow: MapInfo | null): RecordInfo {
    const idh = this.recordIdhSlot(shape);
    const level = this.recordLevelSlot(shape);
    if (shape.tuple === true) {
      if (overflow !== null) throw new Error(`wasm emitter bug: tuple shape ${shape.id} with an overflow map`);
      const open = this.tupleOpenLayouts.get(shape.id) ?? null;
      if (shape.opens !== undefined) {
        // Mid-group, before the vector exists, only the reference type is
        // read (recordInfo's reservation answer).
        const vecStruct = open?.vec.struct ?? this.tupleSupers.get(shape.id);
        if (shape.opens === "either" && vecStruct === undefined) throw new Error(`wasm emitter bug: opening tuple ${shape.id} named before its vector`);
        const refStruct = shape.opens === "either" ? vecStruct! : struct;
        const access = open === null ? null : {
          get: (c: Code, name: string) => c.call(this.tupleOpenGetFn(open, name)),
          set: (c: Code, name: string) => c.call(this.tupleOpenSetFn(open, name)),
          init: (c: Code, name: string) => c.structSet(open.ext, open.base + Number(name)),
          alloc: (c: Code) => this.emitTupleOpenAlloc(c, open),
        };
        return { tuple: true, open, struct: refStruct, elems: new TupleElems(shape, struct, access), overflow: null, order: null, idh: this.idKeys ? VEC_IDH : null, level: open?.vec.level ?? null };
      }
      return { tuple: true, open: null, struct, elems: new TupleElems(shape, struct, null), overflow: null, order: null, idh, level };
    }
    const fieldIndex = new Map(shape.fields.map((f, i) => [f.name, i]));
    return { tuple: false, struct, fieldIndex, overflow, order: recordOrderSlot(shape), idh, level };
  },

  /** Inside a rec group's span, every member reserved: the opening tuples'
   * vectors, at the indices reserved ahead of the members, then the tuples
   * themselves. */
  defineOpenTuples(members: readonly string[], supers: readonly number[]): void {
    const spare = [...supers];
    const opening = members.map((id) => this.recordShapes.get(id)!).filter((s) => s.opens !== undefined);
    const byKey = new Map<string, number>();
    for (const shape of opening) {
      const key = this.vecKeyFor(openedArrayType(shape)!);
      if (!byKey.has(key)) byKey.set(key, spare.shift()!);
      this.tupleSupers.set(shape.id, byKey.get(key)!);
    }
    for (const [key, idx] of byKey) this.vecs.claims.set(key, idx);
    for (const shape of opening) {
      const vec = this.vecInfoFor(openedArrayType(shape)!, undefined);
      if (vec === null || vec.struct !== this.tupleSupers.get(shape.id)) throw new Error(`wasm emitter bug: opening tuple ${shape.id}'s vector is not at its reserved index`);
      this.defineOpenTuple(shape, vec, this.recordReserved.get(shape.id)!);
    }
    // Two tuple types over one vector leave a reservation over.
    for (const idx of spare) this.mb.defineType(idx, { kind: "struct", fields: [] });
  },

  /** Defines an opening tuple's struct, a subtype of its vector's, at a
   * reserved index or a new one, and keeps its layout. */
  defineOpenTuple(shape: IrRecordShape, vec: VecInfo, reserved: number | null): TupleOpenLayout {
    const { fields, layout } = this.tupleOpenFields(shape, vec);
    let ext: number;
    if (reserved === null) ext = this.mb.subStructType(`tuple-open:${shape.id}`, fields, vec.struct);
    else {
      ext = reserved;
      this.mb.defineType(reserved, { kind: "struct", fields, sub: { supers: [vec.struct], final: true } });
    }
    const made = { ...layout, ext };
    this.tupleOpenLayouts.set(shape.id, made);
    return made;
  },

  recordInfo(shapeId: string, loc: SrcLoc | undefined, soft: boolean): RecordInfo | null {
    const cached = this.recordInfos.get(shapeId);
    if (cached !== undefined) {
      if (cached === null && !soft) this.refuseRecord(shapeId, loc);
      return cached;
    }
    // Mid-group: the reservation IS the answer, which is what lets a
    // member's fields name the others. `overflow: null` here is never
    // actually read — the only path back into recordInfo mid-group is a
    // recursive TYPE reference (mapType's "record" case wanting `.struct`
    // for a ValType ref), never a value-level consumer of the overflow
    // map, so this placeholder is safe.
    const reserved = this.recordReserved.get(shapeId);
    if (reserved !== undefined) {
      const shape = this.recordShapes.get(shapeId);
      if (shape === undefined) throw new Error(`unknown record shape ${shapeId}`);
      return this.makeRecordInfo(shape, reserved, null);
    }
    const shape = this.recordShapes.get(shapeId);
    if (shape === undefined) throw new Error(`unknown record shape ${shapeId}`);
    const scc = this.recordScc(shapeId);
    if (scc.size > 0) {
      this.resolveRecGroup(scc, loc, soft);
      const made = this.recordInfos.get(shapeId) ?? null;
      if (made === null && !soft) this.refuseRecord(shapeId, loc);
      return made;
    }
    if (this.recordInFlight.has(shapeId)) {
      this.recordInfos.set(shapeId, null);
      if (!soft) this.refuseRecord(shapeId, loc);
      return null;
    }
    const opened = openedArrayType(shape);
    if (opened !== null) {
      const vec = this.vecInfoFor(opened, loc);
      if (vec === null) {
        this.recordInfos.set(shapeId, null);
        return null;
      }
      const made = this.makeRecordInfo(shape, this.defineOpenTuple(shape, vec, null).ext, null);
      this.recordInfos.set(shapeId, made);
      return made;
    }
    this.recordInFlight.add(shapeId);
    const fields = shape.fields.map((f) => ({ storage: this.mapTypeSoft(f.type), mutable: true }));
    let overflow: MapInfo | null = null;
    if (shape.indexValue !== undefined) {
      overflow = this.overflowInfoFor(shape, undefined, true);
      fields.push({ storage: overflow === null ? I32 : this.maps.mapRef(overflow), mutable: true });
    }
    if (recordOrderSlot(shape) !== null) fields.push({ storage: this.mapTypeSoft(arrayOf(IR_F64)), mutable: true }, { storage: F64, mutable: true });
    this.pushRecordTail(shape, fields);
    this.pushRecordRefTail(shape, fields);
    this.recordInFlight.delete(shapeId);
    // A self-recursive shape poisoned its own cache entry while its
    // fields mapped — keep the refusal, never the placeholder struct.
    if (this.recordInfos.get(shapeId) === null) {
      if (!soft) this.refuseRecord(shapeId, loc);
      return null;
    }
    // The overflow's value type has no wasm representation at all
    // (isSupportedIndexValue permits regex/child/secureCtx, which
    // mapType/mapTypeSoft have no arm for — a SPLIT name from the generic
    // "record:index-signature" bucket, which no longer applies to most
    // index-signature shapes now that they succeed) — never hand back a
    // struct with a placeholder standing in for a real overflow map.
    if (shape.indexValue !== undefined && overflow === null) {
      this.recordInfos.set(shapeId, null);
      if (!soft) this.refuse("record:index-signature-value", loc);
      return null;
    }
    // A resumable function's frame is a SUBTYPE of the shared frame base,
    // which is the whole reason one waiter queue can hold every async
    // function's parked frames (statemachine.ts's ONE RESUME SIGNATURE).
    // Keyed by shape id — two frames with identical layouts are still
    // distinct declarations, exactly like closure envs. (Frame shapes
    // never carry an index signature — resumable-function frames are
    // compiler-synthesized, never derived from a TS index-signature type
    // — so `overflow` is always null on this branch in practice.)
    const refTail = this.recordRefTail(shape);
    const struct = shapeId.startsWith(FRAME_SHAPE_PREFIX)
      ? this.mb.subStructType(`frame:${shapeId}`, fields, this.frameBaseType())
      : this.recordTailN(shape) > 0 || refTail ? this.mb.idSlotStructType(fields, this.recordTailN(shape), refTail) : this.mb.structType(fields);
    const made = this.makeRecordInfo(shape, struct, overflow);
    if (this.recordTailN(shape) > 0) addZeroTailType(struct, this.recordTailN(shape));
    if (refTail) addNullTailType(struct);
    this.recordInfos.set(shapeId, made);
    return made;
  },

  /** `recordInfo` for a shape the compiler synthesizes as a plain record
   * (a runtime result record, a frame): never a tuple, whose elements only
   * `TupleElems` reaches (record/fields.ts). */
  plainRecordInfo(shapeId: string, loc: SrcLoc | undefined, soft: boolean): PlainRecordInfo | null {
    const info = this.recordInfo(shapeId, loc, soft);
    if (info !== null && info.tuple) throw new Error(`wasm emitter bug: shape ${shapeId} is a tuple where a plain record is required`);
    return info;
  },

  /** The generic "this shape's cached answer is null" refuser — reached
   * from a CACHE HIT (`recordInfo`'s top check), so it cannot simply
   * remember why the FIRST resolution attempt failed; it recomputes the
   * honest reason instead. `record:index-signature` (the old blanket
   * name) is now DEAD in practice: index-signature shapes generally
   * SUCCEED since increment 17 stage B, and the two paths that still
   * refuse one call `this.refuse` directly with their own specific name
   * (`record:index-signature-value`) rather than through here — so this
   * function's indexValue branch only exists to keep a REPEAT lookup of
   * an already-poisoned index-signature-value shape honest too (recheck
   * `overflowInfoFor`, cheap: `mapInfoFor` is interned, a repeat call is
   * a cache hit, not real work). */
  refuseRecord(shapeId: string, loc: SrcLoc | undefined): void {
    const shape = this.recordShapes.get(shapeId);
    if (shape !== undefined && shape.indexValue !== undefined && this.overflowInfoFor(shape, undefined, true) === null) {
      this.refuse("record:index-signature-value", loc);
      return;
    }
    this.refuse("record:recursive", loc);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    structRefs: (typeof recordLayoutPart)["structRefs"];
    structReach: (typeof recordLayoutPart)["structReach"];
    recordScc: (typeof recordLayoutPart)["recordScc"];
    resolveRecGroup: (typeof recordLayoutPart)["resolveRecGroup"];
    overflowInfoFor: (typeof recordLayoutPart)["overflowInfoFor"];
    recordIdhSlot: (typeof recordLayoutPart)["recordIdhSlot"];
    defineOpenTuples: (typeof recordLayoutPart)["defineOpenTuples"];
    defineOpenTuple: (typeof recordLayoutPart)["defineOpenTuple"];
    makeRecordInfo: (typeof recordLayoutPart)["makeRecordInfo"];
    recordInfo: (typeof recordLayoutPart)["recordInfo"];
    plainRecordInfo: (typeof recordLayoutPart)["plainRecordInfo"];
    refuseRecord: (typeof recordLayoutPart)["refuseRecord"];
  }
}
