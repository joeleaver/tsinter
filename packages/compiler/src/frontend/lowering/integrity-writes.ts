/* SEMANTICS.md S156: the integrity pass. Over the finished function list,
 * before GH #227's hybridWritePass and GH #109's widthCopyPass.
 *
 * A representation is FROZEN when some `typedIntegrity` node (freeze, seal,
 * preventExtensions; lower-integrity.ts) takes a value of it: a record
 * shape, a class hierarchy (keyed by its root), or an array type (by its
 * typeKey; integrity-arrays.ts guards its writes). Every write to a frozen
 * representation gets an inline guard, its operands first hoisted in
 * evaluation order:
 *
 *   if (isUndef(o)? || typedLevel(o) == 0 || %ti.w(o[, k])) { write }
 *
 * The helper (integrity-helpers.ts) throws Node's TypeError in strict code
 * and answers false in sloppy code, where the write is silently skipped.
 * A record write that carries its GH #132 order note (a block marked
 * `writePrefix`) is guarded with its note, so a refused write leaves the
 * order unchanged. A class field initializer's define (`fieldSet.define`)
 * checks extensibility in both modes; an initializer-less field's define
 * (`seedOnly`, nothing to store) becomes that check alone, or nothing when
 * the class is not frozen. A frozen class hierarchy first gets its
 * presence word (integrity-presence.ts): its constructors and the first
 * writes of its assigned fields record which public fields are properties
 * so far, and the helper of a write to a field not yet defined refuses it
 * as an add. A representation nothing freezes is untouched, so a program
 * without a typed freeze lowers exactly as before.
 *
 * A frozen representation crossing into dynamic code keeps its level
 * there (integrity-crossing.ts): a view answers, raises and checks it
 * through its integrity accessor (integrity-views.ts), and where dynamic
 * code can raise a level every type crossing as a view is frozen too; a
 * dynamic copy takes the level, or stops by name where it cannot. */
import * as ts from "../ts7/adapter.js";
import { BOOL, typeKey, VOID, type IrExpr, type IrFunction, type IrStmt, type IrType, type SrcLoc } from "../../ir/nodes.js";
import { unsupportedDiag } from "../../diagnostics/registry/unsupported.js";
import { isStrictCodeAt } from "./calls/fn-decls.js";
import { mayHoldSlotUndef } from "./exprs/undef-values.js";
import { pureReemittable } from "./exprs/operands.js";
import type { Lowerer } from "./lowerer.js";
import { classRootOf, isPropField, leveled, writeHelper, type WriteOp } from "./integrity-helpers.js";
import { tuplePairs } from "../../ir/tuple-pairs.js";
import { presencePass } from "./integrity-presence.js";
import { asksDefined } from "./class-message-steps.js";
import { addIntegrityViews, dynIntegrityUse, guardViewAdds, viewSites } from "./integrity-views.js";
import { cloneArguments, copyCarryingLevel, dynFrozenViews, type CopyCx } from "./integrity-crossing.js";
import { guardArrayMutator, guardArraySet, guardSetLength, uncheckedBody, type ArrayGuardCx } from "./integrity-arrays.js";

/** The frozen representations: record shape ids, class root names and
 * array typeKeys. */
interface Frozen {
  shapes: Set<string>;
  roots: Set<string>;
  arrays: Set<string>;
  /** The array typeKeys only tagged templates freeze (their strings
   * arrays, created frozen as Node's are; SEMANTICS.md S080). */
  templateOnly: Set<string>;
}

const not = (e: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "unary", op: "!", operand: e, type: BOOL, loc });
const or = (left: IrExpr, right: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "logical", op: "||", left, right, type: BOOL, loc });

/** The representations some typedIntegrity node freezes. */
function collectFrozen(L: Lowerer, functions: IrFunction[]): Frozen {
  const frozen: Frozen = { shapes: new Set(), roots: new Set(), arrays: new Set(), templateOnly: new Set() };
  const templated = new Set<string>();
  const visit = (n: unknown): void => {
    if (n === null || typeof n !== "object") return;
    if (Array.isArray(n)) {
      for (const x of n) visit(x);
      return;
    }
    const r = n as Record<string, unknown>;
    if (r["kind"] === "typedIntegrity") {
      const t = (r["value"] as IrExpr).type;
      if (t.kind === "record") frozen.shapes.add(t.shapeId);
      else if (t.kind === "object") frozen.roots.add(classRootOf(L, t.className)?.def.name ?? t.className);
      else if (t.kind === "array") frozen.arrays.add(typeKey(t));
    }
    // A tagged template's strings array is created frozen (as Node's is),
    // so its type is frozen like an Object.freeze operand's.
    if (r["kind"] === "templateStrings") templated.add(typeKey((r as unknown as IrExpr).type));
    for (const k of Object.keys(r)) if (k !== "type" && k !== "loc") visit(r[k]);
  };
  for (const f of functions) visit(f.body);
  for (const k of templated) {
    if (!frozen.arrays.has(k)) frozen.templateOnly.add(k);
    frozen.arrays.add(k);
  }
  return frozen;
}

/** Does a value of `t` reach a frozen representation (itself, a field, an
 * element, an arm)? */
function reachesFrozen(L: Lowerer, frozen: Frozen, t: IrType, seen = new Set<string>()): boolean {
  const key = typeKey(t);
  if (seen.has(key)) return false;
  seen.add(key);
  const go = (u: IrType): boolean => reachesFrozen(L, frozen, u, seen);
  switch (t.kind) {
    case "record": {
      if (frozen.shapes.has(t.shapeId)) return true;
      const shape = L.shapes.get(t.shapeId);
      return shape !== undefined && (shape.fields.some((f) => go(f.type)) || (shape.indexValue !== undefined && go(shape.indexValue)));
    }
    case "object": {
      const root = classRootOf(L, t.className);
      if (root !== undefined && frozen.roots.has(root.def.name)) return true;
      const info = L.classes.get(t.className);
      return info !== undefined && [...info.fields.values()].some(go);
    }
    case "array":
      return frozen.arrays.has(key) || go(t.elem);
    case "union":
      return (L.unions.get(t.unionId)?.arms ?? []).some(go);
    case "map":
      return go(t.key) || go(t.value);
    case "set":
      return go(t.elem);
    default:
      return false;
  }
}

/** Is the code at `loc` strict (S042 1a: module syntax, 'use strict', a
 * class body)? A location outside the program's sources is strict. */
export function strictAt(L: Lowerer, loc: SrcLoc, cache: Map<string, boolean>): boolean {
  const at = `${loc.file}:${loc.start}`;
  const hit = cache.get(at);
  if (hit !== undefined) return hit;
  const sf = L.program.getSourceFile(loc.file);
  let answer = true;
  if (sf !== undefined) {
    let n: ts.Node = sf;
    for (;;) {
      const next: ts.Node | undefined = ts.forEachChild(n, (c) => (c.getStart(sf) <= loc.start && loc.start < c.end ? c : undefined));
      if (next === undefined) break;
      n = next;
    }
    answer = isStrictCodeAt(n);
  }
  cache.set(at, answer);
  return answer;
}

/** Applies the pass to `functions`; the helpers it lifts land in
 * `L.liftedFns` (the caller appends them). */
export function typedIntegrityPass(L: Lowerer, functions: IrFunction[]): void {
  const frozen = collectFrozen(L, functions);
  // Decision 2 (typed-freeze design §2.5): where dynamic code can freeze,
  // seal or prevent extensions, every type it can meet as a view is
  // frozen as an Object.freeze operand's type is.
  const use = dynIntegrityUse(functions);
  const sites = viewSites(L, functions);
  if (use.raises) {
    for (const t of dynFrozenViews(L, sites)) {
      if (t.kind === "record") frozen.shapes.add(t.shapeId);
      else if (t.kind === "object") frozen.roots.add(classRootOf(L, t.className)?.def.name ?? t.className);
      else if (t.kind === "array") {
        frozen.arrays.add(typeKey(t));
        frozen.templateOnly.delete(typeKey(t));
      }
    }
  }
  // A tuple that is also an array is frozen as either type. (A template's
  // strings array is never such a tuple.)
  const pairs = tuplePairs(L.shapes.shapes);
  for (const [shape, array] of pairs.arrayOf) {
    if (!frozen.shapes.has(shape)) continue;
    frozen.arrays.add(array);
    frozen.templateOnly.delete(array);
  }
  for (const [array, shapes] of pairs.shapesOf) {
    if (frozen.arrays.has(array) && !frozen.templateOnly.has(array)) for (const s of shapes) frozen.shapes.add(s);
  }
  const presence = presencePass(L, functions, frozen.roots);
  const strictCache = new Map<string, boolean>();
  const reported = new Set<string>();
  const guarded = new WeakSet<object>();
  const frozenShape = (t: IrType): boolean => t.kind === "record" && frozen.shapes.has(t.shapeId);
  const frozenClass = (className: string): boolean => frozen.roots.has(classRootOf(L, className)?.def.name ?? className);
  const frozenArray = (t: IrType): t is IrType & { kind: "array" } => t.kind === "array" && frozen.arrays.has(typeKey(t));
  const anyFrozen = frozen.shapes.size > 0 || frozen.roots.size > 0 || frozen.arrays.size > 0;
  // The FROZEN view factories (island-views/view-factory.ts viewFactory), by name.
  const frozenViews = new Set([...L.jsinHelpers].filter(([key]) => key.startsWith("viewfrozen:")).map(([, name]) => name));
  // Views of frozen types answer dynamic code's integrity questions and
  // take its freezes (integrity-views.ts).
  const frozenRep = (t: IrType): boolean => frozenShape(t) || (t.kind === "object" && frozenClass(t.className)) || frozenArray(t);
  addIntegrityViews(L, sites, { use, leveled: frozenRep, presence });
  guardViewAdds(L, sites, functions, frozenRep, (loc) => !strictAt(L, loc, strictCache));
  // structuredClone's own copy is extensible in Node too.
  const clones = cloneArguments(functions);
  for (const fn of functions) {
    // A lowered array mutator's body: its call site is checked.
    if (fn.name.startsWith("%ti.") || uncheckedBody(fn.name)) continue;
    // Object.assign onto a typed target throws in both modes.
    const alwaysStrict = fn.name.startsWith("%obj.assign.");
    let n = 0;
    const hide = (e: IrExpr, out: IrStmt[], always = false): IrExpr => {
      if (!always && pureReemittable(e)) return e;
      const id = `%ti${n++}`;
      fn.locals.push({ id, name: id, type: e.type, mutable: true });
      out.push({ kind: "varDecl", localId: id, init: e, loc: e.loc });
      return { kind: "varRef", localId: id, type: e.type, loc: e.loc };
    };
    const inFrozenView = frozenViews.has(fn.name);
    const sloppyAt = (loc: SrcLoc): boolean => !alwaysStrict && !strictAt(L, loc, strictCache);
    /** `es` bound in order: one whose read is free stays a read only when
     * nothing bound after it runs code (that could change it). */
    const hideAll = (es: IrExpr[], out: IrStmt[]): IrExpr[] => {
      const keep = es.map(() => false);
      let pureAfter = true;
      for (let i = es.length - 1; i >= 0; i--) {
        keep[i] = pureAfter && pureReemittable(es[i]!);
        pureAfter = pureAfter && pureReemittable(es[i]!);
      }
      return es.map((e, i) => (keep[i] ? e : hide(e, out, true)));
    };
    const arrays: ArrayGuardCx = { L, frozenArray, hideAll, sloppyAt, guarded, mayHoldUndef: (e) => mayHoldSlotUndef(e) };
    /** The guard's condition for a write through `o` (`maybeUndef`: the
     * receiver may hold its slot's undefined, which the write itself
     * reports). */
    const cond = (o: IrExpr, maybeUndef: boolean, op: WriteOp, field: string | null, k: IrExpr | null, loc: SrcLoc, overflowOnly?: true): IrExpr => {
      const p = o.type.kind === "object" && field !== null ? presence.presenceOf(o.type.className, field) : null;
      const site = { type: o.type, field, op, sloppy: sloppyAt(loc), ...(overflowOnly ? { overflowOnly } : {}), ...(p !== null ? { presence: p } : {}) };
      const callee = writeHelper(L, site, presence, loc);
      const call: IrExpr = { kind: "call", callee, args: k === null ? [o] : [o, k], type: BOOL, loc };
      const base = or(not(leveled(o, loc), loc), call, loc);
      return maybeUndef ? or({ kind: "isUndef", operand: o, type: BOOL, loc }, base, loc) : base;
    };
    /** The write's target when it must be guarded. */
    const target = (s: Record<string, unknown>): { op: WriteOp; field: string | null } | null => {
      switch (s["kind"]) {
        case "recordSet": {
          const field = s["field"] as string;
          const shape = L.shapes.get(s["shapeId"] as string);
          const f = shape?.fields.find((x) => x.name === field);
          if (!frozenShape((s["obj"] as IrExpr).type) || f === undefined || !isPropField(f.name, f.internal)) return null;
          return { op: s["delete"] === true ? "delete" : "set", field };
        }
        case "recordKeySet":
        case "recordKeyDelete":
          if (!frozenShape((s["obj"] as IrExpr).type)) return null;
          return { op: s["kind"] === "recordKeySet" ? "set" : "delete", field: null };
        case "fieldSet": {
          const field = s["field"] as string;
          if (!isPropField(field) || !frozenClass(s["className"] as string)) return null;
          const define = s["define"];
          return { op: define === "add" ? "defineAdd" : define === "redefine" ? "defineRedefine" : "set", field };
        }
        default:
          return null;
      }
    };
    /** A guarded write statement, its operands hoisted. */
    const guardWrite = (s: IrStmt & Record<string, unknown>, t: { op: WriteOp; field: string | null }): IrStmt[] => {
      const loc = s.loc;
      const out: IrStmt[] = [];
      const obj0 = s["obj"] as IrExpr;
      const maybeUndef = mayHoldSlotUndef(obj0);
      const o = hide(obj0, out);
      const k = "key" in s ? hide(s["key"] as IrExpr, out) : null;
      const v = "value" in s ? hide(s["value"] as IrExpr, out) : null;
      const write = { ...s, obj: o, ...(k !== null ? { key: k } : {}), ...(v !== null ? { value: v } : {}) } as IrStmt;
      guarded.add(write);
      const c = cond(o, maybeUndef, t.op, t.field, k, loc, s["overflowOnly"] === true ? true : undefined);
      out.push({ kind: "if", cond: c, then: [write], else_: null, loc });
      return out;
    };
    /** The first write a GH #132 block guards (its tail's). */
    const blockWrite = (body: IrStmt[]): (IrStmt & Record<string, unknown>) | null => {
      for (const s of body) {
        const r = s as IrStmt & Record<string, unknown>;
        if (r.kind === "recordSet" || r.kind === "recordKeySet" || r.kind === "recordKeyDelete") return r;
        if (r.kind === "block" && r.writePrefix === undefined) {
          const inner = blockWrite(r.body);
          if (inner !== null) return inner;
        }
      }
      return null;
    };
    const rewrite = (s: IrStmt & Record<string, unknown>): IrStmt[] | null => {
      if (guarded.has(s)) return null;
      if (s.kind === "fieldSet" && s.seedOnly === true) {
        // An initializer-less field: nothing to store (allocation seeded
        // it), only the define's check when the class is frozen, and the
        // note that the field is defined where V8's messages ask it.
        const t = target(s);
        guarded.add(s);
        const noted: IrStmt[] = asksDefined(L, s.className, s.field)
          ? [{ kind: "exprStmt", expr: { kind: "typedDefined", value: s.obj, set: 1, keep: 0, member: s.field, type: VOID, loc: s.loc }, loc: s.loc }]
          : [];
        if (t === null) return noted;
        // `this` in a constructor is never its slot's undefined.
        return [{ kind: "exprStmt", expr: cond(s.obj, false, t.op, t.field, null, s.loc), loc: s.loc }, ...noted];
      }
      if (s.kind === "block" && s.writePrefix !== undefined) {
        const w = blockWrite(s.body.slice(s.writePrefix));
        const t = w === null ? null : target(w);
        if (w === null || t === null) return null;
        guarded.add(w);
        const o = w["obj"] as IrExpr;
        const k = w.kind === "recordSet" ? null : (w["key"] as IrExpr);
        const c = cond(o, mayHoldSlotUndef(o), t.op, t.field, k, s.loc, w["overflowOnly"] === true ? true : undefined);
        const body = [...s.body.slice(0, s.writePrefix), { kind: "if", cond: c, then: s.body.slice(s.writePrefix), else_: null, loc: s.loc } as IrStmt];
        const { writePrefix: _p, ...rest } = s;
        void _p;
        return [{ ...rest, body } as IrStmt];
      }
      if (s.kind === "arraySet") return guardArraySet(arrays, s);
      if (s.kind === "exprStmt") return guardSetLength(arrays, s);
      const t = target(s);
      return t === null ? null : guardWrite(s, t);
    };
    /** `o.f++` on a frozen class: the read-modify-write when the guard
     * lets it through, else the value it would have produced. */
    const rewriteIncDec = (e: IrExpr & { kind: "fieldIncDec" }): IrExpr | null => {
      if (!isPropField(e.field) || !frozenClass(e.className) || guarded.has(e)) return null;
      if (e.fieldDyn) {
        refuse(e.loc, `'${e.field}++' on a checked-dynamic field of a frozen class instance (SEMANTICS.md S156)`);
        return null;
      }
      const stmts: IrStmt[] = [];
      const maybeUndef = mayHoldSlotUndef(e.obj);
      const o = hide(e.obj, stmts);
      const rmw = { ...e, obj: o };
      guarded.add(rmw);
      const read: IrExpr = { kind: "fieldGet", obj: o, className: e.className, field: e.field, type: e.type, loc: e.loc };
      const skipped: IrExpr = e.prefix ? { kind: "bin", op: e.op, left: read, right: { kind: "numLit", value: 1, type: e.type, loc: e.loc }, type: e.type, loc: e.loc } : read;
      const result: IrExpr = { kind: "ternary", cond: cond(o, maybeUndef, "set", e.field, null, e.loc), then: rmw, else_: skipped, type: e.type, loc: e.loc };
      return stmts.length === 0 ? result : { kind: "seqExpr", stmts, result, type: e.type, loc: e.loc };
    };
    /** An expression write: `o.f++` on a frozen class, or an array mutator
     * on a frozen array type. */
    const copyCx: CopyCx = {
      L,
      frozenTop: frozenRep,
      reaches: (t) => reachesFrozen(L, frozen, t),
      local: (t) => {
        const id = `%ti${n++}`;
        fn.locals.push({ id, name: id, type: t, mutable: true });
        return id;
      },
      done: (x) => guarded.add(x),
      refuse: (loc, what) => refuse(loc, what),
    };
    const rewriteExpr = (r: Record<string, unknown>): IrExpr | null => {
      if (r["kind"] === "dynFrom") {
        if (!anyFrozen || inFrozenView || guarded.has(r) || clones.has(r)) return null;
        return copyCarryingLevel(copyCx, r as unknown as IrExpr & { kind: "dynFrom" });
      }
      if (r["kind"] === "fieldIncDec") return rewriteIncDec(r as unknown as IrExpr & { kind: "fieldIncDec" });
      if (r["kind"] === "arrIntrinsic" || r["kind"] === "call") return guardArrayMutator(arrays, r as unknown as IrExpr);
      return null;
    };
    const refuse = (loc: SrcLoc, what: string): void => {
      const at = `${loc.file}:${loc.start}`;
      if (reported.has(at)) return;
      reported.add(at);
      L.pushDiag(unsupportedDiag("SC1090", loc, what));
    };
    const visit = (node: unknown): void => {
      if (node === null || typeof node !== "object") return;
      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) {
          let el = node[i] as unknown;
          // An expression element (a call argument, an array-literal
          // element): `o.f++` here needs the same guard as under a key.
          if (el !== null && typeof el === "object" && "kind" in el) {
            const rep = rewriteExpr(el as Record<string, unknown>);
            if (rep !== null) {
              node[i] = rep;
              el = rep;
            }
          }
          if (el !== null && typeof el === "object" && !Array.isArray(el) && "kind" in el) {
            const rep = rewrite(el as IrStmt & Record<string, unknown>);
            if (rep !== null) {
              node.splice(i, 1, ...rep);
              for (const x of rep) visitChildren(x as unknown as Record<string, unknown>);
              i += rep.length - 1;
              continue;
            }
          }
          visit(el);
        }
        return;
      }
      visitChildren(node as Record<string, unknown>);
    };
    const visitChildren = (r: Record<string, unknown>): void => {
      for (const key of Object.keys(r)) {
        if (key === "type" || key === "loc") continue;
        const child = r[key] as Record<string, unknown> | null;
        if (child !== null && typeof child === "object" && "kind" in child) {
          const rep = rewriteExpr(child);
          if (rep !== null) r[key] = rep;
        }
        visit(r[key]);
      }
    };
    visit(fn.body);
  }
}

