/* FORWARDED members (sole-member.ts, SEMANTICS.md S173): a generic interface
 * member for which the one object literal only names a generic function,
 *
 *   interface Api { pick<T>(x: T): T }
 *   const pick = <T,>(x: T): T => x;
 *   const api: Api = { get pick() { return pick; } };    // or `pick: pick`, `{ pick }`
 *
 * The function stands at the top of a file, so it has no variables of its
 * own, and a call of the member is a call of the function
 * (lowering/calls/forwarded-member.ts). */
import * as ts from "../ts7/adapter.js";
import { isJsSourceFile } from "../program.js";

export type ForwardedFn = ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression;

/** What `prop` names as its value: `m: f`, `{ f }` or `get m() { return f; }`. */
export function namedValue(prop: ts.ObjectLiteralElementLike): { readonly name: ts.Expression | ts.ShorthandPropertyAssignment; readonly getter: boolean } | null {
  if (ts.isPropertyAssignment(prop)) return { name: prop.initializer, getter: false };
  if (ts.isShorthandPropertyAssignment(prop)) return { name: prop, getter: false };
  if (!ts.isGetAccessorDeclaration(prop) || prop.body?.statements.length !== 1) return null;
  const only = prop.body.statements[0]!;
  return ts.isReturnStatement(only) && only.expression !== undefined ? { name: only.expression, getter: true } : null;
}

/** The variable or function that `e` names, or undefined. */
export function namedSymbol(checker: ts.TypeChecker, e: ts.Expression | ts.ShorthandPropertyAssignment): ts.Symbol | undefined {
  let x: ts.Node = e;
  while (ts.isParenthesizedExpression(x)) x = x.expression;
  if (!ts.isIdentifier(x) && !ts.isShorthandPropertyAssignment(x)) return undefined;
  const symbol = ts.isIdentifier(x) ? checker.getSymbolAtLocation(x) : checker.getShorthandAssignmentValueSymbol(x);
  return symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(symbol) : symbol;
}

/** The generic function at the top of a file that `e` names: a declaration
 * without overloads, or what a `const` is given. Null for any other, and for
 * one that is async, a generator, or takes rest parameters or a `this`. */
export function genericFunction(checker: ts.TypeChecker, e: ts.Expression | ts.ShorthandPropertyAssignment): ForwardedFn | null {
  const symbol = namedSymbol(checker, e);
  const decls = symbol === undefined ? [] : checker.declarationsOf(symbol);
  const d = decls[0];
  if (d === undefined || decls.length !== 1 || isJsSourceFile(d.getSourceFile())) return null;
  let fn: ts.Node | undefined = d;
  if (ts.isVariableDeclaration(d)) {
    const list = d.parent;
    if (!ts.isVariableDeclarationList(list) || (list.flags & ts.NodeFlags.Const) === 0 || !ts.isVariableStatement(list.parent) || !ts.isSourceFile(list.parent.parent)) return null;
    fn = d.initializer;
    while (fn !== undefined && ts.isParenthesizedExpression(fn)) fn = fn.expression;
    if (fn === undefined || !(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) return null;
  } else if (!ts.isFunctionDeclaration(d) || d.body === undefined || !ts.isSourceFile(d.parent)) {
    return null;
  }
  const f = fn as ForwardedFn;
  if ((f.typeParameters?.length ?? 0) === 0 || f.asteriskToken !== undefined || (f.modifiers ?? []).some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) return null;
  return f.parameters.some((p) => p.dotDotDotToken !== undefined || (ts.isIdentifier(p.name) && p.name.text === "this")) ? null : f;
}

type Pairs = Map<ts.Symbol, ts.Symbol>;

/** Do the types `a` and `b` say the same, each type parameter of `pairs` in
 * `a` standing for its partner in `b`? Two such types are one type at every
 * call. A `false` proves nothing. (A `typeof x` may say what `x` was narrowed
 * to where it stands.) */
function sameWritten(checker: ts.TypeChecker, a: ts.Node | undefined, b: ts.Node | undefined, pairs: Pairs): boolean {
  if (a === undefined || b === undefined) return a === b;
  if (a.kind !== b.kind || a.kind === ts.SyntaxKind.ImportType || a.kind === ts.SyntaxKind.TypeQuery || a.kind === ts.SyntaxKind.ThisType) return false;
  if (ts.isIdentifier(a) && ts.isIdentifier(b)) return sameName(checker, a, b, pairs);
  const [as, bs] = [a, b].map((n) => {
    const children: ts.Node[] = [];
    ts.forEachChild(n, (c) => void children.push(c));
    return children;
  }) as [ts.Node[], ts.Node[]];
  if (as.length !== bs.length) return false;
  if (as.length === 0) return a.getText() === b.getText();
  // (`keyof T[]` and `readonly T[]`: the operator is no child.)
  if ((a as ts.TypeOperatorNode).operator !== (b as ts.TypeOperatorNode).operator) return false;
  return as.every((c, i) => sameWritten(checker, c, bs[i], pairs));
}

function sameName(checker: ts.TypeChecker, a: ts.Identifier, b: ts.Identifier, pairs: Pairs): boolean {
  const [sa, sb] = [a, b].map((n) => {
    const s = checker.getSymbolAtLocation(n);
    return s !== undefined && (s.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(s) : s;
  });
  if (sa === undefined || sb === undefined) return false;
  if (sa === sb) return true;
  // (`[K in keyof T]`: the type declares K itself.)
  if (ts.isTypeParameterDeclaration(a.parent) && a.parent.name === a && ts.isTypeParameterDeclaration(b.parent) && b.parent.name === b) pairs.set(sa, sb);
  if (pairs.has(sa)) return pairs.get(sa) === sb;
  // (A member or a parameter that each of the two writes.)
  const declares = (n: ts.Identifier): boolean => (ts.isPropertySignature(n.parent) || ts.isParameter(n.parent)) && n.parent.name === n;
  return declares(a) && declares(b) && a.text === b.text;
}

/** How the interface's signature `asked` and that of `fn` go together, their
 * type parameters paired by position. "same": both say the same types.
 * "differ": the types at a call decide. Null: `fn` may count on more than
 * the interface promises. */
export function pairSignatures(checker: ts.TypeChecker, asked: ts.SignatureDeclaration, fn: ForwardedFn): "same" | "differ" | null {
  const [as, fs] = [asked.typeParameters ?? [], fn.typeParameters ?? []];
  if (as.length !== fs.length) return null;
  const pairs: Pairs = new Map();
  for (const [i, f] of fs.entries()) {
    const [from, to] = [checker.getSymbolAtLocation(f.name), checker.getSymbolAtLocation(as[i]!.name)];
    if (from === undefined || to === undefined) return null;
    pairs.set(from, to);
  }
  if (fs.some((f, i) => f.constraint !== undefined && !sameWritten(checker, f.constraint, as[i]!.constraint, pairs))) return null;
  const same = fn.type !== undefined && fn.parameters.length === asked.parameters.length && sameWritten(checker, fn.type, asked.type, pairs) &&
    fn.parameters.every((p, i) => {
      const to = asked.parameters[i]!;
      return to.dotDotDotToken === undefined && (to.questionToken !== undefined) === (p.questionToken !== undefined || p.initializer !== undefined) && p.type !== undefined && sameWritten(checker, p.type, to.type, pairs);
    });
  return same ? "same" : "differ";
}
