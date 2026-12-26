/* Exits: the FRESH rule — is an island value entering a typed composite
 * slot built right there and held by nothing else, so its copy is
 * unobservable (exitIsFresh, fnReturnsFresh, fnReturnsFreshArray)? */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { JSVAL, type IrType } from "../../../ir/nodes.js";
import { isTypedComposite } from "./shared.js";

/* ── exits: the FRESH rule ───────────────────────────────────────────── */

const ARRAY_BUILDERS = new Set([
  "map", "filter", "slice", "concat", "flat", "flatMap", "toSorted", "toReversed", "toSpliced", "with",
]);

const RECEIVER_RETURNING = new Set(["sort", "reverse", "fill", "copyWithin"]);

export function unwrapTs(e: ts.Expression): ts.Expression {
  let n = e;
  while (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) || ts.isSatisfiesExpression(n)) {
    n = n.expression;
  }
  return n;
}

/** The composite parts of `t` whose ELEMENTS / FIELDS are themselves
 * typed composites (a copy of their container would share them). */
export function partsShared(L: Lowerer, t: IrType): boolean {
  if (t.kind === "array") return isTypedComposite(L, t.elem);
  if (t.kind === "record") {
    const s = L.shapes.get(t.shapeId);
    return !s || s.fields.some((f) => isTypedComposite(L, f.type)) || (s.indexValue !== undefined && isTypedComposite(L, s.indexValue));
  }
  if (t.kind === "union") return (L.unions.get(t.unionId)?.arms ?? []).some((a) => partsShared(L, a));
  return false;
}

function elemType(L: Lowerer, t: IrType): IrType | null {
  if (t.kind === "array") return t.elem;
  if (t.kind === "union") {
    const arms = (L.unions.get(t.unionId)?.arms ?? []).filter((a) => a.kind === "array");
    return arms.length === 1 ? (arms[0] as IrType & { kind: "array" }).elem : null;
  }
  return null;
}

function fieldType(L: Lowerer, t: IrType, name: string): IrType | null {
  const recs = t.kind === "record" ? [t] : t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? []).filter((a) => a.kind === "record") : [];
  if (recs.length !== 1) return null;
  const s = L.shapes.get((recs[0] as IrType & { kind: "record" }).shapeId);
  const f = s?.fields.find((x) => x.name === name);
  return f ? f.type : s?.indexValue ?? null;
}

/* Freshness is proven by PROVENANCE, never by spelling (surfaces/provenance.ts's
 * rule): a callee counts only when its resolved symbol is the standard
 * library's own, on a receiver whose static type is the builtin itself,
 * and a user function only when it cannot be replaced or overridden. */

/** Every declaration of `sym` is the standard library's (a user
 * declaration MERGING with a lib global — a script-scope
 * `function structuredClone` — disqualifies it). */
function pureStd(L: Lowerer, sym: ts.Symbol | undefined): boolean {
  if (!sym) return false;
  const decls = L.checker.declarationsOf(sym);
  return decls.length > 0 && decls.some((d) => L.isStdlibFile(d.getSourceFile())) && decls.every((d) =>
    L.isStdlibFile(d.getSourceFile()) || d.getSourceFile().isDeclarationFile ||
    !((ts.isFunctionDeclaration(d) && d.body !== undefined) || (ts.isVariableDeclaration(d) && d.initializer !== undefined) ||
      ts.isClassDeclaration(d) || ts.isMethodDeclaration(d)));
}

/** `<obj>.<member>(...)` where `<obj>` IS the standard-library global, or
 * a call through a constant that names it (types/static-alias.ts). */
export function isStdCall(L: Lowerer, e: ts.CallExpression, obj: string, member: string): boolean {
  const c = e.expression;
  const alias = e.questionDotToken === undefined ? L.staticAliases.ofCallee(c) : null;
  if (alias !== null) return alias.owner === obj && alias.member === member;
  return ts.isPropertyAccessExpression(c) && L.stdlibGlobalMember(c, obj) === member &&
    pureStd(L, L.checker.getSymbolAtLocation(c.name));
}

/** A method call whose resolved method symbol is the standard library's
 * own declaration (not an own property, an override or a user type's). */
function stdMethod(L: Lowerer, callee: ts.PropertyAccessExpression): boolean {
  return !callee.questionDotToken && pureStd(L, L.checker.getSymbolAtLocation(callee.name));
}

/** The receiver's static type is the builtin Array (or a tuple) itself —
 * never `any`, never a user subclass. */
function builtinArrayReceiver(L: Lowerer, e: ts.Expression): boolean {
  const t = L.typeOf(e);
  if ((t.flags & ts.TypeFlags.Any) !== 0) return false;
  return L.checker.isArrayType(t) || L.checker.isTupleType(t);
}

/** The user function a call can only ever reach — a function
 * declaration (TypeScript forbids reassigning one) or a `const` binding of
 * a function literal; never a method (overridable), a `let`, a
 * parameter, an async function or a generator. */
function fixedUserFunction(L: Lowerer, e: ts.CallExpression): ts.FunctionLikeDeclaration | null {
  if (!ts.isIdentifier(e.expression)) return null;
  const sym = L.resolveValueSymbol(e.expression);
  const decl = sym ? L.checker.valueDeclarationOf(sym) : undefined;
  if (!decl || decl.getSourceFile().isDeclarationFile) return null;
  let fn: ts.FunctionLikeDeclaration | null = null;
  if (ts.isFunctionDeclaration(decl) && decl.body) fn = decl;
  else if (ts.isVariableDeclaration(decl) && decl.initializer && ts.isVariableDeclarationList(decl.parent) &&
      (decl.parent.flags & ts.NodeFlags.Const) !== 0) {
    const init = unwrapTs(decl.initializer);
    if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) fn = init;
  }
  if (!fn) return null;
  if ((ts.getModifiers(fn) ?? []).some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) return null;
  if ((fn as { asteriskToken?: unknown }).asteriskToken) return null;
  return fn;
}

/** Is the island value `node` evaluates to FRESH — built right here and
 * held by nothing else, at every level a copy into `t` would rebuild?
 * When in doubt: not fresh. */
export function exitIsFresh(L: Lowerer, node: ts.Expression, t: IrType, seen: Set<ts.Node> = new Set()): boolean {
  if (!isTypedComposite(L, t)) return true;
  const n = unwrapTs(node);
  if (seen.has(n)) return false;
  seen.add(n);
  if (ts.isCallExpression(n)) {
    if (n.questionDotToken) return false;
    if (isStdCall(L, n, "JSON", "parse") && n.arguments.length === 1) return true;
    if (ts.isIdentifier(n.expression) && L.isStdlibGlobal(n.expression, "structuredClone") &&
        pureStd(L, L.checker.getSymbolAtLocation(n.expression))) return true;
    if (isStdCall(L, n, "Object", "keys")) return true;
    // `Object.assign({}, ...sources)`: a fresh empty target taking the
    // sources' own members — fresh when no member is a typed composite.
    if (isStdCall(L, n, "Object", "assign") && n.arguments.length >= 1 && !partsShared(L, t)) {
      const target = unwrapTs(n.arguments[0]!);
      if (ts.isObjectLiteralExpression(target) && target.properties.length === 0) return true;
      // A literal target is as fresh as the literal itself: nothing else
      // holds it, and the sources' members land on it (U1a).
      if (ts.isObjectLiteralExpression(target) && exitIsFresh(L, target, t, seen)) return true;
    }
    if (isStdCall(L, n, "Array", "from") || isStdCall(L, n, "Object", "values") || isStdCall(L, n, "Object", "entries")) {
      return n.arguments.length === 1 && !partsShared(L, t);
    }
    const callee = n.expression;
    if (ts.isPropertyAccessExpression(callee) && stdMethod(L, callee) && builtinArrayReceiver(L, callee.expression)) {
      const m = callee.name.text;
      if (ARRAY_BUILDERS.has(m)) {
        if (!partsShared(L, t)) return true;
        // A map whose literal callback returns fresh parts.
        const cb = n.arguments[0] ? unwrapTs(n.arguments[0]) : undefined;
        const et = elemType(L, t);
        if (m === "map" && cb && et && (ts.isArrowFunction(cb) || ts.isFunctionExpression(cb))) {
          return returnsFresh(L, cb, et, seen);
        }
        return false;
      }
      // The in-place methods answer their receiver: fresh exactly when it
      // is (`xs.slice().sort(...)`).
      if (RECEIVER_RETURNING.has(m)) return exitIsFresh(L, callee.expression, t, seen);
      return false;
    }
    if (ts.isPropertyAccessExpression(callee) && stdMethod(L, callee) &&
        (callee.name.text === "split" || callee.name.text === "match") &&
        (L.typeOf(callee.expression).flags & ts.TypeFlags.StringLike) !== 0) {
      return true;
    }
    // A user function that cannot be replaced, every return of which is
    // fresh.
    const fn = fixedUserFunction(L, n);
    return fn !== null && returnsFresh(L, fn, t, seen);
  }
  if (ts.isArrayLiteralExpression(n)) {
    const et = elemType(L, t);
    return n.elements.every((el) => {
      if (ts.isOmittedExpression(el)) return true;
      if (ts.isSpreadElement(el)) return et !== null && !isTypedComposite(L, et);
      return et === null ? !isTypedComposite(L, L.mapTypeOf(L.typeOf(el)) ?? JSVAL) : exitIsFresh(L, el, et, seen);
    });
  }
  if (ts.isObjectLiteralExpression(n)) {
    return n.properties.every((p) => {
      if (ts.isPropertyAssignment(p)) {
        const ft = fieldType(L, t, p.name.getText().replace(/^["']|["']$/g, ""));
        return ft === null ? false : exitIsFresh(L, p.initializer, ft, seen);
      }
      if (ts.isShorthandPropertyAssignment(p)) {
        const ft = fieldType(L, t, p.name.getText());
        return ft !== null && !isTypedComposite(L, ft);
      }
      if (ts.isSpreadAssignment(p)) return !partsShared(L, t);
      return false;
    });
  }
  // `await response.json()` on the standard library's own Response /
  // Request: a fresh parse of the body, like JSON.parse.
  if (ts.isAwaitExpression(n)) {
    const c = unwrapTs(n.expression);
    if (ts.isCallExpression(c) && ts.isPropertyAccessExpression(c.expression) && c.expression.name.text === "json" &&
        stdMethod(L, c.expression)) {
      const recvSym = L.typeOf(c.expression.expression).getSymbol();
      if (pureStd(L, recvSym) && (recvSym!.name === "Response" || recvSym!.name === "Request")) return true;
    }
    return false;
  }
  if (ts.isConditionalExpression(n)) return exitIsFresh(L, n.whenTrue, t, seen) && exitIsFresh(L, n.whenFalse, t, seen);
  if (ts.isBinaryExpression(n) && (n.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
      n.operatorToken.kind === ts.SyntaxKind.BarBarToken)) {
    return exitIsFresh(L, n.left, t, seen) && exitIsFresh(L, n.right, t, seen);
  }
  return false;
}

/** Is the ARRAY `node` builds a fresh container (its elements may be
 * shared): a literal, or a standard Array-building method on a builtin
 * array. Lifted into the island, such a value is a fresh island array of
 * its elements' views — Node's own answer. */
function arrayContainerFresh(L: Lowerer, node: ts.Expression): boolean {
  const n = unwrapTs(node);
  if (ts.isArrayLiteralExpression(n)) return true;
  if (ts.isConditionalExpression(n)) return arrayContainerFresh(L, n.whenTrue) && arrayContainerFresh(L, n.whenFalse);
  if (!ts.isCallExpression(n) || n.questionDotToken) return false;
  if (isStdCall(L, n, "Array", "from") || isStdCall(L, n, "Object", "values")) return true;
  const callee = n.expression;
  if (ts.isPropertyAccessExpression(callee) && stdMethod(L, callee) && builtinArrayReceiver(L, callee.expression)) {
    if (ARRAY_BUILDERS.has(callee.name.text)) return true;
    if (RECEIVER_RETURNING.has(callee.name.text)) return arrayContainerFresh(L, callee.expression);
  }
  return false;
}

/** Every return of the array-returning function `fn` builds a fresh
 * container (arrayContainerFresh). */
export function fnReturnsFreshArray(fn: ts.Node, L: Lowerer): boolean {
  const body = (fn as { body?: ts.Node }).body;
  if (!body) return false;
  if (ts.isExpression(body)) return arrayContainerFresh(L, body);
  const rets: ts.Expression[] = [];
  let bare = false;
  // Iterative (walkPreorder): a thousands-deep expression in the body
  // must not overflow the JS stack.
  ts.walkPreorder(body, (x) => {
    if (x !== body && ts.isFunctionLike(x)) return "skip";
    if (ts.isReturnStatement(x)) {
      if (x.expression) rets.push(x.expression);
      else bare = true;
    }
    return undefined;
  });
  return !bare && rets.length > 0 && rets.every((r) => arrayContainerFresh(L, r));
}

/** Every return of the function `fn` is fresh (exitIsFresh's rules). */
export function fnReturnsFresh(L: Lowerer, fn: ts.Node, t: IrType): boolean {
  return returnsFresh(L, fn, t, new Set());
}

function returnsFresh(L: Lowerer, fn: ts.Node, t: IrType, seen: Set<ts.Node>): boolean {
  const body = (fn as { body?: ts.Node }).body;
  if (!body) return false;
  if (ts.isExpression(body)) return exitIsFresh(L, body, t, seen);
  const rets: ts.Expression[] = [];
  let bare = false;
  // Iterative (walkPreorder): a thousands-deep expression in the body
  // must not overflow the JS stack.
  ts.walkPreorder(body, (x) => {
    if (x !== body && ts.isFunctionLike(x)) return "skip";
    if (ts.isReturnStatement(x)) {
      if (x.expression) rets.push(x.expression);
      else bare = true;
    }
    return undefined;
  });
  return !bare && rets.length > 0 && rets.every((r) => exitIsFresh(L, r, t, seen));
}
