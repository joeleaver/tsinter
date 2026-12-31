/* Could a copy of a value that keeps undeclared keys be told from its original
 * (GH #1428)? carried-question.ts writes the program down with such values
 * dynamic; this file judges what S125 collects from it.
 *
 * S125 accepts a copy unless it finds a writer, and follows a binding's uses to
 * accept more: what it does not see is accepted. Here a wrong "yes" would break
 * a program that is right today, and a "no" costs nothing but the cure. So the
 * verdict takes none of those: no order, no binding, no lifetime, no "nothing
 * else holds it". It goes by type and by alias class alone:
 *
 *   KEPT    the alias classes that can hold a value with kept keys, or a part
 *   COPIED  the types that can hold a converted part of one
 *
 * A conversion out of (or into) a KEPT class makes its types COPIED; a helper
 * that takes a COPIED part gives COPIED types; a COPIED value that enters
 * dynamic code makes its class KEPT. The answer is no if anything writes or
 * compares a COPIED type, writes or compares a KEPT class beside a conversion,
 * or reads the keys of a COPIED record inside another (the conversion took only
 * the named ones; the outermost copy is lossIn's). And no if Object.assign
 * gives the keys to an object of a type that is copied anywhere. */
import type { IrExpr, IrFunction, IrType, SrcLoc } from "../../ir/nodes.js";
import { helperFamily } from "./carried-copies.js";
import { dynAliasClasses } from "./dyn-alias-classes.js";
import type { Lowerer } from "./lowerer.js";
import { collectUses } from "./width-collect.js";
import { DYN_FRESH_LIB, isComposite, isCopyHelper, isScalar, tkey } from "./width-copy-tables.js";
import { isWritten } from "./width-copy-fresh.js";
import { bkey } from "./width-uses.js";
import { newWidthCx, type WidthCx } from "./width-cx.js";
import { buildReachSets, collectValueFns, findCtorLeaks, noteFoldedObservers } from "./width-reach.js";

/** What the translation knows of its own nodes. */
export interface Written {
  /** Each expression that is a value of the types asked about. */
  kept: { e: IrExpr; fn: string }[];
  /** Copies into such a type: new objects without a key. */
  hollow: Set<unknown>;
  /** The typed values that dynamic code gets a view of. */
  views: { e: IrExpr; fn: string; of: IrType }[];
  /** The types of the objects Object.assign gives such a value's keys to. */
  given: Map<string, SrcLoc>;
  /** Can a value of the type (an untranslated one) hold such a value? */
  touches(t: IrType): boolean;
}

/** The helpers that write only the object they make; Object.assign's writes to a
 * typed target stand at its calls. */
const MAKES = /^%(util\.fmtspecs|obj\.assign|rec\.(merge|declmerge|capture|width)|obj\.width|cls\.width)\.\d+$/;
/** A class view's list of keys (class-views.ts), made and filled there. */
const VIEW_KEYS = /^%cview\.\d+\.keys$/;

/** A new object made right here. */
function newHere(e: IrExpr | null): boolean {
  if (e === null) return false;
  if (e.kind === "libCall") return DYN_FRESH_LIB.test(e.fn) || (e.fn === "dyn.assign" && newHere(e.args[0]!));
  return e.kind === "dynObjLit" || e.kind === "dynArrLit" || (e.kind === "jsOp" && (e.op === "objSpread" || e.op === "objLit" || e.op === "arrLit"));
}

/** A literal of scalars and such literals: no part has another holder. */
function literal(e: IrExpr): boolean {
  if (e.kind === "recordLit") return e.fields.every((f) => literal(f.value));
  if (e.kind === "arrayLit") return e.elems.every((x) => literal(x as IrExpr));
  if (e.kind === "unionWrap") return literal(e.value);
  return !isComposite(e.type) && e.type.kind !== "func" && e.type.kind !== "dyn" && e.type.kind !== "jsval";
}

/** The types met, what each is made of, and what is made of it. */
class Types {
  readonly all = new Map<string, IrType>();
  private readonly parts = new Map<string, string[]>();
  private readonly users = new Map<string, string[]>();
  private readonly on = new Map<string, (() => void)[]>();
  readonly copied = new Set<string>();
  /** The COPIED types met inside another. */
  readonly inner = new Set<string>();
  private readonly holding = new Set<string>();

  constructor(private readonly L: Lowerer) {}

  add(t: IrType): string {
    const k = tkey(t);
    if (this.all.has(k)) return k;
    this.all.set(k, t);
    let of: IrType[];
    if (t.kind === "record") {
      const s = this.L.shapes.get(t.shapeId);
      of = [...(s?.fields.map((f) => f.type) ?? []), ...(s?.indexValue === undefined ? [] : [s.indexValue])];
    } else if (t.kind === "union") of = [...(this.L.unions.get(t.unionId)?.arms ?? [])];
    else if (t.kind === "object") of = [...(this.L.classes.get(t.className)?.fields.values() ?? [])];
    else of = Object.values(t).flatMap((v: unknown) => (Array.isArray(v) ? v : [v]) as unknown[]).filter((v) => v !== null && typeof v === "object" && typeof (v as IrType).kind === "string") as IrType[];
    const ks = of.map((x) => this.add(x));
    this.parts.set(k, ks);
    for (const p of ks) {
      this.users.set(p, [...(this.users.get(p) ?? []), k]);
      if (this.holding.has(p)) this.hold(k);
    }
    return k;
  }

  /** Does a conversion of its parts make nothing new? A dynamic part is
   * handed on as it is. */
  sharesParts(k: string): boolean {
    return this.parts.get(k)!.every((p) => {
      const t = this.all.get(p)!;
      return t.kind === "union" ? this.sharesParts(p) : !isComposite(t) && t.kind !== "func";
    });
  }

  /** The types met in a crossing, whichever class it is of. */
  readonly crossed = new Set<string>();
  reach(k: string): void {
    if (this.crossed.has(k)) return;
    this.crossed.add(k);
    this.parts.get(k)!.forEach((p) => this.reach(p));
  }

  /** `then`, once a value of the type can hold a COPIED one. */
  when(k: string, then: () => void): void {
    if (this.holding.has(k)) then();
    else this.on.set(k, [...(this.on.get(k) ?? []), then]);
  }

  /** The type and all it is made of are COPIED. An instance is never made by a
   * conversion (S021), so a class is not entered. `partsOnly`: the helper makes
   * a new object in Node too (a spread, a list), of parts it takes over. */
  copy(k: string, partsOnly = false): void {
    const todo = partsOnly ? [...this.parts.get(k)!] : [k];
    for (let x = todo.pop(); x !== undefined; x = todo.pop()) {
      const t = this.all.get(x)!;
      if (x !== k) this.inner.add(x);
      if (this.copied.has(x) || t.kind === "object") continue;
      this.copied.add(x);
      if (isComposite(t) && t.kind !== "union") this.hold(x);
      todo.push(...(this.parts.get(x) ?? []));
    }
  }

  private hold(k: string): void {
    const todo = [k];
    for (let x = todo.pop(); x !== undefined; x = todo.pop()) {
      if (this.holding.has(x)) continue;
      this.holding.add(x);
      todo.push(...(this.users.get(x) ?? []));
      for (const then of this.on.get(x) ?? []) then();
    }
  }
}

/** Is `e` a binding that holds one literal of scalars, never handed on: only
 * read and written in place? Such an object is no other's copy. */
function ownLocal(cx: WidthCx, e: IrExpr, fn: string): boolean {
  if (e.kind !== "varRef") return false;
  const b = cx.bindings.get(bkey(cx, fn, e.localId));
  return b !== undefined && !b.captured && b.assigns.length === 1 && isComposite(b.assigns[0]!.type) && literal(b.assigns[0]!) &&
    b.uses.every((use, i) => {
      if (use !== "other" && use !== "copy") return true;
      const { up, key } = b.useAt[i]!;
      return (up["kind"] === "arrIntrinsic" && key === "receiver" && /^(push|pop|shift|unshift|splice)$/.test(up["method"] as string)) || (up["kind"] === "arraySet" && key === "arr") ||
        ((up["kind"] === "recordSet" || up["kind"] === "recordKeySet" || up["kind"] === "recordKeyDelete") && key === "obj");
    });
}

/** The same of a dynamic one, whose parts may be anything but have no hand on
 * it: no use of the binding hands the object on, calls it or prints it (a
 * `toJSON` would be given it), and only scalars are written to it. */
function ownDyn(cx: WidthCx, e: IrExpr, fn: string): boolean {
  if (e.kind !== "varRef") return false;
  const b = cx.bindings.get(bkey(cx, fn, e.localId));
  return b !== undefined && !b.captured && b.assigns.length === 1 && newHere(b.assigns[0]!) && b.useAt.every(({ anc }) => {
    let i = anc.length - 1;
    while (i >= 0 && (anc[i] as IrExpr).kind === "dynFromJsval") i--;
    const up = anc[i] as IrExpr | undefined;
    if (up?.kind === "dynTest") return true;
    if (up?.kind !== "libCall") return false;
    const holds = (x: IrExpr): boolean => (x.kind === "dynFromJsval" ? holds(x.value) : x.kind === "varRef" && x.localId === e.localId);
    if (up.args.slice(1).some(holds)) return false;
    if (up.fn !== "dyn.keySet") return /^dyn\.(objKeys|hasKey|typeof|arrLen)$/.test(up.fn);
    const value = up.args[2];
    return value === undefined || isScalar(value.kind === "dynFrom" ? value.value.type : value.type);
  });
}

const at = (loc: SrcLoc): string => `${loc.file}:${loc.start}`;

/** Why a copy could be told from its original, with a place, or null. */
export function observable(L: Lowerer, functions: IrFunction[], notes: Written): string | null {
  const cx: WidthCx = newWidthCx(L, functions, new Map(functions.map((f) => [f.name, f])));
  collectUses(cx);
  noteFoldedObservers(cx);
  for (const [k, ws] of cx.written) cx.written.set(k, ws.filter((w) => !MAKES.test(w.fn) && !(w.recv !== undefined && ownLocal(cx, w.recv, w.fn))));
  buildReachSets(cx);
  findCtorLeaks(cx);
  collectValueFns(cx);
  const alias = dynAliasClasses(cx);
  // Asking for an expression the translation dropped can still join classes:
  // ask for all once, so that the names below are final.
  for (const { e, fn } of [...notes.kept, ...notes.views]) alias.classOf(e, fn);
  for (const s of cx.dynSites) alias.classOf(s.dir === "in" ? (s.node as unknown as IrExpr) : s.arg!, s.where);
  for (const w of cx.dynWrites) if (w.recv !== null) alias.classOf(w.recv, w.fn);
  for (const o of cx.dynIdentityOps) if (o !== null) alias.classOf(o.e, o.fn);
  const UNKNOWN = alias.unknown();

  const types = new Types(L);
  const kept = new Set<string>();
  const crossings = new Map<string, (() => void)[]>();
  let first: SrcLoc | null = null;
  const keep = (c: string): void => {
    if (kept.has(c)) return;
    kept.add(c);
    for (const then of crossings.get(c) ?? []) then();
  };
  const holds: string[] = [];
  for (const { e, fn } of notes.kept) holds.push(alias.classOf(e, fn));
  for (const s of cx.dynSites) {
    const c = alias.classOf(s.dir === "in" ? (s.node as unknown as IrExpr) : s.arg!, s.where);
    if (notes.touches(s.t)) holds.push(c);
    if (notes.hollow.has(s.node)) {
      // It has no key of its original: only a key written later is missed.
      if (cx.dynWrites.some((w) => w.recv === null || (!newHere(w.recv) && alias.classOf(w.recv, w.fn) === c))) return `a write to a copy that has none of its original's keys, at ${at(s.loc)}`;
      continue;
    }
    if (s.dir === "in" ? literal(s.arg!) : s.arg!.kind === "libCall" && s.arg!.fn === "json.parse") continue;
    const k = types.add(s.t);
    types.reach(k);
    // (a spread is a new object in Node too: only its parts are shared; and a
    // function is wrapped, which converts what its calls take and answer)
    const made = s.t.kind === "func" || (s.dir === "out" && newHere(s.arg!));
    if (!made || !types.sharesParts(k)) crossings.set(c, [...(crossings.get(c) ?? []), () => { first ??= s.loc; types.copy(k, made); }]);
    if (s.dir === "in") types.when(k, () => keep(c));
  }
  for (const f of functions) {
    if (helperFamily(f.name) === undefined || !isComposite(f.returnType)) continue;
    const to = types.add(f.returnType);
    for (const p of f.params) if (isComposite(p.type)) types.when(types.add(p.type), () => types.copy(to, !isCopyHelper(f.name)));
  }
  for (const v of notes.views) if (isComposite(v.of)) types.when(types.add(v.of), () => keep(alias.classOf(v.e, v.fn)));
  for (const [k, loc] of notes.given) {
    const has = (t: IrType): boolean => tkey(t) === k || (t.kind === "union" && (L.unions.get(t.unionId)?.arms.some(has) ?? false));
    if (functions.some((f) => isCopyHelper(f.name) && (has(f.returnType) || f.params.some((p) => has(p.type)))) || types.crossed.has(k)) return `keys given to an object of a type that is copied, at ${at(loc)}`;
  }
  // What is not followed may be a kept value.
  holds.push(UNKNOWN);
  holds.forEach(keep);
  if (first === null) return null;

  const copy = `of the copy at ${at(first)}`;
  for (const w of cx.dynWrites) {
    if (VIEW_KEYS.test(w.fn)) continue;
    if (w.recv === null || (!newHere(w.recv) && !ownDyn(cx, w.recv, w.fn) && kept.has(alias.classOf(w.recv, w.fn)))) return `a write to a dynamic value ${copy}${w.recv === null ? "" : `, at ${at(w.recv.loc)}`}`;
  }
  if (cx.dynIdentityOps.some((o) => o === null || kept.has(alias.classOf(o.e, o.fn)))) return `a comparison of dynamic values ${copy}`;
  // (a write through a view is one to its dynamic value)
  cx.judgingDyn = true;
  for (const k of types.copied) {
    const t = types.all.get(k)!;
    if (!isComposite(t) || t.kind === "union") continue;
    if (isWritten(cx, t, undefined, null)) return `a write to a '${L.fmt(t)}' ${copy}`;
    const s = t.kind === "record" && types.inner.has(k) ? L.shapes.get(t.shapeId) : undefined;
    if (s !== undefined && s.tuple !== true && s.indexValue === undefined && (cx.reach.has(k) || cx.foldedKeys.has(k))) return `a look at the keys of a '${L.fmt(t)}' ${copy}`;
    if (cx.identity.has(k)) return `a comparison of a '${L.fmt(t)}' ${copy}`;
  }
  return null;
}
