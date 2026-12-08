/* SEMANTICS.md S156: when a class instance's public fields become its
 * properties, for a hierarchy something freezes.
 *
 * In Node a field is not a property of the instance until its define runs:
 * a parameter property's, then each declared field's, as its class's field
 * definitions run (a base class's at the start of construction, a derived
 * class's when super() returns). A `declare`d field and a JavaScript
 * class's constructor-assigned property (an ASSIGNED field) become one at
 * their first write, wherever it runs. Before that point a write on a
 * non-extensible instance adds a property (and is refused), and an
 * integrity query sees fewer properties. Here every field is a slot from
 * allocation, so a frozen hierarchy counts, per instance, how many of
 * these PRESENCE EVENTS have run (the count sits in the level slot's low
 * bits, backend/wasm/assembler/integrity/typed-integrity.ts).
 *
 * Each public field of a hierarchy gets an ordinal: its event's position
 * in the run of events from the root down (a class's events follow all of
 * its bases', since its own run after super() returns). The field is a
 * property exactly when the count is above its ordinal. A constructor
 * records the count with one `typedDefined` store after its class's
 * defines, and one more before an initializer that can run code (so the
 * count is exact whenever code runs). The count can only grow while the
 * level is 0 (a define on a non-extensible object throws), so it is exact
 * whenever something reads it, which happens only when the level is not 0.
 *
 * An assigned field's event happens in a WINDOW of its class's constructor
 * statements: from the first that may write it (one holding a write of it,
 * or, when another function writes it, the first that runs program code)
 * to the first top-level `this.f = …`, which must.
 * Each write in the window that may be the first is followed by a store
 * that raises the count past the field only when the count is exactly the
 * field's ordinal (and the level 0), and so does the top-level write. A
 * field with no top-level write is LATE: its window stays open after the
 * constructor returns, so it must be the last event of every instance that
 * has it, and every write of it stores.
 *
 * Out of tier, by name (SC1090), where the count could not be exact:
 * windows that overlap (two fields that may become properties in either
 * order), a window that opens before its class's field definitions have
 * all run (a base constructor or an initializer that runs code, while
 * another function writes the field), two late fields, a late field
 * with a subclass that defines fields, a constructor that can return
 * before its field's top-level write, and a write that needs a store
 * through a receiver that is not a class instance. */
import { VOID, type IrExpr, type IrFunction, type IrStmt, type SrcLoc } from "../../ir/nodes.js";
import { unsupportedDiag } from "../../diagnostics/diagnostic.js";
import type { ClassInfo } from "./classes/class-info.js";
import { declaresField, inheritsField } from "./classes/constructors.js";
import { descendantsOf, isPropField } from "./integrity-helpers.js";
import { collectSites, holds, inert, quietness, storeAfterSites, type Site } from "./integrity-presence-sites.js";
import type { Lowerer } from "./lowerer.js";

/** One class's presence events: where its run starts, the ordinal of each
 * field whose event it runs, the top-level first assignments among them,
 * and its late field. */
interface ClassEvents {
  base: number;
  ords: Map<string, number>;
  /** The top-level constructor statements that are first assignments,
   * with the count each one makes. */
  firstAssigns: Map<IrStmt, number>;
  late: string | null;
}

/** The ordinals of every frozen hierarchy's fields. */
export interface PresenceTable {
  /** The ordinal of `field` on an instance of `className`, or null when
   * its hierarchy is not frozen (the field is then always a property). */
  ordOf(className: string, field: string): number | null;
}

/** What the pass shares across classes. */
interface Cx {
  L: Lowerer;
  sites: Map<string, Site[]>;
  quiet: (n: unknown) => boolean;
  /** Writes to follow with a count store, with the count. */
  marked: Map<object, number>;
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

/** Does `s` call function `name`? */
function calls(s: unknown, name: string): boolean {
  if (s === null || typeof s !== "object") return false;
  if (Array.isArray(s)) return s.some((x) => calls(x, name));
  const r = s as Record<string, unknown>;
  if (r["kind"] === "call" && r["callee"] === name) return true;
  return Object.entries(r).some(([k, v]) => k !== "type" && k !== "loc" && calls(v, name));
}

/** `s` as a statement writing a field through the constructor's `this`
 * (local `thisId`), or null. */
function thisFieldSet(s: IrStmt, thisId: string): (IrStmt & { kind: "fieldSet" }) | null {
  if (s.kind !== "fieldSet" || s.obj.kind !== "varRef" || s.obj.localId !== thisId) return null;
  return s;
}

const ctorName = (c: ClassInfo): string => `%${c.def.name}.constructor`;

/** An assigned field's window in its constructor's top-level statements:
 * the first that may write it (T) and the first that must (S, Infinity
 * when none does: a late field), with its writes. */
interface Window {
  name: string;
  T: number;
  S: number;
  /** The first statement that runs program code, when a function other
   * than the constructor writes the field (else Infinity). */
  Tr: number;
  /** Its writes in the constructor, and in other functions. */
  here: Site["node"][];
  elsewhere: Site["node"][];
}

/** The events of class `c` (its bases' already in the table); pushes a
 * diagnostic at `freezeLoc` for an assigned field whose event it cannot
 * place exactly. */
function classEvents(cx: Cx, c: ClassInfo, base: number, fn: IrFunction | undefined, freezeLoc: SrcLoc): ClassEvents {
  const ords = new Map<string, number>();
  const firstAssigns = new Map<IrStmt, number>();
  const next = (): number => base + ords.size;
  for (const pp of c.paramProps ?? []) if (isPropField(pp.name) && !inheritsField(c, pp.name) && !ords.has(pp.name)) ords.set(pp.name, next());
  const assigned: string[] = [];
  for (const f of c.fieldOrder) {
    if (f.redeclared === true || !isPropField(f.name) || ords.has(f.name) || assigned.includes(f.name)) continue;
    if (f.initializer !== undefined || declaresField(c, f.name)) ords.set(f.name, next());
    else assigned.push(f.name);
  }
  if (assigned.length === 0) return { base, ords, firstAssigns, late: null };
  const refuse = (what: string): void => {
    cx.L.pushDiag(unsupportedDiag("SC1090", freezeLoc, `Object.freeze/seal/preventExtensions of an instance of '${c.def.name}', whose ${what} (SEMANTICS.md S156)`));
  };
  const body = fn?.body ?? [];
  const thisId = fn?.params[0]?.localId;
  // The last statement that runs an event before this class's assigned
  // fields: one of its defines, or the super() call when the bases have
  // events (with no constructor function, the base's construction runs
  // before anything).
  const baseCall = c.base === null ? null : ctorName(c.base);
  let floor = -1;
  body.forEach((s, i) => {
    const w = thisId === undefined ? null : thisFieldSet(s, thisId);
    if ((w !== null && w.define !== undefined && ords.has(w.field)) || (base > 0 && baseCall !== null && calls(s, baseCall))) floor = i;
  });
  let firstLoud = Infinity;
  if (fn !== undefined) {
    const i = body.findIndex((s) => !cx.quiet(s));
    if (i >= 0) firstLoud = i;
  } else if (base > 0 && baseCall !== null && !cx.quiet({ kind: "call", callee: baseCall, args: [] })) {
    firstLoud = -1;
  }
  const wins: Window[] = assigned.map((name) => {
    const sites = cx.sites.get(`${c.def.name}\0${name}`) ?? [];
    const here = sites.filter((s) => s.fn === fn).map((s) => s.node);
    const elsewhere = sites.filter((s) => s.fn !== fn).map((s) => s.node);
    const hereSet = new Set<object>(here);
    let S = body.findIndex((s) => {
      const w = thisId === undefined ? null : thisFieldSet(s, thisId);
      return w !== null && w.define === undefined && w.field === name;
    });
    if (S < 0) S = Infinity;
    const tn = body.findIndex((s) => holds(s, hereSet));
    const Tr = elsewhere.length > 0 ? firstLoud : Infinity;
    return { name, T: Math.min(tn < 0 ? Infinity : tn, Tr), S, Tr, here, elsewhere };
  });
  for (const w of wins) {
    if (w.S !== Infinity && body.slice(0, w.S).some(returns)) refuse(`constructor can return before its first assignment of '${w.name}' makes it a property`);
    if (w.T <= floor) refuse(`field '${w.name}' may become a property while its class's construction runs code, before the field definitions finish`);
  }
  const placed = wins.filter((w) => w.S !== Infinity).sort((a, b) => a.T - b.T);
  const late = wins.filter((w) => w.S === Infinity);
  if (late.length > 1) refuse(`fields '${late[0]!.name}' and '${late[1]!.name}' may become properties after its constructor returns, in either order`);
  const ordered = [...placed, ...late.slice(0, 1)];
  for (let i = 1; i < ordered.length; i++) {
    const a = ordered[i - 1]!;
    const b = ordered[i]!;
    if (a.S >= b.T) refuse(`fields '${a.name}' and '${b.name}' may become properties in either order`);
  }
  const mark = (n: Site["node"], count: number): void => {
    if (n.obj.type.kind !== "object") refuse(`field '${n.field}' is written through a '${cx.L.fmt(n.obj.type)}' value, which keeps no count`);
    else cx.marked.set(n, count);
  };
  for (const w of ordered) {
    const ord = next();
    ords.set(w.name, ord);
    if (w.S === Infinity) {
      // Late: any write may be the first.
      for (const n of [...w.here, ...w.elsewhere]) mark(n, ord + 1);
      continue;
    }
    const first = body[w.S]!;
    firstAssigns.set(first, ord + 1);
    // A write in the constructor up to the top-level one may come first,
    // and one elsewhere when code runs before the top-level write.
    const upTo = body.slice(0, w.S + 1);
    for (const n of w.here) if (n !== first && holds(upTo, new Set([n]))) mark(n, ord + 1);
    if (w.Tr <= w.S) for (const n of w.elsewhere) mark(n, ord + 1);
  }
  return { base, ords, firstAssigns, late: late[0]?.name ?? null };
}

/** Builds the table for the frozen hierarchies `roots` (each with the
 * location of a freeze of it) and inserts the count stores: each
 * constructor's, and those after writes that may be a field's first. */
export function presencePass(L: Lowerer, functions: IrFunction[], roots: ReadonlyMap<string, SrcLoc>): PresenceTable {
  const byName = new Map(functions.map((f) => [f.name, f]));
  const table = new Map<string, ClassEvents>();
  const cx: Cx = { L, sites: roots.size === 0 ? new Map() : collectSites(L, functions), quiet: quietness(functions), marked: new Map() };
  for (const [rootName, loc] of roots) {
    const root = L.classes.get(rootName);
    if (root === undefined) continue;
    for (const c of [root, ...descendantsOf(root)]) {
      const b = c.base === null ? undefined : table.get(c.base.def.name);
      const start = b === undefined ? 0 : b.base + b.ords.size;
      const fn = byName.get(ctorName(c));
      const events = classEvents(cx, c, start, fn, loc);
      table.set(c.def.name, events);
      if (fn !== undefined && events.ords.size > 0) insertStores(fn, events);
    }
    // A late field's event may come after its constructor returns, so no
    // subclass may define a field after it.
    for (const c of [root, ...descendantsOf(root)]) {
      const late = table.get(c.def.name)?.late ?? null;
      const later = late === null ? undefined : descendantsOf(c).find((d) => (table.get(d.def.name)?.ords.size ?? 0) > 0);
      if (later !== undefined) {
        L.pushDiag(unsupportedDiag("SC1090", loc, `Object.freeze/seal/preventExtensions of an instance of '${c.def.name}', whose field '${late}' may become a property after its constructor returns, after the fields of subclass '${later.def.name}' (SEMANTICS.md S156)`));
      }
    }
  }
  storeAfterSites(functions, cx.marked);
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
