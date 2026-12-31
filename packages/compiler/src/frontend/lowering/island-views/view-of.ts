/* Lifts: a typed composite entering an `any` slot as its island VIEW
 * (viewOf), a fresh literal as the island literal Node would build, and
 * the shapes that have no view (accessor-bearing records, Node class
 * instances). */
import type { Lowerer } from "../lowerer.js";
import { isJsSourceFileName } from "../../shared.js";
import {
  DYN,
  JSVAL,
  isNodeClassShape,
  isReservedField,
  isUnitType,
  shapeHasReservedFields,
  typeKey,
  type IrExpr,
  type IrRecordShape,
  type IrStmt,
  type IrType,
  type SrcLoc,
} from "../../../ir/nodes.js";
import { freshObjectInOrder } from "../record-order/fresh-object.js";
import { notedFreshLiteral, runTimeFreshLiteral } from "../record-order/literals.js";
import { s115Diag } from "./exits.js";
import { isTypedComposite, str } from "./shared.js";
import { liftField } from "./slots.js";
import { viewFactory } from "./view-factory.js";
import { isRowsType, liftRows } from "../regex/match-iterator.js";

/** Does a typed composite carry an accessor-bearing record anywhere a view
 * would reach (the record itself, a field, an element, a union arm)? */
export function carriesAccessors(L: Lowerer, t: IrType, seen: Set<string>): boolean {
  const k = typeKey(t);
  if (seen.has(k)) return false;
  seen.add(k);
  if (t.kind === "record") {
    const shape = L.shapes.get(t.shapeId);
    if (!shape) return false;
    if (shapeHasReservedFields(shape)) return true;
    return shape.fields.some((f) => carriesAccessors(L, f.type, seen)) || (shape.indexValue !== undefined && carriesAccessors(L, shape.indexValue, seen));
  }
  if (t.kind === "array") return carriesAccessors(L, t.elem, seen);
  if (t.kind === "union") return (L.unions.get(t.unionId)?.arms ?? []).some((a) => carriesAccessors(L, a, seen));
  return false;
}

/** Does `t` hold a Node class instance's record anywhere a view would
 * reach? */
export function nestsNodeClassShape(L: Lowerer, t: IrType, seen: Set<string>): boolean {
  // One visit per type (carriesAccessors' guard): a recursive union (an arm
  // holding an array of the union itself) recursed without end here.
  const k = typeKey(t);
  if (seen.has(k)) return false;
  seen.add(k);
  if (t.kind === "record") {
    const shape = L.shapes.get(t.shapeId);
    if (!shape) return false;
    return isNodeClassShape(shape) || shape.fields.some((f) => nestsNodeClassShape(L, f.type, seen)) ||
      (shape.indexValue !== undefined && nestsNodeClassShape(L, shape.indexValue, seen));
  }
  if (t.kind === "array") return nestsNodeClassShape(L, t.elem, seen);
  if (t.kind === "union") return (L.unions.get(t.unionId)?.arms ?? []).some((a) => nestsNodeClassShape(L, a, seen));
  return false;
}

/** `e` (a typed array/tuple/record) as its island VIEW. */
export function viewOf(L: Lowerer, value: IrExpr, loc: SrcLoc, frozen = false): IrExpr {
  const e = freshOrSelf(L, value);
  const ordered = runTimeFresh(L, e);
  if (ordered !== null) return freshInRunTimeOrder(L, ordered, loc);
  // A Node class instance's record (StringDecoder, TextEncoder,
  // TextDecoder) is not program data: a view would show its hidden slot.
  if (nestsNodeClassShape(L, e.type, new Set())) {
    L.pushDiag(s115Diag(loc, `a StringDecoder/TextEncoder/TextDecoder instance crossing into an 'any' slot has no dynamic representation yet`));
    return { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: e, loc }], result: { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc }, type: JSVAL, loc };
  }
  if (frozen && e.type.kind === "array") {
    return { kind: "call", callee: viewFactory(L, e.type, loc, true), args: [e], type: JSVAL, loc };
  }
  // A LITERAL lifted straight into an `any` slot is fresh — nothing else
  // holds it — so it is built as the island literal Node would build (no
  // type lock): its parts lift one by one, a nested literal the same way
  // and anything else as its view.
  const fresh = freshLiteralForm(L, e);
  if (fresh === "array") {
    return { kind: "jsOp", op: "arrLit", args: freshLiteralParts(e).map((x) => L.jsvalLiftExpr(freshPart(L, x), loc)), type: JSVAL, loc };
  }
  if (fresh === "object" && e.kind === "recordLit") {
    const members: { name: string; value: IrExpr }[] = [];
    for (const f of e.fields) {
      if (isLeftOut(L, f.value)) continue;
      members.push({ name: f.name, value: liftMember(L, f, loc) });
    }
    const made = objLitInKeyOrder(L, members, e.spreadKeys ?? null, loc);
    // (the note of a literal that only copies: carried-copies.ts)
    return e.carry !== undefined && members.length === 0 && made.kind === "jsOp" ? { ...made, carry: e.carry } : made;
  }
  // A record with accessors — at the top or anywhere inside (a field, an
  // element, a union arm) — has no view. In a JavaScript source it crosses
  // as the checked-dynamic copy the JS lane always made (S014's U1b
  // amendment; S125 (c) judges it); elsewhere it refuses by name.
  if (carriesAccessors(L, e.type, new Set())) {
    if (isJsSourceFileName(loc.file) && L.dynConvertible(e.type)) {
      return { kind: "jsMarshal", value: { kind: "dynFrom", value: e, type: DYN, loc }, type: JSVAL, loc };
    }
    L.pushDiag(s115Diag(loc, `a typed record with accessors crossing into an 'any' slot cannot be shared with dynamic code yet (SEMANTICS.md S115)`));
    return { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: e, loc }], result: { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc }, type: JSVAL, loc };
  }
  // GH #656: a string[][] may be a matchAll() drain marked as the
  // iterator (regex/match-iterator.ts), which enters as that iterator.
  if (L.matchRows && isRowsType(e.type)) return liftRows(L, e, loc);
  return { kind: "call", callee: viewFactory(L, e.type, loc), args: [e], type: JSVAL, loc };
}

/** Member `f` of a fresh literal, as it lifts. GH #246: one a spread copied
 * out of a static record (`{ ...rec }`) is named as that record's view names
 * it: by its key (S020's GH #140 amendment — exact for a method or an
 * anonymous function defined there). */
function liftMember(L: Lowerer, f: { name: string; value: IrExpr }, loc: SrcLoc): IrExpr {
  const spreadMember = f.value.kind === "recordGet" && f.value.spreadCopy === true;
  return spreadMember ? liftField(L, f.value, f.name, loc) : L.jsvalLiftExpr(freshPart(L, f.value), loc);
}

type RunTimeFresh = NonNullable<ReturnType<typeof runTimeFreshLiteral>> & { shape: IrRecordShape };

/** `e`, a spread literal under the note of its key order, when only the run
 * knows that order (GH #633) and the literal builds here as a fresh object.
 * (One whose order is known here is the plain literal: freshOrSelf.) */
function runTimeFresh(L: Lowerer, e: IrExpr): RunTimeFresh | null {
  const noted = runTimeFreshLiteral(L, e);
  if (noted === null || noted.lit.type.kind !== "record") return null;
  const shape = L.shapes.get(noted.lit.type.shapeId);
  if (!shape || shape.tuple === true || shape.indexValue !== undefined || shapeHasReservedFields(shape)) return null;
  return noted.lit.fields.every((f) => f.overflow !== true && (f.drop === true || !isReservedField(shape, f.name))) ? { ...noted, shape } : null;
}

/** The island object of such a literal: every member evaluates in its own
 * order into a hidden local (an overwritten one for its effects only), then
 * the keys the run finds are created in the order it finds. */
function freshInRunTimeOrder(L: Lowerer, { lit, order, shape }: RunTimeFresh, loc: SrcLoc): IrExpr {
  const stmts: IrStmt[] = [];
  const held = new Map<string, IrExpr>();
  for (const f of lit.fields) {
    if (f.drop === true) stmts.push({ kind: "exprStmt", expr: f.value, loc });
    else if (!isLeftOut(L, f.value)) held.set(f.name, holdMember(L, stmts, liftMember(L, f, loc), loc));
  }
  return { kind: "seqExpr", stmts, result: freshObjectInOrder(L, shape, order, held, loc), type: JSVAL, loc };
}

/** A lifted member evaluated here into a hidden local; answers its read. */
function holdMember(L: Lowerer, stmts: IrStmt[], value: IrExpr, loc: SrcLoc): IrExpr {
  const t = L.declareHiddenLocal("%litKey", JSVAL);
  stmts.push({ kind: "varDecl", localId: t.id, init: value, loc });
  return { kind: "varRef", localId: t.id, type: JSVAL, loc };
}

/** A fresh literal under the note of its key order (GH #633), as the
 * literal: built here member by member, it takes that order itself. */
function freshOrSelf(L: Lowerer, e: IrExpr): IrExpr {
  const lit = notedFreshLiteral(L, e);
  return lit !== null && freshLiteralForm(L, lit) !== null ? lit : e;
}

/** How viewOf builds `e`: a fresh array or tuple literal as an island
 * array ("array"), a fresh plain record literal as an island object
 * ("object"), each part lifted one by one — or, for anything else, null:
 * the value's view. */
function freshLiteralForm(L: Lowerer, e: IrExpr): "array" | "object" | null {
  if (e.kind === "arrayLit") return e.spreads && e.spreads.length > 0 ? null : "array";
  if (e.kind !== "recordLit" || e.type.kind !== "record") return null;
  const shape = L.shapes.get(e.type.shapeId);
  if (!e.fields.every((f) => !f.overflow && !f.drop && !(shape ? isReservedField(shape, f.name) : f.name.startsWith("%")))) return null;
  // A spread literal builds fresh only in the key order Node gives it, known
  // here exactly when its keys are its fields (GH #627); otherwise it is a
  // record whose own keys are a runtime fact, lifted as its view.
  if (e.spreadKeys === null || (e.spreadKeys === undefined && e.fields.some((f) => f.value.kind === "recordGet" && f.value.spreadCopy === true))) return null;
  if (e.spreadKeys !== undefined && !sameKeys(e.spreadKeys, e.fields.filter((f) => !isLeftOut(L, f.value)).map((f) => f.name))) return null;
  if (shape?.tuple) return "array";
  return shape && !shape.indexValue && !shapeHasReservedFields(shape) ? "object" : null;
}

export const isUndefLit = (x: IrExpr): boolean =>
  (x.kind === "unitLit" && x.unit === "undefined") || (x.kind === "unionWrap" && isUndefLit(x.value));

/** The value of a field the literal does not spell: no own key. */
const isLeftOut = (L: Lowerer, x: IrExpr): boolean => isUndefLit(x) && !L.spelledUndefined.has(x);

const sameKeys = (a: string[], b: string[]): boolean => a.length === b.length && a.every((k) => b.includes(k));

/** The island object of `members` (lifted, in evaluation order), its keys
 * created in `keys` order: a spread literal's (GH #627: `{ ...rec }` lists
 * rec's fields in canonical order, Node in rec's own-key order). When the
 * orders differ, each member evaluates first, in its own order, into a
 * hidden local. */
function objLitInKeyOrder(L: Lowerer, members: { name: string; value: IrExpr }[], keys: string[] | null, loc: SrcLoc): IrExpr {
  const pair = (m: { name: string; value: IrExpr }): IrExpr[] => [{ kind: "jsMarshal", value: str(m.name, loc), type: JSVAL, loc }, m.value];
  const order = keys === null ? members : keys.flatMap((k) => members.filter((m) => m.name === k));
  if (order.every((m, i) => m === members[i])) return { kind: "jsOp", op: "objLit", args: members.flatMap(pair), type: JSVAL, loc };
  const stmts: IrStmt[] = [];
  const held = new Map<string, IrExpr>();
  for (const m of members) held.set(m.name, holdMember(L, stmts, m.value, loc));
  const args = order.flatMap((m) => pair({ name: m.name, value: held.get(m.name)! }));
  return { kind: "seqExpr", stmts, result: { kind: "jsOp", op: "objLit", args, type: JSVAL, loc }, type: JSVAL, loc };
}

/** The parts of a fresh literal (freshLiteralForm or runTimeFresh non-null),
 * in order. */
function freshLiteralParts(e: IrExpr): IrExpr[] {
  if (e.kind === "arrayLit") return e.elems;
  return e.kind === "recordLit" ? e.fields.filter((f) => f.drop !== true).map((f) => f.value) : [];
}

/** A part of a fresh literal as it lifts. The union its siblings' types
 * make wraps it (`[e, [1, [s]]]`'s parts), but its arm is known here: a
 * nested fresh literal is that literal itself, built as Node builds it,
 * never a view of the union's typed arm, and a scalar lifts as itself
 * (the union's tag switch would only narrow it back). */
function freshPart(L: Lowerer, x: IrExpr): IrExpr {
  if (x.kind !== "unionWrap") return freshOrSelf(L, x);
  const v = freshOrSelf(L, x.value);
  if (freshLiteralForm(L, v) !== null || runTimeFresh(L, v) !== null) return v;
  return isTypedComposite(L, v.type) || isUnitType(v.type) || v.type.kind === "union" ? x : v;
}

/** Does a value of type `t` hold a symbol anywhere a view would reach (the
 * value itself, a field, an element, a union arm)? */
function holdsSymbol(L: Lowerer, t: IrType, seen: Set<string>): boolean {
  if (t.kind === "symbol") return true;
  const k = typeKey(t);
  if (seen.has(k)) return false;
  seen.add(k);
  if (t.kind === "record") {
    const shape = L.shapes.get(t.shapeId);
    if (!shape) return false;
    return shape.fields.some((f) => holdsSymbol(L, f.type, seen)) || (shape.indexValue !== undefined && holdsSymbol(L, shape.indexValue, seen));
  }
  if (t.kind === "array") return holdsSymbol(L, t.elem, seen);
  if (t.kind === "union") return (L.unions.get(t.unionId)?.arms ?? []).some((a) => holdsSymbol(L, a, seen));
  return false;
}

/** Does lifting `e` into an `any` slot reach each symbol it holds BY VALUE
 * — the value itself, a scalar union's arm, a part of a fresh literal
 * (GH #627: `const x: any = [Symbol("e")]`) — and never as a slot of a
 * view? A view's symbol slot would have no write from dynamic code (no
 * `any` value exits to `symbol`), so typed storage holding symbols keeps
 * the boundary's named refusal. Only the engine-free one-world lanes give
 * a symbol a dynamic form (its DK.SYMBOL box); elsewhere none lifts. */
export function symbolsLiftByValue(L: Lowerer, value: IrExpr): boolean {
  const e = freshOrSelf(L, value);
  if (!holdsSymbol(L, e.type, new Set())) return true;
  if (!L.sharedDynamic || L.engine) return false;
  const lit = freshLiteralForm(L, e) !== null ? e : runTimeFresh(L, e)?.lit;
  if (lit !== undefined) return freshLiteralParts(lit).every((p) => symbolsLiftByValue(L, freshPart(L, p)));
  return !isTypedComposite(L, e.type);
}
