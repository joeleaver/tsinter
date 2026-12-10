/* `class X extends <dynamic> {}` (no members) in JavaScript: the class
 * as a dynamic value (om/dyn-class.ts dynClass), and the name an
 * anonymous class expression takes from where it is bound. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { STRING, type IrExpr } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { isJsSourceFileName } from "../../shared.js";
import { omActive, strip, js, lib } from "./shared.js";

/** `class X extends <dynamic> {}` (no members) in a JavaScript function
 * or module: the class is a dynamic value (om/dyn-class.ts dynClass). */
export function isDynClassDecl(L: Lowerer, node: ts.ClassLikeDeclaration): boolean {
  if (!omActive(L) || !isJsSourceFileName(node.getSourceFile().fileName)) return false;
  if (node.members.length > 0) return false;
  // A module-scope class DECLARATION keeps the class machinery's own
  // refusal (its binding is a module global the dynamic class value does
  // not yet initialize in order with ES5 prototype writes).
  if (ts.isClassDeclaration(node) && node.parent !== undefined && ts.isSourceFile(node.parent)) return false;
  const clauses = node.heritageClauses ?? [];
  if (clauses.length !== 1 || clauses[0]!.token !== ts.SyntaxKind.ExtendsKeyword || clauses[0]!.types.length !== 1) return false;
  const base = clauses[0]!.types[0]!.expression;
  // a base the class machinery resolves (a program class, a builtin error
  // class named directly) keeps it
  const sym = ts.isIdentifier(base) ? L.checker.getSymbolAtLocation(base) : undefined;
  const decl = sym !== undefined ? L.checker.valueDeclarationOf(sym) : undefined;
  if (decl !== undefined && (ts.isClassDeclaration(decl) || ts.isClassExpression(decl))) return false;
  // a PROPERTY-ASSIGNED class base (`exports.O = class extends exports.I {}`)
  // keeps the class machinery too: it pins a single assignment, fences a
  // base assigned below the class (Node's TypeError) and a reassigned one
  // by name, where the dynamic read would refuse the class value crossing
  if (ts.isPropertyAccessExpression(base) && ts.isIdentifier(base.name)) {
    const ms = L.checker.getSymbolAtLocation(base.name);
    const rs = ms !== undefined && (ms.flags & ts.SymbolFlags.Alias) !== 0 ? L.checker.getAliasedSymbol(ms) : ms;
    const classValued = (d: ts.Node): boolean => {
      if (ts.isClassDeclaration(d) || ts.isClassExpression(d)) return true;
      if (!ts.isBinaryExpression(d) || d.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return false;
      const r = strip(d.right);
      return ts.isClassExpression(r);
    };
    if (rs !== undefined && L.checker.declarationsOf(rs).some(classValued)) return false;
  }
  if (ts.isIdentifier(base) && (L.isStdlibGlobal(base, "Error") || L.isStdlibGlobal(base, "TypeError") || L.isStdlibGlobal(base, "RangeError"))) return false;
  return true;
}

export function lowerDynClass(L: Lowerer, node: ts.ClassLikeDeclaration): IrExpr {
  const base = node.heritageClauses![0]!.types[0]!.expression;
  const loc = locOf(node);
  const name = node.name?.text ?? namedEvaluationName(node);
  return lib("om.dynClass", [js(L, base), { kind: "strLit", value: name, type: STRING, loc } as IrExpr], loc);
}

/** The name an anonymous class expression takes from where it is bound
 * (ECMAScript NamedEvaluation): `const D = class …`, `D = class …`,
 * `{ D: class … }`, a default `(D = class …)`; "" elsewhere. */
function namedEvaluationName(node: ts.Node): string {
  let child: ts.Node = node;
  let p = node.parent;
  while (p !== undefined && ts.isParenthesizedExpression(p)) {
    child = p;
    p = p.parent;
  }
  if (p === undefined) return "";
  if ((ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isBindingElement(p)) && p.initializer === child) {
    const nm = p.name as ts.Node | undefined;
    return nm !== undefined && ts.isIdentifier(nm) ? nm.text : "";
  }
  if (ts.isBinaryExpression(p) && p.right === child && ts.isIdentifier(p.left) &&
      (p.operatorToken.kind === ts.SyntaxKind.EqualsToken || p.operatorToken.kind === ts.SyntaxKind.QuestionQuestionEqualsToken ||
       p.operatorToken.kind === ts.SyntaxKind.BarBarEqualsToken || p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandEqualsToken)) return p.left.text;
  if (ts.isPropertyAssignment(p) && p.initializer === child) {
    const nm = p.name as ts.Node;
    if (ts.isIdentifier(nm) || ts.isStringLiteral(nm) || ts.isNumericLiteral(nm) || ts.isPrivateIdentifier(nm)) return (nm as unknown as { text: string }).text;
  }
  if (ts.isShorthandPropertyAssignment(p) && p.objectAssignmentInitializer === child) return (p.name as unknown as { text: string }).text;
  return "";
}
