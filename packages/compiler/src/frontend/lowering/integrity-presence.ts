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
 * allocation, so a frozen hierarchy records, per instance, which fields
 * are properties so far, in the level slot's low 30 bits
 * (backend/wasm/assembler/integrity/typed-integrity.ts). Two encodings
 * share those bits, the PRESENCE word:
 *
 * - A COUNT, in the low bits, for the fields whose events run in an order
 *   fixed at compile time: every define, from the root down (a class's
 *   follow all of its bases', since its own run after super() returns),
 *   and each FIXED assigned field. Each such field has an ordinal and is
 *   a property exactly when the count is above it. A constructor stores
 *   the count after its defines, once more before an initializer that can
 *   run code (so the count is exact whenever code runs), and after the
 *   top-level `this.f = …` of each fixed field.
 * - One BIT, above the count, for each FLOATING assigned field: one whose
 *   first write may not be its constructor's top-level assignment. Every
 *   write that may be its first sets the bit, so the order among such
 *   fields, and against the defines, never matters. The bits that do not
 *   fit beside the count go to SPILL words: extra i32 slots past the
 *   level slot, 30 bits each, which only a hierarchy needing them carries.
 *
 * An assigned field is fixed when its constructor has a top-level
 * `this.f = …` (S) that runs on every path that returns (no `return`
 * before it), after its class's defines, and nothing that runs before S
 * can write `f` on the instance: the code before S, base constructors,
 * initializers and every function the instance is handed to, transitively
 * (integrity-presence-reach.ts), write no `f` through it, and, when the
 * instance escapes before S (any code may then reach it), no write of `f`
 * other than S exists in the program. Otherwise it floats. A floating
 * field whose S is certain and whose instance does not escape needs the
 * bit set only at S and at the writes that reach it; any other floating
 * field at S and at every other write of it in the program.
 *
 * Stores only ever happen on a hierarchy something freezes, and every
 * store after a write is guarded by "the level is 0" (a refused write in
 * sloppy code adds nothing). The words grow only while the level is 0 (an
 * add or a define on a non-extensible object throws or is skipped), so
 * they are exact whenever something reads them, which happens only when
 * the level is not 0. Nothing here is out of tier: every hierarchy fits,
 * with spill words if it must. */
import { type IrExpr, type IrFunction, type IrStmt, type SrcLoc } from "../../ir/nodes.js";
import type { ClassInfo } from "./classes/class-info.js";
import { declaresField, inheritsField } from "./classes/constructors.js";
import { descendantsOf, isPropField, PRESENCE_MASK } from "./integrity-helpers.js";
import { instanceReach, type Reach } from "./integrity-presence-reach.js";
import { collectSites, inert, presenceStore, storeAfterSites, type Site, type Store } from "./integrity-presence-sites.js";
import type { Lowerer } from "./lowerer.js";

/** A floating assigned field: the writes that may be its first. */
interface Floating {
  name: string;
  writes: Site["node"][];
}

/** One class's presence events: where its run of the count starts, the
 * ordinal of each field it counts, the top-level first assignments of
 * its fixed fields, and its floating fields. */
interface ClassEvents {
  base: number;
  ords: Map<string, number>;
  /** The top-level statements that are fixed fields' first assignments,
   * with the count each one makes. */
  firstAssigns: Map<IrStmt, number>;
  floating: Floating[];
  /** The bit of each floating field (set once the hierarchy is laid out). */
  bits: Map<string, Bit>;
  layout: Layout;
}

/** How a hierarchy's presence words are split. */
interface Layout {
  /** The count's bits, in the level slot's word. */
  countMask: number;
  /** The floating fields' bits in the level slot's word (0 when there are
   * none). */
  bitsMask: number;
}

/** A floating field's bit: in word `word` (0 the level slot's, n > 0 the
 * n-th spill word). */
interface Bit {
  word: number;
  bit: number;
}

/** The bits a word holds: the level slot's below the level, a spill
 * word's as many (so every mask is a presence mask). */
const WORD_BITS = 30;

/** Where a field's presence is read: it is a property once the instance's
 * presence word `word` (absent: the level slot's), masked by `mask`, is
 * above `above`. */
export interface Presence {
  mask: number;
  above: number;
  word?: number;
}

/** The presence of every frozen hierarchy's fields. */
export interface PresenceTable {
  /** Where `field` of an instance of `className` is recorded, or null when
   * its hierarchy is not frozen (the field is then always a property). */
  presenceOf(className: string, field: string): Presence | null;
}

/** What the pass shares across classes. */
interface Cx {
  L: Lowerer;
  sites: Map<string, Site[]>;
  reach: (region: unknown, thisId: string) => Reach;
  /** Writes to follow with a store. */
  marked: Map<object, Store>;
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

/** The events of class `c` (its bases' already counted from `base`). */
function classEvents(cx: Cx, c: ClassInfo, base: number, fn: IrFunction | undefined, layout: Layout): ClassEvents {
  const ords = new Map<string, number>();
  const firstAssigns = new Map<IrStmt, number>();
  const events: ClassEvents = { base, ords, firstAssigns, floating: [], bits: new Map(), layout };
  const next = (): number => base + ords.size;
  for (const pp of c.paramProps ?? []) if (isPropField(pp.name) && !inheritsField(c, pp.name) && !ords.has(pp.name)) ords.set(pp.name, next());
  const assigned: string[] = [];
  for (const f of c.fieldOrder) {
    if (f.redeclared === true || !isPropField(f.name) || ords.has(f.name) || assigned.includes(f.name)) continue;
    if (f.initializer !== undefined || declaresField(c, f.name)) ords.set(f.name, next());
    else assigned.push(f.name);
  }
  if (assigned.length === 0) return events;
  const body = fn?.body ?? [];
  const thisId = fn?.params[0]?.localId;
  const at = (s: IrStmt): (IrStmt & { kind: "fieldSet" }) | null => (thisId === undefined ? null : thisFieldSet(s, thisId));
  // The last statement that runs an event before this class's assigned
  // fields: one of its defines, or the super() call.
  const baseCall = c.base === null ? null : ctorName(c.base);
  let floor = -1;
  body.forEach((s, i) => {
    const w = at(s);
    if ((w !== null && w.define !== undefined && ords.has(w.field)) || (baseCall !== null && calls(s, baseCall))) floor = i;
  });
  const fixed: { name: string; S: number }[] = [];
  for (const name of assigned) {
    const S = body.findIndex((s) => {
      const w = at(s);
      return w !== null && w.define === undefined && w.seedOnly !== true && w.field === name;
    });
    const all = (): Site["node"][] => (cx.sites.get(`${c.def.name}\0${name}`) ?? []).map((s) => s.node);
    // No top-level assignment, or a return before it: the field may first
    // be written after the constructor returns, anywhere.
    if (S < 0 || thisId === undefined || returns(body.slice(0, S))) {
      events.floating.push({ name, writes: all() });
      continue;
    }
    const first = body[S]!;
    const r = cx.reach(body.slice(0, S + 1), thisId);
    if (r.escapes) {
      // The instance may be reached by any code before S, but only a
      // write of `f` other than S itself could make it a property first.
      const others = all().filter((n) => n !== first);
      if (others.length > 0) {
        events.floating.push({ name, writes: [first as Site["node"], ...others] });
        continue;
      }
    }
    const early = r.writes.filter((n) => n !== first && n.field === name);
    if (early.length > 0 || S <= floor) {
      events.floating.push({ name, writes: [first as Site["node"], ...early] });
      continue;
    }
    fixed.push({ name, S });
  }
  for (const { name, S } of fixed.sort((a, b) => a.S - b.S)) {
    const ord = next();
    ords.set(name, ord);
    firstAssigns.set(body[S]!, ord + 1);
  }
  return events;
}

/** Builds the table for the frozen hierarchies `roots` and inserts the
 * stores: each constructor's, and those after writes that may be a
 * field's first. */
export function presencePass(L: Lowerer, functions: IrFunction[], roots: ReadonlySet<string>): PresenceTable {
  const byName = new Map(functions.map((f) => [f.name, f]));
  const table = new Map<string, ClassEvents>();
  if (roots.size === 0) return { presenceOf: () => null };
  const cx: Cx = { L, sites: collectSites(L, functions), reach: instanceReach(functions), marked: new Map() };
  for (const rootName of roots) {
    const root = L.classes.get(rootName);
    if (root === undefined) continue;
    const layout: Layout = { countMask: 0, bitsMask: 0 };
    const classes = [root, ...descendantsOf(root)];
    for (const c of classes) {
      const b = c.base === null ? undefined : table.get(c.base.def.name);
      const start = b === undefined ? 0 : b.base + b.ords.size;
      table.set(c.def.name, classEvents(cx, c, start, byName.get(ctorName(c)), layout));
    }
    // Lay the words out: the count's bits, then one bit per floating
    // field, in the level slot's word while they fit and past that in
    // spill words of their own, which only such a hierarchy carries.
    const maxCount = Math.max(0, ...classes.map((c) => table.get(c.def.name)!).map((e) => e.base + e.ords.size));
    const countBits = 32 - Math.clz32(maxCount);
    if (countBits > WORD_BITS) throw new Error(`lowerer bug: class '${rootName}' counts ${maxCount} fields`);
    const floating = classes.flatMap((c) => table.get(c.def.name)!.floating.map((f) => ({ c, f })));
    layout.countMask = 2 ** countBits - 1;
    const inSlot = WORD_BITS - countBits;
    floating.forEach(({ c, f }, i) => {
      const spilled = i - inSlot;
      const at: Bit = spilled < 0 ? { word: 0, bit: 2 ** (countBits + i) } : { word: 1 + Math.floor(spilled / WORD_BITS), bit: 2 ** (spilled % WORD_BITS) };
      if (at.word === 0) layout.bitsMask += at.bit;
      table.get(c.def.name)!.bits.set(f.name, at);
    });
    // Every write's receiver is an instance of the field's class (the IR
    // validator holds fieldSet and fieldIncDec to that), so each can be
    // followed by a store.
    for (const { c, f } of floating) {
      const at = table.get(c.def.name)!.bits.get(f.name)!;
      for (const n of f.writes) cx.marked.set(n, { set: at.bit, keep: PRESENCE_MASK, word: at.word });
    }
    for (const c of classes) {
      const fn = byName.get(ctorName(c));
      const events = table.get(c.def.name)!;
      const baseBit = (field: string): Bit | null => {
        for (let b = c.base; b !== null; b = b.base) {
          const at = table.get(b.def.name)?.bits.get(field);
          if (at !== undefined) return at;
        }
        return null;
      };
      if (fn !== undefined && (events.ords.size > 0 || floating.length > 0)) insertStores(fn, events, baseBit);
    }
  }
  storeAfterSites(functions, cx.marked);
  return {
    presenceOf(className: string, field: string): Presence | null {
      for (let c = L.classes.get(className) ?? null; c !== null; c = c.base) {
        const events = table.get(c.def.name);
        if (events === undefined) return null;
        const ord = events.ords.get(field);
        if (ord !== undefined) return { mask: events.layout.countMask, above: ord };
        const at = events.bits.get(field);
        if (at !== undefined) return { mask: at.bit, above: 0, ...(at.word > 0 ? { word: at.word } : {}) };
      }
      return null;
    },
  };
}

/** Inserts the count stores into constructor `fn` of a class with
 * `events`: after each run of its field defines (and before a define
 * whose initializer can run code, when defines precede it), and after
 * each fixed field's first assignment. Each keeps the floating bits. */
function insertStores(fn: IrFunction, events: ClassEvents, baseBit: (field: string) => Bit | null): void {
  const thisParam = fn.params[0]!;
  const thisRef: IrExpr = { kind: "varRef", localId: thisParam.localId, type: thisParam.type, loc: fn.loc };
  const keep = events.layout.bitsMask;
  const out: IrStmt[] = [];
  // The count so far, the bits of base fields this class redefines in the
  // level slot's word, and those in spill words not stored yet.
  let count = events.base;
  let redefined = 0;
  const spilled = new Map<number, number>();
  let pending: SrcLoc | null = null;
  const flush = (): void => {
    if (pending === null) return;
    const at = { ...thisRef, loc: pending };
    if ((count | redefined) !== 0) out.push(presenceStore(at, { set: count | redefined, keep }, false, pending));
    for (const [word, set] of spilled) out.push(presenceStore(at, { set, keep: PRESENCE_MASK, word }, false, pending));
    spilled.clear();
    pending = null;
  };
  for (const s of fn.body) {
    const w = thisFieldSet(s, thisParam.localId);
    const ord = w !== null && w.define === "add" ? events.ords.get(w.field) : undefined;
    // A redefine of a base's floating field makes it a property too.
    const at = w !== null && w.define === "redefine" ? baseBit(w.field) : null;
    if (w !== null && (ord !== undefined || at !== null)) {
      // A define. Code its initializer runs must see the defines before it.
      if (w.seedOnly !== true && !inert(w.value)) flush();
      out.push(s);
      if (ord !== undefined) count = ord + 1;
      if (at !== null && at.word === 0) redefined |= at.bit;
      else if (at !== null) spilled.set(at.word, (spilled.get(at.word) ?? 0) | at.bit);
      pending = s.loc;
      continue;
    }
    flush();
    out.push(s);
    const assigned = events.firstAssigns.get(s);
    if (assigned !== undefined) out.push(presenceStore({ ...thisRef, loc: s.loc }, { set: assigned, keep }, true, s.loc));
  }
  flush();
  fn.body.splice(0, fn.body.length, ...out);
}
