/* The holes of a borrowed slice's list (GH #961), and the `map` that loses
 * them: one whose callback's result has a type answers a typed array, which
 * holds undefined where the list had a hole (SEMANTICS.md S119).
 *
 * A hole the slice itself makes is met when it runs, and the call fails
 * there (`whole`, setup.ts). One the program makes afterwards is not, so a
 * slice whose list may be mapped so and may get a hole is given up. */
import * as ts from "../ts7/adapter.js";
import { climb, isIndexName, isWriteTarget } from "../narrowing/syntax.js";
import type { From } from "./flow.js";

/** The walk these questions are asked in (flow.ts). */
export interface Holds {
  readonly checker: ts.TypeChecker;
  /** The slices `e`'s value may come from. */
  of(e: ts.Expression | undefined): From;
  either(...parts: From[]): From;
}

/** Library functions that write or delete a property of their first
 * argument. */
const WRITERS: Readonly<Record<string, ReadonlySet<string>>> = {
  Object: new Set(["assign", "defineProperty", "defineProperties"]),
  Reflect: new Set(["set", "defineProperty", "deleteProperty"]),
};

const NEVER_A_LIST = ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike | ts.TypeFlags.BooleanLike | ts.TypeFlags.Null | ts.TypeFlags.Undefined;

function strip(e: ts.Expression): ts.Expression {
  let x = e;
  while (ts.isParenthesizedExpression(x)) x = x.expression;
  return x;
}

/** The method a call is of, by a fixed name (through `call` or `apply` as
 * well), and the values it is given, its receiver first. */
function methodCall(call: ts.CallExpression): { readonly name: string; readonly given: readonly ts.Expression[]; readonly through: boolean } | null {
  const nameOf = (e: ts.Expression): string | null =>
    ts.isPropertyAccessExpression(e) ? e.name.text
      : ts.isElementAccessExpression(e) && ts.isStringLiteralLike(e.argumentExpression) ? e.argumentExpression.text : null;
  const callee = strip(call.expression) as ts.PropertyAccessExpression | ts.ElementAccessExpression;
  const name = nameOf(callee);
  if (name === null) return null;
  const inner = strip(callee.expression) as ts.PropertyAccessExpression | ts.ElementAccessExpression;
  const borrowed = name === "call" || name === "apply" ? nameOf(inner) : null;
  return borrowed === null ? { name, given: [callee.expression, ...call.arguments], through: false }
    : { name: borrowed, given: [inner.expression, ...call.arguments], through: true };
}

/** Is `n` written: by an assignment, `++`, `delete`, a destructuring or a
 * loop's head? */
function isWritten(n: ts.Node): boolean {
  let at = n;
  for (;;) {
    if (isWriteTarget(at)) return true;
    const { node, parent } = climb(at);
    if (ts.isForOfStatement(parent) || ts.isForInStatement(parent)) return parent.initializer === node;
    if (ts.isPropertyAssignment(parent) ? parent.initializer !== node
      : !(ts.isArrayLiteralExpression(parent) || ts.isObjectLiteralExpression(parent) || ts.isSpreadElement(parent) || ts.isSpreadAssignment(parent))) return false;
    at = parent;
  }
}

/** May `e`, no slice's list, be a list with a hole? */
function mayHaveHole(cx: Holds, e: ts.Expression): boolean {
  const x = strip(e);
  if (ts.isArrayLiteralExpression(x)) return x.elements.some((el) => ts.isOmittedExpression(el));
  return (cx.checker.getTypeAtLocation(x).flags & NEVER_A_LIST) === 0;
}

/** The slices whose list, or one made with it, `n` may leave with a hole. */
export function holed(cx: Holds, n: ts.Node): From {
  if (ts.isElementAccessExpression(n)) {
    const key = n.argumentExpression;
    const plain = ts.isStringLiteralLike(key) && key.text !== "length" && !isIndexName(key.text);
    return plain || !isWritten(n) ? cx.either() : cx.of(n.expression);
  }
  if (ts.isPropertyAccessExpression(n)) return n.name.text === "length" && isWritten(n) ? cx.of(n.expression) : cx.either();
  if (ts.isArrayLiteralExpression(n)) return n.elements.some((e) => ts.isOmittedExpression(e)) ? cx.of(n) : cx.either();
  if (!ts.isCallExpression(n)) return cx.either();
  const method = methodCall(n);
  if (method === null) return cx.either();
  const [receiver, ...args] = method.given;
  const on = strip(receiver!);
  if (ts.isIdentifier(on) && WRITERS[on.text]?.has(method.name) === true) return cx.of(args[0]);
  if (method.name !== "concat") return cx.either();
  const from = cx.either(...method.given.map((e) => cx.of(e)));
  return from.size > 0 && (method.through || method.given.some((e) => cx.of(e).size === 0 && mayHaveHole(cx, e))) ? from : cx.either();
}

/** The slices whose list `call` maps to a typed array. */
export function mappedTyped(cx: Holds, call: ts.CallExpression): From {
  const method = methodCall(call);
  if (method?.name !== "map") return cx.either();
  const from = cx.either(...(method.through ? method.given.slice(0, 2) : method.given.slice(0, 1)).map((e) => cx.of(e)));
  if (from.size === 0) return from;
  const t = cx.checker.getTypeAtLocation(call);
  const element = cx.checker.isArrayType(t) ? cx.checker.getTypeArguments(t as ts.TypeReference)[0] : undefined;
  return ((element ?? t).flags & ts.TypeFlags.Any) !== 0 ? cx.either() : from;
}
