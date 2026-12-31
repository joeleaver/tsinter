/* Reading a variable or a member that may hold a null the checker does not
 * know of (GH #1132).
 *
 * `let h: H | null = xs[i] ?? null`: `xs[i]` is a plain H to the checker, so
 * the `??` is one too, and by that store it narrows `h` to H. But past the end
 * `h` holds null (null-default.ts), and an answer its narrowed type decides
 * (`h === null` is false) is wrong for it.
 *
 * So in a program with such a `??` each narrowed read that leaves a null out
 * carries a test for it (carried-tests.ts), whatever it reads: the value goes
 * on from variable to variable (`g = h`). The lowering does not see the test:
 * it builds, and refuses, what it does without. Then a read has one of two,
 * the stop only once the program has stored such a null (NULL_STORED):
 *
 * - its answer for null beside that, where a place gives one: a comparison
 *   with null or undefined, a condition, `typeof`, `??`, `?.`, a slot that
 *   takes null (besideNull);
 * - else the stop by name: of the narrowing's own check where the read is
 *   evaluated (SEMANTICS.md S122), and of the test where it is left out, as
 *   the `h.x` of `h.x === null` is.
 *
 * Any other program has no such test. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, NULL_T, typeEquals, type IrExpr, type IrStmt, type IrType } from "../../../ir/nodes.js";
import { pureReemittable } from "./operands.js";
import { mayHoldSlotUndef } from "./undef-values.js";
import { allOf, copied, inPlaceOf, membersHeld, nullOf, onceStored, untested, withNull, withoutNull } from "./carried-tests.js";
import { onlyEvaluated } from "./null-places.js";

const storing = new WeakMap<Lowerer, boolean>();

function inner(e: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  return e;
}

/** Is `d` the literal null? */
export const isNullLiteral = (d: ts.Expression): boolean => inner(d).kind === ts.SyntaxKind.NullKeyword;

/** Is `d` null, or one of its arms or defaults? */
function mayGiveNull(d: ts.Expression): boolean {
  const e = inner(d);
  if (ts.isConditionalExpression(e)) return mayGiveNull(e.whenTrue) || mayGiveNull(e.whenFalse);
  if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) return mayGiveNull(e.right);
  return isNullLiteral(e);
}

const hasNull = (t: ts.Type): boolean => (t.flags & ts.TypeFlags.Null) !== 0 || (t.isUnionType() && t.getTypes().some(hasNull));

/** Does the program have a `??` (or `??=`) that may give a null its type does
 * not have? Wherever it stands: which places take the null is null-default.ts's
 * to say, and one missed here would be a wrong answer. */
function storesNull(L: Lowerer): boolean {
  let found = storing.get(L);
  if (found === undefined) {
    found = false;
    for (const sf of L.program.getSourceFiles()) {
      if (found || sf.isDeclarationFile || !sf.text.includes("??")) continue;
      ts.walkPreorder(sf, (n) => {
        if (!ts.isBinaryExpression(n)) return undefined;
        const op = n.operatorToken.kind;
        if (op !== ts.SyntaxKind.QuestionQuestionToken && op !== ts.SyntaxKind.QuestionQuestionEqualsToken) return undefined;
        found = mayGiveNull(n.right) && !hasNull(L.checker.getTypeAtLocation(n));
        return found ? "stop" : undefined;
      });
    }
    storing.set(L, found);
  }
  return found;
}

/** The narrowed read `e`, with the test for such a null. (A read that is no
 * plain one is always evaluated, and its own check stops on the null.) */
export function markStoredNull(L: Lowerer, e: IrExpr): IrExpr {
  if (e.kind !== "unionNarrow" || !pureReemittable(e.value)) return e;
  const tag = L.armTag(e.unionId, NULL_T);
  if (tag < 0 || !storesNull(L)) return e;
  const { unionId, loc } = e;
  const read = untested(copied(e));
  // Read through other narrowings only where they hold.
  const held = membersHeld(read.value);
  const isNull: IrExpr = { kind: "unionIsTag", unionId, tag, negated: false, value: read.value, type: BOOL, loc };
  const test = allOf([...held, isNull]);
  const stopWhere = (cond: IrExpr): IrStmt => onceStored([{ kind: "if", cond, then: [{ kind: "exprStmt", expr: read, loc }], else_: null, loc }], [], loc);
  if (!otherMemberHas(L, read.value)) return withNull(e, { test, stop: stopWhere(test) });
  const lost: IrExpr = { kind: "unary", op: "!", operand: allOf(held), type: BOOL, loc };
  return withNull(e, { test, stop: stopWhere({ kind: "logical", op: "||", left: lost, right: isNull, type: BOOL, loc }), lost: stopWhere(lost) });
}

/** The types that have no field to read. */
const FIELDLESS: ReadonlySet<IrType["kind"]> = new Set(["undefinedT", "nullT", "f64", "string", "bool", "bigint"]);

/** Does `value` read a field through a narrowing to one member, where another
 * member may have that field too (H[] for a tuple's `v[0]`)? A null in that
 * one is no `value` to the test. Only a member that surely lacks it has none. */
function otherMemberHas(L: Lowerer, value: IrExpr): boolean {
  for (let n = value, first = true; ; first = false) {
    if (n.kind === "upcast") n = n.value;
    if (n.kind !== "recordGet" && n.kind !== "fieldGet") return membersHeld(n).length > 0;
    const { obj, field } = n;
    if (obj.kind === "unionNarrow") {
      const has = (arm: IrType): boolean => {
        if (arm.kind !== "record") return !FIELDLESS.has(arm.kind);
        const type = L.shapes.get(arm.shapeId)?.fields.find((f) => f.name === field)?.type;
        return type !== undefined && (!first || type.kind !== "union" || L.armTag(type.unionId, NULL_T) >= 0);
      };
      if ((L.unions.get(obj.unionId)?.arms ?? []).some((arm, i) => i !== obj.tag && has(arm))) return true;
    }
    n = obj.kind === "unionNarrow" ? obj.value : obj;
  }
}

/** `lower(e)`, and beside it `answer`: what that is where `e` is a narrowed
 * read that holds such a null. `e` is lowered as if it held none. */
export function besideNull<T extends IrExpr | null>(e: IrExpr, lower: (e: IrExpr) => T, answer: IrExpr): T {
  const stored = nullOf(e);
  if (stored === undefined || stored.answer !== undefined) return lower(e);
  const built = lower(withoutNull(e));
  if (built === null) return built;
  // (Null's answer is the same: nothing to ask.)
  if ((built.kind === "boolLit" || built.kind === "strLit") && built.kind === answer.kind && built.value === answer.value) return built;
  return withNull(built, stored, answer);
}

/** `e` for a `??` or a `?.`, which take null as they take undefined: the
 * slot's undefined where it holds null. */
export function nullAsUndefined(e: IrExpr): IrExpr {
  return mayHoldSlotUndef(e) ? besideNull(e, (read) => read, { kind: "slotUndef", type: e.type, loc: e.loc }) : e;
}

/** Does evaluating `taken` start with a read that `test` finds null, and so
 * stop there by itself, whatever a place makes of it? */
function readsSameNull(taken: IrExpr, test: IrExpr): boolean {
  const key = (e: IrExpr): string => JSON.stringify(e, (k, v: unknown) => (k === "loc" ? undefined : v));
  for (let n: IrExpr | undefined = taken; n !== undefined; ) {
    const own = nullOf(n);
    if (own !== undefined && own.answer === undefined && key(own.test) === key(test)) return true;
    n = n.kind === "recordGet" || n.kind === "fieldGet" ? n.obj : n.kind === "unionNarrow" || n.kind === "downcast" || n.kind === "upcast" ? n.value : undefined;
  }
  return false;
}

/** `taken`, the arm of a conditional the lowering chose for the constant
 * `cond`, in its place. Where null makes `cond` the other constant, `other` is
 * the value, if it is a literal of the same type; any other is not lowered, as
 * without the null, and stops. So does a value whose place may read more than
 * what it evaluates to (null-places.ts). */
export function inPlaceOfTest(L: Lowerer, cond: IrExpr, taken: IrExpr, other: ts.Expression): IrExpr {
  const stored = nullOf(cond);
  const arm = inner(other);
  const plain = ts.isStringLiteral(arm) || ts.isNumericLiteral(arm) || arm.kind === ts.SyntaxKind.TrueKeyword || arm.kind === ts.SyntaxKind.FalseKeyword;
  if (stored?.answer === undefined || !plain) return inPlaceOf(cond, taken);
  const value = L.lowerExpr(arm);
  if (!typeEquals(value.type, taken.type) || (value.kind !== "boolLit" && !readsSameNull(taken, stored.test) && !onlyEvaluated(L, other.parent, value))) return inPlaceOf(cond, taken);
  return withNull(inPlaceOf(withoutNull(cond), taken), stored, value);
}
