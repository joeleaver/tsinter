/* GH #307's judgement (SEMANTICS.md S125's GH #307 amendment): which object
 * rests of a class instance (class-rest.ts) the program could see a missing
 * key of. A rest it could asks for a slot for each such key (rest-keys.ts),
 * and the program is lowered again with them; until every key has one, an
 * instance that owns it stops by name at the rest. */
import { BOOL, type IrExpr, type IrFunction, type IrType, type SrcLoc } from "../../ir/nodes.js";
import type { ClassRest, RestLit } from "./class-rest.js";
import { builtField, isBeingBuilt, isBuiltAs } from "./class-construction.js";
import { fencedValue } from "./class-views.js";
import type { ClassInfo } from "./classes/class-info.js";
import type { Lowerer } from "./lowerer.js";
import { PoisonError } from "./lower-errors.js";
import { orderNoteLiteral } from "./record-order/literals.js";
import { sameDecision } from "./record-order/any-order.js";
import { type AddedField, addedFields, completeLiteral, mayLackField, noteRestKey, noteRestSeen, restSeen, slotTakes, subclassesOf } from "./rest-keys.js";
import { destBinding } from "./width-copy-fresh.js";
import { tkey } from "./width-copy-tables.js";
import type { Site, WidthCx } from "./width-cx.js";
import { pairsOf } from "./width-reach.js";

/** The subclasses of the rest's static class that have a key the rest would
 * copy, their own or inherited, with those keys: an instance has one of them
 * exactly when it is an instance of one of the classes. A `declare` field
 * counts too: the key exists once anything writes it, and a write through
 * dynamic code is not one this pass can rule out (S125's GH #307 amendment
 * lists the unassigned case as a cost). */
function wideningSubclasses(L: Lowerer, rest: ClassRest): { info: ClassInfo; added: AddedField[] }[] {
  const base = L.classes.get(rest.className);
  if (!base) return [];
  return subclassesOf(L, base)
    .map((info) => ({ info, added: addedFields(info, base, rest.consumed) }))
    .filter((s) => s.added.length > 0);
}

/** Does the program hold a rest of a class instance some subclass widens? */
export function hasWidenedRest(L: Lowerer, functions: readonly IrFunction[]): boolean {
  const scan = (n: unknown): boolean => {
    if (n === null || typeof n !== "object") return false;
    if (Array.isArray(n)) return n.some(scan);
    const rest = L.classRests.get(n);
    if (rest !== undefined && wideningSubclasses(L, rest).length > 0) return true;
    for (const [k, v] of Object.entries(n)) {
      if (k !== "type" && k !== "loc" && scan(v)) return true;
    }
    return false;
  };
  return L.classRestNoted && functions.some((f) => scan(f.body));
}

/** The fields of a closed record type, or null. */
function closedFields(L: Lowerer, t: IrType): Set<string> | null {
  if (t.kind !== "record") return null;
  const shape = L.shapes.get(t.shapeId);
  return !shape || shape.indexValue !== undefined || shape.tuple === true ? null : new Set(shape.fields.map((f) => f.name));
}

/** Every type that can hold the key `key` of a rest of type `t`, by further
 * copies: width copies, and the fresh objects a spread or a rest makes of a
 * record with added keys (`Lowerer.restKeyFlows`). */
function copiesOf(cx: WidthCx, t: IrType, key: string): IrType[] {
  const pairs = new Map<string, { from: IrType; to: IrType }>();
  for (const s of cx.sites) pairsOf(cx, s.callee, pairs);
  const edges = [...pairs.values(), ...cx.L.restKeyFlows.filter((f) => f.keys.has(key))];
  const types = new Map<string, IrType>([[tkey(t), t]]);
  for (const at of types.values()) {
    for (const p of edges) if (tkey(p.from) === tkey(at)) types.set(tkey(p.to), p.to);
  }
  return [...types.values()];
}

/** The types of a rest record of type `t` and its copies that lack the key
 * `f`, or none if the program could not see it missing: no where its own
 * binding is only read; else by any use reaching a type that lacks it, as
 * GH #148's spreads are judged (every use outside a plain read, a store or a
 * pass to the program's own functions counts as one), by a copy whose own
 * slots could show it, or by a later rest of the record whose result is used
 * at all. The rest record is fresh in JavaScript too, so writes and identity
 * cannot tell. */
function lacking(cx: WidthCx, t: IrType, loc: SrcLoc, dest: Site["dest"], f: AddedField): IrType[] {
  const byType = (x: IrType): boolean =>
    cx.reachNoSpec.has(tkey(x)) ||
    cx.L.assignFlows.some((e) => tkey(e.from) === tkey(x) && assignShows(cx, e.to, f.name)) || cx.recordRests.some((e) => tkey(e.from) === tkey(x) && seen(cx, e.dest));
  const db = destBinding(cx, { callee: "%class.rest", arg: undefined, loc, where: "", top: 0, dest });
  if (db !== null) {
    if (!cx.foldedKeys.has(tkey(t)) && db.uses.every((u) => u === "read")) return [];
  }
  const own = closedFields(cx.L, t);
  const shows = (x: IrType): boolean => {
    const to = closedFields(cx.L, x);
    return to === null || own === null || (to.has(f.name) && !own.has(f.name));
  };
  const keeps = (x: IrType): boolean => closedFields(cx.L, x) !== null && x.kind === "record" && slotTakes(cx.L, x.shapeId, f);
  const copies = copiesOf(cx, t, f.name);
  const lack = copies.filter((x) => !keeps(x));
  // (A copy that has the key's slot shows it missing from a source that has not.)
  return lack.length > 0 && (copies.some(shows) || lack.some(byType)) ? lack : [];
}

/** Could the program see that `Object.assign` did not write the key `key` to
 * its target, of type `to`: one that has a place for the key keeps its old
 * value, and one that has none is missing a key where a use shows its keys. */
function assignShows(cx: WidthCx, to: IrType, key: string): boolean {
  const fields = closedFields(cx.L, to);
  if (fields === null || fields.has(key)) return true;
  return copiesOf(cx, to, key).some((x) => {
    const at = closedFields(cx.L, x);
    return at === null || at.has(key) || cx.reachNoSpec.has(tkey(x));
  });
}

/** Is the later rest that lands in `dest` used at all? */
function seen(cx: WidthCx, dest: Site["dest"]): boolean {
  if (dest === null) return true;
  const b = cx.bindings.get(dest.key);
  return b !== undefined && b.uses.length > 0;
}

/** The literal of the rest `lit` for the instance's own class: one for each
 * subclass whose added keys differ from its base class's and all have a slot
 * in the rest's shape, the most derived class the instance is built as (the
 * hidden field `built`) tested first, else the static class's. Rewrites `lit` in place to the choice, and answers the literals. */
function widenRest(L: Lowerer, lit: RestLit, rest: ClassRest, built: string, subs: { info: ClassInfo; added: AddedField[] }[]): RestLit[] {
  const cls = L.classes.get(rest.className)!;
  const shapeId = (lit.type as IrType & { kind: "record" }).shapeId;
  const { loc, type } = lit;
  // The fields in the key order Node gives them, one holding undefined
  // included; the keys the instance has not are the slots' undefined.
  const ordered = (l: RestLit, names: readonly string[]): IrExpr => {
    completeLiteral(L, l);
    return orderNoteLiteral(L, l, shapeId, [...names], [...names], loc);
  };
  const base: RestLit = sameDecision(lit, { ...lit });
  const lits = [base];
  let choice: IrExpr;
  try {
    choice = subs.reduceRight<IrExpr>((else_, { info, added }) => {
      const names = added.map((f) => f.name);
      const leaf = rest.literalOf(info, names);
      lits.push(leaf);
      const cond = both({ kind: "instanceOf", value: rest.src, className: info.def.name, type: BOOL, loc }, isBuiltAs(cls, built, rest.src, info, loc));
      return { kind: "ternary", cond, then: ordered(leaf, [...rest.own, ...names]), else_, type, loc };
    }, ordered(base, rest.own));
  } catch (e) {
    // A read that does not lower has said why: this pass does not build, and
    // restKeyRound drops it.
    if (e instanceof PoisonError) return [lit];
    throw e;
  }
  const slot = lit as unknown as Record<string, unknown>;
  for (const k of Object.keys(slot)) delete slot[k];
  Object.assign(slot, choice);
  return lits;
}

const both = (left: IrExpr, right: IrExpr): IrExpr => ({ kind: "logical", op: "&&", left, right, type: BOOL, loc: left.loc });

/** The subclasses that need a literal of their own, most derived first. */
function keptSubclasses(L: Lowerer, lit: RestLit, subs: { info: ClassInfo; added: AddedField[] }[]): { info: ClassInfo; added: AddedField[] }[] {
  const shapeId = (lit.type as IrType & { kind: "record" }).shapeId;
  const depth = (c: ClassInfo): number => (c.base === null ? 0 : 1 + depth(c.base));
  const addedBy = new Map(subs.map((s) => [s.info, s.added.length] as const));
  return subs
    .filter((s) => s.added.every((f) => slotTakes(L, shapeId, f)) && s.added.length > (s.info.base === null ? 0 : addedBy.get(s.info.base) ?? 0))
    .sort((a, b) => depth(b.info) - depth(a.info));
}

/** GH #307: a rest of a class instance copies the keys of the instance's
 * own class its shape has slots for. Where the program could see a missing
 * one, the rest asks for its slot, in each type that could show it, and
 * stops by name when the instance is of a subclass that adds it: the guard
 * runs first, as an evaluated-and-dropped entry of the literal. A key the
 * program could not see missing from THIS rest is left out of it, slot or
 * no slot (another rest of the type may have asked for one): its slot stays
 * absent, and whether the instance has the key is never asked. */
export function judgeClassRests(cx: WidthCx): void {
  for (const { lit, dest } of cx.classRests) {
    const rest = cx.L.classRests.get(lit)!;
    const { loc, type } = lit;
    const widening = wideningSubclasses(cx.L, rest);
    for (const s of widening) for (const f of s.added) noteRestSeen(cx.L, loc, f.name, lacking(cx, type, loc, dest, f).length > 0);
    const all = widening
      .map(({ info, added }) => ({ info, added: added.filter((f) => restSeen(cx.L, loc, f.name)) }))
      .filter((s) => s.added.length > 0);
    const base = cx.L.classes.get(rest.className)!;
    // A `declare` field of the static class is there even when the program
    // never gave the instance one: no rest of the class carries a key (S125).
    const carries = !mayLackField(base);
    const subs = !carries ? all : all.filter((s) => {
      const missed = s.added.map((f) => ({ f, in: lacking(cx, type, loc, dest, f) })).filter((m) => m.in.length > 0);
      for (const m of missed) for (const t of m.in) if (closedFields(cx.L, t) !== null) noteRestKey(cx.L, t as IrType & { kind: "record" }, m.f);
      return missed.length > 0;
    });
    const slotted = carries ? keptSubclasses(cx.L, lit, all) : [];
    const built = slotted.length > 0 ? builtField(cx.L, cx.functions, base) : null;
    const kept = built === null ? [] : slotted;
    // An instance whose class has every slot stops only without one.
    if (slotted.length > 0 && built === null) subs.push(...slotted.filter((s) => !subs.includes(s)));
    const lits = built !== null ? widenRest(cx.L, lit, rest, built, kept) : [lit];
    if (subs.length === 0 && kept.length === 0) continue;
    const nameOf = (c: ClassInfo): string => c.def.jsName ?? c.def.name;
    // A class expression with no name (a mixin's result) is said by its base.
    const anInstanceOf = (c: ClassInfo): string => nameOf(c) !== ""
      ? `a '${nameOf(c)}'`
      : `an instance of an anonymous class extending '${c.base ? nameOf(c.base) : nameOf(base)}'`;
    const no: IrExpr = { kind: "boolLit", value: false, type: BOOL, loc };
    // An instance still under construction as one of the kept classes: its
    // fields are there in part.
    const building = kept.reduceRight<IrExpr>((else_, { info, added }) => ({
      kind: "ternary",
      cond: both({ kind: "instanceOf", value: rest.src, className: info.def.name, type: BOOL, loc }, isBeingBuilt(base, built!, rest.src, info, loc)),
      then: fencedValue(
        cx.L, no, "SC1090",
        `an object rest of a '${nameOf(base)}' whose construction as ${anInstanceOf(info)} has not finished is not supported: whether it has the field '${added.at(-1)!.name}', which Node then copies too, is not known before the constructor of each of its classes has given it that class's own fields (SEMANTICS.md S125; take the rest once the constructor has returned) [SC1090 at an object rest of a class instance]`,
        loc,
      ),
      else_,
      type: BOOL,
      loc,
    }), no);
    const guard = subs.reduceRight<IrExpr>((else_, { info, added }) => ({
      kind: "ternary",
      cond: { kind: "instanceOf", value: rest.src, className: info.def.name, type: BOOL, loc },
      then: fencedValue(
        cx.L, no, "SC1090",
        `an object rest of a '${nameOf(base)}' that is ${anInstanceOf(info)} is not supported: Node copies its field '${added[0]!.name}' too when the instance has it, which the rest's type '${cx.L.fmt(type)}' has no slot for, and the program could see it (SEMANTICS.md S125; narrow the source with instanceof, or destructure it as 'any') [SC1090 at an object rest of a class instance]`,
        loc,
      ),
      else_,
      type: BOOL,
      loc,
    }), building);
    for (const l of lits) l.fields.unshift({ name: "%restguard", value: guard, drop: true });
  }
}
