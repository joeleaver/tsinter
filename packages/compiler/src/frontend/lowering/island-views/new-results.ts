/* New results of host functions (GH #1056; SEMANTICS.md S115).
 *
 * A function on the global object that answers `JSON.parse(text)` hands its
 * caller a value dynamic code built, which is no view of the declared type.
 * The call may still take it as that type by building the typed value from
 * it, when nothing else holds the parsed value: then no program can tell the
 * two apart. This module decides, over the finished lowering,
 *
 *   - which compiled functions answer only such NEW values (returnsOnlyNew):
 *     a syntactic proof over every return, where any doubt means no. The
 *     parsed value has to reach the return as `JSON.parse` made it: a
 *     function, a cast or a generic on the way that gives it a type may have
 *     converted it, and the answer is then a view of that type;
 *   - which calls have a declared type of their own (settledUse), and which
 *     of those types a call may build (buildable).
 *
 * The backend (dyn/new-results.ts) then checks per call that the answer is
 * the value such a function has just returned to it, and that it fits the
 * type exactly, every declared key present. Anything else ends at S115's
 * named stop. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { accessorSlotProp, typeKey, type IrModule, type IrType } from "../../../ir/nodes.js";
import { isJsSourceFileName } from "../../shared.js";
import { mixesFamily } from "../record-families.js";
import { fixedUserFunction, isStdCall } from "./freshness.js";

/** Remembers a lowered function that may answer only new values: a plain
 * TypeScript function whose result is a dynamic value. The proof waits for
 * buildNewResults, which most programs never need. */
export function noteDynamicAnswer(L: Lowerer, node: ts.Node, name: string, ret: IrType, plain: boolean): void {
  if (!plain || (ret.kind !== "jsval" && ret.kind !== "dyn")) return;
  if (!ts.isArrowFunction(node) && !ts.isFunctionExpression(node) && !ts.isFunctionDeclaration(node)) return;
  if (isJsSourceFileName(node.getSourceFile().fileName)) return;
  L.dynamicAnswers.set(name, node);
}

/** Does the ambient call `e`, which lands in `t`, declare that type itself,
 * the same one in every lowering of the call? Not when it lands in its
 * slot's type (ambient-globals.ts landingTypeOf), and not inside a generic
 * function or class, whose code is lowered once per instance. */
export function settledUse(L: Lowerer, e: ts.Expression, t: IrType): boolean {
  const own = L.mapTypeOf(L.typeOf(e));
  if (own === null || typeKey(own) !== typeKey(t)) return false;
  for (let n: ts.Node | undefined = e.parent; n !== undefined; n = n.parent) {
    if ((ts.isClassDeclaration(n) || ts.isClassExpression(n)) && (n.typeParameters?.length ?? 0) > 0) return false;
    // The signature also has the type parameters a slot's type gives a function literal.
    if (ts.isFunctionLike(n) && (L.checker.getSignatureFromDeclaration(n)?.typeParameters?.length ?? 0) > 0) return false;
  }
  return true;
}

/** Parentheses, `!` and casts to `any`/`unknown` keep a value as it is. A
 * cast to another type may convert it: no unwrapping there. */
function unwrapDynamic(L: Lowerer, e: ts.Expression): ts.Expression {
  let n = e;
  for (;;) {
    if (ts.isParenthesizedExpression(n) || ts.isNonNullExpression(n)) n = n.expression;
    else if (ts.isAsExpression(n) && isDynamicType(L.typeOf(n))) n = n.expression;
    else return n;
  }
}

function isDynamicType(t: ts.Type): boolean {
  return (t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0;
}

/** One function's proof under way. `open`: the functions being proven, whose
 * recursive calls answer what one of their other returns makes. `plain`: the
 * functions noteDynamicAnswer took. `makes`: a parsed value or a `[]` was
 * among the answers; a function that only throws or answers `null` has
 * nothing to hand over. */
interface Proof {
  readonly open: Set<ts.Node>;
  readonly plain: ReadonlySet<ts.Node>;
  makes: boolean;
}

/** Is every object `e` can evaluate to made by this evaluation and held by
 * nothing else? (`null` and `undefined` are no objects.) */
function isNew(L: Lowerer, e: ts.Expression, proof: Proof): boolean {
  const n = unwrapDynamic(L, e);
  if (n.kind === ts.SyntaxKind.NullKeyword) return true;
  if (ts.isIdentifier(n)) return n.text === "undefined" && (L.typeOf(n).flags & ts.TypeFlags.Undefined) !== 0;
  if (ts.isArrayLiteralExpression(n)) {
    proof.makes = true;
    return n.elements.length === 0;
  }
  if (ts.isConditionalExpression(n)) return isNew(L, n.whenTrue, proof) && isNew(L, n.whenFalse, proof);
  if (ts.isBinaryExpression(n)) {
    return n.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken && isNew(L, n.left, proof) && isNew(L, n.right, proof);
  }
  if (!ts.isCallExpression(n) || n.questionDotToken !== undefined || !isDynamicType(L.typeOf(n))) return false;
  if (ts.isPropertyAccessExpression(n.expression)) {
    proof.makes = true;
    return n.expression.questionDotToken === undefined && isStdCall(L, n, "JSON", "parse") &&
      n.arguments.length === 1 && !ts.isSpreadElement(n.arguments[0]!);
  }
  const fn = fixedUserFunction(L, n);
  return fn !== null && returnsOnlyNew(L, fn, proof);
}

/** Is the result of `fn` typed `any` or `unknown` by the function itself? The
 * slot that holds it may say so over a function with a typed result
 * (`const read: () => unknown = (): Peg => JSON.parse(text)`), which has
 * converted the value. */
function answersUntyped(L: Lowerer, fn: ts.Node): boolean {
  const sig = L.checker.getSignatureFromDeclaration(fn as ts.SignatureDeclaration);
  return sig !== undefined && isDynamicType(L.checker.getReturnTypeOfSignature(sig));
}

/** Does every return of `fn` answer a new value (isNew), as it is? */
function returnsOnlyNew(L: Lowerer, fn: ts.Node, proof: Proof): boolean {
  const { open } = proof;
  if (open.has(fn)) return true;
  if (!proof.plain.has(fn) || !answersUntyped(L, fn)) return false;
  const body = (fn as { body?: ts.Node }).body;
  if (body === undefined) return false;
  open.add(fn);
  let all = true;
  if (ts.isExpression(body)) all = isNew(L, body, proof);
  else {
    ts.walkPreorder(body, (x) => {
      if (x !== body && ts.isFunctionLike(x)) return "skip";
      if (ts.isReturnStatement(x) && x.expression !== undefined && !isNew(L, x.expression, proof)) all = false;
      return undefined;
    });
  }
  open.delete(fn);
  return all;
}

/** Can a value of type `t` be built from parsed JSON with nothing lost: only
 * numbers, strings, booleans, `null`, `undefined`, `unknown`, and lists,
 * tuples, records and unions of them? */
function buildable(L: Lowerer, t: IrType, seen: Set<string>): boolean {
  const key = typeKey(t);
  if (seen.has(key)) return true;
  seen.add(key);
  switch (t.kind) {
    case "f64":
    case "string":
    case "bool":
    case "nullT":
    case "undefinedT":
    case "jsval":
    case "dyn":
      return true;
    case "array":
      return buildable(L, t.elem, seen);
    case "union":
      // (With a family's record, the value could be another arm's: S179.)
      return !mixesFamily(L, t) && (L.unions.get(t.unionId)?.arms ?? []).every((a) => buildable(L, a, seen));
    case "record": {
      const shape = L.shapes.get(t.shapeId);
      if (shape === undefined || !shape.fields.every((f) => buildable(L, f.type, seen))) return false;
      if (shape.tuple === true) return true;
      if ((shape.protoMethods ?? []).length > 0) return false;
      if (shape.indexValue !== undefined) return shape.fields.length === 0 && buildable(L, shape.indexValue, seen);
      return !shape.fields.some((f) => f.internal === true || f.added === true || f.name === "__proto__" || accessorSlotProp(f.name) !== null);
    }
    default:
      return false;
  }
}

/** IrModule.newResults over the finished lowering, or null when no call can
 * take a new value: no such function, or no such call. */
export function buildNewResults(L: Lowerer): NonNullable<IrModule["newResults"]> | null {
  if (L.buildableUses.length === 0 || L.dynamicAnswers.size === 0) return null;
  const uses = L.buildableUses.filter((t) => buildable(L, t, new Set()));
  if (uses.length === 0) return null;
  const plain = new Set(L.dynamicAnswers.values());
  const fns = [...L.dynamicAnswers].filter(([, node]) => {
    const proof: Proof = { open: new Set(), plain, makes: false };
    return returnsOnlyNew(L, node, proof) && proof.makes;
  }).map(([name]) => name);
  if (fns.length === 0) return null;
  const types = new Set<string>();
  for (const t of uses) {
    const arms = t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? []) : [t];
    for (const a of arms) if (a.kind === "record" || a.kind === "array") types.add(typeKey(a));
  }
  return { fns, types: [...types] };
}
