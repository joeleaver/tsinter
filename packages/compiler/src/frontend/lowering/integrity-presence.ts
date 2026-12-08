/* SEMANTICS.md S156: when a class instance's public fields become its
 * properties, for a hierarchy something freezes.
 *
 * In Node a field is not a property of the instance until its define runs:
 * a parameter property's, then each declared field's, as its class's field
 * definitions run (a base class's at the start of construction, a derived
 * class's when super() returns). A `declare`d field and a JavaScript
 * class's constructor-assigned property become one at their first
 * assignment. Before that point a write on a non-extensible instance adds
 * a property (and is refused), and an integrity query sees fewer
 * properties. Here every field is a slot from allocation, so a frozen
 * hierarchy counts, per instance, how many of these PRESENCE EVENTS have
 * run (the count sits in the level slot's low bits,
 * backend/wasm/assembler/integrity/typed-integrity.ts).
 *
 * Each public field of a hierarchy gets an ordinal: its event's position
 * in the run of events from the root down (a class's events follow all of
 * its bases', since its own run after super() returns). The field is a
 * property exactly when the count is above its ordinal. A constructor
 * records the count with one `typedDefined` store after its class's
 * defines, and one more before an initializer that can run code (so the
 * count is exact whenever code runs), and one after each first
 * assignment. The count can only grow while the level is 0 (a define on a
 * non-extensible object throws), so it is exact whenever something reads
 * it, which happens only when the level is not 0.
 *
 * Out of tier, by name: a frozen hierarchy with a `declare`d or
 * constructor-assigned field whose first assignment is not a top-level
 * statement of its class's constructor, or which that constructor can
 * return before reaching. */
import { VOID, type IrExpr, type IrFunction, type IrStmt, type SrcLoc } from "../../ir/nodes.js";
import { unsupportedDiag } from "../../diagnostics/diagnostic.js";
import type { ClassInfo } from "./classes/class-info.js";
import { declaresField, inheritsField } from "./classes/constructors.js";
import { descendantsOf, isPropField } from "./integrity-helpers.js";
import type { Lowerer } from "./lowerer.js";

/** One class's presence events: where its run starts, the ordinal of each
 * field whose event it runs, and the first assignments among them. */
interface ClassEvents {
  base: number;
  ords: Map<string, number>;
  /** The top-level constructor statements that are first assignments,
   * with the count each one makes. */
  firstAssigns: Map<IrStmt, number>;
}

/** The ordinals of every frozen hierarchy's fields. */
export interface PresenceTable {
  /** The ordinal of `field` on an instance of `className`, or null when
   * its hierarchy is not frozen (the field is then always a property). */
  ordOf(className: string, field: string): number | null;
}

/** Expression kinds that run no program code (and so cannot freeze `this`
 * or write a field): literals, local reads, slot reads, closures made but
 * not called, and pure operators over them. */
const INERT = new Set([
  "numLit", "strLit", "boolLit", "unitLit", "slotUndef", "varRef", "regexLit", "closure", "arrayLit", "recordLit",
  "mapNew", "setNew", "unionWrap", "upcast", "bin", "unary", "strConcat", "logical", "ternary", "isUndef", "fieldGet",
]);

/** Does evaluating `e` run no program code? */
function inert(e: unknown): boolean {
  if (e === null || typeof e !== "object") return true;
  if (Array.isArray(e)) return e.every(inert);
  const r = e as Record<string, unknown>;
  if (typeof r["kind"] === "string" && (!INERT.has(r["kind"]) || (r["kind"] === "arrayLit" && r["spreads"] !== undefined))) return false;
  return Object.entries(r).every(([k, v]) => k === "type" || k === "loc" || inert(v));
}

/** Does `s` hold a `return` (closures are lifted functions, so a nested
 * one is never inside)? */
function returns(s: unknown): boolean {
  if (s === null || typeof s !== "object") return false;
  if (Array.isArray(s)) return s.some(returns);
  const r = s as Record<string, unknown>;
  if (r["kind"] === "return") return true;
  return Object.entries(r).some(([k, v]) => k !== "type" && k !== "loc" && returns(v));
}

/** `s` as a statement writing field `field` of class `className` through
 * the constructor's `this` (local `thisId`), or null. */
function thisFieldSet(s: IrStmt, thisId: string): (IrStmt & { kind: "fieldSet" }) | null {
  if (s.kind !== "fieldSet" || s.obj.kind !== "varRef" || s.obj.localId !== thisId) return null;
  return s;
}

const ctorName = (c: ClassInfo): string => `%${c.def.name}.constructor`;

/** The events of class `c` (its bases' already in `table`); pushes a
 * diagnostic at `freezeLoc` for a first assignment it cannot place. */
function classEvents(L: Lowerer, c: ClassInfo, base: number, fn: IrFunction | undefined, freezeLoc: SrcLoc): ClassEvents {
  const ords = new Map<string, number>();
  const firstAssigns = new Map<IrStmt, number>();
  const next = (): number => base + ords.size;
  for (const pp of c.paramProps ?? []) if (isPropField(pp.name) && !inheritsField(c, pp.name) && !ords.has(pp.name)) ords.set(pp.name, next());
  const assigned = new Set<string>();
  for (const f of c.fieldOrder) {
    if (f.redeclared === true || !isPropField(f.name) || ords.has(f.name)) continue;
    if (f.initializer !== undefined || declaresField(c, f.name)) ords.set(f.name, next());
    else assigned.add(f.name);
  }
  if (assigned.size === 0) return { base, ords, firstAssigns };
  const refuse = (what: string): void => {
    L.pushDiag(unsupportedDiag("SC1090", freezeLoc, `Object.freeze/seal/preventExtensions of an instance of '${c.def.name}', whose ${what} (SEMANTICS.md S156)`));
  };
  let mayReturn = false;
  const thisId = fn?.params[0]?.localId;
  for (const s of fn?.body ?? []) {
    const w = thisId === undefined ? null : thisFieldSet(s, thisId);
    if (w !== null && w.define === undefined && assigned.has(w.field) && !ords.has(w.field)) {
      if (mayReturn) refuse(`constructor can return before its first assignment of '${w.field}' makes it a property`);
      const ord = next();
      ords.set(w.field, ord);
      firstAssigns.set(s, ord + 1);
      continue;
    }
    if (returns(s)) mayReturn = true;
  }
  for (const name of assigned) {
    if (!ords.has(name)) refuse(`field '${name}' becomes a property at its first assignment, outside the constructor's top level`);
  }
  return { base, ords, firstAssigns };
}

/** Builds the table for the frozen hierarchies `roots` (each with the
 * location of a freeze of it) and inserts each constructor's count
 * stores. */
export function presencePass(L: Lowerer, functions: IrFunction[], roots: ReadonlyMap<string, SrcLoc>): PresenceTable {
  const byName = new Map(functions.map((f) => [f.name, f]));
  const table = new Map<string, ClassEvents>();
  for (const [rootName, loc] of roots) {
    const root = L.classes.get(rootName);
    if (root === undefined) continue;
    for (const c of [root, ...descendantsOf(root)]) {
      const b = c.base === null ? undefined : table.get(c.base.def.name);
      const start = b === undefined ? 0 : b.base + b.ords.size;
      const fn = byName.get(ctorName(c));
      const events = classEvents(L, c, start, fn, loc);
      table.set(c.def.name, events);
      if (fn !== undefined && events.ords.size > 0) insertStores(fn, events);
    }
  }
  return {
    ordOf(className: string, field: string): number | null {
      for (let c = L.classes.get(className) ?? null; c !== null; c = c.base) {
        const events = table.get(c.def.name);
        if (events === undefined) return null;
        const ord = events.ords.get(field);
        if (ord !== undefined) return ord;
      }
      return null;
    },
  };
}

/** Inserts the count stores into constructor `fn` of a class with
 * `events`: after each run of its field defines (and before a define
 * whose initializer can run code, when defines precede it), and after
 * each first assignment. */
function insertStores(fn: IrFunction, events: ClassEvents): void {
  const thisParam = fn.params[0]!;
  const thisRef: IrExpr = { kind: "varRef", localId: thisParam.localId, type: thisParam.type, loc: fn.loc };
  const store = (count: number, afterAdd: boolean, loc: SrcLoc): IrStmt => ({
    kind: "exprStmt",
    expr: { kind: "typedDefined", value: { ...thisRef, loc }, count, ...(afterAdd ? { afterAdd: true as const } : {}), type: VOID, loc },
    loc,
  });
  const out: IrStmt[] = [];
  let pending: { count: number; loc: SrcLoc } | null = null;
  const flush = (): void => {
    if (pending !== null) out.push(store(pending.count, true, pending.loc));
    pending = null;
  };
  for (const s of fn.body) {
    const w = thisFieldSet(s, thisParam.localId);
    const ord = w !== null && w.define === "add" ? events.ords.get(w.field) : undefined;
    if (w !== null && ord !== undefined) {
      // A define. Code its initializer runs must see the defines before it.
      if (w.seedOnly !== true && !inert(w.value)) flush();
      out.push(s);
      pending = { count: ord + 1, loc: s.loc };
      continue;
    }
    flush();
    out.push(s);
    const assigned = events.firstAssigns.get(s);
    if (assigned !== undefined) out.push(store(assigned, false, s.loc));
  }
  flush();
  fn.body.splice(0, fn.body.length, ...out);
}
