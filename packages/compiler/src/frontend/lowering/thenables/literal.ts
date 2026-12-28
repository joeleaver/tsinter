/* The `then` member of an object literal that fills a PromiseLike<T> slot
 * (types/thenable-slot.ts). The slot holds one instance of the generic
 * method, so the member lowers with its type parameters, and those of the
 * PromiseLike declaration its parameters are contextually typed by, bound
 * to void. */
import * as ts from "../../ts7/adapter.js";
import { notePassMemory } from "../../types/pass-memory.js";
import type { Lowerer } from "../lowerer.js";
import { type IrExpr, type IrType, VOID } from "../../../ir/nodes.js";
import { type ThenableSlot, thenableSlotOf } from "../../types/thenable-slot.js";

type ThenFn = ts.MethodDeclaration | ts.FunctionExpression | ts.ArrowFunction;

const thenMethods = new WeakSet<ts.Node>();

/** A generic method lowered as a thenable's `then` (lambdaSignature refuses
 * every other generic lambda). */
export function isThenableMethod(node: ts.Node): boolean {
  return thenMethods.has(node);
}

function namesThen(prop: ts.ObjectLiteralElementLike): boolean {
  if (ts.isSpreadAssignment(prop)) return false;
  return (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) && prop.name.text === "then";
}

/** The PromiseLike type a literal with a `then` is written against, where
 * the context is wider (`T | PromiseLike<T>`, what an async function or a
 * then callback returns): one whose `then` JavaScript would call. Any other
 * `then` (`{ if: …, then: { min: 1 } }`) is a field of T. */
export function thenableLiteralType(L: Lowerer, expr: ts.ObjectLiteralExpression, context: ts.Type): ts.Type | null {
  if (!context.isUnionType() || !expr.properties.some(namesThen)) return null;
  const arms = context.getTypes();
  const like = arms.find((t) => t.getSymbol()?.name === "PromiseLike");
  if (like === undefined) return null;
  const own = L.checker.getPropertyOfType(L.typeOf(expr), "then");
  if (own === undefined) return like;
  const then = L.checker.getTypeOfSymbol(own);
  if ((then.flags & ts.TypeFlags.Any) !== 0) return arms.some((t) => t !== like && L.checker.getPropertyOfType(t, "then") !== undefined) ? null : like;
  return L.checker.getCallSignatures(L.checker.getNonNullableType(then)).length > 0 ? like : null;
}

/** The slot the literal fills through this member, or null: an ordinary
 * member. */
export function thenMemberSlot(L: Lowerer, prop: ts.ObjectLiteralElementLike, literalT: IrType): ThenableSlot | null {
  return namesThen(prop) && literalT.kind === "record" ? thenableSlotOf(L, literalT) : null;
}

function fnOf(prop: ts.ObjectLiteralElementLike): ThenFn | null {
  if (ts.isMethodDeclaration(prop)) return prop;
  if (!ts.isPropertyAssignment(prop)) return null;
  let init = prop.initializer;
  while (ts.isParenthesizedExpression(init)) init = init.expression;
  return ts.isFunctionExpression(init) || ts.isArrowFunction(init) ? init : null;
}

/** Runs `lower` with the type parameters of `then` bound to void. */
function withVoidResults(L: Lowerer, fn: ThenFn, literalType: ts.Type, lower: () => IrExpr): IrExpr {
  const bindings = new Map(L.typeParamBindings ?? []);
  const own = L.checker.getSignatureFromDeclaration(fn);
  const member = L.checker.getPropertyOfType(literalType, "then");
  const declared = member === undefined ? [] : L.checker.getCallSignatures(L.checker.getTypeOfSymbol(member));
  for (const sig of [...(own ? [own] : []), ...declared]) {
    for (const tp of sig.getTypeParameters() ?? []) {
      const sym = tp.getSymbol();
      if (sym !== undefined) bindings.set(sym, VOID);
    }
  }
  const prev = L.typeParamBindings;
  L.typeParamBindings = bindings;
  try {
    return lower();
  } finally {
    L.typeParamBindings = prev;
  }
}

export function lowerThenMember(L: Lowerer, prop: ts.ObjectLiteralElementLike, literalType: ts.Type, slot: ThenableSlot): IrExpr {
  const fn = fnOf(prop);
  if (fn === null) {
    if (ts.isPropertyAssignment(prop)) return L.coerceInto(prop, L.lowerExpr(prop.initializer), slot.then);
    if (ts.isShorthandPropertyAssignment(prop)) return L.coerceInto(prop, L.lowerShorthandValue(prop), slot.then);
    L.unsupported("SC1090", prop, "this form of a thenable's 'then' (write a method)");
  }
  return withVoidResults(L, fn, literalType, () => {
    if (!thenMethods.has(fn)) notePassMemory("thenable's then");
    thenMethods.add(fn);
    const isAsync = fn.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) === true;
    if (!isAsync) L.lambdaRetOverrides.set(fn, slot.then.ret);
    return L.coerceInto(prop, L.lowerLambda(fn), slot.then);
  });
}
