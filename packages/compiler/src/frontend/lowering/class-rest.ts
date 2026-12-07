/* Object rest over a class instance (`const { a, ...rest } = inst`).
 *
 * The rest is a fresh record of the static class's own fields. An instance
 * of a SUBCLASS can own more, which JavaScript copies too and the record has
 * no slot for (GH #307). Whether it does is a run-time fact, and whether the
 * program could tell is S125 (b)'s question, so the width-copy pass answers
 * it once the whole program is lowered: classInstanceRestValue notes each
 * rest, and judgeClassRests gives the ones whose missing keys the program
 * could see a guard that stops by name when the instance has such a key
 * (SEMANTICS.md S125's GH #307 amendment). Every other rest is left as it
 * was lowered. */
import type * as ts from "../ts7/adapter.js";
import { BOOL, type IrExpr, type IrFunction, type IrType, type SrcLoc } from "../../ir/nodes.js";
import { fencedValue } from "./class-views.js";
import { locOf } from "../program.js";
import type { ClassInfo } from "./classes/class-info.js";
import type { Lowerer } from "./lowerer.js";
import { destBinding } from "./width-copy-fresh.js";
import { tkey } from "./width-copy-tables.js";
import type { Site, WidthCx } from "./width-cx.js";
import { pairsOf } from "./width-reach.js";

/** A rest's source, kept beside its record literal (`Lowerer.classRests`). */
export interface ClassRest {
  className: string;
  /** A read of the instance (pure: the pattern's own temporary). */
  src: IrExpr;
}

/** Is the own field one JavaScript's rest copies (the pattern's other
 * elements take only keys the static class has)? */
const copied = (name: string): boolean => !name.startsWith("#") && !name.startsWith("%");

/** The fresh record for `{ a, ...rest }` over a CLASS-INSTANCE source:
 * JS's CopyDataProperties copies the OWN ENUMERABLE properties — the
 * instance FIELDS, base chain included, in property-creation order
 * (base constructors assign theirs first) — and never the prototype
 * members (methods and accessors stay behind; the checker's rest type
 * excludes them too, so the two sides agree). The packed record must
 * agree with the checker's rest type field-for-field — a non-public
 * field IS copied by JS but the rest type cannot name it (silent
 * divergence; fence) — and key-for-key in ORDER: the packed shape's
 * JSON/Object.keys order is first-seen global metadata, and a checker
 * rest type that reorders (own-before-inherited) would make the
 * enumeration surfaces diverge from Node, so it fences instead of
 * silently reordering. Runtime-provided chains (Error/EventEmitter/
 * stream roots) carry runtime-internal state no record copy can
 * reproduce — fenced. ES-#private fields are own but non-enumerable:
 * JS skips them and so does the packing.
 * The static class's fields are all the instance's unless it is of a
 * SUBCLASS that declares more: those keys the record cannot hold, so the
 * record is noted here and judgeClassRests (GH #307) guards it. */
export function classInstanceRestValue(L: Lowerer, blame: ts.Node,
  srcRef: () => IrExpr,
  srcType: IrType & { kind: "object" },
  info: ClassInfo,
  consumed: Set<string>,
  restT: IrType | null,): IrExpr {
  const loc = locOf(blame);
  for (let c: ClassInfo | null = info; c; c = c.base) {
    if (c.builtinError || c.builtinEmitter || c.builtinStream) {
      L.unsupported(
        "SC1031",
        blame,
        "rest bindings over runtime-provided class instances (Error/EventEmitter/stream internals have no record form)",
      );
    }
  }
  if (restT?.kind !== "record") {
    L.unsupported(
      "SC1031",
      blame,
      restT
        ? `rest bindings packing the remaining properties as '${L.fmt(restT)}' (only plain record types pack)`
        : "rest bindings whose packed type has no static mapping (only plain record types pack)",
    );
  }
  const restShape = L.shapes.get(restT.shapeId);
  if (!restShape) throw new Error(`lowerer bug: rest binding over unknown shape ${restT.shapeId}`);
  if (restShape.indexValue || restShape.tuple) {
    L.unsupported("SC1031", blame, "rest bindings over index-signature shapes (the undeclared entries would need overflow packing)");
  }
  const remaining = info.def.fields.filter((f) => copied(f.name) && !consumed.has(f.name));
  for (const f of remaining) {
    if (!restShape.fields.some((rf) => rf.name === f.name)) {
      L.unsupported(
        "SC1031",
        blame,
        `rest bindings over instances of '${info.def.jsName ?? info.def.name}' (JS copies the non-public field '${f.name}' into the rest object, which the rest type cannot name)`,
      );
    }
  }
  for (const rf of restShape.fields) {
    if (!remaining.some((f) => f.name === rf.name)) {
      L.unsupported(
        "SC1031",
        blame,
        `the rest field '${rf.name}' is not an instance field of '${info.def.jsName ?? info.def.name}'`,
      );
    }
  }
  const emitOrder = restShape.declaredOrder ?? restShape.fields.map((f) => f.name);
  if (emitOrder.length !== remaining.length || emitOrder.some((n, i) => n !== remaining[i]!.name)) {
    L.unsupported(
      "SC1031",
      blame,
      "rest bindings over class instances whose packed key order cannot match Node's (Object.keys/JSON.stringify would enumerate the copied fields in a different order)",
    );
  }
  const fields = remaining.map((f) => {
    const fieldType = info.fields.get(f.name) ?? f.type;
    const read = L.fieldGetExpr(
      { container: "class", obj: srcRef(), className: srcType.className, field: f.name, fieldType },
      loc,
      blame,
    );
    const restFT = restShape.fields.find((rf) => rf.name === f.name)!.type;
    return { name: f.name, value: L.coerceInto(blame, read, restFT) };
  });
  const rest: IrExpr = { kind: "recordLit", fields, type: restT, loc };
  // The guard reads the instance again, so it keeps a reference of its own.
  L.classRestNoted = true;
  L.classRests.set(rest, { className: srcType.className, src: srcRef() });
  return rest;
}

/** Marks the value of an object rest of a RECORD whose IR may not show the
 * pass a whole-value use of its source (nothing is left to copy, or the
 * assignment form's plain field reads): it lists every key the source has.
 * A crossing into a dynamic slot may rebuild the literal, so there its field
 * reads (`lit`'s) carry the mark as well. Answers `rest`. */
export function noteRecordRest(L: Lowerer, rest: IrExpr, from: IrType, lit?: IrExpr): IrExpr {
  L.recordRests.set(rest, from);
  if (lit?.kind === "recordLit" && (rest.type.kind === "dyn" || rest.type.kind === "jsval")) {
    for (const f of lit.fields) L.recordRests.set(f.value, from);
  }
  return rest;
}

/** The subclasses of the rest's static class that have a key the rest would
 * copy, their own or inherited, with the first one: an instance has such a
 * key exactly when it is an instance of one of them. A `declare` field
 * counts too: the key exists once anything writes it, and a write through
 * dynamic code is not one this pass can rule out (S125's GH #307 amendment
 * lists the unassigned case as a cost). */
function wideningSubclasses(L: Lowerer, rest: ClassRest): { info: ClassInfo; key: string }[] {
  const base = L.classes.get(rest.className);
  if (!base) return [];
  const own = new Set(base.def.fields.map((f) => f.name));
  const added = (c: ClassInfo): string | undefined => c.def.fields.find((f) => !own.has(f.name) && copied(f.name))?.name;
  const out: { info: ClassInfo; key: string }[] = [];
  for (const c of L.classes.values()) {
    let up = c.base;
    while (up && up !== base) up = up.base;
    if (!up) continue;
    const key = added(c);
    if (key !== undefined) out.push({ info: c, key });
  }
  return out;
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

/** Every type a rest of type `t` can reach by further width copies, and
 * whether one of those copies could itself show a missing key (its type has
 * a slot the rest lacks: an optional field, an index signature). */
function copiesOf(cx: WidthCx, t: IrType): { types: IrType[]; shows: boolean } {
  const pairs = new Map<string, { from: IrType; to: IrType }>();
  for (const s of cx.sites) pairsOf(cx, s.callee, pairs);
  const own = closedFields(cx.L, t);
  const types = new Map<string, IrType>([[tkey(t), t]]);
  let shows = false;
  for (const at of types.values()) {
    for (const p of pairs.values()) {
      if (tkey(p.from) !== tkey(at) || types.has(tkey(p.to))) continue;
      types.set(tkey(p.to), p.to);
      const to = closedFields(cx.L, p.to);
      if (to === null || own === null || [...to].some((n) => !own.has(n))) shows = true;
    }
  }
  return { types: [...types.values()], shows };
}

/** Could the program see a key the rest record of type `t` lacks? No, when
 * its own binding is only read; otherwise by any use reaching the type, as
 * GH #148's spreads are judged (every use outside a plain read, a store or
 * a pass to the program's own functions counts as one), or a later rest of
 * the record whose result is used at all. The rest record is fresh in
 * JavaScript too, so writes and identity cannot tell. */
function observed(cx: WidthCx, t: IrType, loc: SrcLoc, dest: Site["dest"]): boolean {
  const byType = (x: IrType): boolean =>
    cx.reachNoSpec.has(tkey(x)) || cx.recordRests.some((e) => tkey(e.from) === tkey(x) && seen(cx, e.dest));
  const db = destBinding(cx, { callee: "%class.rest", arg: undefined, loc, where: "", top: 0, dest });
  if (db !== null) {
    if (!cx.foldedKeys.has(tkey(t)) && db.uses.every((u) => u === "read")) return false;
  }
  const copies = copiesOf(cx, t);
  return copies.shows || copies.types.some(byType);
}

/** Is the later rest that lands in `dest` used at all? */
function seen(cx: WidthCx, dest: Site["dest"]): boolean {
  if (dest === null) return true;
  const b = cx.bindings.get(dest.key);
  return b !== undefined && b.uses.length > 0;
}

/** GH #307: every rest of a class instance whose missing keys the program
 * could see stops by name when the instance is of a subclass that adds one:
 * the guard runs first, as an evaluated-and-dropped entry of the literal. */
export function judgeClassRests(cx: WidthCx): void {
  for (const { lit, dest } of cx.classRests) {
    const rest = cx.L.classRests.get(lit)!;
    const subs = wideningSubclasses(cx.L, rest);
    if (subs.length === 0 || !observed(cx, lit.type, lit.loc, dest)) continue;
    const base = cx.L.classes.get(rest.className)!;
    const nameOf = (c: ClassInfo): string => c.def.jsName ?? c.def.name;
    // A class expression with no name (a mixin's result) is said by its base.
    const anInstanceOf = (c: ClassInfo): string => nameOf(c) !== ""
      ? `a '${nameOf(c)}'`
      : `an instance of an anonymous class extending '${c.base ? nameOf(c.base) : nameOf(base)}'`;
    const no: IrExpr = { kind: "boolLit", value: false, type: BOOL, loc: lit.loc };
    const guard = subs.reduceRight<IrExpr>((else_, { info, key }) => ({
      kind: "ternary",
      cond: { kind: "instanceOf", value: rest.src, className: info.def.name, type: BOOL, loc: lit.loc },
      then: fencedValue(
        cx.L, no, "SC1090",
        `an object rest of a '${nameOf(base)}' that is ${anInstanceOf(info)} is not supported: Node copies its field '${key}' too when the instance has it, which the rest's type '${cx.L.fmt(lit.type)}' has no slot for, and the program could see it (SEMANTICS.md S125; narrow the source with instanceof, or destructure it as 'any') [SC1090 at an object rest of a class instance]`,
        lit.loc,
      ),
      else_,
      type: BOOL,
      loc: lit.loc,
    }), no);
    lit.fields.unshift({ name: "%restguard", value: guard, drop: true });
  }
}
