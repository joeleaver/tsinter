/* S125 amendment (M) (C): a JavaScript object literal's method whose
 * result is a dynamic value.
 *
 * Playweft's stdlib.js:796 answers `Object.freeze({ t, distance, point,
 * offset })` from a method of an object literal. The freeze of the fresh
 * literal is built on the dynamic path (om.integrity), so the value is a
 * frozen dynamic object; the method's inferred record result type would
 * then take a checked COPY of it, which S125 (c) refuses (the copy is
 * observable: it would not be frozen, and a write through it would not
 * reach the object). Node hands every caller the frozen object itself.
 *
 * Here the method's result is a `ret:` slot like a plain function's
 * (dyn-arm-exits.ts plainResultOf): the next pass returns the dynamic value
 * itself, frozen as in Node, and every call of the method answers it. A
 * copy into typed storage taken from it later keeps its own judgement and
 * the exact-fit guard (S128 (a2)).
 *
 * Only JavaScript sources: a TypeScript literal's method keeps its typed
 * result (its freeze of a fresh literal stays typed, lower-integrity.ts), and
 * its inferred type is part of the typed program. Not a getter or setter,
 * not a generator, not async, not generic.
 *
 * And the literal's method TYPE agrees with the method's lowered result
 * (literalMethodDynAbi): a method that lowers returning the dynamic value
 * for its own reasons (calls/signatures.ts declaredReturnType) is mapped that
 * way too, so the literal holds the closure itself rather than an adapter
 * that copies the result at every call. */
import * as ts from "../ts7/adapter.js";
import type { IrType } from "../../ir/nodes.js";
import { isJsSourceFile } from "../program.js";
import { noteContextRead } from "../types/remembered-types.js";
import type { Lowerer } from "./lowerer.js";
import { dynArmResult } from "./dyn-arm.js";

/** `fn` is a method of a JavaScript object literal whose result can take
 * the dynamic arm (a `ret:` slot). */
export function armableLiteralMethod(fn: ts.Node): fn is ts.MethodDeclaration {
  if (!ts.isMethodDeclaration(fn) || !ts.isObjectLiteralExpression(fn.parent)) return false;
  if (!isJsSourceFile(fn.getSourceFile())) return false;
  if (fn.asteriskToken !== undefined || fn.typeParameters !== undefined || fn.body === undefined) return false;
  return !(ts.getModifiers(fn) ?? []).some((m) => m.kind === ts.SyntaxKind.AsyncKeyword);
}

/** The result type a JavaScript object literal's method LOWERS with when
 * that is the dynamic value while its checker type is typed: an
 * unannotated method returning a JavaScript object (calls/signatures.ts
 * declaredReturnType's record twin, `get() { return shared; }`), a
 * function, or a widened array (GH #204). The type mapper asks this for
 * the method's signature (dyn-arm.ts dynArmResultType), so the literal's
 * field type agrees with the closure it holds: a typed field result would
 * put a checking adapter between them that copies the object at every
 * call (two calls answering a shared object would answer two different
 * objects). Null for every other method. */
export function literalMethodDynAbi(L: Lowerer, fn: ts.Node): IrType | null {
  if (!ts.isMethodDeclaration(fn) || !ts.isObjectLiteralExpression(fn.parent)) return null;
  if (!isJsSourceFile(fn.getSourceFile()) || fn.typeParameters !== undefined || fn.body === undefined) return null;
  // The lowering's own answer, which may follow what is being lowered: a
  // type that asked is mapped again each time (types/remembered-types.ts).
  noteContextRead();
  const ret = L.declaredReturnType(fn, fn);
  return ret.kind === "dyn" ? ret : null;
}

/** A call `o.m(…)` (or `o?.m(…)`, `o["m"](…)`) whose callee names only
 * JavaScript literal methods whose results are on the arm this pass: the
 * call answers the dynamic value itself. Every declaration the property
 * names must be one (a receiver that is a union of literals whose methods
 * differ keeps the typed answer, and its exit is judged as before). */
export function armMethodCall(L: Lowerer, call: ts.CallExpression): boolean {
  let callee: ts.Expression = call.expression;
  while (ts.isParenthesizedExpression(callee)) callee = callee.expression;
  const name = ts.isPropertyAccessExpression(callee) ? callee.name : ts.isElementAccessExpression(callee) ? callee.argumentExpression : null;
  if (name === null) return false;
  const sym = L.checker.getSymbolAtLocation(name);
  if (sym === undefined) return false;
  const decls = L.checker.declarationsOf(sym);
  return decls.length > 0 && decls.every((d) => armableLiteralMethod(d) && dynArmResult(L, d));
}
