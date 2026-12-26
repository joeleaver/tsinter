/* Void parameters of function types (SEMANTICS.md S172, V1). The type
 * mapping drops one (types/map-type-callable.ts): a caller through such a
 * type passes nothing on, and a value JavaScript would pass is lost. So a
 * lowering with closed slots is not taken where the mapping dropped one,
 * whatever functions enter the type. The mapping is the only place that
 * drops them, and tells `VoidParameters` of each.
 *
 * Two types keep theirs, since no function in them loses a value:
 *   - the `resolve` a promise's executor is given. The compiled one asks its
 *     caller when the program runs (backend/wasm/assembler/promise/
 *     void-resolve.ts);
 *   - the callback a `then` takes. The compiler's own asks too, and one of
 *     the program's is let in only where it is seen to take nothing.
 * That holds for the parameter itself, not for its type elsewhere: a place
 * that borrows the type (`typeof resolve`, `Parameters<...>`) could hold any
 * function. The mapping says whether it met the type in its parameter, and
 * `misplaced` looks at every expression that has the type or goes into it. */
import * as ts from "../../ts7/adapter.js";
import { bodyReadsArgumentsLocal } from "../../types/type-queries.js";
import { isVoidish } from "./void-types.js";

type Lose = (node: ts.Node, reason: string) => void;
type FunctionLiteral = ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration;

const BORROWED = "a place takes its type from a promise's 'resolve' or a callback of 'then', and a value given to a function in it would be lost; write the type out, as '() => void'";
const CALLBACK = "a value given to this callback of 'then' could be lost; pass a function without parameters, written here, declared by name or bound to a 'const'";

const skipOut = (n: ts.Node): ts.Node => (ts.isParenthesizedExpression(n) || ts.isNonNullExpression(n) || ts.isSatisfiesExpression(n) ? skipOut(n.expression) : n);

const isThen = (host: ts.Node): boolean => {
  const named = ts.isMethodSignatureDeclaration(host) || ts.isMethodDeclaration(host) ? host : host.parent;
  return "name" in named && named.name !== undefined && ts.isIdentifier(named.name as ts.Node) && (named.name as ts.Identifier).text === "then";
};

const inPromiseLibrary = (n: ts.Node, name: string): boolean => {
  let up: ts.Node = n;
  while (up.parent !== undefined && !ts.isInterfaceDeclaration(up)) up = up.parent;
  return ts.isInterfaceDeclaration(up) && up.name.text === name && up.getSourceFile().isDeclarationFile;
};

/** The parameter whose written type is the function type that declares
 * `voidParameter`, if it is one of the two kinds that keep theirs. */
function ownerOf(voidParameter: ts.Node | undefined): ts.ParameterDeclaration | null {
  if (voidParameter === undefined || !ts.isFunctionTypeNode(voidParameter.parent)) return null;
  let up: ts.Node = voidParameter.parent.parent;
  while (ts.isParenthesizedTypeNode(up) || ts.isUnionTypeNode(up)) up = up.parent;
  if (!ts.isParameter(up) || !("parameters" in up.parent) || (up.parent.parameters as readonly ts.Node[])[0] !== up) return null;
  return isThen(up.parent) || inPromiseLibrary(up, "PromiseConstructor") ? up : null;
}

export class VoidParameters {
  private readonly dropped = new Map<ts.Symbol, { fn: ts.Type; borrowed: boolean }>();

  /** The mapping dropped `parameter` of the function type `fn`. `inside` is
   * the parameter whose type it was mapping, if any; `alone`: was `fn` itself
   * asked for, and not a type that holds it? */
  drop(parameter: ts.Symbol, fn: ts.Type, inside: ts.Symbol | undefined, alone: boolean, checker: ts.TypeChecker): void {
    const owner = ownerOf(checker.valueDeclarationOf(parameter));
    if (owner !== null && (alone || (inside !== undefined && checker.valueDeclarationOf(inside) === owner))) return;
    if (!this.dropped.has(parameter)) this.dropped.set(parameter, { fn, borrowed: owner !== null });
  }

  /** Every type that lost a void parameter, and every misplaced function. */
  losses(files: readonly ts.SourceFile[], checker: ts.TypeChecker, lose: Lose): void {
    for (const [parameter, { fn, borrowed }] of this.dropped) {
      const decl = checker.valueDeclarationOf(parameter);
      const written = decl !== undefined && files.includes(decl.getSourceFile());
      const at = written ? decl.parent : (firstUse(files, checker, parameter) ?? files[0]!);
      if (borrowed) lose(at, BORROWED);
      else if (written && "body" in decl.parent && decl.parent.body !== undefined) lose(at, dropIt(parameter.name));
      else lose(at, `a value given to a function of type '${checker.typeToString(fn)}' would be lost, since '${parameter.name}' is void${written ? `; write '${without(checker, fn)}' instead` : ` (the type comes from a library's declarations and can't be changed in the program; '${without(checker, fn)}' is the same type without the parameter)`}`);
    }
    misplaced(files, checker, lose);
  }
}

const dropIt = (name: string): string => `this function has a parameter '${name}' of type void, and a value given for it would be lost; drop the parameter`;

/** `fn` as text, without its void parameters. */
function without(checker: ts.TypeChecker, fn: ts.Type): string {
  const sig = checker.getCallSignatures(fn)[0]!;
  const kept = sig.getParameters().map((p) => [p.name, checker.getTypeOfSymbol(p)] as const).filter(([, t]) => !isVoidish(t));
  return `(${kept.map(([name, t]) => `${name}: ${checker.typeToString(t)}`).join(", ")}) => ${checker.typeToString(checker.getReturnTypeOfSignature(sig))}`;
}

function everyExpression(files: readonly ts.SourceFile[], visit: (e: ts.Expression) => void): void {
  for (const file of files) ts.walkPreorder(file, (n) => {
    if (ts.isTypeNode(n) && !ts.isExpressionWithTypeArguments(n)) return "skip";
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) return "skip";
    const memberName = n.parent !== undefined && (ts.isPropertyAccessExpression(n.parent) || ts.isPropertyAssignment(n.parent)) && n.parent.name === n;
    if (ts.isExpression(n) && !memberName) visit(n);
    return undefined;
  });
}

/** The void parameters of the functions `t` stands for. */
const voidParametersOf = (checker: ts.TypeChecker, t: ts.Type | undefined): ts.Symbol[] =>
  t === undefined ? [] : (t.isUnionType() ? t.getTypes() : [t]).flatMap((p) => checker.getCallSignatures(p).flatMap((s) => s.getParameters().filter((v) => isVoidish(checker.getTypeOfSymbol(v)))));

function firstUse(files: readonly ts.SourceFile[], checker: ts.TypeChecker, parameter: ts.Symbol): ts.Node | null {
  const decl = checker.valueDeclarationOf(parameter);
  let found: ts.Node | null = null;
  everyExpression(files, (e) => {
    if (found === null && [checker.getContextualType(e), checker.getTypeAtLocation(e)].some((t) => voidParametersOf(checker, t).some((p) => p === parameter || (decl !== undefined && checker.valueDeclarationOf(p) === decl)))) found = e;
  });
  return found;
}

/** The first function literal with a void parameter: other rules refuse it
 * too, and do not say why. */
export function voidLiteral(files: readonly ts.SourceFile[], checker: ts.TypeChecker, lose: Lose): void {
  everyExpression(files, (e) => {
    if (!ts.isArrowFunction(e) && !ts.isFunctionExpression(e)) return;
    const lost = e.parameters.find((p) => ts.isIdentifier(p.name) && p.name.text !== "this" && isVoidish(checker.getTypeAtLocation(p.name)));
    if (lost !== undefined) lose(e, dropIt(lost.name.getText()));
  });
}

/** Expressions of an excepted type that are not its parameter, and functions
 * that go into one unseen. */
function misplaced(files: readonly ts.SourceFile[], checker: ts.TypeChecker, lose: Lose): void {
  const excepted = (t: ts.Type | undefined): boolean => voidParametersOf(checker, t).some((p) => ownerOf(checker.valueDeclarationOf(p)) !== null);
  const symbolOf = (e: ts.Expression): ts.Symbol | undefined => (ts.isShorthandPropertyAssignment(e.parent) ? checker.getShorthandAssignmentValueSymbol(e.parent) : checker.getSymbolAtLocation(e));

  /** Is `e` the first parameter of a `then`, or of an executor written in
   * `new Promise(...)`? */
  const isParameter = (e: ts.Expression): boolean => {
    const symbol = ts.isIdentifier(e) ? symbolOf(e) : undefined;
    const decl = symbol === undefined ? undefined : checker.valueDeclarationOf(symbol);
    if (decl === undefined || !ts.isParameter(decl) || (decl.parent as ts.SignatureDeclaration).parameters[0] !== decl) return false;
    const call = decl.parent.parent;
    return isThen(decl.parent) || (ts.isNewExpression(call) && call.arguments?.[0] === decl.parent && ts.isIdentifier(call.expression) && call.expression.text === "Promise");
  };
  const takesNothing = (fn: FunctionLiteral): boolean => fn.parameters.length === 0 && (ts.isArrowFunction(fn) || !bodyReadsArgumentsLocal(fn));
  const seenToTakeNothing = (e: ts.Expression): boolean => {
    if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return takesNothing(e);
    if (!ts.isIdentifier(e)) return false;
    const symbol = symbolOf(e);
    const decls = symbol === undefined ? [] : checker.declarationsOf(symbol);
    return decls.length > 0 && decls.every((d) => {
      if (ts.isFunctionDeclaration(d)) return takesNothing(d);
      if (!ts.isVariableDeclaration(d) || d.initializer === undefined || !ts.isVariableDeclarationList(d.parent) || (d.parent.flags & ts.NodeFlags.Const) === 0) return false;
      const init = skipOut(d.initializer);
      return (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) && takesNothing(init);
    });
  };
  /** The callback of a real promise's `then`: it gets what the promise
   * holds, and the rest of this check sees to it that this is undefined. */
  const ofPromise = (e: ts.Expression): boolean => {
    let arg: ts.Node = e;
    while (ts.isParenthesizedExpression(arg.parent) || ts.isConditionalExpression(arg.parent) || ts.isBinaryExpression(arg.parent)) arg = arg.parent;
    const call = arg.parent;
    if (!ts.isCallExpression(call) || call.arguments[0] !== arg || !ts.isPropertyAccessExpression(call.expression)) return false;
    const symbol = checker.getTypeAtLocation(call.expression.expression).getSymbol();
    return symbol?.name === "Promise" && checker.declarationsOf(symbol).every((d) => d.getSourceFile().isDeclarationFile);
  };
  everyExpression(files, (e) => {
    // (What these give, their parts do, and each part is looked at.)
    if (skipOut(e) !== e || ts.isConditionalExpression(e) || (ts.isBinaryExpression(e) && excepted(checker.getTypeAtLocation(e)))) return;
    if (isParameter(e)) return;
    if (excepted(checker.getTypeAtLocation(e))) return lose(e, BORROWED);
    if (!excepted(checker.getContextualType(e)) || e.kind === ts.SyntaxKind.NullKeyword || ofPromise(e)) return;
    if (ts.isIdentifier(e) && e.text === "undefined") return;
    if (!seenToTakeNothing(e)) lose(e, (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) && e.parameters.length > 0 ? dropIt(e.parameters[0]!.name.getText()) : CALLBACK);
  });
}
