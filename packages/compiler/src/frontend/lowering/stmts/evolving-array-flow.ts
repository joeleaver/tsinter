/* Where a read of an evolving-array binding may FLOW (evolving-array.ts).
 *
 * The binding becomes a static `E[]` only if nothing can see the object as
 * another type, store a value of another type into it, or leave holes in
 * it. Each read is held to an allowlist, and anything off the list keeps
 * the declaration's checked-dynamic array, which is develop's behavior
 * (Joe's ruling 1, 2026-12-11: narrow the rule to bindings that flow into
 * a typed slot). A read is:
 *
 *  - "slot": it hands the array to code that takes exactly `E[]` (or
 *    `readonly E[]`): an annotated binding, field or return of that type,
 *    or an argument whose callee's own implementation declares that
 *    parameter type (a function declaration with a body, a `const`-bound
 *    arrow or function expression, a constructor) or `Iterable<T>` (the
 *    per-call-site instance of iterable-params.ts binds it to `E[]`
 *    itself). An overload signature, a method (an override may take
 *    `any[]`), a function-typed value or a `let`-bound function is not
 *    enough: the body that runs may declare the parameter wider.
 *  - "inert": it hands the array on nowhere: an element read by a
 *    numeric index (a string key may name a method); a member read on
 *    the allowlist below, each one the static array lowers (a callback
 *    method only with an inline arrow that has no parameter for the
 *    array; a method returning the array itself only with its result
 *    discarded); for…of; a spread; an untagged template span (a tag
 *    receives the value itself); `typeof`; an equality operand; a `console` method's
 *    argument; an unannotated alias, whose own references are held to the
 *    same rules.
 *  - false: anything else.
 *
 * The rule applies only when every read is "slot" or "inert" and at least
 * one is "slot": a binding no typed slot sees keeps develop's array. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { type IrType, typeEquals } from "../../../ir/nodes.js";
import { PoisonError } from "../lower-errors.js";
import { isLibIterableType } from "../calls/iterable-params.js";

export type Flow = "slot" | "inert" | false;

/** Members that return something other than the array (or nothing). The
 * mutators among them keep the array dense and store only what tsc checks
 * against `E` (an alias is declared `E[]` itself; on the binding, push and
 * unshift are the evolving stores, held to the element type). */
const INERT_MEMBERS = new Set([
  "length", "join", "at", "slice", "concat", "toReversed", "toSorted", "toSpliced", "with",
  "push", "unshift", "pop", "shift", "splice",
]);
/** Methods that return the receiver itself: inert only when the result is discarded. */
const SELF_RETURNING = new Set(["reverse", "sort", "fill", "copyWithin"]);
/** Callback methods: how many leading callback parameters do NOT see the
 * array (the next one is the array itself). */
const CALLBACK_SAFE_PARAMS = new Map([
  ["forEach", 2], ["map", 2], ["filter", 2], ["some", 2], ["every", 2], ["find", 2], ["findIndex", 2],
  ["findLast", 2], ["findLastIndex", 2], ["flatMap", 2], ["reduce", 3], ["reduceRight", 3],
]);

export function irOf(L: Lowerer, t: ts.Type): IrType | null {
  try {
    return L.mapTypeOf(t);
  } catch (e) {
    if (!(e instanceof PoisonError)) throw e;
    return null;
  }
}

/** Where the read `n` of the evolved array (type `ir`) flows; `seen` holds
 * the aliases already checked. */
export function readFlow(L: Lowerer, n: ts.Identifier, ir: IrType, seen: Set<ts.Symbol>): Flow {
  let e: ts.Expression = n;
  while (ts.isParenthesizedExpression(e.parent) || ts.isNonNullExpression(e.parent)) e = e.parent;
  const p = e.parent;
  // an element read by a numeric index (a string key may name a method: `xs["reverse"]()`)
  if (ts.isElementAccessExpression(p) && p.expression === e) {
    const k = L.checker.getTypeAtLocation(p.argumentExpression);
    return !isWriteTarget(p) && (k.flags & ts.TypeFlags.NumberLike) !== 0 ? "inert" : false;
  }
  if (ts.isPropertyAccessExpression(p) && p.expression === e) return memberFlow(p);
  if (ts.isForOfStatement(p) && p.expression === e) return "inert";
  if (ts.isSpreadElement(p) || ts.isTypeOfExpression(p)) return "inert";
  // a template span stringifies the array, unless a tag receives it as a value
  if (ts.isTemplateSpan(p)) return ts.isTaggedTemplateExpression(p.parent.parent) ? false : "inert";
  if (ts.isBinaryExpression(p)) {
    const k = p.operatorToken.kind;
    if (k === ts.SyntaxKind.EqualsEqualsEqualsToken || k === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
        k === ts.SyntaxKind.EqualsEqualsToken || k === ts.SyntaxKind.ExclamationEqualsToken) return "inert";
    return false;
  }
  if (ts.isVariableDeclaration(p) && p.initializer === e) {
    if (p.type === undefined) return ts.isIdentifier(p.name) ? aliasFlow(L, p.name, ir, seen) : "inert";
    return exactSlot(L, L.checker.getTypeAtLocation(p.type), ir);
  }
  if (ts.isCallExpression(p) || ts.isNewExpression(p)) {
    return p.expression !== e && (p.arguments ?? []).some((a) => a === e) ? argumentFlow(L, p, e, ir) : false;
  }
  if (ts.isReturnStatement(p) && p.expression === e) {
    let fn: ts.Node | undefined = p.parent;
    while (fn !== undefined && !ts.isFunctionLike(fn)) fn = fn.parent;
    if (fn === undefined || !(ts.isFunctionDeclaration(fn) || ts.isFunctionExpression(fn) || ts.isArrowFunction(fn) || ts.isMethodDeclaration(fn))) return false;
    return fn.type !== undefined && !fn.asteriskToken && !isAsync(fn) ? exactSlot(L, L.checker.getTypeAtLocation(fn.type), ir) : false;
  }
  if (ts.isPropertyAssignment(p) && p.initializer === e) {
    // a field of an object literal whose type states the field exactly
    const ctx = L.checker.getContextualType(e);
    return ctx === undefined ? false : exactSlot(L, ctx, ir);
  }
  return false;
}

function isAsync(fn: ts.SignatureDeclaration): boolean {
  return ts.canHaveModifiers(fn) && (ts.getModifiers(fn) ?? []).some((m) => m.kind === ts.SyntaxKind.AsyncKeyword);
}

function exactSlot(L: Lowerer, t: ts.Type, ir: IrType): Flow {
  const want = irOf(L, t);
  return want !== null && typeEquals(want, ir) ? "slot" : false;
}

/** A member use `p` (`xs.name…`) of the array. */
function memberFlow(p: ts.PropertyAccessExpression): Flow {
  const name = p.name.text;
  if (isWriteTarget(p)) return false;
  if (name === "length") return "inert";
  const call = p.parent;
  if (!ts.isCallExpression(call) || call.expression !== p) return false; // a method taken as a value
  if (INERT_MEMBERS.has(name)) return "inert";
  // the static array lowers these without a `fromIndex` only
  if ((name === "indexOf" || name === "includes") && call.arguments.length === 1) return "inert";
  if (SELF_RETURNING.has(name)) return ts.isExpressionStatement(call.parent) ? "inert" : false;
  const safe = CALLBACK_SAFE_PARAMS.get(name);
  if (safe === undefined) return false;
  const cb = call.arguments[0];
  if (cb === undefined || !ts.isArrowFunction(cb)) return false;
  return cb.parameters.length <= safe && !cb.parameters.some((q) => q.dotDotDotToken) ? "inert" : false;
}

/** The array passed as argument `e` of `call`. */
function argumentFlow(L: Lowerer, call: ts.CallExpression | ts.NewExpression, e: ts.Expression, ir: IrType): Flow {
  // a console method prints and keeps nothing
  const callee = call.expression;
  if (ts.isCallExpression(call) && ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === "console") {
    const csym = L.checker.getSymbolAtLocation(callee.expression);
    return csym !== undefined && L.checker.declarationsOf(csym).some((d) => L.isStdlibFile(d.getSourceFile())) ? "inert" : false;
  }
  const sig = L.checker.getResolvedSignature(call);
  const decl = sig ? L.checker.signatureDeclaration(sig) : undefined;
  if (decl === undefined || !isExactImplementation(decl)) return false;
  const idx = (call.arguments ?? []).findIndex((a) => a === e);
  // (After a spread the position is not the parameter's.)
  if ((call.arguments ?? []).slice(0, idx).some((a) => ts.isSpreadElement(a))) return false;
  const param = decl.parameters[idx];
  if (param === undefined || param.dotDotDotToken || param.type === undefined) return false;
  const pt = L.checker.getTypeAtLocation(param.type);
  if (isLibIterableType(L, pt)) return "slot";
  return exactSlot(L, pt, ir);
}

/** Is `decl` the body that runs for every call resolved to it? */
function isExactImplementation(decl: ts.Node): decl is ts.FunctionLikeDeclaration {
  if (ts.isFunctionDeclaration(decl) || ts.isConstructorDeclaration(decl)) return decl.body !== undefined;
  if (ts.isArrowFunction(decl) || ts.isFunctionExpression(decl)) {
    const v = decl.parent;
    return ts.isVariableDeclaration(v) && v.initializer === decl && v.type === undefined &&
      (ts.getCombinedNodeFlags(v) & ts.NodeFlags.Const) !== 0;
  }
  return false;
}

/** The flow of an unannotated alias `name` of the array: every reference
 * held to `readFlow`, "slot" if any of them is. */
function aliasFlow(L: Lowerer, name: ts.Identifier, ir: IrType, seen: Set<ts.Symbol>): Flow {
  const sym = L.checker.getSymbolAtLocation(name);
  if (sym === undefined) return false;
  if (seen.has(sym)) return "inert";
  seen.add(sym);
  let out: Flow = "inert";
  const visit = (n: ts.Node): void => {
    if (out === false) return;
    if (ts.isIdentifier(n) && n !== name && n.text === name.text && L.checker.getSymbolAtLocation(n) === sym) {
      const f = readFlow(L, n, ir, seen);
      if (f === false) out = false;
      else if (f === "slot") out = "slot";
      return;
    }
    n.forEachChild(visit);
  };
  name.getSourceFile().forEachChild(visit);
  return out;
}

/** Is element access or member `p` written (assigned, compound-assigned,
 * incremented, deleted, or a destructuring/for…of target)? */
export function isWriteTarget(p: ts.Expression): boolean {
  let e: ts.Node = p;
  for (;;) {
    const q = e.parent;
    if (ts.isParenthesizedExpression(q) || ts.isNonNullExpression(q)) {
      e = q;
      continue;
    }
    if (ts.isBinaryExpression(q) && q.left === e) {
      const k = q.operatorToken.kind;
      return k >= ts.SyntaxKind.FirstAssignment && k <= ts.SyntaxKind.LastAssignment;
    }
    if (ts.isPrefixUnaryExpression(q) || ts.isPostfixUnaryExpression(q)) {
      return q.operator === ts.SyntaxKind.PlusPlusToken || q.operator === ts.SyntaxKind.MinusMinusToken;
    }
    if (ts.isDeleteExpression(q)) return true;
    if ((ts.isForOfStatement(q) || ts.isForInStatement(q)) && q.initializer === e) return true;
    // inside a pattern: climb to see whether it is a destructuring target
    if (ts.isArrayLiteralExpression(q) || ts.isObjectLiteralExpression(q) || ts.isSpreadElement(q) ||
        ts.isSpreadAssignment(q) || (ts.isPropertyAssignment(q) && q.initializer === e)) {
      e = q;
      continue;
    }
    return false;
  }
}
