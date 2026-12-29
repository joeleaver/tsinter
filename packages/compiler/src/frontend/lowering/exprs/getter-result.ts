/* GH #1262: a getter of an object literal that gives a function of another
 * type than the member's, where the function itself, as the member's value
 * (`size: sizeOf`), would convert into it.
 *
 * - An overloaded function (`get size() { return sizeOf; }` for
 *   `size(name: string): number`). No slot holds its type, so a getter whose
 *   result it is was refused: here each `return` converts into the
 *   member's type.
 * - A function with fewer parameters, say. That getter builds, and a function
 *   type's result is not converted (funcCoerceAdapter), so each read ended the
 *   program by name (SEMANTICS.md S122). Here the getter stays as it is, and
 *   what it gave is converted at the read, where nothing can get lost.
 *
 * The converted function answers `===` for the one it wraps (adapterOf). */
import { type IrExpr, type IrType, typeEquals } from "../../../ir/nodes.js";
import { isMemberSlot } from "../calls/closed-member.js";
import { cleanFuncAdaptable } from "../fn-value-arity.js";
import { isJsSourceFile, locOf } from "../../program.js";
import type { Lowerer } from "../lowerer.js";
import * as ts from "../../ts7/adapter.js";

type FuncT = IrType & { kind: "func" };

/** Does a getter's result `own` convert into the member's type `member`, where
 * the getter's type alone would not? Not where only one of them has a result:
 * the conversion would lose it without a word (`m(): void` given a function
 * that returns 3, and `const v: unknown = api.m()`; GH #686), or a loss that
 * was there before would first show. Each read goes on stopping there. */
function convertsAtRead(L: Lowerer, own: IrType, member: FuncT): own is FuncT {
  return own.kind === "func" && !typeEquals(own, member) && !isMemberSlot(L, own)
    && cleanFuncAdaptable(L, own, member) && (own.ret.kind === "void") === (member.ret.kind === "void");
}

type KnownFn = ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression;

/** The functions `e` can be, as they are written, or null where it can be
 * another one than its type says. */
function functionsOf(L: Lowerer, e: ts.Expression): KnownFn[] | null {
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return [e];
  if (ts.isConditionalExpression(e)) {
    const [a, b] = [functionsOf(L, e.whenTrue), functionsOf(L, e.whenFalse)];
    return a === null || b === null ? null : [...a, ...b];
  }
  if (!ts.isIdentifier(e)) return null;
  let symbol = L.checker.getSymbolAtLocation(e);
  if (symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0) symbol = L.checker.getAliasedSymbol(symbol);
  const [decl, ...others] = symbol?.declarations ?? [];
  if (decl === undefined || others.length > 0) return null;
  if (ts.isFunctionDeclaration(decl)) return decl.body === undefined ? null : [decl];
  const isConst = ts.isVariableDeclaration(decl) && ts.isVariableDeclarationList(decl.parent) && (decl.parent.flags & ts.NodeFlags.Const) !== 0;
  if (!isConst || decl.type !== undefined || decl.initializer === undefined) return null;
  let init = decl.initializer;
  while (ts.isParenthesizedExpression(init)) init = init.expression;
  return ts.isArrowFunction(init) || ts.isFunctionExpression(init) ? [init] : null;
}

/** Does `getter` give only functions that take no more, and return no more,
 * than its result type `own` says? A variable declared `() => number` can hold
 * `(x?: number) => x ?? 0`: the member's argument would not reach it (GH #1088). */
function givesAsTyped(L: Lowerer, getter: ts.GetAccessorDeclaration, own: FuncT): boolean {
  let known = true;
  const visit = (n: ts.Node): void => {
    if (!known || ts.isFunctionLike(n) || ts.isClassDeclaration(n) || ts.isClassExpression(n)) return;
    if (!ts.isReturnStatement(n)) return void ts.forEachChild(n, visit);
    const fns = n.expression === undefined ? null : functionsOf(L, n.expression);
    known = fns !== null && fns.every((fn) => {
      const type = L.mapTypeOf(L.typeOf(ts.isFunctionDeclaration(fn) ? fn.name ?? fn : fn));
      return type?.kind === "func" && fn.parameters.length <= own.params.length && (type.ret.kind === "void") === (own.ret.kind === "void");
    });
  };
  if (getter.body !== undefined) ts.forEachChild(getter.body, visit);
  return known;
}

/** Is the result of `getter` an overloaded function without a type here? (In
 * JavaScript that is a dynamic value, and the getter builds.) Its signatures
 * don't say what its body returns, so a member without a result, which would
 * lose that, does not take it. */
function givesOverloaded(L: Lowerer, getter: ts.GetAccessorDeclaration): boolean {
  if (isJsSourceFile(getter.getSourceFile())) return false;
  const signature = L.checker.getSignatureFromDeclaration(getter);
  if (signature === undefined) return false;
  const result = L.checker.getReturnTypeOfSignature(signature);
  return L.checker.getCallSignatures(result).length > 1 && L.mapTypeOf(result) === null;
}

/** The closure of the accessor `prop` for its slot, whose type is `slot`. */
export function accessorClosure(L: Lowerer, prop: ts.GetAccessorDeclaration | ts.SetAccessorDeclaration, slot: FuncT): IrExpr {
  const member = slot.ret;
  if (!ts.isGetAccessorDeclaration(prop) || member.kind !== "func" || member.sole !== undefined) return L.coerceInto(prop, L.lowerLambda(prop), slot);
  if (member.ret.kind !== "void" && givesOverloaded(L, prop)) {
    // For this lowering alone: another instance of a generic function around
    // the literal has another type for the member.
    L.lambdaRetOverrides.set(prop, member);
    try {
      return L.coerceInto(prop, L.lowerLambda(prop), slot);
    } finally {
      L.lambdaRetOverrides.delete(prop);
    }
  }
  const closure = L.lowerLambda(prop);
  if (closure.type.kind === "func" && convertsAtRead(L, closure.type.ret, member) && givesAsTyped(L, prop, closure.type.ret)) {
    const adapter = L.funcCoerceAdapter(closure.type, slot, locOf(prop), true);
    if (adapter !== null) return { kind: "call", callee: adapter, args: [closure], type: slot, loc: locOf(prop) };
  }
  return L.coerceInto(prop, closure, slot);
}
