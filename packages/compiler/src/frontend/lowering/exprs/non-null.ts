/* `x!`: the assertion erases the TYPE and does nothing at run time. A use of
 * the asserted type needs the value narrowed, and that narrowing is checked:
 * it lets undefined through (S119) and stops on null (S122). One use takes
 * the null as Node does: entering a slot whose type is a union with a null
 * member (`f(x!)` into `B | null`), where coerceInto and coerceToExpected ask
 * `intoNullSlot`. Null is split off there and everything else, undefined
 * included, goes the way it went before, so nothing but a null changes.
 *
 * A use that isn't listed here never sees the un-asserted value. Handing it
 * to uses that branch on the operand's type is what went wrong before
 * (JSON.stringify's bigint and ArrayBuffer roots, a run-time format's text):
 * a new one gets its own entry, with null and undefined each covered. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { NULL_T, typeEquals, type IrExpr, type IrType, type SrcLoc, BOOL } from "../../../ir/nodes.js";
import { assertedRecvGuard } from "./narrowing.js";
import { bindOnce } from "./operands.js";
import { nullOf } from "./carried-tests.js";
import { nullDefaultInto, type IntoSlot } from "./null-default.js";
import { besideNull } from "./null-stores.js";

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

/** `e` on its way into the slot type `expected`, where `e` is an assertion
 * that may have stripped a null and the slot takes null: null as null, and
 * every other value as `into` takes it. Null where `e` enters as it is. A
 * `?? null` that lost its null (null-default.ts) goes the same way, and a read
 * of a variable that got one (null-stores.ts). */
export function intoNullSlot(L: Lowerer, e: IrExpr, expected: IrType, into: IntoSlot): IrExpr | null {
  if (expected.kind !== "union") return null;
  if (e.kind !== "call") {
    const nullTag = L.armTag(expected.unionId, NULL_T);
    if (nullTag < 0) return null;
    const stored = nullOf(e);
    if (stored === undefined || stored.answer !== undefined) return nullDefaultInto(e, expected, into);
    const { loc } = e;
    return besideNull(e, (read) => {
      const entered = into(read);
      return typeEquals(entered.type, expected) ? entered : null;
    }, { kind: "unionWrap", unionId: expected.unionId, tag: nullTag, value: { kind: "unitLit", unit: "null", type: NULL_T, loc }, type: expected, loc });
  }
  const inner = assertedFrom.get(e);
  if (inner?.type.kind !== "union") return null;
  const { unionId } = inner.type;
  const tag = L.armTag(unionId, NULL_T);
  if (tag < 0 || L.armTag(expected.unionId, NULL_T) < 0) return null;
  // The slot is of the un-asserted type: the value as it is.
  if (typeEquals(inner.type, expected)) return inner;
  const { loc } = e;
  let converted = true;
  const out = bindOnce(L, inner, loc, (read) => {
    const then = into({ kind: "unitLit", unit: "null", type: NULL_T, loc });
    const else_ = into({ ...e, args: [read] });
    converted = typeEquals(then.type, expected) && typeEquals(else_.type, expected);
    return { kind: "ternary", cond: { kind: "unionIsTag", unionId, tag, negated: false, value: read, type: BOOL, loc }, then, else_, type: expected, loc };
  });
  return converted ? out : null;
}
