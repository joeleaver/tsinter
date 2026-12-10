/* Lowerer.typeOf's ES5 answer (es5TypeOf), and the calls of functions
 * returning a widened array binding (retsCall). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { isJsSourceFileName } from "../../shared.js";
import type { Es5Info } from "./es5-analysis.js";
import { strip } from "./shared.js";

/** Lowerer.typeOf's ES5 answer: `any` for a dynamic binding's references
 * (its declaration name included), a dynamic literal, a reference to an
 * ES5 constructor, and any value of an ES5 constructor's instance type. */
export function es5TypeOf(L: Lowerer, info: Es5Info, node: ts.Node): ts.Type | null {
  if (ts.isIdentifier(node)) {
    // the class declaration's own name is the dynamic class value
    const p0 = node.parent;
    if (p0 !== undefined && (ts.isClassDeclaration(p0) || ts.isClassExpression(p0)) && p0.name === node) {
      const s0 = L.checker.getSymbolAtLocation(node);
      if (s0 !== undefined && info.ctors.has(s0)) return L.checker.getAnyType();
    }
    const p = node.parent;
    if (p !== undefined && ts.isPropertyAccessExpression(p) && p.name === node) return null;
    if (p !== undefined && (ts.isPropertyAssignment(p) || ts.isMethodDeclaration(p)) && p.name === node) return null;
    const s = p !== undefined && ts.isShorthandPropertyAssignment(p) ? L.checker.getShorthandAssignmentValueSymbol(p) : L.checker.getSymbolAtLocation(node);
    if (s !== undefined && (info.syms.has(s) || info.ctors.has(s))) {
      // The function declaration's own name keeps its function type.
      if (p !== undefined && ts.isFunctionDeclaration(p) && p.name === node) return null;
      return L.checker.getAnyType();
    }
  }
  if (info.lits.has(node)) return L.checker.getAnyType();
  // GH #204: the call of a function returning a widened array binding is
  // that dynamic array, and so is a member or element read, or a method
  // call, rooted at it (`h(true)[2]`).
  if (info.rets.size > 0 && ts.isExpression(node)) {
    let x: ts.Expression = node;
    for (;;) {
      x = strip(x);
      if (ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x)) x = x.expression;
      else if (ts.isCallExpression(x) && !retsCall(L, info, x) && (ts.isPropertyAccessExpression(strip(x.expression)) || ts.isElementAccessExpression(strip(x.expression)))) x = strip(x.expression);
      else break;
    }
    if (ts.isCallExpression(x) && retsCall(L, info, x)) return L.checker.getAnyType();
  }
  // In a program the object model reaches, a JavaScript value of the
  // empty object-literal type (`{}` built and filled dynamically, or the
  // result of Object.defineProperties({}, ...)) is a dynamic object.
  if (ts.isExpression(node) && isJsSourceFileName(node.getSourceFile().fileName)) {
    const t = L.checker.getTypeAtLocation(node);
    const ts0 = t.getSymbol();
    if ((t.flags & ts.TypeFlags.Object) !== 0 && ts0 !== undefined && (ts0.flags & ts.SymbolFlags.ObjectLiteral) !== 0 &&
        L.checker.getPropertiesOfType(t).length === 0 && L.checker.getCallSignatures(t).length === 0 && L.checker.getConstructSignatures(t).length === 0) {
      return L.checker.getAnyType();
    }
  }
  if (info.ctors.size > 0 && (ts.isExpression(node) || node.kind === ts.SyntaxKind.ThisKeyword)) {
    const t = L.checker.getTypeAtLocation(node);
    const sym = t.getSymbol();
    // An ES5 constructor's instance type, and the function's own type
    // wherever a value of it flows (a factory returning it).
    if (sym !== undefined && info.ctors.has(sym)) return L.checker.getAnyType();
  }
  return null;
}

/** Is `call` a call of a function returning a widened array binding (by
 * its name, a function declaration or a `var f = function` binding)? */
export function retsCall(L: Lowerer, info: Es5Info, call: ts.CallExpression): boolean {
  const callee = strip(call.expression);
  if (!ts.isIdentifier(callee)) return false;
  const fs = L.checker.getSymbolAtLocation(callee);
  if (fs === undefined) return false;
  return L.checker.declarationsOf(fs).some((d) => info.rets.has(d) ||
    (ts.isVariableDeclaration(d) && d.initializer !== undefined && info.rets.has(strip(d.initializer))));
}
