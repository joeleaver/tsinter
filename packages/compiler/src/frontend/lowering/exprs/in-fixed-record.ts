/* `k in r` where `k` is any run-time key and `r` a record whose type lists
 * its fields and has no index signature (GH #1317). It compiles only behind
 * its refusal lift (refusal-lifts.ts), and in JavaScript it stays the stop it
 * is, also where a TypeScript file of the program has the lift on. */
import * as ts from "../../ts7/adapter.js";
import { isJsSourceFile } from "../../program.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, DYN, type IrExpr, type IrStmt, type IrType, STRING, type SrcLoc, UNDEFINED_T, isCallableShape, isUnitType } from "../../../ir/nodes.js";
import { programUsesSymbols } from "../objmodel/keys.js";
import { orderedPresence } from "../record-order/key-walk.js";
import { compiledBy } from "../lift-evidence.js";
import type { Lift } from "../refusal-lifts.js";
import { plainFieldPresent } from "./holes.js";
import { keyText } from "./literal-key.js";
import { heldFirst } from "./operand-hold.js";
import { otherKeyIn } from "./other-key.js";
import { asDynOperand } from "./unary.js";
import { isUndefExpr, mayHoldSlotUndef } from "./undef-values.js";

const LIFT: Lift = "run-time key in a record of fixed fields";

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

/** `%in.undefrecv.any(k)`: Node's `Cannot use 'in' operator to search for
 * '<k>' in undefined`, for a dynamic key. */
function missingRecordThrower(L: Lowerer, loc: SrcLoc): string {
  const known = L.retagHelpers.get("in:undefrecv:any");
  if (known !== undefined) return known;
  const name = `%in.undefrecv.any.${L.retagHelpers.size}`;
  L.retagHelpers.set("in:undefrecv:any", name);
  const lit = (value: string): IrExpr => ({ kind: "strLit", value, type: STRING, loc });
  const cat = (left: IrExpr, right: IrExpr): IrExpr => ({ kind: "strConcat", left, right, type: STRING, loc });
  const text: IrExpr = { kind: "toString", operand: { kind: "varRef", localId: "k.0", type: DYN, loc }, hint: "message", type: STRING, loc };
  L.liftedFns.push({
    name, params: [{ localId: "k.0", name: "k", type: DYN }], returnType: BOOL,
    locals: [{ id: "k.0", name: "k", type: DYN, mutable: false }],
    body: [{ kind: "throw", value: { kind: "libCall", fn: "error.new", args: [cat(cat(lit("Cannot use 'in' operator to search for '"), text), lit("' in undefined"))], type: { kind: "object", className: "%TypeError" }, loc }, loc }],
    loc,
  });
  return name;
}

/** A record type whose fields are all its keys. (Not a function with
 * properties: that has `call`, `name` and `length` too.) */
function isFixedRecord(L: Lowerer, t: IrType | null | undefined): t is IrType & { kind: "record" } {
  const shape = t?.kind === "record" ? L.shapes.get(t.shapeId) : undefined;
  return shape !== undefined && !shape.tuple && !shape.indexValue && !isCallableShape(shape);
}

/** Is `k in r` to be compiled here? Asked before lowerKeyInFixedRecord, which
 * lowers the key and the record before it can say no. (To map the receiver's
 * type leaves nothing new: lowerInExpression has mapped it.) */
export function liftsKeyInFixedRecord(L: Lowerer, expr: ts.BinaryExpression): boolean {
  return !isJsSourceFile(expr.getSourceFile()) && isFixedRecord(L, L.mapTypeOf(L.typeOf(expr.right))) && L.refusalLifts.takes(LIFT, expr.left);
}

/** `k in r`: the record's fields answer (other-key.ts), after the key and
 * the record are evaluated, in Node's order; the key becomes a property name
 * last. Null for another key or a receiver that is lowered to another type:
 * the caller refuses it by name. Only behind liftsKeyInFixedRecord. */
export function lowerKeyInFixedRecord(L: Lowerer, expr: ts.BinaryExpression, loc: SrcLoc): IrExpr | null {
  const key = asDynOperand(L.lowerExpr(expr.left));
  if (!spellsName(L, key.type)) return null;
  const recv = L.lowerExpr(expr.right);
  if (!isFixedRecord(L, recv.type)) return null;
  const thrower = key.type.kind === "dyn" && mayHoldSlotUndef(recv);
  const shape = L.shapes.get(recv.type.shapeId)!;
  compiledBy(L, LIFT, [expr.left]);
  const has = (r: IrExpr, k: IrExpr): IrExpr => otherKeyIn(L, r, shape, keyText(L, k, expr.left, loc), (read) => fieldPresent(L, read, loc), loc, true);
  return heldFirst(L, key, [recv], "%rkk", loc, (k) => {
    if (!thrower) return has(recv, k);
    // Node's TypeError for a missing record comes before the key's own
    // toString runs, and writes an object key in V8's way.
    const r = L.declareHiddenLocal("%rko", recv.type);
    const at: IrExpr = { kind: "varRef", localId: r.id, type: recv.type, loc };
    const check: IrStmt = { kind: "if", cond: isUndefExpr(at, false, loc), then: [{ kind: "exprStmt", expr: { kind: "call", callee: missingRecordThrower(L, loc), args: [k], type: BOOL, loc }, loc }], else_: null, loc };
    return {
      kind: "seqExpr",
      stmts: [{ kind: "varDecl", localId: r.id, init: recv, loc }, check],
      result: has(at, k), type: BOOL, loc,
    };
  });
}
