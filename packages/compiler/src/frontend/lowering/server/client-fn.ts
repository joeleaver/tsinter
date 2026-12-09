/* The requestFn binding registry: `const requestFn = tls ? https.request
 * : http.request` client bindings, and calls through them. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { IrExpr, SrcLoc } from "../../../ir/nodes.js";
import { lowerHttpClientCall } from "./http-client.js";

/** The `const requestFn = tls ? https.request : http.request` binding —
 * the module-function-as-value ternary between the two known clients
 * (the promisifiedExecFile registry's cousin, keyed per Lowerer pass).
 * The declaration binds nothing; calls THROUGH the binding lower as the
 * runtime-secure client (lowerHttpClientCall's binding mode), and the
 * recorded condition re-evaluates at each call site — sound because the
 * recognizer admits only a bare identifier over a never-reassigned
 * binding (a pure, stable read). */
export interface HttpClientFnBinding {
  cond: ts.Expression;
  /** true when the ternary's TRUE arm is the https client. */
  trueSecure: boolean;
  member: "request" | "get";
}

const httpClientFnBindings = new WeakMap<Lowerer, Map<ts.Symbol, HttpClientFnBinding>>();

export function httpClientFnBindingOf(L: Lowerer, sym: ts.Symbol): HttpClientFnBinding | undefined {
  return httpClientFnBindings.get(L)?.get(sym);
}

/** The { module, member } of an http/https client-function REFERENCE
 * (`https.request` through a namespace import, or a named `request`
 * import binding) — null for anything else. */
function clientFnRefOf(L: Lowerer, node: ts.Expression): { module: "http" | "https"; member: "request" | "get" } | null {
  const e = node;
  const bi = ts.isPropertyAccessExpression(e)
    ? L.builtinMemberOf(e)
    : ts.isIdentifier(e)
      ? L.builtinImportOf(e)
      : null;
  if (!bi) return null;
  if ((bi.module !== "http" && bi.module !== "https") || (bi.member !== "request" && bi.member !== "get")) {
    return null;
  }
  return { module: bi.module, member: bi.member };
}

/** True when `sym`'s binding is never written after initialization: a
 * `const` declaration, or a parameter/let whose enclosing scope contains
 * no assignment or ++/-- targeting it. */
function neverReassigned(L: Lowerer, sym: ts.Symbol): boolean {
  const decl = L.checker.declarationsOf(sym)[0];
  if (!decl) return false;
  if (ts.isVariableDeclaration(decl) && (ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const) !== 0) {
    return true;
  }
  if (!ts.isParameter(decl) && !ts.isVariableDeclaration(decl)) return false;
  // The declaring scope: the nearest enclosing function-like body, or the
  // source file for module-level bindings. Writes anywhere inside
  // (nested closures included) disqualify.
  let scope: ts.Node = decl;
  while (!ts.isFunctionLike(scope.parent) && !ts.isSourceFile(scope.parent)) scope = scope.parent;
  const root: ts.Node = ts.isFunctionLike(scope.parent) ? scope.parent : scope.parent;
  let written = false;
  const hitsSym = (n: ts.Node): boolean => {
    if (ts.isIdentifier(n) && L.checker.getSymbolAtLocation(n) === sym) return true;
    let hit = false;
    ts.forEachChild(n, (c) => {
      if (!hit) hit = hitsSym(c);
    });
    return hit;
  };
  const visit = (n: ts.Node): void => {
    if (written) return;
    if (ts.isBinaryExpression(n)) {
      const k = n.operatorToken.kind;
      const isAssign = k >= ts.SyntaxKind.FirstAssignment && k <= ts.SyntaxKind.LastAssignment;
      // The whole LEFT side scans (destructuring targets included).
      if (isAssign && hitsSym(n.left)) {
        written = true;
        return;
      }
    }
    if ((ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) &&
        (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken) &&
        ts.isIdentifier(n.operand) && L.checker.getSymbolAtLocation(n.operand) === sym) {
      written = true;
      return;
    }
    ts.forEachChild(n, visit);
  };
  visit(root);
  return !written;
}

/** Recognizes `const x = cond ? <client A> : <client B>` where A and B
 * are the SAME member (request/get) of https and http (either order) —
 * registers the binding (calls lower; the declaration itself binds
 * nothing) and answers true. A matched ternary whose condition is not a
 * stable identifier fences pointedly; non-client ternaries answer false
 * (the ordinary decl path and its per-arm fences apply). */
export function registerHttpClientFnBinding(L: Lowerer, nameNode: ts.Node, init: ts.Expression | undefined): boolean {
  if (!init) return false;
  let e: ts.Expression = init;
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  if (!ts.isConditionalExpression(e)) return false;
  const unwrap = (a: ts.Expression): ts.Expression => {
    let x = a;
    while (ts.isParenthesizedExpression(x)) x = x.expression;
    return x;
  };
  const t = clientFnRefOf(L, unwrap(e.whenTrue));
  const f = clientFnRefOf(L, unwrap(e.whenFalse));
  if (!t || !f) return false;
  if (t.member !== f.member || t.module === f.module) {
    L.noLowering(
      "a conditional between these two client functions",
      e,
      "the lowered shape is `cond ? https.request : http.request` (or the .get pair, either order) — the same member of both modules",
    );
  }
  const cond = unwrap(e.condition);
  const condSym = ts.isIdentifier(cond) ? L.resolveValueSymbol(cond) : null;
  if (!condSym || !neverReassigned(L, condSym)) {
    L.noLowering(
      "a client-function conditional with this condition shape",
      e.condition,
      "the condition must be a bare identifier whose binding is never reassigned (it re-evaluates at each call through the binding)",
    );
  }
  const symbol = L.checker.getSymbolAtLocation(nameNode);
  if (symbol) {
    let map = httpClientFnBindings.get(L);
    if (!map) {
      map = new Map();
      httpClientFnBindings.set(L, map);
    }
    map.set(symbol, { cond, trueSecure: t.module === "https", member: t.member });
  }
  return true;
}

/** A call THROUGH a registered requestFn binding: the http client
 * lowering with the RUNTIME-secure extras (the binding mode). */
export function lowerHttpClientFnCall(L: Lowerer, expr: ts.CallExpression,
  binding: HttpClientFnBinding, loc: SrcLoc,): IrExpr {
  return lowerHttpClientCall(L, expr, binding.member, loc, binding);
}
