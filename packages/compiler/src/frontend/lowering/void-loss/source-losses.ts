/* The void check's reading of the source: the places where TypeScript lets
 * a value other than undefined into a type the compiler takes for void.
 * TypeScript has few such doors: a function that returns something where
 * `=> void` is expected (L1), an `any`, also one a function gives (L3, and
 * L4 into a type parameter that is void in some instance), a value cast to `never` (G2), a type
 * predicate (G3) and a constructor's `return` (G7). A type that hides a
 * function's void parameter (G5) is noted apart, in `hidden`. */
import * as ts from "../../ts7/adapter.js";
import { locOf } from "../../program.js";
import type { SrcLoc } from "../../../ir/nodes.js";
import { holdsAny, holdsOpen, holdsVoid, isVoidish, isOpen, meets } from "./void-types.js";

/** `rule`: the kind of loss, by the names SEMANTICS.md S172 gives them. */
export interface VoidLoss { rule: "L1" | "L2" | "L3" | "L4" | "L7" | "G2" | "G3" | "G4" | "G5" | "G7" | "G8"; loc: SrcLoc; reason: string }

export const locKey = (loc: SrcLoc): string => `${loc.file}:${loc.start}:${loc.end}`;

export interface SourceLosses {
  losses: VoidLoss[];
  /** The function literals whose result Node throws away (locKey). */
  excused: Set<string>;
  /** Every function the program writes, with the parameters it declares. */
  declared: Map<string, number>;
  /** The places where a function with a void parameter becomes one whose
   * callers may give that parameter a value. Losses only in a module that
   * has a function known to lose it (ir-losses.ts). */
  hidden: VoidLoss[];
}

/** Library functions that throw their callback's result away. */
const DROPS_RESULT = new Set(["forEach", "setTimeout", "setInterval", "setImmediate", "queueMicrotask", "nextTick"]);

/** Node's types, TypeScript's library, and this compiler's edition of them. */
const LIBRARY_FILE = /[\\/]@types[\\/]node[\\/]|(^|[\\/])lib\.[\w.]+\.d\.ts$|[\\/]ambient[\\/]scriptc[\w-]*\.d\.ts$/;

function unwrapped(e: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
  return e;
}

/** `e` without the casts around it (`f as unknown`). */
function uncast(e: ts.Expression): ts.Expression {
  const x = unwrapped(e);
  return ts.isAsExpression(x) || ts.isTypeAssertion(x) || ts.isNonNullExpression(x) ? uncast(x.expression) : x;
}

/** The expressions whose value is `e`'s. */
function valuesOf(e: ts.Expression): ts.Expression[] {
  const x = unwrapped(e);
  if (ts.isConditionalExpression(x)) return [...valuesOf(x.whenTrue), ...valuesOf(x.whenFalse)];
  if (ts.isBinaryExpression(x)) {
    switch (x.operatorToken.kind) {
      case ts.SyntaxKind.CommaToken:
        return valuesOf(x.right);
      case ts.SyntaxKind.BarBarToken:
      case ts.SyntaxKind.AmpersandAmpersandToken:
      case ts.SyntaxKind.QuestionQuestionToken:
        return [...valuesOf(x.left), ...valuesOf(x.right)];
    }
  }
  return [x];
}

/** What `node`'s own `return`s answer, or its concise body. */
function returnedBy(node: ts.Node): ts.Expression[] {
  if (ts.isArrowFunction(node) && !ts.isBlock(node.body)) return [node.body];
  const out: ts.Expression[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isFunctionLike(n) || ts.isClassDeclaration(n) || ts.isClassExpression(n)) return;
    if (ts.isReturnStatement(n) && n.expression !== undefined) out.push(n.expression);
    ts.forEachChild(n, visit);
  };
  ts.forEachChild(node, visit);
  return out;
}

export function sourceLosses(files: readonly ts.SourceFile[], checker: ts.TypeChecker): SourceLosses {
  const losses: VoidLoss[] = [];
  const excused = new Set<string>();
  const declared = new Map<string, number>();
  const ownMembers = new Set<string>();
  const intoParameter: ts.Node[] = [];
  const hidden: VoidLoss[] = [];
  /** What the excused literals return: thrown away, so in no place. */
  const thrownAway = new Set<ts.Node>();
  let voidInstance = false;
  const lose = (rule: VoidLoss["rule"], node: ts.Node, reason: string): void => void losses.push({ rule, loc: locOf(node), reason });

  /** A value TypeScript calls `never`: cast to it, or `null!`. */
  const forged = (e: ts.Expression): boolean =>
    (ts.isAsExpression(e) || ts.isTypeAssertion(e) || ts.isNonNullExpression(e)) && (checker.getTypeAtLocation(e).flags & ts.TypeFlags.Never) !== 0;

  /** The types a function written at `node` is expected to have. */
  const expected = (node: ts.Node): readonly ts.Signature[] => {
    let type: ts.Type | undefined;
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) type = checker.getContextualType(node);
    else if (node.parent !== undefined && ts.isObjectLiteralExpression(node.parent) && ts.isMethodDeclaration(node)) {
      const object = checker.getContextualType(node.parent);
      const parts = object === undefined ? [] : object.isUnionType() ? object.getTypes() : [object];
      const name = node.name;
      return parts.flatMap((p) => {
        const member = ts.isIdentifier(name) || ts.isStringLiteral(name) ? checker.getPropertyOfType(p, name.text) : undefined;
        const types = member !== undefined ? [checker.getTypeOfSymbol(member)] : checker.getIndexInfosOfType(p).map((i) => i.valueType);
        return types.flatMap(signaturesOf);
      });
    }
    return type === undefined ? [] : signaturesOf(type);
  };
  const signaturesOf = (t: ts.Type): readonly ts.Signature[] => (t.isUnionType() ? t.getTypes() : [t]).flatMap((p) => [...checker.getCallSignatures(p)]);

  const isExcused = (node: ts.Node): boolean => {
    if (!ts.isArrowFunction(node) && !(ts.isFunctionExpression(node) && node.name === undefined)) return false;
    const call = node.parent;
    if ((!ts.isCallExpression(call) && !ts.isNewExpression(call)) || call.arguments?.[0] !== node) return false;
    const callee = call.expression;
    const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : ts.isIdentifier(callee) ? callee.text : "";
    if (ownMembers.has(name) || !(ts.isNewExpression(call) ? name === "Promise" : DROPS_RESULT.has(name))) return false;
    const signature = checker.getResolvedSignature(call);
    const file = signature === undefined ? undefined : checker.signatureDeclaration(signature)?.getSourceFile();
    return file !== undefined && file.isDeclarationFile && LIBRARY_FILE.test(file.fileName);
  };

  const checkFunction = (node: ts.SignatureDeclaration): void => {
    declared.set(locKey(locOf(node)), node.parameters.filter((p) => !(ts.isIdentifier(p.name) && p.name.text === "this")).length);
    if (node.type !== undefined && ts.isTypePredicateNode(node.type)) {
      const to = node.type.type;
      if (to !== undefined && holdsVoid(checker, checker.getTypeFromTypeNode(to))) lose("G3", node.type, "a type predicate may call any value void");
      return;
    }
    if (ts.isConstructorDeclaration(node)) {
      for (const e of returnedBy(node)) lose("G7", e, "what a constructor returns is lost");
      return;
    }
    if (!("body" in node) || node.body === undefined) return;
    if (isExcused(node)) {
      excused.add(locKey(locOf(node)));
      for (const e of returnedBy(node).flatMap((r) => [r, ...valuesOf(r)])) thrownAway.add(e);
      return;
    }
    const signature = checker.getSignatureFromDeclaration(node);
    const own = signature === undefined ? undefined : checker.getReturnTypeOfSignature(signature);
    const places = expected(node).map((s) => checker.getReturnTypeOfSignature(s));
    const voidPlace = places.some(isVoidish);
    // An async function or a generator gives its promise or generator.
    const isAsync = own !== undefined && ts.getModifiers(node as ts.FunctionExpression)?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) === true;
    if (voidPlace && (isAsync || ("asteriskToken" in node && node.asteriskToken !== undefined))) lose("L1", node, "this function's result would be lost: its type says it returns nothing");
    const gives = isAsync ? checker.getAwaitedType(own) : own;
    if (!voidPlace && (gives === undefined || !isVoidish(gives))) return;
    for (const e of returnedBy(node).flatMap(valuesOf)) {
      const given = checker.getTypeAtLocation(e);
      const type = isAsync ? (checker.getAwaitedType(given) ?? given) : given;
      if (forged(e)) lose("G2", e, "a value cast to 'never' would be lost");
      else if (!isVoidish(type)) lose("L1", e, "this function's result would be lost: its type says it returns nothing; use braces");
    }
  };

  /** A function (or a value that holds one) of type `from` where a `to` is
   * expected: an `any` it gives, or gives a callback, is a value in a place
   * of `to`'s type, though no expression of that place holds it. */
  const checkFunctionType = (node: ts.Node, from: ts.Type, to: ts.Type): void => {
    const anyInto = (holds: typeof holdsVoid): boolean =>
      meets(checker, from, to, (a, b) => (a.flags & ts.TypeFlags.Any) !== 0 && (b.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) === 0 && holds(checker, b));
    if (anyInto(holdsVoid)) lose("L3", node, `an 'any' this function gives would be lost in a place of type '${checker.typeToString(to)}'`);
    else if (anyInto(holdsOpen)) intoParameter.push(node);
  };

  /** Whether a function of type `from` has a void parameter that `to` gives a value. */
  const checkParameters = (node: ts.Node, from: ts.Type, to: ts.Type): void => {
    if (meets(checker, from, to, (a, b, argument) => argument && isVoidish(b) && !isVoidish(a))) {
      hidden.push({ rule: "G5", loc: locOf(node), reason: `an argument would be lost: a function whose parameter's type is void is used as '${checker.typeToString(to)}'` });
    }
  };

  /** An `any`, or a value cast to `never`, in a place of another type. */
  const checkValue = (e: ts.Expression): void => {
    if (thrownAway.has(e)) return;
    const never = forged(e);
    const given = checker.getTypeAtLocation(e);
    const place = checker.getContextualType(e);
    if (place === undefined || (place.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0) return;
    checkParameters(e, given, place);
    if (!never && !holdsAny(checker, given)) {
      if (!excused.has(locKey(locOf(e)))) checkFunctionType(e, given, place);
      return;
    }
    if (holdsVoid(checker, place)) lose(never ? "G2" : "L3", e, `${never ? "a value cast to 'never'" : "an 'any'"} would be lost in a place of type '${checker.typeToString(place)}'`);
    else if (holdsOpen(checker, place)) intoParameter.push(e);
  };

  const checkCast = (e: ts.AsExpression | ts.TypeAssertion): void => {
    const to = checker.getTypeFromTypeNode(e.type);
    if ((to.flags & ts.TypeFlags.Never) !== 0) return;
    const from = checker.getTypeAtLocation(e.expression);
    checkParameters(e, checker.getTypeAtLocation(uncast(e.expression)), to);
    if (holdsVoid(checker, to) && !holdsVoid(checker, from)) lose("L3", e, `a value cast to '${checker.typeToString(to)}' would be lost`);
    else if (holdsAny(checker, from) && holdsOpen(checker, to)) intoParameter.push(e);
    else checkFunctionType(e, from, to);
  };

  /** Whether a use of one of the program's generics makes a type parameter
   * void: a type argument it names, or a void its own types do not have. */
  const checkInstance = (node: ts.Node): void => {
    if (voidInstance) return;
    if ("typeArguments" in node && Array.isArray(node.typeArguments) && (node.typeArguments as ts.TypeNode[]).some((t) => holdsVoid(checker, checker.getTypeFromTypeNode(t)))) voidInstance = true;
    if (ts.isNewExpression(node) && ownClass(node) && holdsVoid(checker, checker.getTypeAtLocation(node))) voidInstance = true;
    if (!ts.isCallExpression(node)) return;
    const signature = checker.getResolvedSignature(node);
    const decl = signature === undefined ? undefined : checker.signatureDeclaration(signature);
    if (signature === undefined || decl === undefined || decl.getSourceFile().isDeclarationFile || !("typeParameters" in decl) || decl.typeParameters === undefined) return;
    const written = checker.getSignatureFromDeclaration(decl);
    const [asWritten, asCalled] = [written, signature].map((s) => (s === undefined ? [] : [checker.getReturnTypeOfSignature(s), ...s.getParameters().map((p) => checker.getTypeOfSymbol(p))]));
    // (Either way round: `meets` turns a callback's parameters. A void the
    // signature itself writes, as in `on<T>(f: (x: T) => void): void`, is
    // none.)
    const parameterIsVoid = (a: ts.Type, b: ts.Type): boolean =>
      [[a, b], [b, a]].some(([p, is]) => isOpen(p!) && (holdsVoid(checker, is!) || signaturesOf(is!).some((s) => holdsVoid(checker, checker.getReturnTypeOfSignature(s)))));
    if (asWritten!.some((t, i) => asCalled![i] !== undefined && meets(checker, t, asCalled![i], parameterIsVoid))) voidInstance = true;
    // One the call says nothing of is its default, or its constraint.
    if ((decl.typeParameters as readonly ts.TypeParameterDeclaration[] | undefined)?.some((p) => [p.defaultType, p.constraint].some((t) => t !== undefined && holdsVoid(checker, checker.getTypeFromTypeNode(t))))) voidInstance = true;
  };
  const ownClass = (node: ts.NewExpression): boolean => {
    const symbol = checker.getTypeAtLocation(node).getSymbol();
    return symbol !== undefined && checker.declarationsOf(symbol).some((d) => !d.getSourceFile().isDeclarationFile);
  };

  /** `[v] = anys` and `for (v of anys)` have no expected type to read. */
  const checkTargets = (target: ts.Node): void => {
    if ((ts.isIdentifier(target) || ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target)) && holdsVoid(checker, checker.getTypeAtLocation(target))) lose("L3", target, "a value taken apart into a void place would be lost");
    else ts.forEachChild(target, checkTargets);
  };

  /** Every node under the files; `visit` answers false to stay out of one. */
  const visitAll = (visit: (n: ts.Node) => boolean): void => {
    const go = (n: ts.Node): void => {
      if (visit(n)) ts.forEachChild(n, go);
    };
    files.forEach(go);
  };
  visitAll((n) => {
    if ("name" in n && n.name !== undefined && !ts.isPropertyAccessExpression(n)) ownMembers.add((n.name as ts.Node).getText());
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(n.left)) ownMembers.add(n.left.name.text);
    return !ts.isTypeNode(n) && !ts.isImportDeclaration(n);
  });
  visitAll((n) => {
    if (ts.isTypeNode(n) && !ts.isExpressionWithTypeArguments(n)) {
      const types = (t: ts.Node): void => {
        checkInstance(t);
        ts.forEachChild(t, types);
      };
      types(n);
      return false;
    }
    if (ts.isFunctionLike(n)) checkFunction(n as ts.SignatureDeclaration);
    if (ts.isAsExpression(n) || ts.isTypeAssertion(n)) checkCast(n);
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && (ts.isArrayLiteralExpression(n.left) || ts.isObjectLiteralExpression(n.left))) checkTargets(n.left);
    if (ts.isForOfStatement(n) && !ts.isVariableDeclarationList(n.initializer)) checkTargets(n.initializer);
    checkInstance(n);
    const isName = n.parent !== undefined && "name" in n.parent && n.parent.name === n && !ts.isShorthandPropertyAssignment(n.parent);
    if (ts.isExpression(n) && !isName) checkValue(n);
    return true;
  });
  if (voidInstance) for (const e of intoParameter) lose("L4", e, "an 'any' goes into a type parameter that is void in some use");
  return { losses, excused, declared, hidden };
}
