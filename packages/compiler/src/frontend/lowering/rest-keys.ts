/* The keys an object rest adds to a record type (GH #307, SEMANTICS.md S125).
 *
 * `const { n, ...r } = b` copies every own enumerable property of the
 * instance `b` holds, the fields of a subclass the static type cannot name
 * included. Where the program could see such a key (class-rest-judge.ts),
 * the rest's record shape gets an optional slot for it, marked `added`, and
 * the program is lowered again: the shape is the same one for every value of
 * the type, so the key survives wherever the rest goes at that type, and
 * the printers, JSON, the key lists, `in`, spreads and later rests treat it
 * as they do any optional key (record-order/ keeps each record's own order
 * and presence). A fresh object made of a record with added keys, by a
 * spread or another rest, asks for the same slots on its own shape, in a
 * further round (`noteRestKey` at the copy).
 *
 * A round's slots come from the pass before it: the new Lowerer starts with
 * copies of that pass's registries (the ids and types the slots are spelled
 * in hold), changed before anything lowers against them. A program whose
 * lowering with the slots does not build keeps the one without them, where
 * the rest stops by name (restKeyRound). */
import { isUnitType, recordOrderFields, type IrExpr, type IrFunction, type IrRecordShape, type IrType, type SrcLoc, typeEquals, typeKey } from "../../ir/nodes.js";
import { unsupportedDiag } from "../../diagnostics/registry/unsupported.js";
import { passValid } from "./pass-valid.js";
import * as ts from "../ts7/adapter.js";
import { withUndefinedArm } from "../types/type-queries.js";
import type { ClassInfo } from "./classes/class-info.js";
import { copiedByRest } from "./class-rest.js";
import { orderedShape } from "./record-order/shape.js";
import type { LowerResult } from "./lower-api.js";
import type { Lowerer } from "./lowerer.js";
import { PoisonError } from "./lower-errors.js";

/** A subclass's field its instances have beyond the rest's static class. */
export interface AddedField {
  name: string;
  type: IrType;
  /** May an instance lack the key? (a `declare` field, or a JavaScript
   * property first assigned past the constructor): a slot cannot tell. */
  maybeAbsent: boolean;
}

/** One slot a pass asked for. */
export interface RestKeyWant {
  shapeId: string;
  name: string;
  type: IrType;
}

/** LowererMode.restKeys: the pass to start from, and the slots to add. */
export interface RestKeys {
  from: Lowerer;
  wants: ReadonlyMap<string, RestKeyWant>;
  /** Does the pass start without the `?`s it has not met yet, because a late
   * one is checked (record-order/late-rounds.ts)? */
  unmet: boolean;
}

/** The classes that extend `base`, at any depth. */
export function subclassesOf(L: Lowerer, base: ClassInfo): ClassInfo[] {
  return [...L.classes.values()].filter((c) => {
    let up = c.base;
    while (up && up !== base) up = up.base;
    return up !== null && up !== undefined;
  });
}

/** The fields of `sub` a rest over an instance copies beyond those of
 * `base`, in creation order. */
export function addedFields(sub: ClassInfo, base: ClassInfo, consumed: ReadonlySet<string>): AddedField[] {
  const own = new Set(base.def.fields.map((f) => f.name));
  return sub.def.fields
    .filter((f) => !own.has(f.name) && copiedByRest(f.name) && !consumed.has(f.name))
    .map((f) => ({ name: f.name, type: sub.fields.get(f.name) ?? f.type, maybeAbsent: maybeAbsent(sub, f.name) }));
}

/** May an instance of `c` lack its field `name`? */
function maybeAbsent(c: ClassInfo, name: string): boolean {
  let first: ClassInfo | null = null;
  for (let at: ClassInfo | null = c; at; at = at.base) if (at.fieldOrder.some((f) => f.name === name)) first = at;
  if (first === null) return true;
  if (first.fieldOrder.some((f) => f.name === name && f.late === true)) return true;
  return (first.decl?.members ?? []).some((m) =>
    ts.isPropertyDeclaration(m) && (ts.isIdentifier(m.name) || ts.isStringLiteral(m.name) || ts.isNumericLiteral(m.name)) && m.name.text === name &&
    (ts.getModifiers(m) ?? []).some((k) => k.kind === ts.SyntaxKind.DeclareKeyword));
}

/** May an instance of `c` lack one of its own class's declared fields? Such
 * a field is in the instance, and in a rest of it, whether the program gave
 * it or not. */
export function mayLackField(c: ClassInfo): boolean {
  return c.def.fields.some((f) => copiedByRest(f.name) && maybeAbsent(c, f.name));
}

/** Does the record shape `shapeId` have a slot the key `f` fits as it is (a
 * value that would have to be copied into the slot's type does not), in
 * records that keep their own key order (GH #132)? */
export function slotTakes(L: Lowerer, shapeId: string, f: AddedField): boolean {
  if (f.maybeAbsent || orderedShape(L, shapeId) === null) return false;
  const slot = L.shapes.get(shapeId)!.fields.find((x) => x.name === f.name);
  if (slot === undefined) return false;
  const arms = armsOf(L, slot.type);
  return typeEquals(f.type, slot.type) || armsOf(L, f.type).every((t) => arms.some((a) => typeEquals(a, t)));
}

const armsOf = (L: Lowerer, t: IrType): readonly IrType[] => (t.kind === "union" ? L.unions.get(t.unionId)!.arms : [t]);

const wantKey = (w: RestKeyWant): string => `${w.shapeId} ${JSON.stringify(w.name)} ${typeKey(w.type)}`;

/** Asks for a slot for `f` on the record type `t`, for a further pass. */
export function noteRestKey(L: Lowerer, t: IrType & { kind: "record" }, f: { name: string; type: IrType; maybeAbsent?: boolean }): void {
  if (f.maybeAbsent === true) return;
  L.restKeyWants.push({ shapeId: t.shapeId, name: f.name, type: f.type });
}

/** Notes a fresh object of type `to` made of a record of type `from` by a
 * spread or an object rest: an added key `to` has no slot for asks for one
 * (the pass that dropped it is not kept), except the keys `dead` that a
 * later property of the same literal overwrites. */
export function copyAddedKeys(L: Lowerer, from: IrType & { kind: "record" }, to: IrType & { kind: "record" }, dead: ReadonlySet<string> = new Set()): void {
  const added = (L.shapes.get(from.shapeId)?.fields ?? []).filter((f) => f.added === true && !dead.has(f.name));
  if (added.length === 0) return;
  L.restKeyFlows.push({ from, to, keys: new Set(added.map((f) => f.name)) });
  const target = L.shapes.get(to.shapeId)!;
  for (const f of added) if (!target.fields.some((x) => x.name === f.name)) noteRestKey(L, to, f);
}

/** Refuses `r[k]` on a record with added keys unless `k` is spelled: the
 * key's type names declared fields only, and the object's own keys, which a
 * cast lets the program index it by, include the added ones. Never reported,
 * as refuseAddedKeys. */
export function refuseAddedKeyedAccess(L: Lowerer, key: ts.Expression, shape: IrRecordShape): void {
  if (ts.isStringLiteral(key) || ts.isNumericLiteral(key) || !shape.fields.some((f) => f.added === true)) return;
  L.unsupported("SC1090", key, "a keyed access of a record with keys its type does not declare");
}

/** Refuses to convert a value that holds a record with added keys into a
 * fresh dynamic object which keeps neither the order nor the absence of an
 * optional key. Never reported, as refuseAddedKeys. */
export function refuseAddedKeysCopy(L: Lowerer, t: IrType, node: ts.Node): void {
  if (!L.restKeysOn) return;
  const seen = new Set<string>();
  const holds = (x: IrType): boolean => {
    if (seen.has(typeKey(x))) return false;
    seen.add(typeKey(x));
    if (x.kind === "array") return holds(x.elem);
    if (x.kind === "union") return armsOf(L, x).some(holds);
    if (x.kind !== "record") return false;
    const fields = L.shapes.get(x.shapeId)?.fields ?? [];
    return fields.some((f) => f.added === true || holds(f.type));
  };
  if (holds(t)) L.unsupported("SC1090", node, "a dynamic copy of a record with keys its type does not declare");
}

/** Refuses an object literal with a spread that cannot keep an added key as
 * Node does. The refusal is never reported: a pass with added keys that does
 * not build is dropped (restKeyRound). */
export function refuseAddedKeys(L: Lowerer, node: ts.Node, what: string): never {
  return L.unsupported("SC1090", node, `an object spread of a record with keys its type does not declare, ${what}`);
}

/** Refuses the dynamic view of an optional function field in a pass with
 * added keys: the view of a union's function arm does not know its key, so
 * it would print without the name Node gives it. Never reported, as
 * refuseAddedKeys. */
export function refuseOptionalFunctionView(L: Lowerer, t: IrType, loc: SrcLoc): void {
  if (!L.restKeysOn || t.kind !== "union" || !armsOf(L, t).some((a) => a.kind === "func")) return;
  L.pushDiag(unsupportedDiag("SC1090", loc, "a dynamic view of an optional function field of a record with keys its type does not declare"));
  throw new PoisonError();
}

/** Refuses an object rest of a record beside a computed key, which may be one
 * of the added keys. Never reported, as refuseAddedKeys. */
export function refuseAddedKeyRest(L: Lowerer, node: ts.Node): never {
  return L.unsupported("SC1090", node, "an object rest of a record with keys its type does not declare, beside a computed key");
}

/** The type of one slot for values of types `a` and `b`, or null when one
 * slot cannot hold both: a union of two composites tells its arms apart by
 * their types alone, which are not always enough, and a dynamic value is not
 * an arm. */
function joined(L: Lowerer, a: IrType, b: IrType): IrType | null {
  if (typeEquals(a, b)) return a;
  if ([...armsOf(L, a), ...armsOf(L, b)].some((t) => t.kind === "jsval" || t.kind === "dyn")) return null;
  const arms = new Map<string, IrType>();
  for (const arm of [...armsOf(L, a), ...armsOf(L, b)]) arms.set(typeKey(arm), arm);
  const scalar = (t: IrType): boolean => isUnitType(t) || t.kind === "f64" || t.kind === "string" || t.kind === "bool" || t.kind === "bigint";
  if ([...arms.values()].filter((t) => !scalar(t)).length > 1) return null;
  const list = [...arms.values()].sort((x, y) => (typeKey(x) < typeKey(y) ? -1 : 1));
  return { kind: "union", unionId: L.unions.intern(list) };
}

/** Gives the new pass `L` the registries of `keys.from` and the slots the
 * passes before it asked for. Runs before `L` maps any type. */
export function adoptRestKeys(L: Lowerer, keys: RestKeys): void {
  L.shapes.adopt(keys.from.shapes, keys.unmet);
  L.unions.adopt(keys.from.unions);
  L.restKeysOn = true;
  L.restSeen = keys.from.restSeen;
  for (const w of keys.wants.values()) {
    const shape = L.shapes.get(w.shapeId);
    const want = withUndefinedArm(w.type, L.unions);
    if (shape === undefined || want === null || shape.tuple === true || shape.indexValue !== undefined) continue;
    if (armsOf(L, w.type).some((t) => t.kind === "undefinedT")) L.undefinedAddedKeys.add(`${w.shapeId}\0${w.name}`);
    const slot = shape.fields.find((f) => f.name === w.name);
    if (slot !== undefined) {
      const type = slot.added === true ? joined(L, slot.type, want) : null;
      if (type !== null) slot.type = type;
      continue;
    }
    shape.declaredOrder = [...(shape.declaredOrder ?? recordOrderFields(shape).map((f) => f.name)), w.name];
    shape.fields.push({ name: w.name, type: want, optional: true, added: true });
    shape.fields.sort((x, y) => (x.name < y.name ? -1 : 1));
  }
  // The adopted shapes were built against the earlier pass's order set
  // (record-order/live.ts), which may have grown since.
  L.shapes.keepLiveOrders();
}

/** The walk of a record's own keys for a copy into an index signature of
 * `slot` values: "declared" when no field was added (the copy's plain walk
 * stands), "ordered" when one was (the record's own order and presence
 * decide), or null when an added key can hold undefined, which `slot` does
 * not take. */
export function addedKeyWalk(L: Lowerer, shapeId: string, slot: IrType): "declared" | "ordered" | null {
  const added = L.shapes.get(shapeId)!.fields.filter((f) => f.added === true);
  if (added.length === 0) return "declared";
  const takesUndefined = armsOf(L, slot).some((t) => t.kind === "undefinedT" || t.kind === "dyn" || t.kind === "jsval");
  if (!takesUndefined && added.some((f) => L.undefinedAddedKeys.has(`${shapeId}\0${f.name}`))) return null;
  return orderedShape(L, shapeId) === null ? null : "ordered";
}

/** Gives the record literal the slots of the added keys it does not set. */
export function completeLiteral(L: Lowerer, lit: IrExpr & { kind: "recordLit" }): void {
  if (lit.type.kind !== "record") return;
  for (const f of L.shapes.get(lit.type.shapeId)?.fields ?? []) {
    if (f.added !== true || lit.fields.some((x) => x.name === f.name)) continue;
    lit.fields.push({ name: f.name, value: L.unassignedSlotInit(f.type, lit.loc)! });
  }
}

/** Every record literal of a shape with added keys that does not set one
 * leaves it out: the slot holds undefined, the optional key's absence. */
export function completeAddedKeys(L: Lowerer, functions: readonly IrFunction[]): void {
  if (!L.restKeysOn) return;
  const seen = new Set<object>();
  const visit = (n: unknown): void => {
    if (n === null || typeof n !== "object" || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) {
      n.forEach(visit);
      return;
    }
    const e = n as IrExpr;
    if (e.kind === "recordLit") completeLiteral(L, e);
    for (const [k, v] of Object.entries(n)) if (k !== "type" && k !== "loc") visit(v);
  };
  for (const f of functions) visit(f.body);
}

const restSeenKey = (loc: SrcLoc, key: string): string => `${loc.file}\0${loc.start}\0${loc.end}\0${key}`;

/** Notes whether the program could see the rest at `loc` without the key
 * `key`. Only a pass with no added slots says so: a slot belongs to every
 * record of its type, so with one a lowering no longer tells the rests that
 * need the key from the others of the type. A rest lowered more than once
 * (a generic function's instances) needs it if one of them does. */
export function noteRestSeen(L: Lowerer, loc: SrcLoc, key: string, seen: boolean): void {
  if (L.restKeysOn) return;
  const k = restSeenKey(loc, key);
  L.restSeen.set(k, seen || L.restSeen.get(k) === true);
}

/** Could the program see the rest at `loc` without the key `key`? (A rest or
 * a key only a later pass has counts as one it could.) */
export function restSeen(L: Lowerer, loc: SrcLoc, key: string): boolean {
  return L.restSeen.get(restSeenKey(loc, key)) ?? true;
}

/** What lowerToIr does after a pass that is otherwise final. */
export type RestKeyStep = { again: RestKeys } | { done: "this" | "base" };

/** The rounds end by themselves (a slot's type only grows, over the types the
 * program has); the cap bounds a build of a program built to defeat that. */
const MAX_ROUNDS = 12;

/** Decides after the pass `L` (its result `r`; `keys` what it was given,
 * `base` the result of the pass given none, `round` how many were given
 * some): lower again with the slots it asked for, keep it, or fall back to
 * `base`. `unmet`: RestKeys.unmet of a further pass. */
export function restKeyRound(L: Lowerer, r: LowerResult, keys: RestKeys | null, base: LowerResult | null, round: number, unmet: boolean): RestKeyStep {
  if (keys !== null && (r.module === null || r.runtimeFences.length > base!.runtimeFences.length || !passValid(r))) return { done: "base" };
  if (r.module === null || L.restKeyWants.length === 0) return { done: "this" };
  const wants = new Map(keys?.wants ?? []);
  for (const w of L.restKeyWants) wants.set(wantKey(w), w);
  if (wants.size > (keys?.wants.size ?? 0) && round < MAX_ROUNDS) return { again: { from: L, wants, unmet } };
  // Nothing new asked for: what is left are rests whose key fits no slot,
  // which stop by name. (A copy of a record with an added key is not left:
  // it asks for the type of a slot that is there, so its target gets one.)
  // At the cap, a copy may have dropped a key. Every such pass known also
  // stops at the rest, since judgeClassRests finds the type with no slot; the
  // pass is dropped so that a lost key does not rest on that alone.
  return { done: keys !== null && wants.size > keys.wants.size ? "base" : "this" };
}
