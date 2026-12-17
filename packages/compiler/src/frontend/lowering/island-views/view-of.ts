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
  type IrStmt,
  type IrType,
  type SrcLoc,
} from "../../../ir/nodes.js";
import { notedFreshLiteral } from "../record-order/literals.js";
import { s115Diag } from "./exits.js";
import { isTypedComposite, str } from "./shared.js";
import { liftField } from "./slots.js";
import { viewFactory } from "./view-factory.js";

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

function nestsNodeClassShape(L: Lowerer, t: IrType, seen: Set<string>): boolean {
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
      if (isUndefLit(f.value)) continue;
      // GH #246: a member a spread copied out of a static record
      // (`{ ...rec }`) is named as that record's view names it: by its
      // key (S020's GH #140 amendment — exact for a method or an
      // anonymous function defined there).
      const spreadMember = f.value.kind === "recordGet" && f.value.spreadCopy === true;
      members.push({ name: f.name, value: spreadMember ? liftField(L, f.value, f.name, loc) : L.jsvalLiftExpr(freshPart(L, f.value), loc) });
    }
    return objLitInKeyOrder(L, members, e.spreadKeys ?? null, loc);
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
  return { kind: "call", callee: viewFactory(L, e.type, loc), args: [e], type: JSVAL, loc };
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
  if (e.spreadKeys !== undefined && !sameKeys(e.spreadKeys, e.fields.filter((f) => !isUndefLit(f.value)).map((f) => f.name))) return null;
  if (shape?.tuple) return "array";
  return shape && !shape.indexValue && !shapeHasReservedFields(shape) ? "object" : null;
}

const isUndefLit = (x: IrExpr): boolean =>
  (x.kind === "unitLit" && x.unit === "undefined") || (x.kind === "unionWrap" && isUndefLit(x.value));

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
  for (const m of members) {
    const t = L.declareHiddenLocal("%litKey", JSVAL);
    stmts.push({ kind: "varDecl", localId: t.id, init: m.value, loc });
    held.set(m.name, { kind: "varRef", localId: t.id, type: JSVAL, loc });
  }
  const args = order.flatMap((m) => pair({ name: m.name, value: held.get(m.name)! }));
  return { kind: "seqExpr", stmts, result: { kind: "jsOp", op: "objLit", args, type: JSVAL, loc }, type: JSVAL, loc };
}

/** The parts of a fresh literal (freshLiteralForm non-null), in order. */
function freshLiteralParts(e: IrExpr): IrExpr[] {
  if (e.kind === "arrayLit") return e.elems;
  return e.kind === "recordLit" ? e.fields.map((f) => f.value) : [];
}

/** A part of a fresh literal as it lifts. The union its siblings' types
 * make wraps it (`[e, [1, [s]]]`'s parts), but its arm is known here: a
 * nested fresh literal is that literal itself, built as Node builds it,
 * never a view of the union's typed arm, and a scalar lifts as itself
 * (the union's tag switch would only narrow it back). */
function freshPart(L: Lowerer, x: IrExpr): IrExpr {
  if (x.kind !== "unionWrap") return freshOrSelf(L, x);
  const v = freshOrSelf(L, x.value);
  if (freshLiteralForm(L, v) !== null) return v;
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
  if (freshLiteralForm(L, e) !== null) return freshLiteralParts(e).every((p) => symbolsLiftByValue(L, freshPart(L, p)));
  return !isTypedComposite(L, e.type);
}
