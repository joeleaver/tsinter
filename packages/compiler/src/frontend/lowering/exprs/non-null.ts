/* `x!`: the assertion erases the TYPE and does nothing at run time. A slot
 * of the asserted type needs the value narrowed, and that narrowing is
 * checked; a slot that takes the null the assertion stripped needs the
 * value as it was. Only the slot knows which, so the lowering keeps the
 * un-asserted value beside the narrowed one, and the ways into a slot ask
 * for it: the coercions (coerceInto, coerceToExpected, intoIndexValueSlot,
 * jsvalIn) through `unasserted`, and the places that take any value whole
 * (jsvalLiftExpr, console's arguments) through `beforeAssertionBoxed`.
 * `===`, `!` and a condition only look at the value (`beforeAssertion`),
 * and `??` and `||` look at their left operand before it lands anywhere
 * (`assertedOperand`). JSON.stringify and the format specifiers convert by
 * the asserted type, which may convert where a union holding it would not:
 * they ask for null apart (`nullElse`). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { NULL_T, typeEquals, type IrExpr, type IrStmt, type IrType, type SrcLoc, BOOL } from "../../../ir/nodes.js";
import { assertedRecvGuard } from "./narrowing.js";
import { bindOnce, evaluateArgsFirst } from "./operands.js";

/** A narrowed assertion's un-asserted value. */
const assertedFrom = new WeakMap<IrExpr, IrExpr>();

/** Unlike checker-PROVEN narrowing, `!` is an unchecked assertion, so a
 * union-typed inner bridges to the asserted arm (`groups.get(k)!.push(v)`,
 * the Map get-or-init idiom) CHECKED: a lying `!` throws the catchable
 * TypeError or stops (S122). Sub-union assertions and non-union inners
 * erase (the widening sites re-tag with traps already). */
export function lowerNonNull(L: Lowerer, expr: ts.NonNullExpression, loc: SrcLoc): IrExpr {
  const inner = L.lowerExpr(expr.expression);
  if (inner.type.kind !== "union") return L.maybeNarrow(inner, expr);
  const target = L.mapTypeOf(L.typeOf(expr));
  if (!target || target.kind === "union" || typeEquals(target, inner.type)) return inner;
  const callee = L.narrowedArmHelper(inner.type.unionId, target, loc);
  if (!callee) return inner;
  const narrowed: IrExpr = { kind: "call", callee, args: [assertedRecvGuard(L, expr, inner, loc)], type: target, loc };
  assertedFrom.set(narrowed, inner);
  return narrowed;
}

/** The value `e` asserts non-null, as it was before the assertion, where
 * that may be null. */
function strippedOfNull(L: Lowerer, e: IrExpr): IrExpr | null {
  const inner = assertedFrom.get(e);
  return inner?.type.kind === "union" && L.armTag(inner.type.unionId, NULL_T) >= 0 ? inner : null;
}

/** `e` as it was before its assertion, where that may be null; `e` itself
 * otherwise. */
export function beforeAssertion(L: Lowerer, e: IrExpr): IrExpr {
  return strippedOfNull(L, e) ?? e;
}

/** The same for a value on its way to be printed or boxed, where a function
 * or bytes value stays asserted: those take their name, or their being a
 * Buffer, from the asserted expression. */
export function beforeAssertionBoxed(L: Lowerer, e: IrExpr): IrExpr {
  return e.type.kind === "func" || e.type.kind === "bytes" ? e : beforeAssertion(L, e);
}

/** Is `read` (a value of the union `unionId`) null? */
function isNullArm(L: Lowerer, unionId: string, read: IrExpr, loc: SrcLoc): IrExpr {
  return { kind: "unionIsTag", unionId, tag: L.armTag(unionId, NULL_T), negated: false, value: read, type: BOOL, loc };
}

/** The assertion `e` over `value`, another read of what `e` asserts. */
export function reassert(e: IrExpr, value: IrExpr): IrExpr {
  if (e.kind !== "call") throw new Error("reassert of a value lowerNonNull did not narrow");
  const again: IrExpr = { ...e, args: [value] };
  assertedFrom.set(again, value);
  return again;
}

/** A conversion of `e` by its asserted type, where the assertion may have
 * stripped a null: `convert` of null there, and of the asserted value
 * elsewhere, `e` evaluated once. Otherwise `convert(e)`. Both conversions
 * have one type. */
export function nullElse(L: Lowerer, e: IrExpr, loc: SrcLoc, convert: (value: IrExpr) => IrExpr): IrExpr {
  const inner = strippedOfNull(L, e);
  if (inner === null || inner.type.kind !== "union" || e.kind !== "call") return convert(e);
  const { unionId } = inner.type;
  return bindOnce(L, inner, loc, (read) => {
    const else_ = convert({ ...e, args: [read] });
    const then = convert({ kind: "unitLit", unit: "null", type: NULL_T, loc });
    return { kind: "ternary", cond: isNullArm(L, unionId, read, loc), then, else_, type: else_.type, loc };
  });
}

/** evaluateArgsFirst for arguments `nullElse` converts: each is evaluated
 * as it was before its assertion, and comes back asserted. */
export function evaluateAssertedFirst(L: Lowerer, values: IrExpr[], loc: SrcLoc, force = false): { stmts: IrStmt[]; values: IrExpr[] } {
  const raw = values.map((v) => beforeAssertion(L, v));
  const bound = evaluateArgsFirst(L, raw, loc, force);
  return { stmts: bound.stmts, values: bound.values.map((v, i) => (v === raw[i] ? values[i]! : raw[i] === values[i] ? v : reassert(values[i]!, v))) };
}

/** `left`, the left operand of `??` or `||`, as it was before its assertion
 * (`x! ?? d` is d for a null x), where the whole expression has the asserted
 * type: `d` then lands in that type's slot. */
export function assertedOperand(L: Lowerer, left: IrExpr, whole: ts.Expression): IrExpr {
  const raw = beforeAssertion(L, left);
  if (raw === left) return left;
  const type = L.mapTypeOf(L.typeOf(whole));
  return type !== null && typeEquals(type, left.type) ? raw : left;
}

/** `e` on its way into a slot of type `expected`: when `e` is a non-null
 * assertion that may have stripped a null the slot takes, the value as it
 * was before the assertion. A slot of the un-asserted type takes it whole;
 * another takes null as null and everything else as `into` takes it (the
 * asserted value, undefined included: S119). Null where `e` enters as it
 * is, or where `into` has no conversion. */
export function unasserted(L: Lowerer, e: IrExpr, expected: IrType, into: (value: IrExpr) => IrExpr): IrExpr | null {
  // `c ? x! : y`: each branch enters the slot by itself.
  if (e.kind === "ternary") {
    const then = unasserted(L, e.then, expected, into);
    const else_ = unasserted(L, e.else_, expected, into);
    if (then === null && else_ === null) return null;
    const branches = { then: then ?? into(e.then), else_: else_ ?? into(e.else_) };
    return typeEquals(branches.then.type, expected) && typeEquals(branches.else_.type, expected) ? { ...e, ...branches, type: expected } : null;
  }
  const inner = strippedOfNull(L, e);
  if (inner === null || inner.type.kind !== "union" || e.kind !== "call") return null;
  const takesNull = expected.kind === "dyn" || expected.kind === "jsval" || (expected.kind === "union" && L.armTag(expected.unionId, NULL_T) >= 0);
  if (!takesNull) return null;
  if (typeEquals(inner.type, expected)) return inner;
  const { unionId } = inner.type;
  const loc = e.loc;
  let converted = true;
  const out = bindOnce(L, inner, loc, (read) => {
    const then = into({ kind: "unitLit", unit: "null", type: NULL_T, loc });
    const else_ = into({ ...e, args: [read] });
    converted = typeEquals(then.type, expected) && typeEquals(else_.type, expected);
    return { kind: "ternary", cond: isNullArm(L, unionId, read, loc), then, else_, type: expected, loc };
  });
  return converted ? out : null;
}
