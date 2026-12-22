/* `[].slice.call(x, 1)`, `Array.prototype.join.apply(x, ["-"])` and `const
 * slice = [].slice; slice.call(x)` in JavaScript sources (GH #961): slice
 * and join of Array.prototype, called on any value.
 *
 * The method never becomes a value. The whole call is recognised by its
 * spelling (frontend/borrowed/claims.ts) and lowers to a dynInvoke of
 * `%borrow.<method>` whose receiver is the `this` argument
 * (backend/wasm/dynb/borrow.ts). A slice of `[]` is one only where the set-up
 * claimed it (frontend/borrowed/setup.ts): there the checker types its list.
 * Every spelling not recognised here keeps its own lowering: a read of
 * `[].slice` is still undefined (SEMANTICS.md S015). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { borrowedRead, type Spelled, spelledBorrow } from "../../borrowed/claims.js";
import { BORROWED_CALL } from "../../../ir/borrowed-call.js";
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
  if (what === null || (what.method === "slice" && what.list !== null && !L.borrowed.calls.has(call))) return null;
  // A read the module's dead-zone analysis guards keeps its guard.
  return what.binding !== null && L.moduleTdz?.guardedRef(L, what.binding) ? null : what;
}

/** The borrowed call `call` spells, lowered, or null. */
export function lowerBorrowedArrayCall(L: Lowerer, call: ts.CallExpression): IrExpr | null {
  const what = spelled(L, call);
  if (what === null) return null;
  const { method, via, args } = what;
  const loc = locOf(call);
  const self = call.arguments[0];
  return L.maybeNarrow({
    kind: "dynInvoke",
    recv: self === undefined ? dynUndefinedExpr(loc) : dynCallArg(L, self),
    method: `${BORROWED_CALL}${method}`,
    calleeName: via,
    args: args.map((a) => dynCallArg(L, a)),
    type: DYN,
    loc,
  }, call);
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
  // (Another module reads an exported one.)
  const statement = decl.parent.parent;
  if (ts.isVariableStatement(statement) && (statement.modifiers?.length ?? 0) > 0) return null;
  let uses = 0;
  const called = (ref: ts.Identifier): boolean => {
    uses++;
    let callee: ts.Node = ref;
    while (ts.isParenthesizedExpression(callee.parent)) callee = callee.parent;
    const member = callee.parent;
    if (!ts.isPropertyAccessExpression(member) || member.expression !== callee) return false;
    let whole: ts.Node = member;
    while (ts.isParenthesizedExpression(whole.parent)) whole = whole.parent;
    const call = whole.parent;
    return ts.isCallExpression(call) && call.expression === whole && spelled(L, call) !== null;
  };
  if (!everyLocalRef(L, decl.name, called) || uses === 0) return null;
  const type = L.irTypeOf(decl.name);
  return unitIn(L, UNDEFINED_T, type, locOf(e));
}
