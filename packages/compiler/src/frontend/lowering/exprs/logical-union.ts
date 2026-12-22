/* `a && b` in VALUE position over a union `a` whose arms do not all fit
 * the result (exprs/binary-logical.ts tries the shared shapes first). JS's
 * value semantics decide by the left's ToBoolean, so only the left's arms
 * that can be falsy ever reach a `&&` result: an arm that is always truthy
 * (an object, an array, a function) needs no place in it, which is exactly
 * how the checker types it (`(R1 | R2) && 1` is `1`, `(B | null) && 1` is
 * `1 | null`). (`a || b`'s result holds every arm of `a` that can be
 * truthy, so binary-logical.ts's retag of the left into the result already
 * covers it.) Unit N4 of docs/design/narrowing-after-calls.md: a narrowed
 * read the overlay widens back to its declared union meets these. */
import type * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { type IrExpr, type IrType, type SrcLoc, BOOL, REF_TRUTHY_KINDS, STRING, isUnitType, typeEquals } from "../../../ir/nodes.js";
import { unlessStreamText } from "../stream/text-buffer.js";
import { bindOnce } from "./operands.js";
import { isUndefExpr, mayHoldSlotUndef } from "./undef-values.js";

/** `left && right` for a union `left` whose always-truthy arms the result
 * leaves out: the left is evaluated once; truthy, the result is the right
 * (coerced into the result type); falsy, the left itself, re-tagged into
 * the result, whose arms the left's falsy arms are. Null when the shape
 * does not apply (the caller keeps its own paths and refusals). */
export function andOfUnion(L: Lowerer, expr: ts.BinaryExpression, left: IrExpr, right: IrExpr, target: IrType | null, loc: SrcLoc): IrExpr | null {
  if (left.type.kind !== "union" || target === null) return null;
  const def = L.unions.get(left.type.unionId);
  if (def === undefined) return null;
  const alwaysTruthy = new Set<number>();
  def.arms.forEach((arm, i) => {
    if (REF_TRUTHY_KINDS.has(arm.kind)) alwaysTruthy.add(i);
  });
  // Every arm always truthy: the result is the right, after the left. A
  // read that may hold S119's undefined (`l[5] && 1`) is that undefined
  // when it does, held in the result's slot.
  if (alwaysTruthy.size === def.arms.length) {
    const r = L.coerceInto(expr.right, right, target);
    if (!mayHoldSlotUndef(left)) return { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: left, loc }], result: r, type: r.type, loc };
    if (isUnitType(target) || target.kind === "void" || target.kind === "dyn" || target.kind === "jsval") return null;
    return bindOnce(L, left, loc, (read) => ({
      kind: "ternary",
      cond: isUndefExpr(read, false, loc),
      then: { kind: "slotUndef", type: target, loc },
      else_: r,
      type: target,
      loc,
    }));
  }
  if (alwaysTruthy.size === 0) return null;
  const falsy = falsyInto(L, left.type.unionId, alwaysTruthy, target, loc);
  if (falsy === null) return null;
  L.requireTruthyUnion(left.type.unionId, expr);
  const then = L.coerceInto(expr.right, right, target);
  return bindOnce(L, left, loc, (read) => ({
    kind: "ternary",
    cond: { kind: "toBool", operand: read, type: BOOL, loc },
    then,
    else_: unlessStreamText(L, read, loc, () => emptyTextIn(L, target, loc), falsy),
    type: target,
    loc,
  }));
}

/** `left && right` and `left || right` for a Buffer-typed `left` that may be
 * a stream's string, and so the empty one, which is falsy (S166). Null
 * where the result has no place for the falsy side: under `||` a default
 * of another type, under `&&` a right side with no value. */
export function logicalOfText(L: Lowerer, expr: ts.BinaryExpression, isAnd: boolean, left: IrExpr, loc: SrcLoc): IrExpr | null {
  if (!isAnd) {
    const dflt = L.mapTypeOf(L.typeOf(expr.right));
    if (dflt === null || !typeEquals(dflt, left.type)) return null;
  }
  const right = isAnd ? L.lowerExpr(expr.right) : L.lowerExprExpecting(expr.right, left.type);
  const type = right.type;
  if (isAnd ? type.kind === "void" || type.kind === "jsval" || isUnitType(type) : !typeEquals(type, left.type)) return null;
  return bindOnce(L, left, loc, (read) => ({
    kind: "ternary",
    cond: { kind: "toBool", operand: read, type: BOOL, loc },
    then: isAnd ? right : read,
    else_: isAnd ? unlessStreamText(L, read, loc, () => emptyTextIn(L, type, loc), () => ({ kind: "slotUndef", type, loc })) : right,
    type,
    loc,
  }));
}

/** The one Buffer-typed value that is falsy, a stream's empty string
 * (stream/text-buffer.ts), in a result whose type rules it out. A result
 * with no place for a string holds undefined, as falsy as it is. */
function emptyTextIn(L: Lowerer, target: IrType, loc: SrcLoc): IrExpr {
  const holdsText = target.kind === "string" || target.kind === "dyn" || (target.kind === "union" && L.armTag(target.unionId, STRING) >= 0);
  if (!holdsText) return { kind: "slotUndef", type: target, loc };
  return L.coerceToExpected({ kind: "strLit", value: "", type: STRING, loc }, target);
}

/** The conversion of a falsy left (union `unionId`) into `target`: a
 * re-tag into a union target, or the extraction of a plain target's arm.
 * The always-truthy arms cannot be falsy, so the conversion never meets
 * them (they trap, as a stranded arm does). Null when a falsy arm has no
 * place in the target. */
function falsyInto(L: Lowerer, unionId: string, alwaysTruthy: ReadonlySet<number>, target: IrType, loc: SrcLoc): ((read: IrExpr) => IrExpr) | null {
  if (target.kind === "union") {
    const helper = L.unionRetagHelper(unionId, target.unionId, loc, alwaysTruthy);
    if (helper === null) return null;
    return (read) => ({ kind: "call", callee: helper, args: [read], type: target, loc });
  }
  // A plain target: the left's falsy arms are that one type (a unit arm
  // would have put itself in the result union).
  const def = L.unions.get(unionId)!;
  const falsyArms = def.arms.filter((_, i) => !alwaysTruthy.has(i));
  if (falsyArms.some((a) => isUnitType(a) || L.armTag(unionId, target) !== def.arms.indexOf(a))) return null;
  const helper = L.narrowedArmHelper(unionId, target, loc);
  if (helper === null) return null;
  return (read) => ({ kind: "call", callee: helper, args: [read], type: target, loc });
}
