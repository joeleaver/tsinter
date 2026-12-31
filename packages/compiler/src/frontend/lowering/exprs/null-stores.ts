/* Where a variable or a member may hold a null the checker does not know of
 * (GH #1132).
 *
 * `let h: H | null = xs[i] ?? null`: `xs[i]` is a plain H to the checker, so
 * the `??` is one too, and by that store it narrows `h` to H. But past the end
 * `h` holds null (null-default.ts), and a test its narrowed type decides
 * (`h === null`) has to ask the value.
 *
 * So in a program that puts such a `??` where null can go, every narrowing
 * that leaves a null out is marked (`nullStored`), whatever it reads: the value
 * goes on from variable to variable (`g = h`). A comparison with null or
 * undefined, a condition, `typeof`, `??`, `?.` and a slot that takes null
 * (non-null.ts intoNullSlot) then read the value as declared. Every other use needs the
 * narrowed type, whose check stops on the null by name (SEMANTICS.md S122).
 * Any other program has no mark. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, NULL_T, type IrExpr } from "../../../ir/nodes.js";
import { bindOnce } from "./operands.js";

const storing = new WeakMap<Lowerer, boolean>();

/** Is `d` the literal null? */
export function isNullLiteral(d: ts.Expression): boolean {
  while (ts.isParenthesizedExpression(d)) d = d.expression;
  return d.kind === ts.SyntaxKind.NullKeyword;
}

const hasNull = (t: ts.Type): boolean => (t.flags & ts.TypeFlags.Null) !== 0 || (t.isUnionType() && t.getTypes().some(hasNull));

/** Is `n` a `?? null` typed without null, in a place that may take one? */
function nullIntoPlace(L: Lowerer, n: ts.Node): boolean {
  if (!ts.isBinaryExpression(n) || n.operatorToken.kind !== ts.SyntaxKind.QuestionQuestionToken || !isNullLiteral(n.right)) return false;
  if (hasNull(L.checker.getTypeAtLocation(n))) return false;
  let p = n.parent;
  while (ts.isParenthesizedExpression(p) || ts.isConditionalExpression(p)) p = p.parent;
  // (A literal a pattern takes apart has no type from there, and the target of
  // a `??=` has its narrowed one.)
  if (ts.isBinaryExpression(p) || ts.isArrayLiteralExpression(p) || ts.isPropertyAssignment(p)) return true;
  const place = L.checker.getContextualType(n);
  return place !== undefined && hasNull(place);
}

/** Does the program store such a null? */
function storesNull(L: Lowerer): boolean {
  let found = storing.get(L);
  if (found === undefined) {
    found = false;
    for (const sf of L.program.getSourceFiles()) {
      if (found || sf.isDeclarationFile || !sf.text.includes("??")) continue;
      ts.walkPreorder(sf, (n) => ((found = nullIntoPlace(L, n)) ? "stop" : undefined));
    }
    storing.set(L, found);
  }
  return found;
}

/** The value as declared of `e`, a narrowed read that may hold such a null:
 * a union with null in it. Any other `e` is answered as it is. */
export function asStored(L: Lowerer, e: IrExpr): IrExpr {
  if (e.kind !== "unionNarrow" || e.nullStored !== true) return e;
  // (One with a dynamic arm takes fewer of these uses than its narrowed type.)
  return L.unions.get(e.unionId)!.arms.every((a) => a.kind !== "dyn" && a.kind !== "caught" && a.kind !== "jsval") ? e.value : e;
}

/** The narrowing `e` of a value `read` that is not null. */
export function withoutNull(e: IrExpr & { kind: "unionNarrow" }, read: IrExpr): IrExpr {
  const rest = { ...e, value: read };
  delete rest.nullStored;
  return rest;
}

/** `e` for a `??` or a `?.`, which take null as they take undefined: such a
 * read, with the slot's undefined where it holds null. */
export function nullAsUndefined(L: Lowerer, e: IrExpr): IrExpr {
  if (e.kind !== "unionNarrow" || e.nullStored !== true) return e;
  const { unionId, type, loc } = e;
  return bindOnce(L, e.value, loc, (value) => ({
    kind: "ternary",
    cond: { kind: "unionIsTag", unionId, tag: L.armTag(unionId, NULL_T), negated: false, value, type: BOOL, loc },
    then: { kind: "slotUndef", type, loc },
    else_: withoutNull(e, value),
    type,
    loc,
  }));
}

/** Does a value read through `e`, a pure read, hang on such a narrowing? Its
 * check has to run, so no fold may drop `e` (operands.ts droppableStatic). */
export function readsStoredNull(e: IrExpr): boolean {
  if (e.kind === "recordGet" || e.kind === "fieldGet") return readsStoredNull(e.obj);
  if (e.kind === "downcast") return readsStoredNull(e.value);
  return e.kind === "unionNarrow" && (e.nullStored === true || readsStoredNull(e.value));
}

/** The mark of a narrowing out of the union `unionId`. */
export function storedNullMark(L: Lowerer, unionId: string): { nullStored?: true } {
  return L.armTag(unionId, NULL_T) >= 0 && storesNull(L) ? { nullStored: true } : {};
}
