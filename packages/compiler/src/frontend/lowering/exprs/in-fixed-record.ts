/* `k in r` where `k` is any run-time key and `r` a record whose type lists
 * its fields and has no index signature (GH #1317). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, type IrExpr, type IrType, type SrcLoc, UNDEFINED_T, isUnitType } from "../../../ir/nodes.js";
import { programUsesSymbols } from "../objmodel/keys.js";
import { orderedPresence } from "../record-order/key-walk.js";
import { plainFieldPresent } from "./holes.js";
import { elseStop, keyText } from "./literal-key.js";
import { heldFirst } from "./operand-hold.js";
import { otherKeyIn } from "./other-key.js";
import { asDynOperand } from "./unary.js";
import { isUndefExpr, mayHoldSlotUndef } from "./undef-values.js";

/** Has the record the field `read` reads? (The answers `in` gives a
 * literal key.) */
export function fieldPresent(L: Lowerer, read: IrExpr, loc: SrcLoc): IrExpr {
  if (read.kind !== "recordGet") return { kind: "boolLit", value: true, type: BOOL, loc };
  const t = read.type;
  const tag = t.kind === "union" ? L.armTag(t.unionId, UNDEFINED_T) : -1;
  const has: IrExpr = t.kind === "union" && tag >= 0
    ? L.markPresence({ kind: "unionIsTag", unionId: t.unionId, tag, negated: true, value: read, type: BOOL, loc }, read.shapeId, read.field)
    : plainFieldPresent(read, loc) ?? { kind: "boolLit", value: true, type: BOOL, loc };
  return orderedPresence(L, read.obj, read.shapeId, read.field, has, loc);
}

/** Has a key of type `t` one property name, the text ensureString gives? A
 * symbol has none, and an `any` may hold one where the program names
 * `Symbol`. */
function spellsName(L: Lowerer, t: IrType): boolean {
  const scalar = (a: IrType): boolean => a.kind === "string" || a.kind === "f64" || a.kind === "bool";
  if (t.kind === "union") return L.unions.get(t.unionId)?.arms.every((a) => scalar(a) || isUnitType(a)) ?? false;
  return scalar(t) || (t.kind === "dyn" && !programUsesSymbols(L));
}

/** `k in r`: the record's fields answer (other-key.ts), after the key and
 * the record are evaluated, in Node's order; the key becomes a property name
 * last. Null for another receiver or key: the caller refuses it by name. */
export function lowerKeyInFixedRecord(L: Lowerer, expr: ts.BinaryExpression, loc: SrcLoc): IrExpr | null {
  const fixed = (t: IrType | null | undefined): boolean => {
    const s = t?.kind === "record" ? L.shapes.get(t.shapeId) : undefined;
    return s !== undefined && !s.tuple && !s.indexValue;
  };
  if (!fixed(L.mapTypeOf(L.typeOf(expr.right)))) return null;
  const key = asDynOperand(L.lowerExpr(expr.left));
  if (!spellsName(L, key.type)) return null;
  const recv = L.lowerExpr(expr.right);
  if (recv.type.kind !== "record" || !fixed(recv.type)) return null;
  const shape = L.shapes.get(recv.type.shapeId)!;
  const has = (r: IrExpr, k: IrExpr): IrExpr => otherKeyIn(L, r, shape, keyText(L, k, expr.left, loc), (read) => fieldPresent(L, read, loc), loc, true);
  return heldFirst(L, key, [recv], "%rkk", loc, (k) => {
    if (k.type.kind !== "dyn" || !mayHoldSlotUndef(recv)) return has(recv, k);
    // Node's TypeError for a missing record names an object key in V8's own
    // spelling, before the key's toString runs: a stop by name.
    const r = L.declareHiddenLocal("%rko", recv.type);
    const at: IrExpr = { kind: "varRef", localId: r.id, type: recv.type, loc };
    const is = (test: "null" | "object" | "function", negated: boolean): IrExpr => ({ kind: "dynTest", test, ...(negated ? { negated: true as const } : {}), value: k, type: BOOL, loc });
    const or = (left: IrExpr, right: IrExpr): IrExpr => ({ kind: "logical", op: "||", left, right, type: BOOL, loc });
    const and = (left: IrExpr, right: IrExpr): IrExpr => ({ kind: "logical", op: "&&", left, right, type: BOOL, loc });
    const spelled = or(isUndefExpr(at, true, loc), or(is("null", false), and(is("object", true), is("function", true))));
    const check = elseStop(L, spelled, "'in' with an object as the key on a missing record", loc, "(Node's TypeError spells the key in its own way)");
    return {
      kind: "seqExpr",
      stmts: [{ kind: "varDecl", localId: r.id, init: recv, loc }, { kind: "exprStmt", expr: check, loc }],
      result: has(at, k), type: BOOL, loc,
    };
  });
}
