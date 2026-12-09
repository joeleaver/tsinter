/* SEMANTICS.md S156: a typed value's integrity level where the value
 * crosses into dynamic code (typed-freeze PR 3).
 *
 *   - As a VIEW (S115, the TypeScript default): the view's writes are the
 *     typed writes, which the integrity pass guards, and dynamic code's
 *     queries, freezes and deletes go through the view's integrity accessor
 *     (integrity-views.ts). Dynamic code may freeze, seal or prevent
 *     extensions of a typed value it was handed (Joe's decision 2,
 *     2026-12-07), so where the program can (an `om.integrity` anywhere)
 *     every type that crosses as a view and can hold a level is FROZEN as
 *     an `Object.freeze` operand's type is: it gets the level, and its
 *     writes the guard. A program that never raises a dynamic value's
 *     level leaves its views' types as they were.
 *   - As a COPY (`dynFrom`: S125's judged copies; a JavaScript source's
 *     copy of a record with accessors): the dynamic object takes the
 *     typed value's level (`om.integrity` on the copy). A dynamic ARRAY
 *     has no level yet (GH #362), so the copy of a non-extensible, sealed
 *     or frozen array or tuple stops by name at run time, and a copy whose
 *     PARTS could be frozen (a field, an element or an arm of a frozen
 *     type) stops by name at build time: the deep copy would drop their
 *     levels. `structuredClone`'s copy is Node's own copy, extensible in
 *     Node too, and is left alone. */
import { DYN, F64, JSVAL, BOOL, type IrExpr, type IrFunction, type IrStmt, type IrType, type SrcLoc } from "../../ir/nodes.js";
import { leveled, levelOf, lift } from "./integrity-helpers.js";
import { mayHoldSlotUndef } from "./exprs/undef-values.js";
import { integrityOutOfTier } from "./lower-integrity.js";
import type { ViewSite } from "./integrity-views.js";
import type { Lowerer } from "./lowerer.js";

/** What stops: an array copy that would lose its level. */
const ARRAY_COPY =
  "a non-extensible, sealed or frozen array crossing into dynamic code as a copy (a dynamic array keeps no integrity level, GH #362 — SEMANTICS.md S156)";
/** The run-time stop's message. */
export const ARRAY_COPY_STOP = `${ARRAY_COPY} is not supported yet`;

/** Can a value of `t`, seen through its view, take a level dynamic code
 * raises? Records and tuples (a view has no reserved slots), arrays of
 * typed elements, and program class instances in S156's tier. */
export function viewLevelable(L: Lowerer, t: IrType): boolean {
  if (t.kind === "record") return true;
  if (t.kind === "array" || t.kind === "object") return integrityOutOfTier(L, t) === null;
  return false;
}

/** The view types dynamic code can freeze (when it can freeze at all). */
export function dynFrozenViews(L: Lowerer, sites: readonly ViewSite[]): IrType[] {
  return sites.filter((s) => !s.frozenView && viewLevelable(L, s.t)).map((s) => s.t);
}

/** The `dynFrom` nodes that are `structuredClone`'s argument. */
export function cloneArguments(functions: IrFunction[]): WeakSet<object> {
  const out = new WeakSet<object>();
  const visit = (n: unknown): void => {
    if (n === null || typeof n !== "object") return;
    if (Array.isArray(n)) {
      for (const x of n) visit(x);
      return;
    }
    const r = n as Record<string, unknown>;
    if (r["kind"] === "libCall" && r["fn"] === "dyn.structuredClone") {
      const a0 = (r["args"] as IrExpr[])[0];
      if (a0?.kind === "dynFrom") out.add(a0);
    }
    for (const k of Object.keys(r)) if (k !== "type" && k !== "loc") visit(r[k]);
  };
  for (const f of functions) visit(f.body);
  return out;
}

/** What the copy rewrite needs of the integrity pass. */
export interface CopyCx {
  L: Lowerer;
  /** Is `t` itself a frozen representation? */
  frozenTop: (t: IrType) => boolean;
  /** Does `t` reach a frozen representation (itself or a part)? */
  reaches: (t: IrType) => boolean;
  /** A fresh hidden local of the function being rewritten. */
  local: (t: IrType) => string;
  /** Marks a rewritten node so the pass does not visit it again. */
  done: (n: object) => void;
  /** Reports a build-time stop at `loc`. */
  refuse: (loc: SrcLoc, what: string) => void;
}

/** `%ti` helper () → true that stops by name with `message` at `loc`:
 * called where a run-time stop sits inside an expression (a fence is no
 * statement an expression's sequence may hold). It takes no operand, so
 * S125's judge sees no use of the value. One per site: the stop names its
 * line. */
function stopHelper(L: Lowerer, message: string, loc: SrcLoc): string {
  return lift(L, `ti.stop:${loc.file}:${loc.start}:${message}`, [], [], BOOL, loc, () => [
    { kind: "runtimeFence", code: "SC1090", message, loc },
    { kind: "return", value: { kind: "boolLit", value: true, type: BOOL, loc }, loc },
  ]);
}

/** The types of a composite's parts. */
function partsOf(L: Lowerer, t: IrType): IrType[] {
  if (t.kind === "array") return [t.elem];
  if (t.kind === "object") return [...(L.classes.get(t.className)?.fields.values() ?? [])];
  if (t.kind !== "record") return [];
  const shape = L.shapes.get(t.shapeId);
  return shape === undefined ? [] : [...shape.fields.map((f) => f.type), ...(shape.indexValue !== undefined ? [shape.indexValue] : [])];
}

/** A `dynFrom` copy of a typed value that may carry a level: the copy that
 * keeps it (or stops), or null when the copy needs nothing. */
export function copyCarryingLevel(cx: CopyCx, e: IrExpr & { kind: "dynFrom" }): IrExpr | null {
  const t = e.value.type;
  if (!cx.reaches(t)) return null;
  const loc = e.loc;
  // Only the value's own level carries: a part that may be frozen too
  // (a field, an element, an arm) would lose its own.
  if (!cx.frozenTop(t) || partsOf(cx.L, t).some((p) => cx.reaches(p))) {
    cx.refuse(loc, `a value holding a frozen part crossing into dynamic code as a copy ('${cx.L.fmt(t)}': the copy's parts would not keep their integrity level — SEMANTICS.md S156)`);
    return null;
  }
  const arrayLike = t.kind === "array" || (t.kind === "record" && cx.L.shapes.get(t.shapeId)?.tuple === true);
  // A tagged template's strings array is frozen from its creation: its
  // copy always stops, so it stops at build time.
  if (arrayLike && e.value.kind === "templateStrings") {
    cx.refuse(loc, ARRAY_COPY);
    return null;
  }
  const v = cx.local(t);
  const d = cx.local(DYN);
  const vRef: IrExpr = { kind: "varRef", localId: v, type: t, loc };
  const dRef: IrExpr = { kind: "varRef", localId: d, type: DYN, loc };
  const copy: IrExpr = { ...e, value: vRef };
  cx.done(copy);
  let has: IrExpr = leveled(vRef, loc);
  if (mayHoldSlotUndef(cx.L, e.value)) {
    has = { kind: "logical", op: "&&", left: { kind: "unary", op: "!", operand: { kind: "isUndef", operand: vRef, type: BOOL, loc }, type: BOOL, loc }, right: has, type: BOOL, loc };
  }
  const keep: IrStmt = arrayLike
    ? { kind: "exprStmt", expr: { kind: "call", callee: stopHelper(cx.L, ARRAY_COPY_STOP, loc), args: [], type: BOOL, loc }, loc }
    : {
      kind: "exprStmt",
      expr: {
        kind: "libCall",
        fn: "om.integrity",
        args: [
          { kind: "jsMarshal", value: dRef, type: JSVAL, loc },
          { kind: "bin", op: "-", left: levelOf(vRef, loc), right: { kind: "numLit", value: 1, type: F64, loc }, type: F64, loc },
        ],
        type: JSVAL,
        loc,
      },
      loc,
    };
  return {
    kind: "seqExpr",
    stmts: [
      { kind: "varDecl", localId: v, init: e.value, loc },
      { kind: "varDecl", localId: d, init: copy, loc },
      { kind: "if", cond: has, then: [keep], else_: null, loc },
    ],
    result: dRef,
    type: DYN,
    loc,
  };
}
