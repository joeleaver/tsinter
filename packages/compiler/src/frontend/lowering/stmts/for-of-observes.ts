/* Can a program see a for-of close its iterator? Only when it cannot does
 * the loop keep its shortest form (lowerForOfGenerator).
 *
 * Closing a generator nobody else holds runs the `finally` blocks around
 * the yield it stands at, and closes the iterators of the for-of loops
 * around that yield. A generator made in the loop's head by calling a
 * known function whose body has neither shows nothing; nor does the
 * iterator of an iterable class whose `[Symbol.iterator]()` answers one of
 * those, an array's values(), or an iterator without a return(). Whatever
 * this cannot trace shows: a generator held in a variable is finished by
 * the close, and a later next() on it tells. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { ClassInfo } from "../classes/class-info.js";
import { mayHaveReturn } from "../classes/iterator-close.js";
import { findMethodOn } from "../classes/hierarchy.js";
import { isJsSourceFile } from "../../program.js";
import { stdlibTypeName } from "../../types/iterator-slot.js";

/** The lib's iterables: none of their iterators has a return() that does
 * anything. */
const LIB_ITERABLES = new Set([
  "Array", "ReadonlyArray", "Map", "ReadonlyMap", "Set", "ReadonlySet", "Uint8Array",
  "ArrayIterator", "MapIterator", "SetIterator", "StringIterator",
]);

/** Per function: whether closing a generator it made shows, and the
 * functions the present question has met (recursion adds nothing). */
const known = new WeakMap<Lowerer, { answers: Map<ts.Node, boolean>; asking: Set<ts.Node> }>();

/** Can closing the iterator a for-of over `iterable` opens be seen? */
export function closeShows(L: Lowerer, iterable: ts.Expression): boolean {
  const e = unwrapped(iterable);
  if (ts.isArrayLiteralExpression(e) || ts.isStringLiteralLike(e) || ts.isTemplateExpression(e)) return false;
  if (ts.isCallExpression(e)) {
    const fn = generatorCalled(L, e);
    if (fn !== null) return bodyShows(L, fn);
  }
  const t = L.checker.getTypeAtLocation(e);
  if ((t.flags & ts.TypeFlags.StringLike) !== 0) return false;
  const lib = stdlibTypeName(t, L.checker, (sf) => L.isStdlibFile(sf));
  if (lib !== null) return !LIB_ITERABLES.has(lib);
  const info = classOf(L, t);
  return info === null || classShows(L, info);
}

function unwrapped(e: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
  return e;
}

type GenFn = ts.FunctionDeclaration | ts.FunctionExpression | ts.MethodDeclaration;

const isGenerator = (n: ts.Node | undefined): n is GenFn =>
  n !== undefined && (ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isMethodDeclaration(n)) &&
  n.asteriskToken !== undefined && n.body !== undefined && !isJsSourceFile(n.getSourceFile());

/** The one generator function the call runs, or null. */
function generatorCalled(L: Lowerer, call: ts.CallExpression): GenFn | null {
  const callee = unwrapped(call.expression);
  if (ts.isIdentifier(callee)) {
    const sym = L.resolveValueSymbol(callee);
    const decl = sym ? L.checker.valueDeclarationOf(sym) : undefined;
    if (decl === undefined || L.checker.declarationsOf(sym!).length !== 1) return null;
    if (ts.isVariableDeclaration(decl)) {
      const isConst = (ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const) !== 0;
      const init = isConst && decl.initializer ? unwrapped(decl.initializer) : undefined;
      return isGenerator(init) ? init : null;
    }
    return ts.isFunctionDeclaration(decl) && isGenerator(decl) ? decl : null;
  }
  if (!ts.isPropertyAccessExpression(callee) || !ts.isIdentifier(callee.name)) return null;
  const info = classOf(L, L.checker.getTypeAtLocation(callee.expression));
  const name = callee.name.text;
  if (info === null || L.overrideBelow(info, name)) return null;
  const member = memberOf(findMethodOn(L, info, name)?.declarer, (n) => ts.isIdentifier(n) && n.text === name);
  return isGenerator(member) ? member : null;
}

/** The program's class whose instance type `t` is, or null. */
function classOf(L: Lowerer, t: ts.Type): ClassInfo | null {
  const sym = t.getSymbol();
  const decl = sym ? L.checker.valueDeclarationOf(sym) : undefined;
  if (decl === undefined || !(ts.isClassDeclaration(decl) || ts.isClassExpression(decl))) return null;
  // (A generic class has one entry per instance; they share the source.)
  for (const info of L.classes.values()) if (info.decl === decl) return info;
  return null;
}

function memberOf(info: ClassInfo | undefined, named: (n: ts.PropertyName) => boolean): ts.MethodDeclaration | undefined {
  for (const m of info?.decl?.members ?? []) {
    if (ts.isMethodDeclaration(m) && m.body !== undefined && named(m.name) && !hasStatic(m)) return m;
  }
  return undefined;
}

const hasStatic = (m: ts.MethodDeclaration): boolean => m.modifiers?.some((x) => x.kind === ts.SyntaxKind.StaticKeyword) === true;

function classShows(L: Lowerer, info: ClassInfo): boolean {
  if (L.overrideBelow(info, "sym:iterator")) return true;
  const method = memberOf(findMethodOn(L, info, "sym:iterator")?.declarer, (n) =>
    ts.isComputedPropertyName(n) && ts.isPropertyAccessExpression(n.expression) &&
    n.expression.name.text === "iterator" && ts.isIdentifier(n.expression.expression) && n.expression.expression.text === "Symbol");
  if (method === undefined || isJsSourceFile(method.getSourceFile())) return true;
  if (method.asteriskToken !== undefined) return bodyShows(L, method);
  return remember(L, method, () => anyOwn(method.body!, (n) =>
    ts.isReturnStatement(n) && (n.expression === undefined || returnedShows(L, unwrapped(n.expression)))));
}

/** Does the iterator `e`, which a `[Symbol.iterator]()` returns, have a
 * return() that shows? */
function returnedShows(L: Lowerer, e: ts.Expression): boolean {
  if (ts.isConditionalExpression(e)) return returnedShows(L, unwrapped(e.whenTrue)) || returnedShows(L, unwrapped(e.whenFalse));
  if (ts.isObjectLiteralExpression(e)) {
    return e.properties.some((p) => {
      const name = ts.isSpreadAssignment(p) ? undefined : p.name;
      if (name === undefined || ts.isComputedPropertyName(name)) return true;
      return !(ts.isIdentifier(name) || ts.isStringLiteralLike(name)) || name.text === "return";
    });
  }
  if (ts.isCallExpression(e)) {
    const fn = generatorCalled(L, e);
    if (fn !== null) return bodyShows(L, fn);
  }
  const t = L.checker.getTypeAtLocation(e);
  const info = classOf(L, t);
  if (info !== null) return mayHaveReturn(L, info);
  return stdlibTypeName(t, L.checker, (sf) => L.isStdlibFile(sf)) !== "ArrayIterator";
}

/** Does closing a fresh generator of `fn` show? `yield*` counts only over a
 * dynamic value: over any other the close does not reach the delegate
 * (SEMANTICS.md S039), and has to count here once it does. */
function bodyShows(L: Lowerer, fn: GenFn): boolean {
  return remember(L, fn, () => anyOwn(fn.body!, (n) => {
    if (ts.isTryStatement(n)) return n.finallyBlock !== undefined;
    if (ts.isVariableDeclarationList(n)) return (n.flags & ts.NodeFlags.Using) === ts.NodeFlags.Using;
    if (ts.isForOfStatement(n)) return n.awaitModifier !== undefined || closeShows(L, n.expression);
    if (ts.isYieldExpression(n) && n.asteriskToken !== undefined && n.expression !== undefined) {
      return (L.checker.getTypeAtLocation(n.expression).flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0;
    }
    return false;
  }));
}

/** Is `is` true of a node of `root` that runs in the same function? */
function anyOwn(root: ts.Node, is: (n: ts.Node) => boolean): boolean {
  const visit = (n: ts.Node): boolean =>
    !(ts.isFunctionLike(n) || ts.isClassDeclaration(n) || ts.isClassExpression(n)) && (is(n) || (ts.forEachChild(n, (c) => visit(c) || undefined) ?? false));
  return visit(root);
}

/** `shows()` for the function `fn`, kept. One function's yes is that of
 * every function whose question asked it, so a no at the end of the first
 * question holds for all it asked; after a yes, those still open are asked
 * again when met. */
function remember(L: Lowerer, fn: ts.Node, shows: () => boolean): boolean {
  let k = known.get(L);
  if (k === undefined) known.set(L, (k = { answers: new Map(), asking: new Set() }));
  const had = k.answers.get(fn);
  if (had !== undefined) return had;
  if (k.asking.has(fn)) return false;
  const first = k.asking.size === 0;
  k.asking.add(fn);
  const answer = shows();
  if (answer) k.answers.set(fn, true);
  if (first) {
    if (!answer) for (const f of k.asking) k.answers.set(f, false);
    k.asking.clear();
  }
  return answer;
}
