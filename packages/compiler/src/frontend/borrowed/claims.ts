/* Which calls borrow Array.prototype's `join` or `slice` (GH #961):
 * `[].slice.call(x, 1)`, `Array.prototype.join.apply(x, ["-"])`, `const slice =
 * [].slice; slice.call(x)`. A question about the source and its names, asked
 * once before anything lowers (setup.ts) and again by the lowering
 * (calls/borrowed-array-method.ts). */
import * as ts from "../ts7/adapter.js";
import { type BorrowedMethod, isBorrowedMethod } from "../../ir/borrowed-call.js";
import { runsAfterDeclaration } from "../lowering/calls/runs-after-declaration.js";
import { bindingNeverWritten } from "../lowering/surfaces/provenance.js";

/** What the recogniser asks; the Lowerer answers all of it. */
export interface BorrowCx {
  readonly checker: ts.TypeChecker;
  isStdlibGlobal(e: ts.Expression, name: string): boolean;
}

export interface BorrowedRead {
  readonly method: BorrowedMethod;
  /** The empty list literal it is read from; null for Array.prototype. */
  readonly list: ts.ArrayLiteralExpression | null;
}

export interface Spelled extends BorrowedRead {
  readonly via: "call" | "apply";
  readonly args: readonly ts.Expression[];
  /** The binding the method is read from, or null when it is read in place. */
  readonly binding: ts.Identifier | null;
}

function strip(e: ts.Expression): ts.Expression {
  let x = e;
  while (ts.isParenthesizedExpression(x)) x = x.expression;
  return x;
}

/** The method `e` reads off `[]` or the library's Array.prototype, or null. */
export function borrowedRead(cx: BorrowCx, e: ts.Expression): BorrowedRead | null {
  const read = strip(e);
  if (!ts.isPropertyAccessExpression(read) || read.questionDotToken !== undefined) return null;
  const method = read.name.text;
  if (!isBorrowedMethod(method)) return null;
  const from = strip(read.expression);
  if (ts.isArrayLiteralExpression(from)) return from.elements.length === 0 ? { method, list: from } : null;
  const isProto = ts.isPropertyAccessExpression(from) && from.questionDotToken === undefined &&
    from.name.text === "prototype" && cx.isStdlibGlobal(strip(from.expression), "Array");
  return isProto ? { method, list: null } : null;
}

/** The method a binding holds: initialised with such a read, never written
 * again, and used where the initialiser has certainly run. */
function borrowedBinding(cx: BorrowCx, id: ts.Identifier): BorrowedRead | null {
  const sym = cx.checker.getSymbolAtLocation(id);
  const decls = sym ? cx.checker.declarationsOf(sym) : [];
  const decl = decls.length === 1 ? decls[0]! : undefined;
  if (decl === undefined || !ts.isVariableDeclaration(decl) || decl.initializer === undefined) return null;
  if (decl.getSourceFile() !== id.getSourceFile()) return null;
  const read = borrowedRead(cx, decl.initializer);
  if (read === null || !bindingNeverWritten(cx, decl.name)) return null;
  return runsAfterDeclaration(cx, id, decl) ? read : null;
}

/** The arguments `.apply`'s list literal holds, or null where they are not
 * written out one by one. */
function listed(list: ts.Expression | undefined): readonly ts.Expression[] | null {
  if (list === undefined) return [];
  const lit = strip(list);
  if (!ts.isArrayLiteralExpression(lit)) return null;
  return lit.elements.some((e) => ts.isSpreadElement(e) || ts.isOmittedExpression(e)) ? null : lit.elements;
}

/** What a borrowed call of a JavaScript source spells, or null for any
 * other call. */
export function spelledBorrow(cx: BorrowCx, call: ts.CallExpression): Spelled | null {
  if (call.questionDotToken !== undefined) return null;
  const callee = strip(call.expression);
  if (!ts.isPropertyAccessExpression(callee) || callee.questionDotToken !== undefined) return null;
  const via = callee.name.text;
  if (via !== "call" && via !== "apply") return null;
  if (call.arguments.some((a) => ts.isSpreadElement(a))) return null;
  if (via === "apply" && call.arguments.length > 2) return null;
  const args = via === "call" ? call.arguments.slice(1) : listed(call.arguments[1]);
  if (args === null) return null;
  const from = strip(callee.expression);
  const binding = ts.isIdentifier(from) ? from : null;
  const read = binding === null ? borrowedRead(cx, from) : borrowedBinding(cx, binding);
  return read === null ? null : { ...read, via, args, binding };
}
