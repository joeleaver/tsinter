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
  shapeHasReservedFields,
  typeKey,
  type IrExpr,
  type IrType,
  type SrcLoc,
} from "../../../ir/nodes.js";
import { s115Diag } from "./exits.js";
import { str } from "./shared.js";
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
export function viewOf(L: Lowerer, e: IrExpr, loc: SrcLoc, frozen = false): IrExpr {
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
  const isUndef = (x: IrExpr): boolean =>
    (x.kind === "unitLit" && x.unit === "undefined") || (x.kind === "unionWrap" && isUndef(x.value));
  if (e.kind === "arrayLit" && !(e.spreads && e.spreads.length > 0)) {
    return { kind: "jsOp", op: "arrLit", args: e.elems.map((x) => L.jsvalLiftExpr(x, loc)), type: JSVAL, loc };
  }
  const litShape = e.kind === "recordLit" && e.type.kind === "record" ? L.shapes.get(e.type.shapeId) : undefined;
  if (e.kind === "recordLit" && e.type.kind === "record" && e.fields.every((f) => !f.overflow && !f.drop && !(litShape ? isReservedField(litShape, f.name) : f.name.startsWith("%")))) {
    const shape = litShape;
    if (shape?.tuple) {
      return { kind: "jsOp", op: "arrLit", args: e.fields.map((f) => L.jsvalLiftExpr(f.value, loc)), type: JSVAL, loc };
    }
    if (shape && !shape.indexValue && !shapeHasReservedFields(shape)) {
      const args: IrExpr[] = [];
      for (const f of e.fields) {
        if (isUndef(f.value)) continue;
        // GH #246: a member a spread copied out of a static record
        // (`{ ...rec }`) is named as that record's view names it: by its
        // key (S020's GH #140 amendment — exact for a method or an
        // anonymous function defined there).
        const spreadMember = f.value.kind === "recordGet" && (f.value as { spreadCopy?: boolean }).spreadCopy === true;
        args.push({ kind: "jsMarshal", value: str(f.name, loc), type: JSVAL, loc }, spreadMember ? liftField(L, f.value, f.name, loc) : L.jsvalLiftExpr(f.value, loc));
      }
      return { kind: "jsOp", op: "objLit", args, type: JSVAL, loc };
    }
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
