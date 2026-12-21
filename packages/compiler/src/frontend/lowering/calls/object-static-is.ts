/* Object.is (calls/object-static.ts dispatches here). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, IrExpr, IrStmt, IrType, SrcLoc, typeEquals } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { afterArgs, droppableStatic, evaluateArgsFirst } from "../exprs/operands.js";
import { asDynOperand } from "../exprs/unary.js";
import { isUndefExpr, mayHoldSlotUndef } from "../exprs/undef-values.js";
import { NARROW_FIRST } from "../surfaces/syntax.js";
import { objectIsDisjointFalse } from "./object-static-helpers.js";
import { checkGivenNothing, viewVoid } from "../thenables/void-narrow.js";
import { mayBeThenable } from "../thenables/given-value.js";

// Object.is — the spec's SameValue over the static kinds. Number
// pairs take the runtime SameValue (NaN equals NaN, +0 differs from
// -0 — the two divergences from ===); every other supported pair
// rides exactly the strict-equality machinery, whose answers
// SameValue shares: strings by bytes, bools by value, unit literals
// by tag, unions per arm (a number arm's payload compare upgrades to
// SameValue via unionEq's flag), and the reference kinds by pointer
// identity. Statically DISJOINT kind pairs answer false with the
// operands still evaluated (tsc admits any pair — Object.is is
// (any, any) — and JS evaluates the arguments either way), except where
// both can hold undefined at run time (slotDisjoint). An operand that is
// undefined or null by its type tests the other one (unitIs), dynamic
// values included; any other dyn/jsval pair refuses: validate first.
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
  const left0 = L.lowerExpr(leftNode);
  const right0 = L.lowerExpr(rightNode);
  if (left0.type.kind === "voidResult" || right0.type.kind === "voidResult") return voidIs(L, call, left0, right0, loc);
  const left = left0;
  const right = right0;
  const lk = left.type.kind;
  const rk = right.type.kind;
  refuseVoidOperand(L, leftNode, left);
  refuseVoidOperand(L, rightNode, right);
  if (lk === "f64" && rk === "f64") {
    return { kind: "libCall", fn: "num.sameValue", args: [left, right], type: BOOL, loc };
  }
  if (left.type.kind === "string" && right.type.kind === "string") {
    return { kind: "strEq", negated: false, left, right, type: BOOL, loc };
  }
  if (lk === "bool" && rk === "bool") {
    return { kind: "bin", op: "===", left, right, type: BOOL, loc };
  }
  const lu = unitOf(left);
  const ru = unitOf(right);
  if (lu !== null || ru !== null) return unitIs(L, left, lu, right, ru, loc);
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
        plain.type.kind === "bool"
      ) {
        return slotDisjoint(L, left, right, loc);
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
  // Statically disjoint pairs with a primitive side: SameValue never
  // crosses kinds.
  const disjoint = new Set(["f64", "string", "bool"]);
  if (lk !== rk && (disjoint.has(lk) || disjoint.has(rk))) {
    return slotDisjoint(L, left, right, loc);
  }
  L.noLowering(
    `Object.is over '${L.fmt(left.type)}' and '${L.fmt(right.type)}' operands`,
    call,
    "the operands must share one comparable kind (numbers, strings, booleans, units, one union shape, or one reference type)",
  );
}

/** Object.is with a `() => void` call's value on a side (voidResult,
 * thenables/void-narrow.ts): what the function gave is compared. Against
 * another such value, the given union's own equality; against a value that
 * cannot be the promise or object it gave, whether both are undefined;
 * against one that can, checked to have given nothing (void-narrow.ts
 * `checkGivenNothing`). Both evaluated once, in order. */
function voidIs(L: Lowerer, call: ts.CallExpression, left0: IrExpr, right0: IrExpr, loc: SrcLoc): IrExpr {
  const left = viewVoid(L, left0);
  const right = viewVoid(L, right0);
  const voidLeft = left0.type.kind === "voidResult";
  const given = (voidLeft ? left : right).type as IrType & { kind: "union" };
  if (voidLeft && right0.type.kind === "voidResult") {
    if (!L.eqComparableUnion(given.unionId)) L.noLowering("Object.is over two '() => void' call values", call, "compare each with undefined");
    return { kind: "unionEq", unionId: given.unionId, negated: false, sameValue: false, left, right, type: BOOL, loc };
  }
  const other = voidLeft ? right : left;
  const ops = evaluateArgsFirst(L, [left, right], loc, true);
  const [l, r] = ops.values as [IrExpr, IrExpr];
  const held = voidLeft ? l : r;
  const plain = voidLeft ? r : l;
  const undef: IrExpr = { kind: "unitLit", unit: "undefined", type: { kind: "undefinedT" }, loc };
  const plainUndefined = unitIs(L, plain, unitOf(plain), undef, "undefined", loc);
  // A side that may hold the very promise or object it gave (a dynamic
  // value, a promise): compared only where it gave nothing, checked.
  if (other.type.kind === "dyn" || other.type.kind === "jsval" || mayBeThenable(L, other.type)) {
    return afterArgs([...ops.stmts, { kind: "exprStmt", expr: checkGivenNothing(L, held), loc }], plainUndefined, loc);
  }
  const gaveNothing = L.lowerUnitComparison(held, undef, false, loc)!;
  return afterArgs(ops.stmts, { kind: "logical", op: "&&", left: gaveNothing, right: plainUndefined, type: BOOL, loc }, loc);
}

type Unit = "undefined" | "null";

/** The unit `e` always is, by its type. A void IR value is undefined here:
 * refuseVoidOperand let only the checker's `undefined` (or `never`)
 * through. */
function unitOf(e: IrExpr): Unit | null {
  if (e.kind === "unitLit") return e.unit;
  if (e.type.kind === "nullT") return "null";
  return e.type.kind === "undefinedT" || e.type.kind === "void" ? "undefined" : null;
}

/** TypeScript's `void` says the value is not to be read, not that it is
 * undefined: `const f: () => void = () => 5` returns 5 in Node, and the
 * lowering has dropped it. Strict equality refuses a void call too. */
function refuseVoidOperand(L: Lowerer, node: ts.Expression, e: IrExpr): void {
  const flags = L.typeOf(node).flags;
  const isUndefined = (flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Never)) !== 0;
  if ((flags & ts.TypeFlags.Void) === 0 && (e.type.kind !== "void" || isUndefined)) return;
  L.noLowering(
    "Object.is over a void operand",
    node,
    "a function typed as returning void may still return a value, which is not kept (declare the return type undefined, or compare a value)",
  );
}

/** Object.is where a side is undefined or null by its type: the test of
 * the other side, with both evaluated once, in order. */
function unitIs(L: Lowerer, left: IrExpr, lu: Unit | null, right: IrExpr, ru: Unit | null, loc: SrcLoc): IrExpr {
  const stmts: IrStmt[] = [];
  const run = (e: IrExpr): void => {
    // `(f(), undefined)`: a unit literal is no statement of its own.
    if (e.kind === "seqExpr") {
      stmts.push(...e.stmts);
      run(e.result);
    } else if (!droppableStatic(e)) {
      stmts.push({ kind: "exprStmt", expr: e, loc });
    }
  };
  if (lu !== null && ru !== null) {
    run(left);
    run(right);
    return afterArgs(stmts, { kind: "boolLit", value: lu === ru, type: BOOL, loc }, loc);
  }
  const unit = (lu ?? ru)!;
  let other = lu !== null ? right : left;
  if (lu !== null) {
    run(left);
  } else if (!droppableStatic(right)) {
    // The unit's side runs after the other's value is read.
    const held = L.declareHiddenLocal("%isLeft", left.type);
    stmts.push({ kind: "varDecl", localId: held.id, init: left, loc });
    other = { kind: "varRef", localId: held.id, type: left.type, loc };
    run(right);
  }
  if (other.type.kind === "dyn" || other.type.kind === "jsval") {
    return afterArgs(stmts, { kind: "dynTest", test: unit, value: asDynOperand(other), type: BOOL, loc }, loc);
  }
  const unitLit: IrExpr = { kind: "unitLit", unit, type: { kind: unit === "null" ? "nullT" : "undefinedT" }, loc };
  // No test for the kind means it can never hold the unit.
  const test = L.lowerUnitComparison(other, unitLit, false, loc) ?? objectIsDisjointFalse(other, unitLit, loc);
  return afterArgs(stmts, test, loc);
}

/** Two operands of disjoint kinds: the one value both can hold is the
 * undefined of a plain slot or a union (SEMANTICS.md S119), as an array
 * read past the end. */
function slotDisjoint(L: Lowerer, left: IrExpr, right: IrExpr, loc: SrcLoc): IrExpr {
  if (!mayHoldSlotUndef(left) || !mayHoldSlotUndef(right)) return objectIsDisjointFalse(left, right, loc);
  const ops = evaluateArgsFirst(L, [left, right], loc, true);
  const [l, r] = ops.values as [IrExpr, IrExpr];
  const both: IrExpr = { kind: "logical", op: "&&", left: isUndefExpr(l, false, loc), right: isUndefExpr(r, false, loc), type: BOOL, loc };
  return afterArgs(ops.stmts, both, loc);
}
