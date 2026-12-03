/* The flow through expressions, in JavaScript's evaluation order: operands
 * first, then the node's own effect (a getter, a conversion, a call), then
 * the read's verdict. Short circuits (`&&`, `||`, `??`, `?:`, `?.`) join.
 * Any kind of expression not handled here gives the unit up. */
import * as ts from "../ts7/adapter.js";
import { skipOuter } from "./context.js";
import { TO_PRIMITIVE } from "./effect.js";
import { Flow, GiveUp } from "./flow.js";
import { isAssignmentOperator, isUpdate } from "./syntax.js";

const K = ts.SyntaxKind;
/** Deeper than this, the unit is given up (the walk is recursive). */
const MAX_DEPTH = 400;

export function expr(f: Flow, n: ts.Node): void {
  if (f.state === null) return;
  if (++f.depth > MAX_DEPTH) throw new GiveUp("expression too deep");
  try {
    if ((n.flags & ts.NodeFlags.OptionalChain) !== 0 && !continuesChain(n)) {
      f.chainExits.push([]);
      exprInner(f, n);
      const exits = f.chainExits.pop()!;
      for (const s of exits) f.joinIn(s);
    } else exprInner(f, n);
  } finally {
    f.depth--;
  }
}

/** Is this node an inner link of an optional chain (the chain goes on in
 * its parent)? */
function continuesChain(n: ts.Node): boolean {
  const p = n.parent;
  if (p === undefined || (p.flags & ts.NodeFlags.OptionalChain) === 0) return false;
  return (
    ((ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p) || ts.isCallExpression(p) || ts.isNonNullExpression(p)) &&
      p.expression === n)
  );
}

/** A `?.` link: its short circuit leaves with the state its object left. */
function shortCircuit(f: Flow, n: { questionDotToken?: ts.Node }): void {
  if (n.questionDotToken === undefined || f.state === null) return;
  const top = f.chainExits[f.chainExits.length - 1];
  if (top === undefined) throw new GiveUp("an optional link outside its chain");
  top.push(f.state.slice());
}

function exprInner(f: Flow, n: ts.Node): void {
  switch (n.kind) {
    case K.Identifier:
    case K.ThisKeyword:
      f.read(n);
      return;
    case K.NumericLiteral:
    case K.BigIntLiteral:
    case K.StringLiteral:
    case K.NoSubstitutionTemplateLiteral:
    case K.RegularExpressionLiteral:
    case K.TrueKeyword:
    case K.FalseKeyword:
    case K.NullKeyword:
    case K.SuperKeyword:
    case K.MetaProperty:
    case K.OmittedExpression:
    case K.FunctionExpression:
    case K.ArrowFunction:
    case K.PrivateIdentifier:
      return;
    case K.ParenthesizedExpression:
    case K.AsExpression:
    case K.SatisfiesExpression:
    case K.NonNullExpression:
    case K.TypeAssertionExpression:
    case K.ExpressionWithTypeArguments:
    case K.TypeOfExpression:
    case K.VoidExpression:
      expr(f, (n as ts.ParenthesizedExpression).expression);
      return;
    case K.PropertyAccessExpression:
    case K.ElementAccessExpression: {
      const a = n as ts.PropertyAccessExpression | ts.ElementAccessExpression;
      expr(f, a.expression);
      shortCircuit(f, a);
      if (ts.isElementAccessExpression(a)) expr(f, a.argumentExpression);
      f.effectOf(a);
      f.read(a);
      return;
    }
    case K.CallExpression: {
      const c = n as ts.CallExpression;
      expr(f, c.expression);
      shortCircuit(f, c);
      for (const a of c.arguments) expr(f, a);
      f.effectOf(c);
      f.compared([c]);
      if (c.expression.kind === K.SuperKeyword && f.fieldEffects !== null) for (const e of f.fieldEffects) f.apply(e);
      return;
    }
    case K.NewExpression: {
      const c = n as ts.NewExpression;
      expr(f, c.expression);
      for (const a of c.arguments ?? []) expr(f, a);
      f.effectOf(c);
      return;
    }
    case K.TaggedTemplateExpression: {
      const t = n as ts.TaggedTemplateExpression;
      expr(f, t.tag);
      if (ts.isTemplateExpression(t.template)) for (const s of t.template.templateSpans) expr(f, s.expression);
      f.effectOf(t);
      return;
    }
    case K.TemplateExpression:
      // Each substitution is converted before the next is evaluated.
      for (const s of (n as ts.TemplateExpression).templateSpans) {
        expr(f, s.expression);
        if (!f.reads.cx.primitive(s.expression)) f.apply({ vars: [], names: [], anyMember: false, elements: false, targets: [TO_PRIMITIVE] });
      }
      return;
    case K.SpreadElement:
    case K.SpreadAssignment:
      expr(f, (n as ts.SpreadElement).expression);
      f.effectOf(n);
      return;
    case K.ArrayLiteralExpression:
      for (const el of (n as ts.ArrayLiteralExpression).elements) expr(f, el);
      return;
    case K.ObjectLiteralExpression:
      objectLiteral(f, n as ts.ObjectLiteralExpression);
      return;
    case K.ConditionalExpression: {
      const c = n as ts.ConditionalExpression;
      expr(f, c.condition);
      const s = f.snapshot();
      expr(f, c.whenTrue);
      const a = f.snapshot();
      f.state = s;
      expr(f, c.whenFalse);
      f.joinIn(a);
      return;
    }
    case K.BinaryExpression:
      binary(f, n as ts.BinaryExpression);
      return;
    case K.PrefixUnaryExpression:
    case K.PostfixUnaryExpression: {
      const u = n as ts.PrefixUnaryExpression;
      if (isUpdate(u.operator)) {
        targetParts(f, u.operand);
        f.read(skipOuter(u.operand));
        f.effectOf(u);
        f.assign(skipOuter(u.operand), [u.operand]);
        return;
      }
      expr(f, u.operand);
      f.effectOf(u);
      return;
    }
    case K.DeleteExpression:
      targetParts(f, (n as ts.DeleteExpression).expression);
      f.effectOf(n);
      return;
    case K.AwaitExpression:
    case K.YieldExpression: {
      const operand = (n as ts.AwaitExpression).expression as ts.Expression | undefined;
      if (operand !== undefined) expr(f, operand);
      f.effectOf(n);
      return;
    }
    case K.ClassExpression:
      f.effectOf(n);
      return;
    case K.Decorator:
      expr(f, (n as ts.Decorator).expression);
      f.effectOf(n);
      return;
    case K.ComputedPropertyName:
      expr(f, (n as ts.ComputedPropertyName).expression);
      return;
    default:
      throw new GiveUp(`expression kind ${ts.SyntaxKind[n.kind]}`);
  }
}

function objectLiteral(f: Flow, o: ts.ObjectLiteralExpression): void {
  const cx = f.reads.cx;
  for (const p of o.properties) {
    const name = (p as { name?: ts.Node }).name;
    if (name !== undefined && ts.isComputedPropertyName(name)) {
      expr(f, name.expression);
      if (!cx.primitive(name.expression)) f.apply({ vars: [], names: [], anyMember: false, elements: false, targets: [TO_PRIMITIVE] });
    }
    if (ts.isPropertyAssignment(p)) expr(f, p.initializer);
    else if (ts.isShorthandPropertyAssignment(p)) {
      if (p.objectAssignmentInitializer !== undefined) throw new GiveUp("a shorthand default outside a pattern");
      expr(f, p.name);
    } else if (ts.isSpreadAssignment(p)) expr(f, p);
    else if (!ts.isMethodDeclaration(p) && !ts.isGetAccessorDeclaration(p) && !ts.isSetAccessorDeclaration(p)) {
      throw new GiveUp(`object member kind ${ts.SyntaxKind[(p as ts.Node).kind]}`);
    }
  }
}

/** The binary operators by which TypeScript narrows one operand by the
 * other's type. */
const NARROWING_COMPARISONS = new Set<ts.SyntaxKind>([
  K.EqualsEqualsToken,
  K.EqualsEqualsEqualsToken,
  K.ExclamationEqualsToken,
  K.ExclamationEqualsEqualsToken,
  K.InstanceOfKeyword,
  K.InKeyword,
]);

function binary(f: Flow, b: ts.BinaryExpression): void {
  const op = b.operatorToken.kind;
  if (op === K.AmpersandAmpersandToken || op === K.BarBarToken || op === K.QuestionQuestionToken) {
    expr(f, b.left);
    const s = f.snapshot();
    expr(f, b.right);
    f.joinIn(s);
    return;
  }
  if (op === K.CommaToken) {
    expr(f, b.left);
    expr(f, b.right);
    return;
  }
  if (!isAssignmentOperator(op)) {
    expr(f, b.left);
    expr(f, b.right);
    f.effectOf(b);
    if (NARROWING_COMPARISONS.has(op)) f.compared([b]);
    return;
  }
  const target = skipOuter(b.left);
  if (op === K.EqualsToken && (ts.isObjectLiteralExpression(target) || ts.isArrayLiteralExpression(target))) {
    // Destructuring: the source, then the pattern's targets and defaults,
    // with the pattern's getters, iteration and writes on both sides.
    expr(f, b.right);
    f.effectOf(b);
    patternParts(f, target);
    f.effectOf(b);
    assignPattern(f, target, b);
    return;
  }
  targetParts(f, b.left);
  if (op === K.EqualsToken) {
    expr(f, b.right);
    f.effectOf(b);
    f.assign(target, [b.right]);
    return;
  }
  f.read(target);
  if (op === K.AmpersandAmpersandEqualsToken || op === K.BarBarEqualsToken || op === K.QuestionQuestionEqualsToken) {
    f.effectOf(b);
    const s = f.snapshot();
    expr(f, b.right);
    f.effectOf(b);
    f.assign(target, [b]);
    f.joinIn(s);
    return;
  }
  expr(f, b.right);
  f.effectOf(b);
  f.assign(target, [b]);
}

/** The parts of an assignment target evaluated before the value: a
 * member's object and key. */
export function targetParts(f: Flow, target: ts.Node): void {
  const t = skipOuter(target);
  if (ts.isPropertyAccessExpression(t)) expr(f, t.expression);
  else if (ts.isElementAccessExpression(t)) {
    expr(f, t.expression);
    expr(f, t.argumentExpression);
  } else if (!ts.isIdentifier(t)) throw new GiveUp(`assignment target kind ${ts.SyntaxKind[t.kind]}`);
}

/** A destructuring assignment pattern's own evaluation: computed keys,
 * targets' objects, defaults (which run only when the value is
 * undefined). */
function patternParts(f: Flow, p: ts.Node): void {
  const t = skipOuter(p);
  if (ts.isArrayLiteralExpression(t)) {
    for (const el of t.elements) {
      if (ts.isOmittedExpression(el)) continue;
      patternParts(f, ts.isSpreadElement(el) ? el.expression : el);
    }
    return;
  }
  if (ts.isObjectLiteralExpression(t)) {
    for (const prop of t.properties) {
      if (ts.isSpreadAssignment(prop)) patternParts(f, prop.expression);
      else if (ts.isPropertyAssignment(prop)) {
        if (ts.isComputedPropertyName(prop.name)) expr(f, prop.name.expression);
        patternParts(f, prop.initializer);
      } else if (ts.isShorthandPropertyAssignment(prop)) {
        if (prop.objectAssignmentInitializer !== undefined) withDefault(f, prop.objectAssignmentInitializer);
      } else throw new GiveUp(`pattern member kind ${ts.SyntaxKind[prop.kind]}`);
    }
    return;
  }
  if (ts.isBinaryExpression(t) && t.operatorToken.kind === K.EqualsToken) {
    patternParts(f, t.left);
    withDefault(f, t.right);
    return;
  }
  targetParts(f, t);
}

/** A default value: evaluated only on one path. */
export function withDefault(f: Flow, value: ts.Expression): void {
  const s = f.snapshot();
  expr(f, value);
  f.joinIn(s);
}

/** Every reference a destructuring assignment pattern writes is now its
 * assigned value: part of `whole`'s source, or a default in the pattern. */
function assignPattern(f: Flow, p: ts.Node, whole: ts.BinaryExpression): void {
  const t = skipOuter(p);
  if (ts.isArrayLiteralExpression(t)) {
    for (const el of t.elements) if (!ts.isOmittedExpression(el)) assignPattern(f, ts.isSpreadElement(el) ? el.expression : el, whole);
  } else if (ts.isObjectLiteralExpression(t)) {
    for (const prop of t.properties) {
      if (ts.isSpreadAssignment(prop)) assignPattern(f, prop.expression, whole);
      else if (ts.isPropertyAssignment(prop)) assignPattern(f, prop.initializer, whole);
      else if (ts.isShorthandPropertyAssignment(prop)) f.assign(prop.name, [whole]);
    }
  } else if (ts.isBinaryExpression(t) && t.operatorToken.kind === K.EqualsToken) assignPattern(f, t.left, whole);
  else f.assign(t, [whole]);
}

