/* The type of the list a borrowed `[].slice.call(x)` answers (GH #961).
 *
 * The checker types the call by its receiver: `[]` is `never[]`, so the
 * list, and whatever is computed from it (an element, a callback's
 * parameter, a mapped list, a function's result), is typed from `never`,
 * which maps to a number none of those values is. `Array.prototype` is
 * `any[]`, and the same calls spelled with it are typed right. So in a
 * program with such a call `never` maps as `any` does
 * (TypeMapperCtx.neverIsAny), and Lowerer.typeOf answers `any[]` where the
 * checker says `never[]`.
 *
 * What `never` leaves no trace of is a list of one kind joined with it:
 * `x ? [].slice.call(x) : [0]` is `number[]`. Those places are found before
 * anything lowers, in the JavaScript sources, for `any[]` spelled either
 * way: `rets`, the functions whose result it is, and `syms`, the bindings.
 * They hold the dynamic value. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { DYN, type IrType } from "../../../ir/nodes.js";
import { isJsSourceFileName } from "../../shared.js";
import { neverTaintedJsType } from "../binding-types.js";
import { borrowedMethodOf } from "../calls/borrowed-array-method.js";
import { walk } from "./es5-analysis.js";
import { strip } from "./shared.js";

export interface BorrowedLists {
  /** The calls: `[].slice.call(x)` and its other spellings. */
  calls: Set<ts.Node>;
  /** The functions returning such a list where the checker inferred a list
   * of one kind. */
  rets: Set<ts.Node>;
  /** The bindings assigned one likewise (`var a = [1]; a = [].slice.call(x)`). */
  syms: Set<ts.Symbol>;
  /** The checker's `any[]`. */
  anyList: ts.Type;
}

/** (A method of a class keeps its type: an override must match it.) */
type Returning = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction | ts.MethodDeclaration;

function isReturning(n: ts.Node | undefined): n is Returning {
  return n !== undefined && (ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) ||
    (ts.isMethodDeclaration(n) && ts.isObjectLiteralExpression(n.parent)));
}

/** Does a comment before `n` give it a type (`@type`, `@returns`)? The
 * program's own claim stays. */
function documented(n: ts.Node, tag: RegExp): boolean {
  let at = n;
  while (at.parent !== undefined && !ts.isSourceFile(at.parent) && !ts.isBlock(at.parent) && !ts.isClassDeclaration(at.parent) && !ts.isClassExpression(at.parent)) at = at.parent;
  const text = at.getSourceFile().text;
  return tag.test(text.slice(at.pos, at.getStart()));
}

/** The expressions one of which gives `e` its value, or null. */
function choices(e: ts.Expression): readonly ts.Expression[] | null {
  if (ts.isConditionalExpression(e)) return [e.whenTrue, e.whenFalse];
  if (!ts.isBinaryExpression(e)) return null;
  switch (e.operatorToken.kind) {
    case ts.SyntaxKind.BarBarToken:
    case ts.SyntaxKind.QuestionQuestionToken:
    case ts.SyntaxKind.AmpersandAmpersandToken:
      return [e.left, e.right];
    case ts.SyntaxKind.CommaToken:
    case ts.SyntaxKind.EqualsToken:
      return [e.right];
    default:
      return null;
  }
}

/** The checker's type of `Array.prototype`, `any[]`, found from a type of
 * any list (`call`'s): the interface and the constructor share a symbol. */
function anyListType(L: Lowerer, call: ts.Node): ts.Type | null {
  const ctor = L.checker.getTypeAtLocation(call).getSymbol();
  if (ctor === undefined) return null;
  const proto = L.checker.getPropertyOfType(L.checker.getTypeOfSymbol(ctor), "prototype");
  const t = proto === undefined ? undefined : L.checker.getTypeOfSymbol(proto);
  return t !== undefined && L.checker.isArrayType(t) ? t : null;
}

const jsFilesOf = (files: readonly ts.SourceFile[]): ts.SourceFile[] =>
  files.filter((f) => !f.isDeclarationFile && isJsSourceFileName(f.fileName));

/** The program's borrowed slices, or null without one. Asked before
 * anything maps a type. */
export function findBorrowedSlices(L: Lowerer, files: readonly ts.SourceFile[]): BorrowedLists | null {
  const calls = new Set<ts.Node>();
  for (const sf of jsFilesOf(files)) {
    if (!sf.text.includes("slice")) continue;
    walk(sf, (n) => {
      if (ts.isCallExpression(n) && borrowedMethodOf(L, n) === "slice") calls.add(n);
      return true;
    });
  }
  const [first] = calls;
  const anyList = first === undefined ? null : anyListType(L, first);
  return anyList === null ? null : { calls, rets: new Set(), syms: new Set(), anyList };
}

/** Fills `info.rets` and `info.syms`. */
export function followBorrowedLists(L: Lowerer, files: readonly ts.SourceFile[], info: BorrowedLists): void {
  const js = jsFilesOf(files);
  const assigned = new Map<ts.Symbol, ts.Expression[]>();
  const returned = new Map<Returning, ts.Expression[]>();
  const add = <K>(m: Map<K, ts.Expression[]>, k: K | undefined, v: ts.Expression): void => {
    if (k === undefined) return;
    const l = m.get(k);
    if (l === undefined) m.set(k, [v]);
    else l.push(v);
  };
  for (const sf of js) {
    walk(sf, (n) => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer !== undefined) {
        add(assigned, L.checker.getSymbolAtLocation(n.name), n.initializer);
      } else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(strip(n.left))) {
        add(assigned, L.checker.getSymbolAtLocation(strip(n.left)), n.right);
      } else if (ts.isReturnStatement(n) && n.expression !== undefined) {
        let fn: ts.Node | undefined = n.parent;
        while (fn !== undefined && !ts.isFunctionLike(fn)) fn = fn.parent;
        if (isReturning(fn)) add(returned, fn, n.expression);
      } else if (ts.isArrowFunction(n) && !ts.isBlock(n.body)) {
        add(returned, n, n.body);
      }
      return true;
    });
  }
  /** The bindings and functions whose value may be such a list. */
  const held = new Set<ts.Symbol>();
  const returning = new Set<ts.Node>();
  /** May the value of `e` be a borrowed call's list? */
  const carries = (e: ts.Expression): boolean => {
    const x = strip(e);
    const of = choices(x);
    if (of !== null) return of.some(carries);
    if (ts.isAwaitExpression(x)) return carriesAwaited(x.expression);
    if (ts.isIdentifier(x)) {
      const s = L.checker.getSymbolAtLocation(x);
      return s !== undefined && held.has(s);
    }
    return ts.isCallExpression(x) && (info.calls.has(x) || calleeIn(L, returning, x) === "list");
  };
  /** ... or may what it settles to? */
  const carriesAwaited = (e: ts.Expression): boolean => {
    const x = strip(e);
    return carries(x) || (ts.isCallExpression(x) && calleeIn(L, returning, x) === "promise");
  };
  /** Did the checker infer a list of one kind for it, or a choice with one? */
  const oneKind = (node: ts.Node, t: ts.Type): boolean => {
    if (neverTaintedJsType(L, node, t)) return false;
    const mapped = L.mapTypeOf(t);
    return mapped !== null && (mapped.kind === "array" || mapped.kind === "union") && !L.nestsJsval(mapped);
  };
  for (let changed = true; changed;) {
    changed = false;
    for (const [s, values] of assigned) {
      if (held.has(s) || !values.some(carries)) continue;
      held.add(s);
      changed = true;
      const d = L.checker.valueDeclarationOf(s);
      if (d === undefined || !ts.isVariableDeclaration(d) || documented(d, /@type\b/)) continue;
      if (oneKind(d, L.checker.getTypeAtLocation(d.name))) info.syms.add(s);
    }
    for (const [fn, values] of returned) {
      if (returning.has(fn) || fn.type !== undefined || fn.asteriskToken !== undefined || 
          !values.some(isAsync(fn) ? carriesAwaited : carries)) continue;
      if (documented(fn, /@(returns?|type)\b/)) continue;
      const sig = L.checker.getSignatureFromDeclaration(fn);
      if (sig === undefined) continue;
      let t = L.checker.getReturnTypeOfSignature(sig);
      if (isAsync(fn)) t = L.checker.getAwaitedType(t) ?? t;
      returning.add(fn);
      changed = true;
      if (oneKind(fn, t)) info.rets.add(fn);
    }
  }
}

function isAsync(fn: Returning): boolean {
  return fn.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) === true;
}

/** What a call of a function in `fns` answers: the list, or a promise of
 * it. Null for a call of any other function. */
function calleeIn(L: Lowerer, fns: ReadonlySet<ts.Node>, call: ts.CallExpression): "list" | "promise" | null {
  if (fns.size === 0) return null;
  const sig = L.checker.getResolvedSignature(call);
  const d = sig === undefined ? undefined : L.checker.signatureDeclaration(sig);
  if (d === undefined || !fns.has(d)) return null;
  return isAsync(d as Returning) ? "promise" : "list";
}

/** The result type of a function in `rets`: the dynamic value, or the
 * promise of it. Null for every other function. */
export function borrowedResultType(L: Lowerer, fn: ts.Node): IrType | null {
  if (L.borrowedLists === null || !L.borrowedLists.rets.has(fn)) return null;
  return isAsync(fn as Returning) ? { kind: "promise", inner: DYN } : DYN;
}

/** Lowerer.typeOf's answer where the checker's is made of `never`, or of
 * the one kind a borrowed list was joined with. */
export function borrowedTypeOf(L: Lowerer, info: BorrowedLists, node: ts.Node): ts.Type | null {
  if (!isJsSourceFileName(node.getSourceFile().fileName)) return null;
  if (ts.isIdentifier(node) && info.syms.size > 0) {
    const s = L.checker.getSymbolAtLocation(node);
    if (s !== undefined && info.syms.has(s)) return info.anyList;
  }
  if (!ts.isExpression(node)) return null;
  if (joined(L, info, node)) return info.anyList;
  const t = L.checker.getTypeAtLocation(node);
  if ((t.flags & ts.TypeFlags.Never) !== 0) {
    // (A call that never returns has no value.)
    return ts.isIdentifier(node) || ts.isElementAccessExpression(node) ? L.checker.getAnyType() : null;
  }
  if (!L.checker.isArrayType(t)) return null;
  const [elem] = L.checker.getTypeArguments(t as ts.TypeReference);
  return elem !== undefined && (elem.flags & ts.TypeFlags.Never) !== 0 ? info.anyList : null;
}

/** Is `e` a choice, one of whose values is a borrowed call's list, or a
 * call of a function in `rets`? */
function joined(L: Lowerer, info: BorrowedLists, e: ts.Expression): boolean {
  if (ts.isCallExpression(e)) return calleeIn(L, info.rets, e) === "list";
  const among = (x: ts.Expression): boolean => {
    const y = strip(x);
    const of = choices(y);
    if (of !== null) return of.some(among);
    if (ts.isIdentifier(y)) {
      const s = L.checker.getSymbolAtLocation(y);
      return s !== undefined && info.syms.has(s);
    }
    return info.calls.has(y) || joined(L, info, y);
  };
  return choices(e) !== null && among(e);
}
