/* The effect of one node's own operation, its operands excluded: the
 * writes it makes and the code it may call, implicit calls included
 * (design §5.1). Both the summaries (every node of a unit, any order) and
 * the flow (in evaluation order) ask this. Default deny: `understood` lists
 * the node kinds the analysis knows; a unit with any other is unknown. */
import * as ts from "../ts7/adapter.js";
import type { Calls } from "./calls.js";
import { isUsing, skipOuter } from "./context.js";
import { ALL, type Effect, emptyEffect, TO_PRIMITIVE } from "./effect.js";
import type { ProgramIndex } from "./program.js";
import { literalKey, variableOf } from "./refs.js";
import { isAssignmentOperator, isLogicalAssignment, isUpdate, propertyNameText } from "./syntax.js";

const K = ts.SyntaxKind;

/** Node kinds with no effect of their own beyond their operands'. */
const PLAIN = new Set<ts.SyntaxKind>([
  K.Identifier, K.PrivateIdentifier, K.NumericLiteral, K.BigIntLiteral, K.StringLiteral, K.NoSubstitutionTemplateLiteral,
  K.RegularExpressionLiteral, K.TrueKeyword, K.FalseKeyword, K.NullKeyword, K.ThisKeyword, K.SuperKeyword,
  K.ParenthesizedExpression, K.AsExpression, K.SatisfiesExpression, K.NonNullExpression, K.TypeAssertionExpression,
  K.ExpressionWithTypeArguments, K.FunctionExpression, K.ArrowFunction, K.ConditionalExpression, K.TypeOfExpression,
  K.VoidExpression, K.MetaProperty, K.OmittedExpression, K.ComputedPropertyName, K.ArrayLiteralExpression,
  K.TemplateHead, K.TemplateMiddle, K.TemplateTail, K.TemplateSpan, K.PropertyAssignment, K.ShorthandPropertyAssignment,
  K.Block, K.VariableStatement, K.VariableDeclarationList, K.ExpressionStatement, K.IfStatement, K.DoStatement,
  K.WhileStatement, K.ForStatement, K.ContinueStatement, K.BreakStatement, K.ReturnStatement, K.LabeledStatement,
  K.SwitchStatement, K.CaseBlock, K.CaseClause, K.DefaultClause, K.ThrowStatement, K.TryStatement, K.CatchClause,
  K.EmptyStatement, K.DebuggerStatement, K.FunctionDeclaration, K.InterfaceDeclaration, K.TypeAliasDeclaration,
  K.ImportDeclaration, K.ExportDeclaration, K.ExportAssignment, K.MissingDeclaration, K.EnumMember,
  K.MethodDeclaration, K.GetAccessor, K.SetAccessor, K.Constructor, K.PropertyDeclaration, K.ClassStaticBlockDeclaration,
  K.SemicolonClassElement, K.IndexSignature, K.NotEmittedStatement, K.ImportEqualsDeclaration, K.HeritageClause,
]);

/** Kinds with an effect of their own (handled in `nodeEffect`). */
const ACTIVE = new Set<ts.SyntaxKind>([
  K.PropertyAccessExpression, K.ElementAccessExpression, K.CallExpression, K.NewExpression, K.TaggedTemplateExpression,
  K.Decorator, K.BinaryExpression, K.PrefixUnaryExpression, K.PostfixUnaryExpression, K.TemplateExpression,
  K.SpreadElement, K.SpreadAssignment, K.ObjectLiteralExpression, K.DeleteExpression, K.AwaitExpression, K.YieldExpression,
  K.ClassExpression, K.ClassDeclaration, K.VariableDeclaration, K.Parameter, K.BindingElement, K.ObjectBindingPattern,
  K.ArrayBindingPattern, K.ForOfStatement, K.ForInStatement, K.EnumDeclaration,
]);

/** Does the analysis know what this kind of node does? Types are never
 * walked; anything else is unknown. */
export function understood(n: ts.Node): boolean {
  if (ts.isVariableDeclarationList(n) && isUsing(n)) return false;
  // A binary expression's operator is a child node; the expression is what runs.
  if (n.parent !== undefined && ts.isBinaryExpression(n.parent) && n.parent.operatorToken === n) return true;
  if (n.kind === K.ModuleDeclaration || n.kind === K.WithStatement) return false;
  return PLAIN.has(n.kind) || ACTIVE.has(n.kind) || isTypeLevel(n);
}

const TOKENS = new Set<ts.SyntaxKind>([
  K.QuestionToken, K.ExclamationToken, K.AsteriskToken, K.DotDotDotToken, K.EqualsGreaterThanToken, K.QuestionDotToken,
  // A conditional expression's `:` (the expression itself is what runs).
  K.ColonToken,
]);

/** Type annotations, modifiers, heritage keywords: nothing runs. */
export function isTypeLevel(n: ts.Node): boolean {
  if (ts.isTypeNode(n) && !ts.isExpressionWithTypeArguments(n)) return true;
  if (ts.isTypeParameterDeclaration(n) || ts.isModifier(n)) return true;
  // A type-only declaration evaluates nothing: none of its members runs.
  if (ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) return true;
  return TOKENS.has(n.kind);
}

export class Local {
  constructor(
    readonly ix: ProgramIndex,
    readonly calls: Calls,
  ) {}

  /** The node's own effect. */
  effect(n: ts.Node): Effect {
    const e = emptyEffect();
    const cx = this.ix.cx;
    switch (n.kind) {
      case K.PropertyAccessExpression:
      case K.ElementAccessExpression:
        if (!isWriteOnlyTarget(n)) this.read(n as ts.PropertyAccessExpression | ts.ElementAccessExpression, e);
        break;
      case K.CallExpression:
      case K.TaggedTemplateExpression:
      case K.Decorator:
        this.calls.call(n as ts.CallExpression, e);
        break;
      case K.NewExpression:
        this.calls.newExpr(n as ts.NewExpression, e);
        break;
      case K.BinaryExpression:
        this.binary(n as ts.BinaryExpression, e);
        break;
      case K.PrefixUnaryExpression:
      case K.PostfixUnaryExpression: {
        const u = n as ts.PrefixUnaryExpression | ts.PostfixUnaryExpression;
        if (u.operator === K.ExclamationToken) break;
        if (!cx.primitive(u.operand)) e.targets.push(TO_PRIMITIVE);
        if (isUpdate(u.operator)) {
          const t = skipOuter(u.operand);
          if (ts.isPropertyAccessExpression(t) || ts.isElementAccessExpression(t)) this.read(t, e);
          this.write(u.operand, e);
        }
        break;
      }
      case K.TemplateExpression:
        for (const s of (n as ts.TemplateExpression).templateSpans) if (!cx.primitive(s.expression)) e.targets.push(TO_PRIMITIVE);
        break;
      case K.SpreadElement:
        this.calls.iteration(cx.checker.getTypeAtLocation((n as ts.SpreadElement).expression), e);
        break;
      case K.SpreadAssignment:
        if (!cx.primitive((n as ts.SpreadAssignment).expression)) e.targets.push({ kind: "getter", name: null });
        break;
      case K.ObjectLiteralExpression:
        for (const p of (n as ts.ObjectLiteralExpression).properties) {
          const name = nameOf(p);
          if (name !== undefined && ts.isComputedPropertyName(name) && !cx.primitive(name.expression)) e.targets.push(TO_PRIMITIVE);
        }
        break;
      case K.DeleteExpression:
        this.write((n as ts.DeleteExpression).expression, e);
        break;
      case K.AwaitExpression:
      case K.YieldExpression:
        // Everything may run before the function resumes.
        e.targets.push(ALL);
        break;
      case K.ClassExpression:
      case K.ClassDeclaration: {
        const u = this.ix.units.classEval(n);
        if (u !== undefined) e.targets.push({ kind: "unit", unit: u });
        if (ts.isClassDeclaration(n) && n.name !== undefined) this.write(n.name, e);
        break;
      }
      case K.VariableDeclaration: {
        const d = n as ts.VariableDeclaration;
        if (d.initializer !== undefined || isLoopVariable(d)) this.bind(d.name, d.initializer ?? null, e);
        else if (ts.isIdentifier(d.name)) this.write(d.name, e);
        break;
      }
      case K.Parameter: {
        const p = n as ts.ParameterDeclaration;
        this.bind(p.name, null, e);
        if (ts.isArrayBindingPattern(p.name)) this.calls.iteration(cx.checker.getTypeAtLocation(p.name), e);
        break;
      }
      case K.ForOfStatement: {
        const f = n as ts.ForOfStatement;
        if (f.awaitModifier !== undefined) e.targets.push(ALL);
        this.calls.iteration(cx.checker.getTypeAtLocation(f.expression), e);
        if (!ts.isVariableDeclarationList(f.initializer)) this.write(f.initializer, e);
        break;
      }
      case K.ForInStatement: {
        const f = n as ts.ForInStatement;
        if (!ts.isVariableDeclarationList(f.initializer)) this.write(f.initializer, e);
        break;
      }
      case K.EnumDeclaration:
        this.write((n as ts.EnumDeclaration).name, e);
        break;
      case K.BindingElement:
      case K.ObjectBindingPattern:
      case K.ArrayBindingPattern:
        // Their reads and writes are the enclosing declaration's (bind).
        break;
    }
    return e;
  }

  /** A member read: a getter of that name may run; a key that is not a
   * primitive is converted. */
  private read(n: ts.PropertyAccessExpression | ts.ElementAccessExpression, e: Effect): void {
    const cx = this.ix.cx;
    if (ts.isPropertyAccessExpression(n)) {
      e.targets.push({ kind: "getter", name: n.name.text });
      return;
    }
    const key = literalKey(n.argumentExpression);
    if (key !== null) {
      e.targets.push({ kind: "getter", name: key });
      return;
    }
    if (!cx.primitive(n.argumentExpression)) e.targets.push(TO_PRIMITIVE);
    if (!this.plainElements(n)) e.targets.push({ kind: "getter", name: null });
  }

  /** `a[i]` on an array, tuple or string: no getter of the program's runs. */
  private plainElements(n: ts.ElementAccessExpression): boolean {
    const cx = this.ix.cx;
    if (this.ix.builtinSubclass) return false;
    const t = cx.checker.getTypeAtLocation(n.expression);
    const k = cx.checker.getTypeAtLocation(n.argumentExpression);
    if ((k.flags & ts.TypeFlags.NumberLike) === 0) return false;
    return cx.checker.isArrayType(t) || cx.checker.isTupleType(t) || (t.flags & ts.TypeFlags.StringLike) !== 0;
  }

  private binary(n: ts.BinaryExpression, e: Effect): void {
    const cx = this.ix.cx;
    const op = n.operatorToken.kind;
    if (isAssignmentOperator(op)) {
      if (op !== K.EqualsToken && !isLogicalAssignment(op)) {
        if (!cx.primitive(n.left) || !cx.primitive(n.right)) e.targets.push(TO_PRIMITIVE);
        const t = skipOuter(n.left);
        if (ts.isPropertyAccessExpression(t) || ts.isElementAccessExpression(t)) this.read(t, e);
      }
      if (isLogicalAssignment(op)) {
        const t = skipOuter(n.left);
        if (ts.isPropertyAccessExpression(t) || ts.isElementAccessExpression(t)) this.read(t, e);
      }
      const target = skipOuter(n.left);
      if (op === K.EqualsToken && (ts.isObjectLiteralExpression(target) || ts.isArrayLiteralExpression(target))) {
        this.destructure(target, cx.checker.getTypeAtLocation(n.right), e);
      } else this.write(n.left, e);
      return;
    }
    switch (op) {
      case K.AmpersandAmpersandToken:
      case K.BarBarToken:
      case K.QuestionQuestionToken:
      case K.CommaToken:
      case K.EqualsEqualsEqualsToken:
      case K.ExclamationEqualsEqualsToken:
        return;
      case K.InstanceOfKeyword: {
        const r = skipOuter(n.right);
        const s = ts.isIdentifier(r) ? cx.symbolAt(r) : ts.isPropertyAccessExpression(r) ? cx.symbolAt(r.name) : undefined;
        if (s === undefined || !cx.isLibrary(s)) e.targets.push(TO_PRIMITIVE);
        return;
      }
      case K.InKeyword:
        if (!ts.isPrivateIdentifier(n.left) && !cx.primitive(n.left)) e.targets.push(TO_PRIMITIVE);
        return;
      default:
        if (!cx.primitive(n.left) || !cx.primitive(n.right)) e.targets.push(TO_PRIMITIVE);
    }
  }

  /** A write of an assignment target: a variable, a member (its setter
   * runs), or a destructuring pattern's targets. */
  write(target: ts.Node, e: Effect): void {
    const cx = this.ix.cx;
    const t = skipOuter(target);
    if (ts.isIdentifier(t)) {
      const v = variableOf(cx, t);
      if (v !== null) e.vars.push(v);
      return;
    }
    if (ts.isPropertyAccessExpression(t) || ts.isElementAccessExpression(t)) {
      const name = ts.isPropertyAccessExpression(t) ? t.name.text : literalKey(t.argumentExpression);
      if (name !== null) {
        e.names.push(name);
        e.targets.push({ kind: "setter", name });
        return;
      }
      if (ts.isElementAccessExpression(t) && !cx.primitive(t.argumentExpression)) e.targets.push(TO_PRIMITIVE);
      if (ts.isElementAccessExpression(t) && this.plainElements(t)) e.elements = true;
      else {
        e.anyMember = true;
        e.targets.push({ kind: "setter", name: null });
      }
      return;
    }
    if (ts.isObjectLiteralExpression(t) || ts.isArrayLiteralExpression(t)) {
      this.destructure(t, null, e);
      return;
    }
    // A target the analysis does not know: anything.
    e.targets.push(ALL);
  }

  /** A destructuring assignment pattern (`[a, b] = …`, `({ s } = …)`):
   * reads of the source's members, iteration, and the targets' writes. */
  private destructure(p: ts.ObjectLiteralExpression | ts.ArrayLiteralExpression, source: ts.Type | null, e: Effect): void {
    const cx = this.ix.cx;
    if (ts.isArrayLiteralExpression(p)) {
      this.calls.iteration(source ?? cx.checker.getTypeAtLocation(p), e);
      for (const el of p.elements) this.write(ts.isSpreadElement(el) ? el.expression : assignedOf(el), e);
      return;
    }
    for (const prop of p.properties) {
      if (ts.isSpreadAssignment(prop)) {
        e.targets.push({ kind: "getter", name: null });
        this.write(prop.expression, e);
        continue;
      }
      const name = prop.name === undefined ? null : propertyNameText(prop.name);
      e.targets.push({ kind: "getter", name });
      if (prop.name !== undefined && ts.isComputedPropertyName(prop.name) && !cx.primitive(prop.name.expression)) e.targets.push(TO_PRIMITIVE);
      if (ts.isPropertyAssignment(prop)) this.write(assignedOf(prop.initializer), e);
      else if (ts.isShorthandPropertyAssignment(prop)) this.write(prop.name, e);
      else e.targets.push(ALL);
    }
  }

  /** A binding (declaration, parameter, loop variable): writes of its
   * names, and a pattern's member reads and iteration. */
  bind(name: ts.BindingName, init: ts.Expression | null, e: Effect): void {
    const cx = this.ix.cx;
    if (ts.isIdentifier(name)) {
      const v = variableOf(cx, name);
      if (v !== null) e.vars.push(v);
      return;
    }
    if (ts.isArrayBindingPattern(name)) {
      if (init !== null) this.calls.iteration(cx.checker.getTypeAtLocation(init), e);
      else this.calls.iteration(cx.checker.getTypeAtLocation(name), e);
    }
    for (const el of name.elements) {
      if (!ts.isBindingElement(el) || el.name === undefined) continue;
      if (ts.isObjectBindingPattern(name)) {
        if (el.dotDotDotToken !== undefined) e.targets.push({ kind: "getter", name: null });
        else {
          const key: ts.Node = el.propertyName ?? el.name;
          const text = ts.isIdentifier(key) ? key.text : propertyNameText(key as ts.PropertyName);
          e.targets.push({ kind: "getter", name: text });
          if (ts.isComputedPropertyName(key) && !cx.primitive(key.expression)) e.targets.push(TO_PRIMITIVE);
        }
      }
      this.bind(el.name, null, e);
    }
  }
}

/** The name of an object literal member or class element, if it has one. */
export function nameOf(n: ts.Node): ts.PropertyName | undefined {
  return (n as { name?: ts.PropertyName }).name;
}

/** `[a = 1] = …`: the target of an element with a default. */
function assignedOf(el: ts.Expression): ts.Expression {
  const t = skipOuter(el);
  if (ts.isBinaryExpression(t) && t.operatorToken.kind === K.EqualsToken) return t.left;
  return el;
}

/** A member access that is only written (`o.s = v`, `delete o.s`, a
 * destructuring target), not read. Compound, logical and update
 * assignments read it too: their own effect says so. */
function isWriteOnlyTarget(n: ts.Node): boolean {
  const { node: child, parent: p } = climbOuter(n);
  if (p === undefined) return false;
  if ((ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p)) && isUpdate(p.operator)) return true;
  if (ts.isDeleteExpression(p)) return true;
  if (ts.isBinaryExpression(p) && isAssignmentOperator(p.operatorToken.kind) && p.left === child) return true;
  return isPatternPosition(n);
}

function climbOuter(n: ts.Node): { node: ts.Node; parent: ts.Node | undefined } {
  let child = n;
  let p = n.parent;
  while (p !== undefined && (ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isSatisfiesExpression(p) || ts.isNonNullExpression(p) || ts.isTypeAssertion(p))) {
    child = p;
    p = p.parent;
  }
  return { node: child, parent: p };
}

/** Is this node an assignment target: the left of `=` (at any depth of a
 * destructuring pattern) or a `for…in/of` head that is not a declaration? */
export function isPatternPosition(n: ts.Node): boolean {
  let child = n;
  let p = n.parent;
  while (p !== undefined) {
    if (ts.isBinaryExpression(p)) return p.operatorToken.kind === K.EqualsToken && p.left === child;
    if (ts.isForOfStatement(p) || ts.isForInStatement(p)) return p.initializer === child;
    if (ts.isPropertyAssignment(p) && p.name === child) return false;
    if (
      !ts.isArrayLiteralExpression(p) &&
      !ts.isObjectLiteralExpression(p) &&
      !ts.isPropertyAssignment(p) &&
      !ts.isShorthandPropertyAssignment(p) &&
      !ts.isSpreadElement(p) &&
      !ts.isSpreadAssignment(p) &&
      !ts.isParenthesizedExpression(p) &&
      !ts.isAsExpression(p) &&
      !ts.isNonNullExpression(p) &&
      !ts.isSatisfiesExpression(p) &&
      !ts.isTypeAssertion(p)
    ) {
      return false;
    }
    // Only a literal (or a wrapper of the target itself) can be a pattern.
    child = p;
    p = p.parent;
  }
  return false;
}

function isLoopVariable(d: ts.VariableDeclaration): boolean {
  const list = d.parent;
  return ts.isVariableDeclarationList(list) && (ts.isForOfStatement(list.parent) || ts.isForInStatement(list.parent)) && list.parent.initializer === list;
}
