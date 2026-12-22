/* The comparator argument shared by array and byte-array sorts: undefined
 * comparators, their effects, and a comparator that is not a function. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { F64, IrExpr, IrType, STRING, SrcLoc, isUnitType } from "../../../ir/nodes.js";
import { droppableStatic } from "../exprs/operands.js";
import { isGlobalUndefined } from "../exprs/undef-values.js";
import { locOf } from "../../program.js";
import { keptCheck } from "../thenables/void-kept.js";
import { keptView } from "../thenables/void-narrow.js";
import { typeKey } from "../../../ir/nodes.js";
import { concatAll, throwTypeError } from "../lower-dyn-walks.js";

/** What a comparator argument of static type undefined leaves to evaluate once its
 * value is discarded, null when nothing is left. An undefined has no IR value of its
 * own, so the shapes that answer one are taken apart here: `(f(), undefined)` keeps
 * `f()`, `void e` keeps `e`, a conditional keeps its test and its arms. Only the global
 * `undefined` is nothing: a shadowing local reads as itself. */
export function undefinedArgEffects(L: Lowerer, node: ts.Expression): IrExpr | null {
  const e = peelSortArg(node);
  const loc = locOf(e);
  const zero: IrExpr = { kind: "numLit", value: 0, type: F64, loc };
  const asNumber = (x: IrExpr | null): IrExpr =>
    x === null
      ? zero
      : x.type.kind === "f64"
        ? x
        : { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: x, loc: x.loc }], result: zero, type: F64, loc: x.loc };
  if (isGlobalUndefined(L, e)) return null;
  if (ts.isVoidExpression(e)) return undefinedArgEffects(L, e.expression);
  if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.CommaToken) {
    const left = undefinedArgEffects(L, e.left);
    const right = undefinedArgEffects(L, e.right);
    if (left === null) return right;
    if (right === null) return left;
    return { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: left, loc }], result: asNumber(right), type: F64, loc };
  }
  if (ts.isConditionalExpression(e)) {
    const cond = L.lowerCondition(e.condition);
    const then = undefinedArgEffects(L, e.whenTrue);
    const else_ = undefinedArgEffects(L, e.whenFalse);
    return { kind: "ternary", cond, then: asNumber(then), else_: asNumber(else_), type: F64, loc };
  }
  const value = L.lowerExpr(e);
  // (A cast hides a value that JavaScript tests: a function sorts by it.)
  if (value.type.kind === "voidResult") {
    return keptCheck(L, "comparator", keptView(L, value), "a '() => void' function's result as a sort's comparator, where the function returned a value, is not supported yet (SEMANTICS.md S083)");
  }
  return droppableStatic(value) || isUnitType(value.type) && value.kind === "varRef" ? null : value;
}

/** Whether a comparator argument is undefined by its checker type, casts aside. */
export function isUndefinedTyped(L: Lowerer, node: ts.Expression): boolean {
  return (L.typeOf(peelSortArg(node)).flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)) !== 0;
}

/** A comparator argument behind its parentheses and type assertions. */
function peelSortArg(node: ts.Expression): ts.Expression {
  let e = node;
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
  return e;
}

/** The comparator answers ToNumber is modelled for on the static path. */
export const SORT_ANSWERS: ReadonlySet<string> = new Set(["f64", "bool", "void", "string"]);

/** A comparator whose checker type (behind `as any`) cannot be callable: the receiver
 * and the argument evaluate, then V8's gate throws, naming the value. Null when the
 * argument may be callable. */
export function lowerBadSortComparator(
  L: Lowerer,
  argNode: ts.Expression,
  receiverNode: ts.Expression,
  arrT: IrType,
  loc: SrcLoc,
): IrExpr | null {
  const inner = peelSortArg(argNode);
  const t = L.typeOf(inner);
  const isNull = inner.kind === ts.SyntaxKind.NullKeyword || (t.flags & ts.TypeFlags.Null) !== 0;
  const primitive = ts.TypeFlags.NumberLike | ts.TypeFlags.StringLike | ts.TypeFlags.BooleanLike;
  if (!isNull && ((t.flags & primitive) === 0 || (t.flags & ts.TypeFlags.Union) !== 0)) return null;
  const receiver = L.lowerExpr(receiverNode);
  const text: IrExpr = isNull
    ? { kind: "strLit", value: "null", type: STRING, loc }
    : { kind: "toString", operand: L.lowerExpr(inner), type: STRING, loc };
  const prefix: IrExpr = { kind: "strLit", value: "The comparison function must be either a function or undefined: ", type: STRING, loc };
  const key = `sortBadCmp:${typeKey(arrT)}`;
  let helper = L.arrHofHelpers.get(key);
  if (!helper) {
    helper = `%arr.sortBadCmp.${L.arrHofHelpers.size}`;
    L.arrHofHelpers.set(key, helper);
    L.liftedFns.push({
      name: helper,
      params: [
        { localId: "a.0", name: "a", type: arrT },
        { localId: "m.0", name: "m", type: STRING },
      ],
      returnType: arrT,
      locals: [
        { id: "a.0", name: "a", type: arrT, mutable: false },
        { id: "m.0", name: "m", type: STRING, mutable: false },
      ],
      body: [
        throwTypeError({ kind: "varRef", localId: "m.0", type: STRING, loc }, loc),
        { kind: "return", value: { kind: "varRef", localId: "a.0", type: arrT, loc }, loc },
      ],
      loc,
    });
  }
  return { kind: "call", callee: helper, args: [receiver, concatAll([prefix, text], loc)], type: arrT, loc };
}
