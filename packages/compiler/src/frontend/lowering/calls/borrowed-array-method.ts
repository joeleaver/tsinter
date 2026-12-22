/* `[].slice.call(x, 1)`, `Array.prototype.join.apply(x, ["-"])` and `const
 * slice = [].slice; slice.call(x)` in JavaScript sources (GH #961): slice
 * and join of Array.prototype, called on any value.
 *
 * The method never becomes a value. The whole call is recognised by its
 * spelling and lowers to a dynInvoke of `%borrow.<method>` whose receiver is
 * the `this` argument (backend/wasm/dynb/borrow.ts). Every spelling not
 * recognised here keeps its own lowering: a read of `[].slice` is still
 * undefined (SEMANTICS.md S015). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BORROWED_CALL, type BorrowedMethod, isBorrowedMethod } from "../../../ir/borrowed-call.js";
import { DYN, type IrExpr } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { dynUndefinedExpr } from "../binding-types.js";
import { omActive, strip } from "../objmodel/shared.js";
import { bindingNeverWritten } from "../surfaces/provenance.js";
import { dynCallArg } from "./dyn-receiver.js";
import { runsAfterDeclaration } from "./runs-after-declaration.js";

/** The method `e` reads off `[]` or the library's Array.prototype, or null. */
function borrowedRead(L: Lowerer, e: ts.Expression): BorrowedMethod | null {
  const read = strip(e);
  if (!ts.isPropertyAccessExpression(read) || read.questionDotToken !== undefined) return null;
  const name = read.name.text;
  if (!isBorrowedMethod(name)) return null;
  const from = strip(read.expression);
  if (ts.isArrayLiteralExpression(from)) return from.elements.length === 0 ? name : null;
  const isProto = ts.isPropertyAccessExpression(from) && from.questionDotToken === undefined &&
    from.name.text === "prototype" && L.isStdlibGlobal(strip(from.expression), "Array");
  return isProto ? name : null;
}

/** The method a binding holds: initialised with such a read, never written
 * again, and used where the initialiser has certainly run. */
function borrowedBinding(L: Lowerer, e: ts.Expression): BorrowedMethod | null {
  const id = strip(e);
  if (!ts.isIdentifier(id)) return null;
  const sym = L.resolveValueSymbol(id);
  const decls = sym ? L.checker.declarationsOf(sym) : [];
  const decl = decls.length === 1 ? decls[0]! : undefined;
  if (decl === undefined || !ts.isVariableDeclaration(decl) || decl.initializer === undefined) return null;
  if (decl.getSourceFile() !== id.getSourceFile()) return null;
  const method = borrowedRead(L, decl.initializer);
  if (method === null || !bindingNeverWritten(L, decl.name)) return null;
  // A read the module's dead-zone analysis guards keeps its guard.
  if (L.moduleTdz?.guardedRef(L, id)) return null;
  return runsAfterDeclaration(L, id, decl) ? method : null;
}

/** The arguments `.apply`'s list literal holds, or null where they are not
 * written out one by one. */
function listed(list: ts.Expression | undefined): readonly ts.Expression[] | null {
  if (list === undefined) return [];
  const lit = strip(list);
  if (!ts.isArrayLiteralExpression(lit)) return null;
  return lit.elements.some((e) => ts.isSpreadElement(e) || ts.isOmittedExpression(e)) ? null : lit.elements;
}

/** The borrowed call `call` spells, or null. */
export function lowerBorrowedArrayCall(L: Lowerer, call: ts.CallExpression): IrExpr | null {
  if (!omActive(L) || call.questionDotToken !== undefined || !isJsSourceFile(call.getSourceFile())) return null;
  const callee = strip(call.expression);
  if (!ts.isPropertyAccessExpression(callee) || callee.questionDotToken !== undefined) return null;
  const via = callee.name.text;
  if (via !== "call" && via !== "apply") return null;
  if (call.arguments.some((a) => ts.isSpreadElement(a))) return null;
  if (via === "apply" && call.arguments.length > 2) return null;
  const args = via === "call" ? call.arguments.slice(1) : listed(call.arguments[1]);
  if (args === null) return null;
  const method = borrowedRead(L, callee.expression) ?? borrowedBinding(L, callee.expression);
  if (method === null) return null;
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
