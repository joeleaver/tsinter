/* What a lowering with record families (types/record-families.ts, SEMANTICS.md
 * S179) owes its records. Which lowering that is: record-family-choice.ts.
 *
 * A record of a family may lack a field that the program's type of it calls
 * required: a type guard or a cast that lies let it through. Node reads
 * undefined there. So a read of such a field as a required one is checked, and
 * ends the program by name (checkedRead). When the lowering is over,
 * unsafeFamilies looks for what the checks cannot see. */
import * as ts from "../ts7/adapter.js";
import { BOOL, type IrExpr, type IrModule, type IrStmt, type IrType, type SrcLoc, typeKey, UNDEFINED_T } from "../../ir/nodes.js";
import { completeTypes } from "../types/known-optional.js";
import type { Lowerer } from "./lowerer.js";
import { noteRestKey } from "./rest-keys.js";
import { hasOwnField } from "./record-order/copies.js";
import { canKeepOrder } from "./record-order/live.js";
import { type Kind, unnotedShapes } from "./record-order/makers.js";

/** Does `t` hold a type `hit` says yes to? */
function reaches(L: Lowerer, t: IrType, hit: (t: IrType) => boolean, seen = new Set<string>()): boolean {
  const key = typeKey(t);
  if (seen.has(key)) return false;
  seen.add(key);
  if (hit(t)) return true;
  const any = (ts: Iterable<IrType>): boolean => [...ts].some((x) => reaches(L, x, hit, seen));
  switch (t.kind) {
    case "record": {
      const shape = L.shapes.get(t.shapeId);
      return shape !== undefined && any([...shape.fields.map((f) => f.type), ...(shape.indexValue === undefined ? [] : [shape.indexValue])]);
    }
    case "union": return any(L.unions.get(t.unionId)?.arms ?? []);
    case "object": case "classval": return any(L.classes.get(t.className)?.fields.values() ?? []);
    case "array": case "set": return any([t.elem]);
    case "map": return any([t.key, t.value]);
    case "promise": return any([t.inner]);
    case "func": return any([...t.params, t.ret]);
    case "generator": return any([t.yieldT, t.retT, t.nextT]);
    default: return false;
  }
}

const isFamily = (L: Lowerer, t: IrType): boolean => t.kind === "record" && [...(L.shapes.families?.shapes ?? [])].includes(t.shapeId);

/** Is `field` (any field, for null) of a value of type `t` one a record of a
 * family may lack? */
function mayLack(L: Lowerer, t: IrType, field: string | null): boolean {
  if (t.kind === "union") return (L.unions.get(t.unionId)?.arms ?? []).some((a) => mayLack(L, a, field));
  const shape = t.kind === "record" ? L.shapes.get(t.shapeId) : undefined;
  return shape?.fields.some((f) => (field === null || f.name === field) && L.shapes.families!.isLoose(shape, f.name)) === true;
}

/** Notes the pairs of record types in `pairs`, what a refused copy at `loc`
 * copies with all it holds (SEMANTICS.md S125): arrays and unions around them
 * come to nothing once the records are one shape, any other pair stays. */
export function noteFamilyPairs(L: Lowerer, pairs: readonly { from: IrType; to: IrType }[], loc: SrcLoc): void {
  const records = pairs.flatMap(({ from, to }) => (from.kind === "record" && to.kind === "record" ? [[from.shapeId, to.shapeId] as const] : []));
  const around = (t: IrType): boolean => t.kind === "array" || t.kind === "union";
  const only = pairs.every(({ from, to }) => (from.kind === "record" && to.kind === "record") || (around(from) && around(to)));
  L.recordFamilies.note(only ? records : null, loc, completeTypes(L));
}

/** Notes the record arms of a union whose field is refused at `loc`. */
export function noteFamilyUnion(L: Lowerer, arms: readonly IrType[], loc: SrcLoc): void {
  const [first, ...more] = arms.flatMap((a) => (a.kind === "record" ? [a.shapeId] : []));
  L.recordFamilies.note(more.map((id) => [first!, id]), loc, completeTypes(L));
}

/** Notes the pair of record types that keeps a call through a closed slot from
 * giving its result (closedCallResult): `gives` read as `want`, each a record,
 * or one beside arms that are none. A result with two record types, or with the
 * record inside another value, notes nothing. */
export function noteFamilyResult(L: Lowerer, gives: IrType, want: IrType, loc: SrcLoc): void {
  const records = (t: IrType): string[] =>
    (t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? []) : [t]).flatMap((a) => (a.kind === "record" ? [a.shapeId] : []));
  const [from, to] = [records(gives), records(want)];
  if (from.length === 1 && to.length === 1) L.recordFamilies.note([[from[0]!, to[0]!]], loc, completeTypes(L));
}

/** Is `e` itself the read of such a field? */
function readsLoose(L: Lowerer, e: IrExpr): boolean {
  switch (e.kind) {
    case "recordGet": return mayLack(L, { kind: "record", shapeId: e.shapeId }, e.field);
    case "unionDisc": return mayLack(L, e.value.type, e.field);
    case "recordKeyGet": return mayLack(L, { kind: "record", shapeId: e.shapeId }, null);
    case "seqExpr": return readsLoose(L, e.result);
    default: return false;
  }
}

/** `value`, the read of a field that a record of a family may lack, where a
 * `target` is expected: it ends the program if the field is not there. Null
 * where it is no such read. `node`: where the program reads it, if that is an
 * expression, which may call the field optional and have tested it. */
export function checkedRead(L: Lowerer, value: IrExpr, target: IrType, loc: SrcLoc, node?: ts.Node): IrExpr | null {
  if (L.shapes.families === null || value.type.kind !== "union") return null;
  const access = node !== undefined && (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) ? node : null;
  const field = access === null ? null : ts.isPropertyAccessExpression(access) ? access.name.text
    : ts.isStringLiteralLike(access.argumentExpression) ? access.argumentExpression.text : null;
  const from = access === null ? null : L.mapTypeOf(L.typeOf(access.expression));
  if (!readsLoose(L, value) && !(from !== null && mayLack(L, from, field))) return null;
  const { unionId } = value.type;
  const [tag, none] = [L.armTag(unionId, target), L.armTag(unionId, UNDEFINED_T)];
  if (tag < 0 || none < 0) return null;
  if (access !== null && field !== null && callsOptional(L, access.expression, field)) {
    const read: IrExpr = { kind: "unionNarrow", unionId, tag, value, type: target, loc };
    return testedRead(L, read);
  }
  return neverUndefined(L, value, unionId, target, loc);
}

/** The end of the program where a record of a family holds undefined and its
 * type there has none. */
export function familyStop(loc: SrcLoc): IrStmt {
  return { kind: "runtimeFence", code: "SC1090", message: "a record gives undefined where its type says a value: a type guard, a cast or a write through another type let it through (SEMANTICS.md S179) [SC1090 at a read of the field]", loc };
}

/** `value`, of the union `unionId` with undefined, as its arm `target` or as it
 * is, where undefined ends the program. */
function neverUndefined(L: Lowerer, value: IrExpr, unionId: string, target: IrType, loc: SrcLoc): IrExpr {
  const key = `family:${unionId}:${typeKey(target)}`;
  let name = L.narrowHelpers.get(key);
  if (name === undefined) {
    name = `%family.read.${L.narrowHelpers.size}`;
    L.narrowHelpers.set(key, name);
    const u: IrExpr = { kind: "varRef", localId: "u.0", type: value.type, loc };
    L.liftedFns.push({
      name,
      params: [{ localId: "u.0", name: "u", type: value.type }],
      returnType: target,
      locals: [{ id: "u.0", name: "u", type: value.type, mutable: false }],
      body: [
        {
          kind: "if",
          cond: { kind: "unionIsTag", unionId, tag: L.armTag(unionId, UNDEFINED_T), negated: false, value: u, type: BOOL, loc },
          then: [familyStop(loc)],
          else_: null,
          loc,
        },
        { kind: "return", value: target.kind === "union" ? u : { kind: "unionNarrow", unionId, tag: L.armTag(unionId, target), value: u, type: target, loc }, loc },
      ],
      loc,
    });
  }
  return { kind: "call", callee: name, args: [value], type: target, loc };
}

/** Is the field one of a family's record, or one that a copy of such a record
 * has from it (copyFamilyKeys)? It may be there and hold undefined. */
export function ofFamily(L: Lowerer, shapeId: string, field: string): boolean {
  const shape = L.shapes.get(shapeId);
  return shape?.family === true || (L.shapes.families !== null && shape?.fields.some((f) => f.name === field && f.added === true) === true);
}

/** `read`, a spread's copy of an optional field of a family's record into a
 * field of type `target`, over an earlier value: is its key there, and what
 * does it give? As in Node, a key that is there replaces the earlier value,
 * also when it holds undefined; a `target` without undefined then ends the
 * program. Null for a record of no family (GH #176 is about those). */
export function familySpread(L: Lowerer, read: IrExpr & { kind: "recordGet" }, target: IrType, loc: SrcLoc): { present: IrExpr; value: IrExpr } | null {
  const { type } = read;
  if (L.shapes.get(read.shapeId)?.family !== true || type.kind !== "union" || L.armTag(type.unionId, UNDEFINED_T) < 0) return null;
  const present = hasOwnField(L, read.obj, read.shapeId, read.field, loc);
  if (present === null) return null;
  const holds = target.kind === "dyn" || (target.kind === "union" && L.armTag(target.unionId, UNDEFINED_T) >= 0);
  return { present, value: holds ? read : neverUndefined(L, read, type.unionId, type, loc) };
}

/** A fresh object of type `to` made of `from`, a record of a family, by a
 * spread or an object rest. The type the program gives `to` names the fields
 * of one type of the family, and the record may have those of the others too,
 * which Node copies. Each that `to` has no slot for asks for one, as a key a
 * class rest adds does (rest-keys.ts), and the pass that has none is no
 * program: unsafeFamilies refuses it if it is the one that is kept. `dead`:
 * the keys that are not copied. */
export function copyFamilyKeys(L: Lowerer, from: IrType & { kind: "record" }, to: IrType & { kind: "record" }, dead: ReadonlySet<string>): void {
  const source = L.shapes.get(from.shapeId);
  if (source?.family !== true) return;
  const { fields: slots, indexValue } = L.shapes.get(to.shapeId)!;
  if (indexValue !== undefined) return; // takes any key
  for (const f of source.fields) {
    if (f.added === true || dead.has(f.name) || slots.some((s) => s.name === f.name)) continue;
    noteRestKey(L, to, f);
    L.shapes.families!.lost = true;
  }
}

/** What each result of an `Object.assign` into a dynamic object copies: the
 * types of its sources, by the call's node. */
const assigned = new WeakMap<object, readonly IrType[]>();

/** Notes the `sources` of `result`, a dynamic object made of them. */
export function noteAssigned(L: Lowerer, result: IrExpr, sources: readonly IrType[]): void {
  if (L.shapes.families !== null) assigned.set(result, sources);
}

/** The records among `t`: itself, or the arms of a union, or, in a spread's
 * array, its elements. */
function recordsOf(L: Lowerer, t: IrType, elements: boolean): (IrType & { kind: "record" })[] {
  if (t.kind === "record") return [t];
  if (t.kind === "union") return (L.unions.get(t.unionId)?.arms ?? []).flatMap((a) => recordsOf(L, a, elements));
  return t.kind === "array" && elements ? recordsOf(L, t.elem, elements) : [];
}

/** The sources of the assigned object `e` gives, seen through what passes it on. */
function assignedIn(e: IrExpr): readonly IrType[] {
  switch (e.kind) {
    case "libCall": return assigned.get(e) ?? [];
    case "seqExpr": return assignedIn(e.result);
    case "jsMarshal": case "dynFromJsval": return assignedIn(e.value);
    case "ternary": return [...assignedIn(e.then), ...assignedIn(e.else_)];
    default: return [];
  }
}

/** A dynamic object becomes a record of a type only where it is converted, and
 * that is the one place that knows the type: a declaration's, a parameter's, a
 * result's, an element's or a field's. So once a pass is over, each conversion
 * in `mod` of an object that `Object.assign` made of a family's record asks for
 * the slots its type lacks (copyFamilyKeys). What comes another way is
 * stampLostKeys's. */
export function familyConversions(L: Lowerer, mod: IrModule): void {
  if (L.shapes.families === null) return;
  const left: unknown[] = [mod.functions];
  for (let v = left.pop(); left.length > 0 || v !== undefined; v = left.pop()) {
    if (v === null || typeof v !== "object") continue;
    const e = v as IrExpr;
    if (e.kind === "dynCheck" || e.kind === "jsExit") {
      const from = assignedIn(e.value).flatMap((t) => recordsOf(L, t, true));
      for (const to of from.length === 0 ? [] : recordsOf(L, e.type, false)) for (const f of from) copyFamilyKeys(L, f, to, new Set());
    }
    for (const [k, x] of Object.entries(v)) if (k !== "type" && k !== "loc") left.push(x);
  }
}

/** Tells every record shape of a finished module which keys of a family's
 * record it has no slot for (IrRecordShape.lostKeys): a dynamic object that has
 * one, from wherever, ends the program where it would become such a record. The
 * keys are those that a type of the family may not name. A shape with a slot for
 * one as an optional key takes the object's own keys and their order over
 * (IrRecordShape.literalKeys, as grownOrderShapes marks a finished pass): one
 * that holds undefined is a key there too. */
export function stampLostKeys(L: Lowerer, mod: IrModule): void {
  if (L.shapes.families === null) return;
  const keys = new Set([...L.shapes.families.shapes].flatMap((id) => L.shapes.get(id)!.fields.filter((f) => f.optional === true).map((f) => f.name)));
  for (const shape of mod.records ?? []) {
    if (shape.tuple === true || shape.indexValue !== undefined) continue;
    const lost = [...keys].filter((k) => !shape.fields.some((f) => f.name === k && f.added !== true)).sort();
    if (lost.length > 0) shape.lostKeys = lost;
    if (canKeepOrder(shape) && shape.fields.some((f) => f.optional === true && keys.has(f.name))) shape.literalKeys = true;
  }
}

/** The fields of a family's shape `to` that an object rest leaves out: those
 * that only other types of the family have, or that the pattern takes. Such a
 * rest has no key of that name. */
export function absentFamilyFields(L: Lowerer, to: string, given: ReadonlySet<string>, loc: SrcLoc): { name: string; value: IrExpr }[] {
  const shape = L.shapes.get(to);
  if (shape?.family !== true) return [];
  return shape.fields.flatMap((f) => (f.optional === true && !given.has(f.name) ? [{ name: f.name, value: L.unassignedSlotInit(f.type, loc)! }] : []));
}

/** `read`, the value of a field that the code around it has tested. Kept by
 * the field's own node: a receiver (`x.held.push(…)`) is a marked copy of
 * `read` that shares it (exprs/undef-guards.ts). */
export function testedRead(L: Lowerer, read: IrExpr): IrExpr {
  L.shapes.families?.tested.add(read.kind === "unionNarrow" ? read.value : read);
  return read;
}

/** Does the type of `receiver` say that `field` may be undefined? */
function callsOptional(L: Lowerer, receiver: ts.Expression, field: string): boolean {
  const prop = L.checker.getPropertyOfType(L.checker.getNonNullableType(L.typeOf(receiver)), field);
  if (prop === undefined) return false;
  const t = L.checker.getTypeOfSymbol(prop);
  return (prop.flags & ts.SymbolFlags.Optional) !== 0 || (t.isUnionType() ? t.getTypes() : [t]).some((a) => (a.flags & ts.TypeFlags.Undefined) !== 0);
}

/** Is there a record of a family in `t`? Never without families. */
export function reachesFamily(L: Lowerer, t: IrType): boolean {
  return L.shapes.families !== null && reaches(L, t, (x) => isFamily(L, x));
}

/** What tells apart, with families, two instances of a generic function that
 * have the same parameters: one body reads a field as required, the other not.
 * Empty without families. */
export function familyInstanceKey(L: Lowerer, bound: Iterable<readonly [IrType | null, ts.Type | undefined]>): string {
  const families = L.shapes.families;
  if (families === null) return "";
  return [...bound].map(([t, type]) => `|${t === null ? "" : typeKey(t)}${type !== undefined && (t === null || reachesFamily(L, t)) ? `#${families.numberOf(type)}` : ""}`).join("");
}

/** Is `t` a union of a family's record and another record type? A dynamic
 * record that belongs to another arm may fit the family's there. */
export function mixesFamily(L: Lowerer, t: IrType): boolean {
  if (t.kind !== "union" || L.shapes.families === null) return false;
  const records = (L.unions.get(t.unionId)?.arms ?? []).filter((a) => a.kind === "record");
  return records.length > 1 && records.some((a) => isFamily(L, a));
}

/** The nodes that take a record of a family and make or change none, beside
 * makers.ts's own: a text, a number or a truth value is all they give, and no
 * member of a family has a `toString` of its own. Only for families: in other
 * lowerings the list decides which passes are made. */
const HARMLESS: ReadonlySet<Kind> = new Set(["toString", "bin"]);

/** Why the finished module of a lowering with families may do something else
 * than the program, or null. `late`: a field got its `?` after code had taken
 * it for a key of every record (record-order/late-rounds.ts). */
export function unsafeFamilies(L: Lowerer, mod: IrModule, late = false): string | null {
  const families = L.shapes.families;
  if (families === null) return null;
  if (late) return "a key that could be lost";
  if (families.lost) return "a copy without a field of the record";
  const optional = new Map([...families.shapes].map((id) => [id, new Set(L.shapes.get(id)!.fields.filter((f) => f.optional === true).map((f) => f.name))]));
  if (unnotedShapes(L, mod, optional, HARMLESS).size > 0) return "a record made without a note of its keys";
  let found: string | null = null;
  const left: unknown[] = [mod.functions];
  for (let v = left.pop(); left.length > 0 || v !== undefined; v = left.pop()) {
    if (v === null || typeof v !== "object") continue;
    const e = v as IrExpr;
    if (e.kind === "unionNarrow" && readsLoose(L, e.value) && !families.tested.has(e.value)) found = "a field read without a check";
    if ((e.kind === "dynCheck" || e.kind === "jsExit" || e.kind === "jsFits") && reaches(L, e.kind === "jsFits" ? e.target : e.type, (t) => mixesFamily(L, t))) found = "a dynamic value checked into a union";
    for (const [k, x] of Object.entries(v)) if (k !== "type" && k !== "loc") left.push(x);
  }
  return found;
}
