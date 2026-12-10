/* Object.is (calls/object-static.ts dispatches here). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, IrExpr, IrType, isUnitType, typeEquals } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { NARROW_FIRST } from "../surfaces/syntax.js";
import { objectIsDisjointFalse } from "./object-static-helpers.js";

// Object.is — the spec's SameValue over the static kinds. Number
// pairs take the runtime SameValue (NaN equals NaN, +0 differs from
// -0 — the two divergences from ===); every other supported pair
// rides exactly the strict-equality machinery, whose answers
// SameValue shares: strings by bytes, bools by value, unit literals
// by tag, unions per arm (a number arm's payload compare upgrades to
// SameValue via unionEq's flag), and the reference kinds by pointer
// identity. Statically DISJOINT kind pairs answer the constant false
// with the operands still evaluated (tsc admits any pair — Object.is
// is (any, any) — and JS evaluates the arguments either way).
// dyn/jsval operands keep strict equality's stance: validate first.
export function lowerObjectIs(L: Lowerer, call: ts.CallExpression): IrExpr {
  if (call.arguments.length !== 2 || call.arguments.some((a) => ts.isSpreadElement(a))) {
    L.noLowering(
      `Object.is with ${call.arguments.length} arguments`,
      call,
      "exactly two arguments are the lowered form (JS treats a missing one as undefined — pass it explicitly)",
    );
  }
  const loc = locOf(call);
  const leftNode = call.arguments[0]!;
  const rightNode = call.arguments[1]!;
  const left = L.lowerExpr(leftNode);
  const right = L.lowerExpr(rightNode);
  const lk = left.type.kind;
  const rk = right.type.kind;
  if (lk === "f64" && rk === "f64") {
    return { kind: "libCall", fn: "num.sameValue", args: [left, right], type: BOOL, loc };
  }
  if (left.type.kind === "string" && right.type.kind === "string") {
    return { kind: "strEq", negated: false, left, right, type: BOOL, loc };
  }
  if (lk === "bool" && rk === "bool") {
    return { kind: "bin", op: "===", left, right, type: BOOL, loc };
  }
  const unitTest = L.lowerUnitComparison(left, right, false, loc);
  if (unitTest) return unitTest;
  if (lk === "dyn" || rk === "dyn" || lk === "jsval" || rk === "jsval") {
    L.noLowering(
      "Object.is over a dynamic operand",
      call,
      "validate/narrow the value first (strict equality's rule) — SameValue only differs from === on numbers (NaN, ±0)",
    );
  }
  if (left.type.kind === "union" || right.type.kind === "union") {
    const ut = left.type.kind === "union" ? left.type : (right.type as IrType & { kind: "union" });
    const bothUnion = left.type.kind === "union" && right.type.kind === "union";
    const sameUnion = bothUnion && typeEquals(left.type, right.type);
    if ((sameUnion || !bothUnion) && L.eqComparableUnion(ut.unionId)) {
      const plain = left.type.kind === "union" ? right : left;
      const arms = L.unions.get(ut.unionId)?.arms ?? [];
      // The plain side wraps into the union exactly like === when the
      // union holds its type; a plain PRIMITIVE the union has no arm
      // for is the disjoint constant false (coercing it would strand).
      if (bothUnion || arms.some((a) => typeEquals(a, plain.type))) {
        const sameValue = arms.some((a) => a.kind === "f64");
        return {
          kind: "unionEq",
          unionId: ut.unionId,
          negated: false,
          sameValue,
          left: L.coerceInto(leftNode, left, ut),
          right: L.coerceInto(rightNode, right, ut),
          type: BOOL,
          loc,
        };
      }
      if (
        plain.type.kind === "f64" || plain.type.kind === "string" ||
        plain.type.kind === "bool" || isUnitType(plain.type)
      ) {
        return objectIsDisjointFalse(left, right, loc);
      }
    }
    L.noLowering(
      "Object.is over these union operands",
      call,
      `union-typed comparisons need one comparable shape (${NARROW_FIRST})`,
    );
  }
  // Reference kinds: pointer identity — exactly strict equality
  // (hierarchy-related classes widen the derived side first).
  let idLeft = left;
  let idRight = right;
  if (left.type.kind === "object" && right.type.kind === "object") {
    if (L.isSubclassOf(left.type.className, right.type.className)) {
      idLeft = L.upcastTo(left, right.type.className);
    } else if (L.isSubclassOf(right.type.className, left.type.className)) {
      idRight = L.upcastTo(right, left.type.className);
    }
  }
  // SameValue on bigints is mathematical equality (Object.is(0n, -0n))
  if (idLeft.type.kind === "bigint" && idRight.type.kind === "bigint") {
    return { kind: "libCall", fn: "big.eq", args: [idLeft, idRight], type: BOOL, loc };
  }
  if (
    (idLeft.type.kind === "func" && idRight.type.kind === "func") ||
    (idLeft.type.kind === "classval" && idRight.type.kind === "classval")
  ) {
    return { kind: "bin", op: "===", left: idLeft, right: idRight, type: BOOL, loc };
  }
  if (
    (idLeft.type.kind === "array" || idLeft.type.kind === "map" ||
      idLeft.type.kind === "set" || idLeft.type.kind === "object" ||
      idLeft.type.kind === "record" || idLeft.type.kind === "symbol" ||
      idLeft.type.kind === "bytes" || idLeft.type.kind === "promise") &&
    typeEquals(idLeft.type, idRight.type)
  ) {
    return { kind: "bin", op: "===", left: idLeft, right: idRight, type: BOOL, loc };
  }
  // Statically disjoint pairs with a primitive/unit side: SameValue
  // never crosses kinds, so the answer is the constant false.
  const disjoint = new Set(["f64", "string", "bool", "undefinedT", "nullT"]);
  if (lk !== rk && (disjoint.has(lk) || disjoint.has(rk))) {
    return objectIsDisjointFalse(left, right, loc);
  }
  L.noLowering(
    `Object.is over '${L.fmt(left.type)}' and '${L.fmt(right.type)}' operands`,
    call,
    "the operands must share one comparable kind (numbers, strings, booleans, units, one union shape, or one reference type)",
  );
}
