/* The void check for a program that already builds, through shared tuples
 * alone (refused-again.ts). There the check of void-loss.ts would refuse
 * programs that are right: a value lost and never read is no difference
 * from Node. So this one names only a loss the program shows: it calls a
 * constant that holds a function giving a value though its type is
 * `() => void`, and prints or tests what it got.
 *
 *     const g: () => void = () => 5;
 *     const v = g();
 *     console.log(v === undefined);       // Node: false
 *
 * A read counts only where the lost value must show: not a value that may be
 * undefined, a comparison with something else, a test of it, an argument, or
 * a function the program never reaches.
 *
 * Every other loss stays the silent gap it is in any program that builds
 * (GH #686). */
import * as ts from "../../ts7/adapter.js";
import { walkPreorder } from "../../ts7/ast.js";
import { locOf } from "../../program.js";
import type { IrModule } from "../../../ir/nodes.js";
import { locKey, returnedBy, valuesOf, type VoidLoss } from "./source-losses.js";
import { isVoidish } from "./void-types.js";

export function readsLostResult(files: readonly ts.SourceFile[], checker: ts.TypeChecker, mod: IrModule): VoidLoss | null {
  const lowered = new Set(mod.functions.map((f) => locKey(f.loc)));
  let loss: VoidLoss | null = null;
  for (const file of files) {
    walkPreorder(file, (n) => {
      if (loss !== null || !ts.isCallExpression(n) || !ts.isIdentifier(n.expression)) return;
      if (!isVoidish(checker.getTypeAtLocation(n))) return;
      const lost = resultOf(checker, n.expression);
      if (lost !== null && isShown(checker, n, lowered)) loss = { rule: "L1", loc: locOf(lost), reason: "this function's result would be lost, and the program reads it: its type says it returns nothing" };
    });
  }
  return loss;
}

/** What the function that the constant `name` holds returns, where that is
 * never undefined. */
function resultOf(checker: ts.TypeChecker, name: ts.Identifier): ts.Expression | null {
  const held = constantOf(checker, name)?.initializer;
  if (held === undefined || (!ts.isArrowFunction(held) && !ts.isFunctionExpression(held))) return null;
  if (held.type !== undefined || held.asteriskToken !== undefined || ts.getModifiers(held)?.length) return null;
  const signature = checker.getSignatureFromDeclaration(held);
  if (signature === undefined || mayBeUndefined(checker.getReturnTypeOfSignature(signature))) return null;
  const given = returnedBy(held).flatMap(valuesOf);
  return given.length > 0 && given.every((e) => !mayBeUndefined(checker.getTypeAtLocation(e))) ? given[0]! : null;
}

function mayBeUndefined(t: ts.Type): boolean {
  const unknown = ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Undefined | ts.TypeFlags.Void | ts.TypeFlags.Never | ts.TypeFlags.TypeParameter;
  return (t.isUnionType() ? t.getTypes() : [t]).some((p) => (p.flags & unknown) !== 0);
}

function constantOf(checker: ts.TypeChecker, name: ts.Identifier): ts.VariableDeclaration | null {
  const symbol = checker.getSymbolAtLocation(name);
  const decl = symbol === undefined ? undefined : checker.valueDeclarationOf(symbol);
  return decl !== undefined && ts.isVariableDeclaration(decl) && ts.isVariableDeclarationList(decl.parent) && (decl.parent.flags & ts.NodeFlags.Const) !== 0 ? decl : null;
}

const PRINTS = new Set(["log", "info", "debug", "warn", "error"]);
const EQUALITY = new Set([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken]);

/** Does the program print `e`, or its text or type, or whether it is
 * undefined? `lowered`: the functions it reaches (locKey). */
function isShown(checker: ts.TypeChecker, e: ts.Expression, lowered: ReadonlySet<string>): boolean {
  let fn: ts.Node | undefined = e;
  while (fn !== undefined && !ts.isFunctionLike(fn)) fn = fn.parent;
  if (fn !== undefined && !lowered.has(locKey(locOf(fn)))) return false;
  const up = e.parent;
  if (ts.isCallExpression(up)) {
    const callee = up.expression;
    return callee !== e && ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === "console" && PRINTS.has(callee.name.text);
  }
  if (ts.isVariableDeclaration(up)) {
    if (!ts.isIdentifier(up.name) || constantOf(checker, up.name) !== up) return false;
    const symbol = checker.getSymbolAtLocation(up.name);
    let shown = false;
    walkPreorder(up.getSourceFile(), (n) => {
      if (!shown && ts.isIdentifier(n) && n !== up.name && n.text === (up.name as ts.Identifier).text && checker.getSymbolAtLocation(n) === symbol) shown = isShown(checker, n, lowered);
    });
    return shown;
  }
  if (ts.isIfStatement(up)) return ts.isBinaryExpression(e);
  if (ts.isBinaryExpression(up)) {
    const other = up.left === e ? up.right : up.left;
    return EQUALITY.has(up.operatorToken.kind) && ts.isIdentifier(other) && other.text === "undefined" && isShown(checker, up, lowered);
  }
  if (ts.isTemplateSpan(up)) return isShown(checker, up.parent as ts.TemplateExpression, lowered);
  if (ts.isParenthesizedExpression(up) || ts.isAsExpression(up) || ts.isNonNullExpression(up) || ts.isSatisfiesExpression(up) || ts.isTypeOfExpression(up)) return isShown(checker, up, lowered);
  return false;
}
