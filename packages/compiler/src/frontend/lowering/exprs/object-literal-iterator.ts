/* An object literal's `[Symbol.iterator]` member: the method that makes a
 * record iterable (types/iterator-slot.ts).
 *
 *   const bag: Bag = {
 *     count: 3,
 *     [Symbol.iterator]() {
 *       let i = 0;
 *       return { next: () => (i < 3 ? { value: i++, done: false } : { value: undefined, done: true }) };
 *     },
 *   };
 *
 * The member fills the shape's reserved ITERATOR_SLOT with a closure
 * answering the generator the iteration protocol drives. A generator
 * method (`*[Symbol.iterator]() { yield … }`) is that closure as it
 * stands. A plain method declared — through the literal's type —
 * `Iterator<T>` gets the class method's treatment (lower-iterator-objects):
 * its result is the generator Iterator<T>'s channels spell, and each
 * `return <iterator object>` in its body builds the protocol adapter, which
 * makes Node's next()/return() calls in Node's order. Creating the closure
 * evaluates nothing, so its place among the literal's members is
 * unobservable — except that a later definition of the same key wins, as
 * in Node. `this` in the method is refused with every object-literal
 * method's (rejectThisInObjectMethod). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { ITERATOR_SLOT, IrExpr, IrType, typeEquals } from "../../../ir/nodes.js";
import { markIteratorLambda } from "../lower-iterables.js";

/** True for a literal member keyed `[Symbol.iterator]` (the well-known
 * symbol, read off the standard library's Symbol). */
export function isIteratorLiteralMember(L: Lowerer, prop: ts.ObjectLiteralElementLike): boolean {
  if (!ts.isMethodDeclaration(prop) && !ts.isPropertyAssignment(prop)) return false;
  if (!ts.isComputedPropertyName(prop.name)) return false;
  let k = prop.name.expression;
  while (ts.isParenthesizedExpression(k)) k = k.expression;
  return ts.isPropertyAccessExpression(k) && L.stdlibGlobalMember(k, "Symbol") === "iterator";
}

/** The function a `[Symbol.iterator]` member defines, when it is written
 * as one (a method, or a function/arrow value). */
function fnOf(prop: ts.MethodDeclaration | ts.PropertyAssignment): ts.MethodDeclaration | ts.FunctionExpression | ts.ArrowFunction | null {
  if (ts.isMethodDeclaration(prop)) return prop;
  let init = prop.initializer;
  while (ts.isParenthesizedExpression(init)) init = init.expression;
  return ts.isFunctionExpression(init) || ts.isArrowFunction(init) ? init : null;
}

/** Lowers the member into the ITERATOR_SLOT entry of `fields` (replacing
 * an earlier entry — a spread's copy or an earlier definition — as a
 * later key definition does in Node). `slotT` is the literal type's slot,
 * undefined when its type has none. */
export function lowerIteratorLiteralMember(
  L: Lowerer,
  prop: ts.MethodDeclaration | ts.PropertyAssignment,
  slotT: IrType | undefined,
  literalT: IrType,
  fields: { name: string; value: IrExpr }[],
): void {
  if (slotT === undefined || slotT.kind !== "func" || slotT.ret.kind !== "generator") {
    L.unsupported(
      "SC1090",
      prop.name,
      `a [Symbol.iterator] member in a literal of type '${L.fmt(literalT)}', which declares no iterator (declare \`[Symbol.iterator](): Iterator<T>\` on the literal's type)`,
    );
  }
  const genT = (slotT as IrType & { kind: "func" }).ret;
  const fn = fnOf(prop);
  let value: IrExpr;
  if (fn !== null) {
    if (fn.asteriskToken === undefined) {
      if (ts.isArrowFunction(fn) && !ts.isBlock(fn.body)) {
        L.unsupported(
          "SC1090",
          fn,
          "a concise-bodied arrow as [Symbol.iterator] (write a block body that returns the iterator object, or a method)",
        );
      }
      // The result the slot spells (Iterator<T>'s generator), and the
      // context mark that adapts the body's iterator-object returns.
      L.lambdaRetOverrides.set(fn, genT);
      markIteratorLambda(fn);
    }
    value = L.lowerLambda(fn);
  } else {
    value = L.lowerExpr((prop as ts.PropertyAssignment).initializer);
  }
  const closure = L.coerceInto(prop, value, slotT!);
  if (!typeEquals(closure.type, slotT!)) {
    L.unsupported(
      "SC1090",
      prop.name,
      `a [Symbol.iterator] member of type '${L.fmt(value.type)}' where the literal's type declares '${L.fmt(slotT!)}'`,
    );
  }
  const at = fields.findIndex((f) => f.name === ITERATOR_SLOT);
  if (at >= 0) fields[at] = { name: ITERATOR_SLOT, value: closure };
  else fields.push({ name: ITERATOR_SLOT, value: closure });
}
