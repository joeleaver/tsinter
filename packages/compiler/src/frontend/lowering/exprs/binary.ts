/* Binary operators (lowerBinary). The dispatcher keeps each operator
 * family's guard in order; the lowerings live in siblings:
 * binary-assign.ts (assignment in value position), binary-logical.ts
 * (`&&` / `||`), binary-dynamic.ts (dyn and island operands) and
 * binary-static.ts (loose equality and the typed-operand operators). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, DYN, IrExpr, SrcLoc } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { lowerBigBinary } from "../lower-bigint.js";
import { seqExprSafeStmt } from "./assign-capture.js";
import { lowerInExpression } from "./in-expr.js";
import { refuseDeclaredDynamicClassInstanceof } from "./instanceof.js";
import { lowerErrorCodeTypeofTest, lowerUnionTypeofTest, lowerDynTypeofTest } from "./typeof.js";
import { asDynOperand } from "./unary.js";
import { lowerAssignmentExpr } from "./binary-assign.js";
import { lowerDynBinary, lowerJsvalBinary } from "./binary-dynamic.js";
import { lowerLogicalAndOr } from "./binary-logical.js";
import { lowerLooseEquality, lowerStaticBinary } from "./binary-static.js";
import { ensureConcatString } from "./to-string.js";
import { voidText } from "../thenables/void-argument.js";
import { readVoid, voidIsUndefined } from "../thenables/void-narrow.js";

export function lowerBinary(L: Lowerer, expr: ts.BinaryExpression): IrExpr {
    const loc = locOf(expr);
    const op = expr.operatorToken.kind;

    // `x = e` / `x op= e` in value position (binary-assign.ts).
    if (op === ts.SyntaxKind.EqualsToken || (op >= ts.SyntaxKind.FirstCompoundAssignment && op <= ts.SyntaxKind.LastCompoundAssignment)) {
      return lowerAssignmentExpr(L, expr, op, loc);
    }
    // `==` / `!=` (binary-static.ts).
    if (op === ts.SyntaxKind.EqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken) {
      return lowerLooseEquality(L, expr, op, loc);
    }
    // `&&` / `||` in value position (binary-logical.ts).
    if (op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken) {
      return lowerLogicalAndOr(L, expr, op, loc);
    }
    if (op === ts.SyntaxKind.QuestionQuestionToken) {
      return L.lowerNullishCoalesce(expr, loc);
    }
    if (op === ts.SyntaxKind.CommaToken) {
      // Comma expression in VALUE position (`r = ({} = a, [] = a)` — the
      // conformance corpus's paired-destructuring idiom): the left operand
      // runs for EFFECT exactly as its statement lowering (JS discards its
      // value), the right operand is the expression's value — a seqExpr.
      // The validator restricts seqExpr statements to straight-line writes
      // (the C emission point is mid-expression), so a left operand whose
      // statement lowering needs real control flow keeps a pointed fence
      // instead of tripping the validator downstream.
      const effect = L.lowerExprStatement(expr.left);
      if (!seqExprSafeStmt(effect)) {
        L.unsupported(
          "SC1090",
          expr.left,
          "comma expressions whose left operand needs control flow (run it as its own statement first)",
        );
      }
      const result = L.lowerExpr(expr.right);
      return { kind: "seqExpr", stmts: [effect], result, type: result.type, loc };
    }
    if (op === ts.SyntaxKind.InstanceOfKeyword) {
      refuseDeclaredDynamicClassInstanceof(L, expr);
      return L.lowerInstanceOf(expr, loc);
    }
    if (op === ts.SyntaxKind.InKeyword) {
      return lowerInExpression(L, expr, loc);
    }
    // `typeof e === "string"` on a catch binding or an `unknown` value: a
    // runtime kind test — intercepted BEFORE the operands lower (a raw
    // read of the binding is the narrowness fence, and bare `typeof e`
    // has no lowering).
    if (
      op === ts.SyntaxKind.EqualsEqualsEqualsToken ||
      op === ts.SyntaxKind.ExclamationEqualsEqualsToken
    ) {
      const test =
        lowerErrorCodeTypeofTest(L, expr, loc) ??
        L.lowerCaughtTypeofTest(expr, loc) ??
        lowerDynTypeofTest(L, expr, loc) ??
        lowerUnionTypeofTest(L, expr, loc);
      if (test) return test;
    }

    return lowerBinaryValues(L, expr, op, loc, L.lowerExpr(expr.left), L.lowerExpr(expr.right));
  }

/** The operand dispatch of `left op right` over operands already lowered
 * (left first): the dynamic, island, bigint and typed arms. `expr` names
 * the operands' nodes (`expr.left`, `expr.right`) for conversions and
 * diagnostics; `op` is the operator — an element update (`a[i] += v`,
 * element-update.ts) passes its own BinaryExpression with the compound
 * operator's binary twin. */
export function lowerBinaryValues(L: Lowerer, expr: ts.BinaryExpression, op: ts.SyntaxKind, loc: SrcLoc, left: IrExpr, right: IrExpr): IrExpr {
    // A `() => void` call's value (thenables/void-narrow.ts): compared with
    // undefined, whether it gave anything; to every other operator, the
    // value itself.
    const negated = op === ts.SyntaxKind.ExclamationEqualsEqualsToken;
    if (negated || op === ts.SyntaxKind.EqualsEqualsEqualsToken) {
      const other = left.type.kind === "voidResult" ? right : left;
      const kept = other === left ? right : left;
      if (kept.type.kind === "voidResult" && other.kind === "unitLit" && other.unit === "undefined") {
        const test = voidIsUndefined(L, kept);
        return negated ? { kind: "unary", op: "!", operand: test, type: BOOL, loc } : test;
      }
    }
    // (Beside a string literal, or after a string, the text is made in its turn.)
    if (op === ts.SyntaxKind.PlusToken) {
      if (right.type.kind === "voidResult" && left.type.kind === "string") right = voidText(L, right, expr.right, (v) => ensureConcatString(L, v, expr.right));
      if (left.type.kind === "voidResult" && right.kind === "strLit") left = voidText(L, left, expr.left, (v) => ensureConcatString(L, v, expr.left));
    }
    left = readVoid(L, left);
    right = readVoid(L, right);
    // One world (U1a): beside a checked-dynamic operand, an island operand
    // is the same \$dyn value — the dyn arms (binary-dynamic.ts) answer the pair.
    if (L.sharedDynamic && (left.type.kind === "dyn" || right.type.kind === "dyn")) {
      left = asDynOperand(left);
      right = asDynOperand(right);
      // a symbol beside a dynamic value: its box (DK.SYMBOL), so strict
      // equality compares identity like any reference kind
      if (left.type.kind === "symbol") left = { kind: "dynFrom", value: left, type: DYN, loc: left.loc } as IrExpr;
      if (right.type.kind === "symbol") right = { kind: "dynFrom", value: right, type: DYN, loc: right.loc } as IrExpr;
      // a process stream beside a dynamic value (`o === process.stdout`):
      // its HANDLE box, whose tag is its identity
      if (left.type.kind === "procStream") left = { kind: "dynFrom", value: left, type: DYN, loc: left.loc } as IrExpr;
      if (right.type.kind === "procStream") right = { kind: "dynFrom", value: right, type: DYN, loc: right.loc } as IrExpr;
    }
    // A checked-dynamic operand (binary-dynamic.ts).
    if (left.type.kind === "dyn" || right.type.kind === "dyn") {
      return lowerDynBinary(L, expr, op, loc, left, right);
    }
    // An island ('any') operand: the engine computes (binary-dynamic.ts).
    if (left.type.kind === "jsval" || right.type.kind === "jsval") {
      return lowerJsvalBinary(L, expr, op, loc, left, right);
    }
    if (left.type.kind === "bigint" || right.type.kind === "bigint") {
      const big = lowerBigBinary(L, expr, left, right, op);
      if (big) return big;
    }
    // Two typed operands (binary-static.ts).
    return lowerStaticBinary(L, expr, op, loc, left, right);
  }
