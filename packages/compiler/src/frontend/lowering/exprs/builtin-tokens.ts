/* Builtin token values (a builtin function or constructor used as a
 * value): where a use is allowed, token-safe Set bindings, and the
 * conversion functions' values. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, DYN, F64, IrExpr, STRING } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { stdlibGlobalNameOf } from "../surfaces/provenance.js";

/** The IDENTITY uses a builtin global's token may meet (GH #74). A
 * JavaScript source's stdlib global (or builtin-module member) taken as a
 * value has no runtime object here — it lowers to an interned string
 * naming it, which answers exactly ONLY where nothing but another token
 * can meet it (a real string equal to the carrier must never compare
 * equal, and `Math == "[object Math]"` must never compare unequal):
 *  - an operand of ===, !==, ==, != whose other operand is also a token
 *    (isBuiltinTokenExpr) or a null/undefined literal;
 *  - the operand of `!`, or the condition of an if / while / do / for /
 *    `?:` (a token, like the object, is always truthy);
 *  - the argument of `.has` / `.add` / `.delete` on a token-only Set
 *    binding, or an element of the array literal seeding one (the
 *    harness's knownGlobals idiom, `new Set([setTimeout, ...])`);
 *  - the initializer of a `const` whose every reference is one of these;
 *  - the source of an object destructuring (stdlibGlobalTokenDestructure
 *    checks its own bindings);
 *  - at depth 0 only (the global's own spelling), the receiver of a member
 *    access: the member lowerings and their fences own that.
 * A token-only Set binding is a `const` initialized by `new Set([...])`
 * whose seed elements are all tokens and whose every reference is the
 * receiver of `.has(t)` / `.add(t)` / `.delete(t)` with a token argument,
 * of `.clear()`, or a `.size` read — no non-token ever enters or is looked
 * up, and its tokens never come back out. Anything else (an argument to a
 * user function or a user-defined `.includes`, a string method, a typeof
 * the fold did not claim, a stored or returned value, string conversion,
 * iteration) would observe the string carrier where Node has the object. */
export function builtinTokenUseOk(L: Lowerer, node: ts.Node, depth = 0): boolean {
  if (depth > 4) return false;
  let outer: ts.Node = node;
  while (outer.parent !== undefined && ts.isParenthesizedExpression(outer.parent)) outer = outer.parent;
  const p = outer.parent;
  if (p === undefined) return false;
  if (ts.isBinaryExpression(p)) {
    const op = p.operatorToken.kind;
    if (
      op !== ts.SyntaxKind.EqualsEqualsEqualsToken && op !== ts.SyntaxKind.ExclamationEqualsEqualsToken &&
      op !== ts.SyntaxKind.EqualsEqualsToken && op !== ts.SyntaxKind.ExclamationEqualsToken
    ) {
      return false;
    }
    const other = p.left === outer ? p.right : p.left;
    return isBuiltinTokenExpr(L, other) || isNullishLiteral(other);
  }
  if (ts.isPrefixUnaryExpression(p)) return p.operator === ts.SyntaxKind.ExclamationToken;
  if ((ts.isIfStatement(p) || ts.isWhileStatement(p) || ts.isDoStatement(p)) && p.expression === outer) return true;
  if (ts.isForStatement(p) && p.condition === outer) return true;
  if (ts.isConditionalExpression(p) && p.condition === outer) return true;
  if (ts.isCallExpression(p) && p.arguments.length === 1 && p.arguments[0] === outer && ts.isPropertyAccessExpression(p.expression)) {
    const m = p.expression.name.text;
    return (m === "has" || m === "add" || m === "delete") && tokenSafeSetBinding(L, p.expression.expression);
  }
  if (ts.isArrayLiteralExpression(p)) {
    const decl = tokenSetSeedDecl(L, p);
    return decl !== null && tokenSafeSetBinding(L, decl.name as ts.Identifier);
  }
  if (ts.isVariableDeclaration(p) && p.initializer === outer) {
    if (ts.isObjectBindingPattern(p.name)) return true;
    if (!ts.isIdentifier(p.name) || (ts.getCombinedNodeFlags(p) & ts.NodeFlags.Const) === 0) return false;
    return everyLocalRef(L, p.name, (r) => builtinTokenUseOk(L, r, depth + 1));
  }
  if (depth === 0 && (ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === outer) return true;
  return false;
}

function isNullishLiteral(e: ts.Expression): boolean {
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  return e.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(e) && e.text === "undefined") || ts.isVoidExpression(e);
}

/** An expression that lowers to a builtin identity TOKEN: a stdlib
 * global's spelling (aliases included), a builtin-module member binding,
 * a const initialized by one, or a binding destructured from a stdlib
 * global. */
export function isBuiltinTokenExpr(L: Lowerer, e: ts.Expression, depth = 0): boolean {
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  if (depth > 4) return false;
  if (stdlibGlobalNameOf(L, e) !== null) return true;
  if (!ts.isIdentifier(e)) return false;
  if (L.builtinImportOf(e) !== null) return true;
  const sym = L.checker.getSymbolAtLocation(e);
  const decl = sym ? L.checker.valueDeclarationOf(sym) : undefined;
  if (decl === undefined) return false;
  if (ts.isVariableDeclaration(decl) && ts.isIdentifier(decl.name) && decl.initializer !== undefined &&
    (ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const) !== 0) {
    return isBuiltinTokenExpr(L, decl.initializer, depth + 1);
  }
  if (ts.isBindingElement(decl) && ts.isObjectBindingPattern(decl.parent) && ts.isVariableDeclaration(decl.parent.parent)) {
    const init = decl.parent.parent.initializer;
    return init !== undefined && stdlibGlobalNameOf(L, init) !== null;
  }
  return false;
}

/** Every reference to the binding `name` declares (in its own file) meets
 * `ok`; false when the binding has no symbol. */
export function everyLocalRef(L: Pick<Lowerer, "checker">, name: ts.Identifier, ok: (ref: ts.Identifier) => boolean): boolean {
  const sym = L.checker.getSymbolAtLocation(name);
  if (!sym) return false;
  let good = true;
  ts.walkPreorder(name.getSourceFile(), (n) => {
    if (!good) return "stop";
    if (ts.isIdentifier(n) && n !== name && n.text === name.text) {
      const s = ts.isShorthandPropertyAssignment(n.parent) ? L.checker.getShorthandAssignmentValueSymbol(n.parent) : L.checker.getSymbolAtLocation(n);
      if (s === sym && !ok(n)) good = false;
    }
    return undefined;
  });
  return good;
}

/** The const declaration `const s = new Set([...])` an array literal seeds,
 * or null. */
function tokenSetSeedDecl(L: Lowerer, arr: ts.ArrayLiteralExpression): ts.VariableDeclaration | null {
  let a: ts.Node = arr;
  while (a.parent !== undefined && ts.isParenthesizedExpression(a.parent)) a = a.parent;
  const ne = a.parent;
  if (ne === undefined || !ts.isNewExpression(ne) || ne.arguments?.length !== 1 || ne.arguments[0] !== a) return null;
  if (!ts.isIdentifier(ne.expression) || !L.isStdlibGlobal(ne.expression, "Set")) return null;
  const decl = ne.parent;
  return decl !== undefined && ts.isVariableDeclaration(decl) && decl.initializer === ne && ts.isIdentifier(decl.name) ? decl : null;
}

/** A token-only Set binding (builtinTokenUseOk): `const known = new
 * Set([t, ...])` with token seeds, every reference the receiver of
 * `.has(t)` / `.add(t)` / `.delete(t)` with a token argument, `.clear()`,
 * or a `.size` read. */
function tokenSafeSetBinding(L: Lowerer, recv: ts.Expression): boolean {
  if (!ts.isIdentifier(recv)) return false;
  const sym = L.checker.getSymbolAtLocation(recv);
  const decl = sym ? L.checker.valueDeclarationOf(sym) : undefined;
  if (decl === undefined || !ts.isVariableDeclaration(decl) || !ts.isIdentifier(decl.name)) return false;
  if ((ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const) === 0) return false;
  let init = decl.initializer;
  while (init !== undefined && ts.isParenthesizedExpression(init)) init = init.expression;
  if (init === undefined || !ts.isNewExpression(init) || !ts.isIdentifier(init.expression) || !L.isStdlibGlobal(init.expression, "Set")) return false;
  const args = init.arguments ?? [];
  if (args.length > 1) return false;
  if (args.length === 1) {
    let seed = args[0]!;
    while (ts.isParenthesizedExpression(seed)) seed = seed.expression;
    if (!ts.isArrayLiteralExpression(seed) || !seed.elements.every((el) => !ts.isSpreadElement(el) && isBuiltinTokenExpr(L, el))) return false;
  }
  return everyLocalRef(L, decl.name, (r) => {
    const p = r.parent;
    if (!ts.isPropertyAccessExpression(p) || p.expression !== r) return false;
    const m = p.name.text;
    if (m === "size") return true;
    const call = p.parent;
    if (!ts.isCallExpression(call) || call.expression !== p) return false;
    if (m === "clear") return call.arguments.length === 0;
    return (m === "has" || m === "add" || m === "delete") && call.arguments.length === 1 && isBuiltinTokenExpr(L, call.arguments[0]!);
  });
}

/** builtinTokenUseOk or a named refusal (GH #74). */
/** String / Number / Boolean read as a VALUE where no builtin-token use
 * covers the site (picocolors' `() => String`): on the WasmGC lanes the
 * conversion function itself — the ONE interned function value the
 * backend answers for a primitive's `constructor` (so `"".constructor ===
 * String` and every read of `String` is the same function), callable with
 * JS argument-count semantics (ctorPlaceholderHelper's conversion thunk).
 * The IR spells it as exactly that read: the `constructor` of a boxed
 * primitive of the kind. Item 10: Uint8Array, Uint32Array, Int32Array
 * and Float32Array likewise read as their interned constructor box
 * (typed-ctor-value.ts). Null for every other name, site or lane. */
export function builtinConvFnValue(L: Lowerer, expr: ts.Expression, name: string): IrExpr | null {
  if (L.sharedDynamic !== true) return null;
  const typed = L.isTypedCtorValueName(name);
  if (name !== "String" && name !== "Number" && name !== "Boolean" && !typed) return null;
  if (builtinTokenUseOk(L, expr) && !convTokenMeetsDyn(L, expr)) return null;
  const loc = locOf(expr);
  if (typed) return L.typedCtorValue(name, loc);
  const prim: IrExpr =
    name === "String"
      ? { kind: "strLit", value: "", type: STRING, loc }
      : name === "Number"
        ? { kind: "numLit", value: 0, type: F64, loc }
        : { kind: "boolLit", value: false, type: BOOL, loc };
  return {
    kind: "dynKeyGet",
    key: { kind: "strLit", value: "constructor", type: STRING, loc },
    value: { kind: "dynFrom", value: prim, type: DYN, loc },
    type: DYN,
    loc,
  };
}

/** A builtin-token equality whose OTHER side is a const that holds the
 * conversion FUNCTION (`const S = String; use(S); S === String` — S's
 * own initializer is a value use, so S stores the function): the token
 * side must be the function too, or identity would compare a function
 * with a token. */
function convTokenMeetsDyn(L: Lowerer, expr: ts.Expression): boolean {
  let outer: ts.Node = expr;
  while (outer.parent !== undefined && ts.isParenthesizedExpression(outer.parent)) outer = outer.parent;
  const p = outer.parent;
  if (p === undefined || !ts.isBinaryExpression(p)) return false;
  let other = p.left === outer ? p.right : p.left;
  while (ts.isParenthesizedExpression(other)) other = other.expression;
  if (!ts.isIdentifier(other) || stdlibGlobalNameOf(L, other) !== null) return false;
  const sym = L.checker.getSymbolAtLocation(other);
  const decl = sym ? L.checker.valueDeclarationOf(sym) : undefined;
  if (decl === undefined || !ts.isVariableDeclaration(decl) || decl.initializer === undefined) return false;
  const name = stdlibGlobalNameOf(L, decl.initializer);
  if (name === null || (name !== "String" && name !== "Number" && name !== "Boolean" && !L.isTypedCtorValueName(name))) return false;
  return !builtinTokenUseOk(L, decl.initializer);
}

export function requireBuiltinTokenUse(L: Lowerer, expr: ts.Expression, name: string): void {
  if (builtinTokenUseOk(L, expr)) return;
  L.unsupported(
    "SC1090",
    expr,
    `the builtin '${name}' used as a value (it has no runtime object here — comparisons with another builtin, truthiness and builtin-only Set membership tests lower; read and call its members directly)`,
  );
}
