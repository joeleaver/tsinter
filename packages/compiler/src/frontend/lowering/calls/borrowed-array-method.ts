/* `[].slice.call(x, 1)`, `Array.prototype.join.apply(x, ["-"])` and `const
 * slice = [].slice; slice.call(x)` in JavaScript sources (GH #961): slice
 * and join of Array.prototype, called on any value.
 *
 * The method never becomes a value. The whole call is recognised by its
 * spelling (frontend/borrowed/claims.ts) and lowers to a dynInvoke of
 * `%borrow.<method>` whose receiver is the `this` argument
 * (backend/wasm/dynb/borrow.ts). A slice is one only where the set-up claimed
 * it (frontend/borrowed/setup.ts): there the checker types the list of `[]`.
 * Every spelling not recognised here keeps its own lowering: a read of
 * `[].slice` is still undefined (SEMANTICS.md S015). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { borrowedRead, calledThrough, onlyCalled, type Spelled, spelledBorrow } from "../../borrowed/claims.js";
import { BORROWED_CALL, BORROWED_WHOLE_CALL, BORROWED_FROM_PROTOTYPE } from "../../../ir/borrowed-call.js";
import { DYN, type IrExpr, UNDEFINED_T } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { dynUndefinedExpr } from "../binding-types.js";
import { everyLocalRef } from "../exprs/builtin-tokens.js";
import { unitIn } from "../exprs/other-key-answer.js";
import { omActive, strip } from "../objmodel/shared.js";
import { dynCallArg } from "./dyn-receiver.js";

/** What a borrowed call spells, or null for any other call. */
function spelled(L: Lowerer, call: ts.CallExpression): Spelled | null {
  if (!omActive(L) || !isJsSourceFile(call.getSourceFile())) return null;
  const what = spelledBorrow(L, call);
  if (what === null || !(what.method === "slice" ? L.borrowed.calls.has(call) : L.borrowed.joins)) return null;
  // A read the module's dead-zone analysis guards keeps its guard.
  return what.binding !== null && L.moduleTdz?.guardedRef(L, what.binding) ? null : what;
}

/** The borrowed call `call` spells, lowered, or null. */
export function lowerBorrowedArrayCall(L: Lowerer, call: ts.CallExpression): IrExpr | null {
  const what = spelled(L, call);
  if (what === null) return null;
  const { method, list, via, args } = what;
  const loc = locOf(call);
  const self = call.arguments[0];
  return L.maybeNarrow({
    kind: "dynInvoke",
    recv: self === undefined ? dynUndefinedExpr(loc) : dynCallArg(L, self),
    method: `${L.borrowed.whole.has(call) ? BORROWED_WHOLE_CALL : BORROWED_CALL}${method}`,
    // (How the call fails goes by it: borrow.ts, `refusal`.)
    calleeName: list === null ? BORROWED_FROM_PROTOTYPE : via,
    args: args.map((a) => dynCallArg(L, a)),
    type: DYN,
    loc,
  }, call);
}

/** Is `lit`, a literal or a choice between some, what a borrowed call is
 * given, or a part of it? The methods take any value, so it is built as one
 * for an untyped parameter: of the values themselves
 * (expr-island-literal.ts). The library's `call` infers a type from the
 * literal instead. A value that does not fit that type would stop the program
 * there, in an argument that was never evaluated while the call threw. */
export function inBorrowedArgument(L: Lowerer, lit: ts.Expression): boolean {
  let at: ts.Node = lit;
  for (;;) {
    const p = at.parent;
    if (ts.isCallExpression(p)) return p.expression !== at && spelled(L, p) !== null;
    if (ts.isPropertyAssignment(p)) {
      if (p.initializer !== at) return false;
      at = p.parent;
      continue;
    }
    const passes = ts.isParenthesizedExpression(p) || ts.isArrayLiteralExpression(p) || ts.isSpreadElement(p) ||
      (ts.isConditionalExpression(p) && p.condition !== at) ||
      (ts.isBinaryExpression(p) && passesOn(p, at));
    if (!passes) return false;
    at = p;
  }
}

/** Can the operand `at` be `e`'s value? */
function passesOn(e: ts.BinaryExpression, at: ts.Node): boolean {
  const op = e.operatorToken.kind;
  if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) return true;
  return e.right === at && (op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.CommaToken);
}

/** `c ? a : b` as what a borrowed call is given, or a part of it, with a
 * literal in an arm: either arm as an untyped value. Null for any other. */
export function lowerBorrowedChoice(L: Lowerer, e: ts.ConditionalExpression, cond: IrExpr): IrExpr | null {
  const isLiteral = (arm: ts.Expression): boolean => {
    const x = strip(arm);
    return ts.isArrayLiteralExpression(x) || ts.isObjectLiteralExpression(x) ||
      (ts.isConditionalExpression(x) && (isLiteral(x.whenTrue) || isLiteral(x.whenFalse)));
  };
  if (!isLiteral(e) || !inBorrowedArgument(L, e)) return null;
  return { kind: "ternary", cond, then: dynCallArg(L, e.whenTrue), else_: dynCallArg(L, e.whenFalse), type: DYN, loc: locOf(e) };
}

/** `Array.prototype.slice` as the initialiser of a binding every use of
 * which is a borrowed call: nothing reads the binding, so it holds
 * undefined, as one initialised with `[].slice` does. Null for any other
 * expression: elsewhere the read has no lowering, and says so. */
export function lowerBorrowedInitialiser(L: Lowerer, e: ts.Expression): IrExpr | null {
  if (!ts.isPropertyAccessExpression(e) || !omActive(L) || !isJsSourceFile(e.getSourceFile())) return null;
  if (borrowedRead(L, e) === null || ts.isArrayLiteralExpression(strip(e.expression))) return null;
  let at: ts.Node = e;
  while (ts.isParenthesizedExpression(at.parent)) at = at.parent;
  const decl = at.parent;
  if (!ts.isVariableDeclaration(decl) || decl.initializer !== at || !ts.isIdentifier(decl.name)) return null;
  if (!onlyCalled(L, decl, decl.name)) return null;
  let uses = 0;
  const called = (ref: ts.Identifier): boolean => {
    uses++;
    const call = calledThrough(ref);
    return call !== null && spelled(L, call) !== null;
  };
  if (!everyLocalRef(L, decl.name, called) || uses === 0) return null;
  const type = L.irTypeOf(decl.name);
  return unitIn(L, UNDEFINED_T, type, locOf(e));
}
