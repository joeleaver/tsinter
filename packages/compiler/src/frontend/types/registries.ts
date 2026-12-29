/* The shape and union registries: the interned record shapes and union
 * definitions the type mapper builds and the backend emits. */
import * as ts from "../ts7/adapter.js";
import { type IrRecordShape, type IrType, type IrUnionDef, typeKey } from "../../ir/nodes.js";
import type { KnownOptional } from "./known-optional.js";
import type { ShapeOpenings } from "./opened-types.js";
import type { ShapeFamilies } from "./record-families.js";
import { canKeepOrder, orderShapeKey } from "../lowering/record-order/live.js";

/** The ids a registry gave, for one that gives them again (keepIds). Without
 * the registry itself, which holds its lowering. */
export interface GivenIds {
  readonly count: number;
  readonly byKey: ReadonlyMap<string, string>;
  readonly byType: readonly ReadonlyMap<ts.Type, string>[];
  /** Has the shape `id` these fields, by name, and this form? Slots that a
   * later pass added (rest-keys.ts) do not count: the first pass, which gives
   * the ids, has none. */
  readonly isLike: (id: string, form: Pick<IrRecordShape, "fields" | "tuple" | "indexValue">) => boolean;
  /** The shape `id`, once it is complete. */
  readonly shape: (id: string) => IrRecordShape | null;
}

/** The same of a union registry. */
export interface GivenUnionIds extends Pick<GivenIds, "count" | "byKey" | "byType"> {
  readonly unions: readonly IrUnionDef[];
  readonly arms: (id: string) => readonly IrType[] | null;
}

/** The frontend's record-shape interner. Records are monomorphic structural
 * shapes: fields sorted by name form the canonical identity, and two types
 * with the same canonical field list share one shapeId (and later one C
 * struct). Owned by the Lowerer; `mapType` needs it to intern the object
 * types it encounters, which is why it is threaded through as a parameter. */
export class ShapeRegistry {
  private readonly byKey = new Map<string, string>();
  private readonly byId = new Map<string, IrRecordShape>();
  /** The shapes whose records keep their own key order (orderShapeKey; GH
   * #633, found by a previous lowering pass: LowererMode.orderLive). Set
   * before the first type maps. */
  orderLive: ReadonlySet<string> = new Set();
  /** The fields a previous pass found to become optional late
   * (types/known-optional.ts). Set before the first type maps. */
  knownOptional: KnownOptional | null = null;
  /** The record families of this lowering (types/record-families.ts), null
   * without them. Set before the first type maps. */
  families: ShapeFamilies | null = null;
  /** The opened types of this lowering (types/opened-types.ts), null without
   * them. Set before the first type maps. */
  opened: ShapeOpenings | null = null;
  /** The checker type each shape was first mapped from, where that alone gives
   * the shape. */
  readonly typeOf = new Map<string, ts.Type>();
  /** The shape of each such checker type. */
  readonly idOf = new Map<ts.Type, string>();
  /** The registry whose ids this one gives again (keepIds). */
  private numbered: GivenIds | null = null;
  /** How many ids it gave that are not `numbered`'s. */
  private added = 0;
  /** The checker type being mapped, where ids are kept. */
  private mapped: ts.Type | null = null;
  /** The shapes whose one order (declaredOrder) is the order a spread
   * literal creates its keys in (GH #633): first construction wins, so a
   * record of the shape built in another order cannot answer by it
   * (record-order/live.ts noteContestedOrder). */
  readonly spreadOrdered = new Set<string>();
  /** The fields, by shape, whose `?` a type mapped after the shape's first
   * brought (mergeOptional). */
  private readonly merged = new Map<string, Set<string>>();
  /** The fields whose `?` the adopted registry had and this pass has not met
   * (forgetOptional). */
  private forgotten: { shape: IrRecordShape; name: string }[] = [];
  /** All interned shapes in first-seen (`r0`, `r1`, ...) order. */
  readonly shapes: IrRecordShape[] = [];
  /** ts.Types currently being mapped — a BACK-REFERENCE to one of these is
   * the recursive knot (`interface TreeNode { children: TreeNode[] }`):
   * mapType answers a NAMED RECURSIVE SHAPE (recursiveRef) whose fields
   * fill in when the outer frame completes. */
  readonly inProgress = new Set<ts.Type>();
  /** RECURSIVE shape ids, keyed by CHECKER TYPE identity: one shapeId per
   * declaration site (the checker canonicalizes interface/alias types per
   * declaration, and caches generic instantiations, so the same spelling
   * is the same ts.Type). Cross-declaration structural unification exists
   * only through the byKey registration finalizeRecursive performs — a
   * one-level unfolding that references the same knot (`{ next: T }` where
   * `type T = { next: T }`) folds into the knot's id; two INDEPENDENT
   * structurally identical recursive declarations intern as distinct
   * shapes, so values of one fence at the other's slots with the ordinary
   * shape-mismatch diagnostic (tsc admits the assignment; the exact-shape
   * stance reports it — the documented v1 width/assignability consequence
   * of per-declaration identity). */
  private readonly recIds = new Map<ts.Type, string>();
  /** Placeholder ids minted but not yet finalized: mid-construction, or
   * permanently pending when the outer mapping failed (such shapes are
   * referenced by nothing reachable and prune at module assembly). */
  private readonly pendingRec = new Set<string>();

  /** The interning key of a canonical field list — shared by intern and
   * finalizeRecursive so the two registration paths can never disagree. */
  private keyOf(fields: { name: string; type: IrType; internal?: true }[], tuple: boolean, indexValue?: IrType): string {
    return (
      (tuple ? "tuple!" : "") +
      (indexValue ? `idx<${typeKey(indexValue)}>!` : "") +
      // GH #131: an internal slot is identity — a user-spelled "%call"
      // never collapses into the hybrid shape (nor "%dtype" into Dirent).
      JSON.stringify(fields.map((f) => (f.internal === true ? [f.name, typeKey(f.type), "internal"] : [f.name, typeKey(f.type)])))
    );
  }

  private keepsOrder(shape: Pick<IrRecordShape, "fields" | "tuple" | "indexValue">): boolean {
    return this.orderLive.size > 0 && canKeepOrder(shape) && this.orderLive.has(orderShapeKey(shape.fields));
  }

  /** Gives each shape the id it has in `from`, a lowering of the same program,
   * whatever the order in which they are mapped here. A union's members are
   * sorted by these ids, so one that `from` has too keeps its order. A shape is
   * the same one if it has the same key, or comes from the same checker type (a
   * field may be of an opened type here). Before the first type maps. */
  keepIds(from: GivenIds): void {
    this.numbered = from;
  }

  givenIds(): GivenIds {
    const { shapes, byKey, byId, pendingRec } = this;
    const isLike: GivenIds["isLike"] = (id, { fields, tuple, indexValue }) => {
      const s = byId.get(id);
      const own = (all: IrRecordShape["fields"]): string[] => all.flatMap((f) => (f.added === true ? [] : [f.name]));
      return s !== undefined && (s.tuple === true) === (tuple === true) && (s.indexValue === undefined) === (indexValue === undefined) &&
        own(s.fields).join("\0") === own(fields).join("\0");
    };
    return { count: shapes.length + (this.numbered?.count ?? 0), byKey, byType: [this.idOf, this.recIds], isLike, shape: (id) => (pendingRec.has(id) ? null : byId.get(id) ?? null) };
  }

  /** Runs `map`, which maps the record type `t`. */
  mapping<T>(t: ts.Type, map: () => T): T {
    if (this.numbered === null) return map();
    const outer = this.mapped;
    this.mapped = t;
    try {
      return map();
    } finally {
      this.mapped = outer;
    }
  }

  /** The id of a new shape: `key` and `form` are null for a placeholder. */
  private freshId(key: string | null, t: ts.Type | null, form: Pick<IrRecordShape, "fields" | "tuple" | "indexValue"> | null): string {
    const from = this.numbered;
    if (from === null) return `r${this.shapes.length}`;
    const known = [key === null ? undefined : from.byKey.get(key), ...(t === null ? [] : from.byType.map((ids) => ids.get(t)))];
    const id = known.find((x) => x !== undefined && !this.byId.has(x) && (form === null || from.isLike(x, form)));
    return id ?? `r${from.count + this.added++}`;
  }

  /** The shape id a back-reference to an in-progress type resolves to:
   * reuses the type's persistent recursive id or mints a PLACEHOLDER
   * entry (empty fields) the outer frame finalizes. */
  recursiveRef(t: ts.Type): string {
    let id = this.recIds.get(t);
    if (id === undefined) {
      id = this.freshId(null, t, null);
      const shape: IrRecordShape = { id, fields: [] };
      this.byId.set(id, shape);
      this.shapes.push(shape);
      this.recIds.set(t, id);
      this.pendingRec.add(id);
    }
    return id;
  }

  /** Forgets the placeholder minted for `t` (a recursive group's mapping
   * failed): the empty entry stays pending — referenced by nothing
   * finalized, it prunes at module assembly — and a later mapping of `t`
   * mints afresh. */
  abandonRecursive(t: ts.Type): void {
    const id = this.recIds.get(t);
    if (id !== undefined && this.pendingRec.has(id)) this.recIds.delete(t);
  }

  /** The shape for `shapeId`, or undefined while it is a PENDING
   * recursive placeholder (empty fields until finalized): structural
   * questions (dyn-subsumable, island-marshalable) must not read a
   * placeholder's emptiness as the shape's. */
  settled(shapeId: string): IrRecordShape | undefined {
    return this.pendingRec.has(shapeId) ? undefined : this.byId.get(shapeId);
  }

  /** The FINALIZED recursive shape for a checker type — undefined while
   * never mapped, mid-construction, or permanently failed. */
  recursiveShapeFor(t: ts.Type): string | undefined {
    const id = this.recIds.get(t);
    return id !== undefined && !this.pendingRec.has(id) ? id : undefined;
  }

  /** True when a back-reference minted a placeholder for `t` that the
   * outer frame has not (yet) finalized. */
  recursivePending(t: ts.Type): boolean {
    const id = this.recIds.get(t);
    return id !== undefined && this.pendingRec.has(id);
  }

  /** Completes a recursive placeholder with its computed field list and
   * registers the structural key (first writer wins — the key may already
   * belong to a structurally identical shape; the recursive id stays
   * authoritative for its own checker type either way). */
  finalizeRecursive(t: ts.Type, fields: { name: string; type: IrType; optional?: true; internal?: true }[], indexValue?: IrType, declaredOrder?: string[], memberOrder?: string[], literalKeys?: true, spreadOrder?: true): string {
    const id = this.recIds.get(t);
    if (id === undefined) throw new Error("shape registry bug: finalizeRecursive without a placeholder");
    if (this.pendingRec.has(id)) {
      const shape = this.byId.get(id)!;
      shape.fields = fields;
      if (indexValue) shape.indexValue = indexValue;
      if (declaredOrder) shape.declaredOrder = declaredOrder;
      if (declaredOrder && spreadOrder) this.spreadOrdered.add(id);
      if (memberOrder) shape.memberOrder = memberOrder;
      const key = this.keyOf(fields, false, indexValue);
      // GH #235: like declaredOrder, first construction wins — a shape
      // never gains the order slot after code was lowered against it.
      if ((literalKeys === true && !this.byKey.has(key)) || this.keepsOrder(shape)) shape.literalKeys = true;
      this.pendingRec.delete(id);
      if (!this.byKey.has(key)) this.byKey.set(key, id);
      this.knownOptional?.completed();
      this.knownOptional?.add(shape);
    }
    return id;
  }

  /** Interns a canonical (name-sorted) field list, returning its shapeId.
   * `tuple` shapes (fields "0".."n-1" from a tuple type) intern SEPARATELY
   * from structurally identical numeric-keyed object records: the flag is
   * part of the identity because the two serialize differently (a tuple is
   * a JSON array, an object a JSON object). A string index signature's
   * value type (`indexValue`) is part of the identity too: the same
   * declared fields with and without an overflow portion — or with
   * differently-typed ones — are different structs. */
  intern(fields: { name: string; type: IrType; optional?: true; internal?: true }[], tuple = false, indexValue?: IrType, declaredOrder?: string[], memberOrder?: string[], literalKeys?: true, spreadOrder?: true): string {
    const family = this.families === null || tuple || indexValue !== undefined ? null : this.families.of(fields);
    if (family !== null) {
      // A record of a family notes its keys, so that one without an optional
      // key is told from one that holds undefined there. (It has a place for
      // them, whoever made the shape first: some field is optional.)
      const all = declaredOrder && [...declaredOrder, ...family.map((f) => f.name).filter((n) => !declaredOrder.includes(n))];
      const id = this.internPlain(family, false, undefined, all);
      Object.assign(this.byId.get(id)!, { literalKeys: true, family: true });
      this.families!.made(id, fields);
      return id;
    }
    return this.internPlain(fields, tuple, indexValue, declaredOrder, memberOrder, literalKeys, spreadOrder);
  }

  private internPlain(fields: IrRecordShape["fields"], tuple = false, indexValue?: IrType, declaredOrder?: string[], memberOrder?: string[], literalKeys?: true, spreadOrder?: true): string {
    const key = this.keyOf(fields, tuple, indexValue);
    let id = this.byKey.get(key);
    if (id !== undefined) this.mergeOptional(id, fields);
    if (id === undefined) {
      id = this.freshId(key, this.mapped, { fields, ...(tuple ? { tuple: true as const } : {}), ...(indexValue ? { indexValue } : {}) });
      const shape: IrRecordShape = {
        id,
        fields,
        ...(tuple ? { tuple: true as const } : {}),
        ...(indexValue ? { indexValue } : {}),
        // First-seen declaration order — metadata, NOT identity (see the
        // IrRecordShape doc): a later structurally-equal type keeps the
        // first one's order.
        ...(declaredOrder ? { declaredOrder } : {}),
        ...(memberOrder ? { memberOrder } : {}),
        // GH #235: first construction wins, like declaredOrder.
        ...(literalKeys === true && !tuple ? { literalKeys: true as const } : {}),
      };
      if (this.keepsOrder(shape)) shape.literalKeys = true;
      if (declaredOrder && spreadOrder && !tuple) this.spreadOrdered.add(id);
      this.byKey.set(key, id);
      this.byId.set(id, shape);
      this.shapes.push(shape);
      this.knownOptional?.add(shape);
    }
    return id;
  }

  get(shapeId: string): IrRecordShape | undefined {
    return this.byId.get(shapeId);
  }

  /** Starts this (empty) registry as a copy of `from`, so that its shape ids
   * and checker-type knots hold in a further lowering pass over the same
   * program. `from` keeps its own shapes: a change to a copy's fields never
   * reaches the module built from it. With `unmet`, it starts without the `?`s
   * that a type of the program has to bring (forgetOptional). */
  adopt(from: ShapeRegistry, unmet = false): void {
    if (this.shapes.length > 0) throw new Error("shape registry bug: adopt into a registry in use");
    for (const s of from.shapes) {
      const copy: IrRecordShape = { ...s, fields: s.fields.map((f) => ({ ...f })) };
      if (s.declaredOrder) copy.declaredOrder = [...s.declaredOrder];
      if (s.memberOrder) copy.memberOrder = [...s.memberOrder];
      this.shapes.push(copy);
      this.byId.set(s.id, copy);
    }
    for (const [k, id] of from.byKey) this.byKey.set(k, id);
    for (const [t, id] of from.recIds) this.recIds.set(t, id);
    for (const [id, t] of from.typeOf) this.typeOf.set(id, t);
    for (const [t, id] of from.idOf) this.idOf.set(t, id);
    this.added = from.added;
    for (const id of from.pendingRec) this.pendingRec.add(id);
    for (const id of from.spreadOrdered) this.spreadOrdered.add(id);
    if (from.families !== null) this.families?.adopt(from.families);
    if (from.opened !== null) this.opened?.adopt(from.opened);
    if (unmet) this.forgetOptional(from);
  }

  /** Takes the `?` off each adopted field that has it from a type of the
   * program: it comes back when this pass maps such a type (mergeOptional), as
   * in a first pass, so that code lowered before is seen to have taken the field
   * for a key of every record (GH #1140, record-order/late-rounds.ts). A family
   * has its `?`s from its start, an added key is none of the program's, and a
   * recursive type is not mapped again, so those keep their own. A shape that
   * stores its records' key order (literalKeys) goes on doing so: that only
   * keeps more of the record. */
  private forgetOptional(from: ShapeRegistry): void {
    const recursive = new Set(this.recIds.values());
    for (const shape of this.shapes) {
      if (shape.family === true) continue;
      const known = from.knownOptional?.given.get(shape.id);
      for (const f of shape.fields) {
        if (f.optional !== true || f.added === true) continue;
        if (recursive.has(shape.id) && known?.has(f.name) !== true && from.merged.get(shape.id)?.has(f.name) !== true) continue;
        delete f.optional;
        this.forgotten.push({ shape, name: f.name });
      }
    }
  }

  /** The pass is over: a forgotten `?` that no type brought back is there after
   * all, late (record-order/undecided.ts). */
  recallOptional(): void {
    for (const { shape, name } of this.forgotten) this.mergeOptional(shape.id, [{ name, optional: true }]);
    this.forgotten = [];
  }

  /** Gives the order slot to every settled shape `orderLive` names. A shape
   * interned in this pass gets it at construction; one adopted from an
   * earlier pass (GH #307's rest rounds, adopt) was built against that
   * pass's set, and may have gained fields since, so the pass that adopts
   * calls this once its shapes are complete and before it lowers any code. */
  keepLiveOrders(): void {
    for (const shape of this.shapes) {
      if (!this.pendingRec.has(shape.id) && shape.tuple !== true && this.keepsOrder(shape)) shape.literalKeys = true;
      if (!this.pendingRec.has(shape.id)) this.knownOptional?.add(shape);
    }
  }

  /** Board #178: a structurally identical contribution's `?` flags OR into
   * the interned shape (optionality is not identity — see IrRecordShape). */
  private mergeOptional(id: string, fields: { name: string; optional?: true }[]): void {
    const shape = this.byId.get(id);
    if (!shape) return;
    for (const f of fields) {
      if (f.optional !== true) continue;
      const mine = shape.fields.find((x) => x.name === f.name);
      if (mine === undefined || mine.optional === true) continue;
      mine.optional = true;
      this.merged.set(id, (this.merged.get(id) ?? new Set()).add(f.name));
    }
  }
}

/** The frontend's union interner — mirrors ShapeRegistry. A union's
 * canonical identity is its typeKey-sorted arm list; two ts unions whose
 * arms map to the same IR types share one unionId (and later one runtime
 * tag numbering: an arm's index in the canonical list IS its tag). Owned by
 * the Lowerer; threaded through mapType exactly like ShapeRegistry. */
export class UnionRegistry {
  private readonly byKey = new Map<string, string>();
  private readonly byId = new Map<string, IrUnionDef>();
  /** All interned unions in first-seen (`u0`, `u1`, ...) order. */
  readonly unions: IrUnionDef[] = [];
  /** ts.Types currently being mapped — a back-reference to one is the
   * recursive knot passing through a union (`type Tree = Leaf | Branch`
   * whose Branch arm carries `Tree[]`, the optional field `a?: A` of a
   * mutually recursive pair): mapType answers a NAMED RECURSIVE UNION
   * (recursiveRef) whose arms fill in when the outer frame completes. */
  readonly inProgress = new Set<ts.Type>();
  /** Recursive union ids, keyed by checker type identity — the
   * ShapeRegistry.recIds story exactly (per-declaration identity, byKey
   * folding one-level unfoldings in). */
  private readonly recIds = new Map<ts.Type, string>();
  private readonly pendingRec = new Set<string>();
  /** Told when a recursive union is complete (types/known-optional.ts). */
  knownOptional: KnownOptional | null = null;
  /** ShapeRegistry.keepIds's twin: the registry whose ids this one gives
   * again, and how many it gave that are not that one's. */
  private numbered: GivenUnionIds | null = null;
  private added = 0;

  keepIds(from: GivenUnionIds): void {
    this.numbered = from;
  }

  givenIds(): GivenUnionIds {
    const { unions, byId, pendingRec } = this;
    return { unions, arms: (id) => (pendingRec.has(id) ? null : byId.get(id)?.arms ?? null), count: this.unions.length + (this.numbered?.count ?? 0), byKey: this.byKey, byType: [this.recIds] };
  }

  private freshId(key: string | null, t: ts.Type | null): string {
    const from = this.numbered;
    if (from === null) return `u${this.unions.length}`;
    const id = key !== null ? from.byKey.get(key) : from.byType[0]!.get(t!);
    return id !== undefined && !this.byId.has(id) ? id : `u${from.count + this.added++}`;
  }

  /** The union id a back-reference to an in-progress union resolves to:
   * reuses the type's persistent recursive id or mints a PLACEHOLDER
   * entry (empty arms) the outer frame finalizes. */
  recursiveRef(t: ts.Type): string {
    let id = this.recIds.get(t);
    if (id === undefined) {
      id = this.freshId(null, t);
      const def: IrUnionDef = { id, arms: [] };
      this.byId.set(id, def);
      this.unions.push(def);
      this.recIds.set(t, id);
      this.pendingRec.add(id);
    }
    return id;
  }

  /** The FINALIZED recursive union for a checker type — undefined while
   * never mapped, mid-construction, or permanently failed. */
  recursiveUnionFor(t: ts.Type): string | undefined {
    const id = this.recIds.get(t);
    return id !== undefined && !this.pendingRec.has(id) ? id : undefined;
  }

  /** True when a back-reference minted a placeholder for `t` that the
   * outer frame has not (yet) finalized. */
  recursivePending(t: ts.Type): boolean {
    const id = this.recIds.get(t);
    return id !== undefined && this.pendingRec.has(id);
  }

  /** Completes a recursive placeholder with its canonical arm list and
   * registers the structural key (first writer wins, like shapes). */
  finalizeRecursive(t: ts.Type, arms: IrType[]): string {
    const id = this.recIds.get(t);
    if (id === undefined) throw new Error("union registry bug: finalizeRecursive without a placeholder");
    if (this.pendingRec.has(id)) {
      const def = this.byId.get(id)!;
      def.arms.push(...arms);
      this.pendingRec.delete(id);
      const key = JSON.stringify(arms.map(typeKey));
      if (!this.byKey.has(key)) this.byKey.set(key, id);
      this.knownOptional?.completed();
    }
    return id;
  }

  /** Interns a canonical (typeKey-sorted, deduplicated) arm list, returning
   * its unionId. */
  intern(arms: IrType[]): string {
    const key = JSON.stringify(arms.map(typeKey));
    let id = this.byKey.get(key);
    if (id === undefined) {
      id = this.freshId(key, null);
      const def: IrUnionDef = { id, arms };
      this.byKey.set(key, id);
      this.byId.set(id, def);
      this.unions.push(def);
    }
    return id;
  }

  get(unionId: string): IrUnionDef | undefined {
    return this.byId.get(unionId);
  }

  /** The union, or undefined while its arms are not known. */
  settled(unionId: string): IrUnionDef | undefined {
    return this.pendingRec.has(unionId) ? undefined : this.byId.get(unionId);
  }

  /** ShapeRegistry.adopt's twin: the union ids of `from`, for a further
   * lowering pass. */
  adopt(from: UnionRegistry): void {
    if (this.unions.length > 0) throw new Error("union registry bug: adopt into a registry in use");
    for (const u of from.unions) {
      const copy: IrUnionDef = { ...u, arms: [...u.arms] };
      this.unions.push(copy);
      this.byId.set(u.id, copy);
    }
    for (const [k, id] of from.byKey) this.byKey.set(k, id);
    for (const [t, id] of from.recIds) this.recIds.set(t, id);
    for (const id of from.pendingRec) this.pendingRec.add(id);
    this.added = from.added;
  }
}
