/* New results of host functions (GH #1056; SEMANTICS.md S115).
 *
 * A function on the global object that answers `JSON.parse(text)` hands its
 * caller a value dynamic code built, which is no view of the declared type.
 * The call may still take it as that type by building the typed value from
 * it, when nothing else holds the parsed value: then no program can tell the
 * two apart. This module decides, over the finished lowering,
 *
 *   - which compiled functions answer only such NEW values (returnsOnlyNew):
 *     a syntactic proof over every return, where any doubt means no;
 *   - which declared types a call may build from one (buildable);
 *   - which absent keys such a type allows: those it declares with its own
 *     `?` (ownOptionals). A shape's `optional` flag does not say that: types
 *     share shapes, and a checked conversion marks every field with an
 *     `undefined` arm (lowererb/presence.ts, GH #1247).
 *
 * The backend (dyn/new-results.ts) then checks per call that the answer is
 * the value such a function has just returned to it, and that it fits the
 * type exactly. Anything else ends at S115's named stop. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { accessorSlotProp, recordOrderFields, typeKey, type IrModule, type IrType } from "../../../ir/nodes.js";
import { isJsSourceFileName } from "../../shared.js";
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

/** Remembers the checker type behind `t`, the type the ambient call `e`
 * lands in (ambient-globals.ts landingTypeOf reads the same two). */
export function noteBuildableUse(L: Lowerer, e: ts.Expression, t: IrType): void {
  const own = L.typeOf(e);
  const declared = L.mapTypeOf(own) !== null ? own : L.checker.getContextualType(e);
  if (declared !== undefined) L.buildableUses.push({ type: declared, mapped: t });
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
 * recursive calls answer what one of their other returns makes. `makes`: a
 * parsed value or a `[]` was among the answers; a function that only throws
 * or answers `null` has nothing to hand over. */
interface Proof {
  readonly open: Set<ts.Node>;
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
  return fn !== null && !isJsSourceFileName(fn.getSourceFile().fileName) && returnsOnlyNew(L, fn, proof);
}

/** Does every return of `fn` answer a new value (isNew)? */
function returnsOnlyNew(L: Lowerer, fn: ts.Node, proof: Proof): boolean {
  const { open } = proof;
  if (open.has(fn)) return true;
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
 * tuples, records and unions of them, whose keys come back in Node's order? */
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
      return (L.unions.get(t.unionId)?.arms ?? []).every((a) => buildable(L, a, seen));
    case "record": {
      const shape = L.shapes.get(t.shapeId);
      if (shape === undefined || !shape.fields.every((f) => buildable(L, f.type, seen))) return false;
      if (shape.tuple === true) return true;
      if ((shape.protoMethods ?? []).length > 0) return false;
      if (shape.indexValue !== undefined) return shape.fields.length === 0 && buildable(L, shape.indexValue, seen);
      if (shape.fields.some((f) => f.internal === true || f.added === true || f.name === "__proto__" || accessorSlotProp(f.name) !== null)) return false;
      // The declared order must be the order Node lists the keys in: number-like keys come first there.
      const order = shape.declaredOrder ?? shape.fields.map((f) => f.name);
      const listed = recordOrderFields(shape).map((f) => f.name);
      return listed.length === shape.fields.length && listed.every((name, i) => name === order[i]);
    }
    default:
      return false;
  }
}

/** The checker types looked at before a declared type counts as endless. */
const MAX_TYPES = 2000;

/** Per shape of the declared types `roots`: the keys every one of those
 * types that has the shape declares with `?`. Null when one is endless. */
function ownOptionals(L: Lowerer, roots: readonly ts.Type[]): Record<string, string[]> | null {
  const optional = new Map<string, Set<string>>();
  const required = new Map<string, Set<string>>();
  const seen = new Set<ts.Type>();
  const todo = [...roots];
  while (todo.length > 0) {
    const t = todo.pop()!;
    if (seen.has(t)) continue;
    seen.add(t);
    if (seen.size > MAX_TYPES) return null;
    if (t.isUnionType()) {
      todo.push(...t.getTypes());
      continue;
    }
    if ((t.flags & ts.TypeFlags.Object) === 0 && (t.flags & ts.TypeFlags.Intersection) === 0) continue;
    const mapped = L.mapTypeOf(t);
    if (mapped === null) continue;
    if (mapped.kind === "array" || (mapped.kind === "record" && L.shapes.get(mapped.shapeId)?.tuple === true)) {
      todo.push(...L.checker.getTypeArguments(t as ts.TypeReference));
      continue;
    }
    if (mapped.kind !== "record") continue;
    for (const p of L.checker.getPropertiesOfType(t)) {
      const into = (p.flags & ts.SymbolFlags.Optional) !== 0 ? optional : required;
      const names = into.get(mapped.shapeId) ?? new Set<string>();
      into.set(mapped.shapeId, names.add(p.name));
      todo.push(L.checker.getTypeOfSymbol(p));
    }
    for (const info of L.checker.getIndexInfosOfType(t)) todo.push(info.valueType);
  }
  const out: Record<string, string[]> = {};
  for (const [id, names] of optional) {
    const own = [...names].filter((n) => required.get(id)?.has(n) !== true).sort();
    if (own.length > 0) out[id] = own;
  }
  return out;
}

/** IrModule.newResults over the finished lowering, or null when no call can
 * take a new value: no such function, or no such call. */
export function buildNewResults(L: Lowerer): NonNullable<IrModule["newResults"]> | null {
  if (L.buildableUses.length === 0 || L.dynamicAnswers.size === 0) return null;
  const uses = L.buildableUses.filter((u) => buildable(L, u.mapped, new Set()));
  if (uses.length === 0) return null;
  const fns = [...L.dynamicAnswers].filter(([, node]) => {
    const proof: Proof = { open: new Set(), makes: false };
    return returnsOnlyNew(L, node, proof) && proof.makes;
  }).map(([name]) => name);
  if (fns.length === 0) return null;
  const absent = ownOptionals(L, uses.map((u) => u.type));
  if (absent === null) return null;
  const types = new Set<string>();
  for (const { mapped } of uses) {
    const arms = mapped.kind === "union" ? (L.unions.get(mapped.unionId)?.arms ?? []) : [mapped];
    for (const a of arms) if (a.kind === "record" || a.kind === "array") types.add(typeKey(a));
  }
  return { fns, types: [...types], absent };
}
