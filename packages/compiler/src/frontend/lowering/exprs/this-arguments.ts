/* `this` and `arguments` inside functions: when `arguments.length` is
 * static, sloppy-script and callback `this`, listener `this`, and the
 * explicit `this` parameter. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { isKeptInstance } from "../calls/kept-member.js";

/** True when every invocation of `fn` is a call tsc arity-checks against
 * `fn`'s OWN parameter list, so the call's argument count IS the declared
 * count and `arguments.length` folds to a constant (GH #22). The fold's
 * premise fails wherever the function is reachable without such a call:
 *  - a function declaration referenced other than as a call's callee (a
 *    value — a builtin callback slot passes extra arguments, and TS lets a
 *    shorter function into a wider function-typed slot); a function
 *    expression other than an immediately-invoked one;
 *  - a function or method with OVERLOADS (callers check the overloads);
 *  - a class method referenced other than as a callee, declared on a class
 *    with heritage or a subclass, or whose instances (or `this`) flow
 *    anywhere but a member-access receiver (a base, interface, structural
 *    or generic-constraint type may declare more parameters);
 *  - a constructor whose class is used as a value (a construct-signature
 *    slot may declare more parameters).
 * A generic interface member's one function is static too, where its calls
 * are known: one with another count is refused (calls/kept-member.ts).
 * Accessors are always static (a get passes none, a set exactly one). */
export function argumentsCountIsStatic(L: Lowerer, fn: ts.FunctionLikeDeclaration): boolean {
  if (ts.isGetAccessorDeclaration(fn) || ts.isSetAccessorDeclaration(fn)) return true;
  if (isKeptInstance(L, fn)) return true;
  // OVERLOADS: callers are checked against the overload signatures, not
  // the implementation's parameter list — `f(1, 2)` through a two-parameter
  // overload reaches a one-parameter implementation.
  {
    if (ts.isConstructorDeclaration(fn)) {
      const owner = fn.parent;
      if (owner !== undefined && (ts.isClassDeclaration(owner) || ts.isClassExpression(owner)) &&
        owner.members.filter((m) => ts.isConstructorDeclaration(m)).length > 1) return false;
    } else {
      const nameNode = (fn as { name?: ts.Node }).name;
      const sym = nameNode !== undefined ? L.checker.getSymbolAtLocation(nameNode) : undefined;
      if (sym !== undefined && L.checker.declarationsOf(sym).length > 1) return false;
    }
  }
  const unwrapParens = (n: ts.Node): ts.Node => {
    let cur = n;
    while (cur.parent !== undefined && ts.isParenthesizedExpression(cur.parent)) cur = cur.parent;
    return cur;
  };
  const isCallee = (n: ts.Node): boolean => {
    const outer = unwrapParens(n);
    const p = outer.parent;
    return p !== undefined && ts.isCallExpression(p) && p.expression === outer;
  };
  const files = L.program.getSourceFiles().filter((f) => !f.isDeclarationFile && !L.isStdlibFile(f));
  const resolve = (n: ts.Node): ts.Symbol | undefined => {
    let sym = L.checker.getSymbolAtLocation(n);
    if (sym && sym.flags & ts.SymbolFlags.Alias) sym = L.checker.getAliasedSymbol(sym);
    return sym;
  };
  /** Every identifier/name in the program resolving to `sym` satisfies `ok`. */
  const everyRef = (sym: ts.Symbol, name: string, ok: (n: ts.Node) => boolean): boolean => {
    let good = true;
    for (const f of files) {
      ts.walkPreorder(f, (n) => {
        if (!good) return "stop";
        if (ts.isTypeNode(n)) return "skip";
        if ((ts.isIdentifier(n) || ts.isPrivateIdentifier(n) || ts.isStringLiteral(n)) && n.text === name && resolve(n) === sym) {
          const p = n.parent;
          const isDeclName = p !== undefined && (p as { name?: ts.Node }).name === n && (ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p) || ts.isClassDeclaration(p) || ts.isFunctionExpression(p) || ts.isClassExpression(p));
          const isAliasSite = p !== undefined && (ts.isImportSpecifier(p) || ts.isExportSpecifier(p) || ts.isImportClause(p));
          if (!isDeclName && !isAliasSite && !ok(n)) good = false;
        }
        return undefined;
      });
      if (!good) break;
    }
    return good;
  };
  if (ts.isFunctionExpression(fn)) {
    if (!isCallee(fn)) return false;
    // A named expression's self-references must be calls too.
    if (fn.name) {
      const sym = L.checker.getSymbolAtLocation(fn.name);
      if (sym && !everyRef(sym, fn.name.text, isCallee)) return false;
    }
    return true;
  }
  if (ts.isFunctionDeclaration(fn)) {
    if (!fn.name) return false; // `export default function () {}` — a value
    const sym = L.checker.getSymbolAtLocation(fn.name);
    if (!sym) return false;
    return everyRef(sym, fn.name.text, isCallee);
  }
  const cls = fn.parent;
  if (cls === undefined || !(ts.isClassDeclaration(cls) || ts.isClassExpression(cls))) return false;
  if (ts.isConstructorDeclaration(fn)) {
    if (!cls.name) return false;
    const csym = L.checker.getSymbolAtLocation(cls.name);
    if (!csym) return false;
    return everyRef(csym, cls.name.text, (n) => {
      const outer = unwrapParens(n);
      const p = outer.parent;
      if (p === undefined) return false;
      if (ts.isNewExpression(p) && p.expression === outer) return true;
      if (ts.isExpressionWithTypeArguments(p)) return true; // extends C
      if (ts.isPropertyAccessExpression(p) && p.expression === outer) return p.name.text !== "prototype";
      if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword && p.right === outer) return true;
      if (ts.isTypeQueryNode(p)) return true;
      return false;
    });
  }
  if (!ts.isMethodDeclaration(fn) || fn.name === undefined) return false;
  // A method is reached through a WIDER signature whenever an instance of
  // its class is typed as anything else (a base or interface, a
  // structural parameter type, a type parameter's constraint, a covariant
  // array, `any`) — so the fold requires instances that never flow: no
  // heritage on the class, no subclass, every `new C(...)` (and every
  // `this` in the class) used only as a member-access receiver or as the
  // initializer of an unannotated const whose every reference is one, and
  // every reference to the method a direct call.
  if (cls.heritageClauses !== undefined && cls.heritageClauses.length > 0) return false;
  if (!cls.name) return false;
  const csym = L.checker.getSymbolAtLocation(cls.name);
  const msym = L.checker.getSymbolAtLocation(fn.name);
  const mname = ts.isIdentifier(fn.name) || ts.isPrivateIdentifier(fn.name) || ts.isStringLiteral(fn.name) ? fn.name.text : null;
  if (!csym || !msym || mname === null) return false;
  const isMember = (n: ts.Node): boolean => {
    const p = n.parent;
    if (p === undefined) return false;
    if ((ts.isPropertyAccessExpression(p) && p.name === n) || (ts.isElementAccessExpression(p) && p.argumentExpression === n)) {
      return isCallee(p);
    }
    return false;
  };
  if (!everyRef(msym, mname, isMember)) return false;
  const isReceiver = (n: ts.Node): boolean => {
    const outer = unwrapParens(n);
    const p = outer.parent;
    return p !== undefined && ts.isPropertyAccessExpression(p) && p.expression === outer;
  };
  /** An instance-valued expression that never flows anywhere. */
  const instanceStays = (n: ts.Node): boolean => {
    if (isReceiver(n)) return true;
    const outer = unwrapParens(n);
    const p = outer.parent;
    if (p !== undefined && ts.isVariableDeclaration(p) && p.initializer === outer && ts.isIdentifier(p.name) &&
      (ts.getCombinedNodeFlags(p) & ts.NodeFlags.Const) !== 0 && p.type === undefined) {
      const vsym = L.checker.getSymbolAtLocation(p.name);
      const vname = p.name;
      return vsym !== undefined && everyRef(vsym, vname.text, (r) => r === vname || isReceiver(r));
    }
    return false;
  };
  const classOk = everyRef(csym, cls.name.text, (n) => {
    const outer = unwrapParens(n);
    const p = outer.parent;
    if (p === undefined) return false;
    if (ts.isNewExpression(p) && p.expression === outer) return instanceStays(p);
    if (ts.isPropertyAccessExpression(p) && p.expression === outer) return p.name.text !== "prototype";
    if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword && p.right === outer) return true;
    return false; // extends C, the class as a value, ...
  });
  if (!classOk) return false;
  let thisEscapes = false;
  ts.walkPreorder(cls, (n) => {
    if (thisEscapes) return "stop";
    if (n !== cls && (ts.isClassDeclaration(n) || ts.isClassExpression(n) || ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n))) return "skip";
    if (n.kind === ts.SyntaxKind.ThisKeyword && !isReceiver(n)) thisEscapes = true;
    return undefined;
  });
  return !thisEscapes;
}

/** A TypeScript file Node runs as a sloppy CommonJS script: no module
 * syntax and no 'use strict' prologue (SEMANTICS.md S042's 1a amendment). */
export function sloppyTsScript(sf: ts.SourceFile): boolean {
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st) || ts.isExportDeclaration(st) || ts.isExportAssignment(st) || ts.isImportEqualsDeclaration(st)) return false;
    const mods = (st as { modifiers?: readonly ts.Node[] }).modifiers;
    if (mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) return false;
  }
  const first = sf.statements[0];
  if (first !== undefined && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression) && first.expression.text === "use strict") return false;
  return true;
}

/** A `this` the checker types `undefined` only because a standard-library
 * callback parameter's `this: This` defaults to undefined (no thisArg:
 * `xs.flatMap(function () { this })`): the callback's own function is a
 * plain function expression with no `this` parameter of its own, passed
 * straight to a call the standard library declares. Node calls it with no
 * receiver, which the ambient receiver reads (rule (C)); a program's own
 * `this: undefined` keeps its lowering. */
export function libCallbackUndefinedThis(L: Lowerer, thisNode: ts.Node): boolean {
  if ((L.checker.getTypeAtLocation(thisNode).flags & ts.TypeFlags.Undefined) === 0) return false;
  let fn: ts.Node | undefined = thisNode.parent;
  while (fn !== undefined && !ts.isFunctionExpression(fn) && !ts.isFunctionDeclaration(fn) && !ts.isMethodDeclaration(fn) && !ts.isSourceFile(fn)) fn = fn.parent;
  if (fn === undefined || !ts.isFunctionExpression(fn) || explicitThisParam(thisNode)) return false;
  let child: ts.Node = fn;
  let p: ts.Node | undefined = fn.parent;
  while (p !== undefined && ts.isParenthesizedExpression(p)) {
    child = p;
    p = p.parent;
  }
  if (p === undefined || !ts.isCallExpression(p) || !p.arguments.some((a) => a === child)) return false;
  const calleeName = ts.isPropertyAccessExpression(p.expression) ? p.expression.name : p.expression;
  const sym = L.checker.getSymbolAtLocation(calleeName);
  const decls = sym !== undefined ? L.checker.declarationsOf(sym) : [];
  return decls.length > 0 && decls.every((d) => L.isStdlibFile(d.getSourceFile()));
}

const LISTENER_REGISTRATIONS: ReadonlySet<string> = new Set(["on", "once", "addListener", "prependListener", "prependOnceListener"]);

/** The `this` keyword's own (non-arrow) function is a listener handed to a
 * builtin emitter's registration method (`e.on("x", function () { this })`):
 * Node calls it with `this` bound to the emitter, which a TypeScript
 * listener here does not receive (SEMANTICS.md S042's 1a amendment). */
export function builtinListenerThis(L: Lowerer, thisNode: ts.Node): boolean {
  let fn: ts.Node | undefined = thisNode.parent;
  while (fn !== undefined && !ts.isFunctionExpression(fn) && !ts.isFunctionDeclaration(fn) && !ts.isMethodDeclaration(fn) && !ts.isSourceFile(fn)) fn = fn.parent;
  if (fn === undefined || !ts.isFunctionExpression(fn)) return false;
  let child: ts.Node = fn;
  let p: ts.Node | undefined = fn.parent;
  while (p !== undefined && ts.isParenthesizedExpression(p)) {
    child = p;
    p = p.parent;
  }
  if (p === undefined || !ts.isCallExpression(p) || !p.arguments.some((a) => a === child)) return false;
  const callee = p.expression;
  if (!ts.isPropertyAccessExpression(callee) || !LISTENER_REGISTRATIONS.has(callee.name.text)) return false;
  const sym = L.checker.getSymbolAtLocation(callee.name);
  return sym !== undefined && L.checker.declarationsOf(sym).some((d) => L.isStdlibFile(d.getSourceFile()));
}

export function refuseListenerThis(L: Lowerer, expr: ts.Node): never {
  L.unsupported(
    "SC1080",
    expr,
    "'this' in a TypeScript function listener of a builtin emitter (Node binds the emitter; SEMANTICS.md S042)",
  );
}

export function refuseSloppyThis(L: Lowerer, expr: ts.Node): never {
  L.unsupported(
    "SC1080",
    expr,
    "'this' in a plain function of a TypeScript script with no module syntax or 'use strict' (Node runs it as sloppy CommonJS, where a plain call's 'this' is globalThis; SEMANTICS.md S042)",
  );
}

/** The `this` keyword's own function (arrows are transparent) declares an
 * explicit `this` parameter: (C)'s implicit-any rule leaves it alone. */
export function explicitThisParam(thisNode: ts.Node): boolean {
  for (let n: ts.Node | undefined = thisNode.parent; n !== undefined; n = n.parent) {
    if (ts.isArrowFunction(n)) continue;
    if (ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isMethodDeclaration(n)) {
      const p0 = n.parameters[0];
      return p0 !== undefined && ts.isIdentifier(p0.name) && p0.name.text === "this";
    }
    if (ts.isSourceFile(n)) return false;
  }
  return false;
}
