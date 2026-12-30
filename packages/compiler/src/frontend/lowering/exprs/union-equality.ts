/* `===` / `!==` (and `case`) with a union-typed operand.
 *
 * A union value is a tag (its arm) and a payload, and `unionEq` compares the
 * tag first; two arms of its own union that can hold one object it compares
 * by reference (ir/tuple-pairs.ts `sharedArms`: a tuple and its array, a
 * class and one below it). Three cases are lowered here:
 *
 *   one object under two arms   `B | D` holds a D under either arm, whichever
 *                               type it came in from. The tags differ and the
 *                               object is one, so each pair of arms where one
 *                               class is above the other compares the
 *                               references. An upcast keeps the reference, so
 *                               equal references are one object. The same for
 *                               `typeof B | typeof D`: a class is one object,
 *                               never copied into another class's type.
 *   two different unions        `R1 | R2` beside `R1 | R2 | undefined`. Both
 *                               operands enter the union of all their arms,
 *                               each under its own arm, and compare there.
 *   a value with no arm         a number beside the `null | undefined` of a
 *                               phantom field (types/phantom-fields.ts), which
 *                               TypeScript calls `number | undefined`. Such a
 *                               value can't enter the union (coerceInto makes
 *                               it a stop there), and equals none of its
 *                               values but undefined (`strands`).
 *
 * Every other comparison is the plain `unionEq`. Its known gaps: one function
 * under two function types (GH #697), a class value beside the record of its
 * statics (GH #670).
 *
 * Different unions were refused (SC1090) before this, so they compare only
 * where the answer is sure: arms that are primitives, class instances and
 * records. The rest is still refused, because an object of another kind can
 * have two representations that nothing judges: a function adapted through
 * `any` (GH #649), a callable record (GH #698), a class value copied into a
 * record (GH #670). The `across` mark makes the width-copy pass (SEMANTICS.md
 * S125) take every arm as compared by identity, so it refuses the copies it
 * knows; and for records, which other places build anew as well
 * (`process.env`, GH #706), across-records.ts refuses the comparison unless
 * every source of them in the program is known to keep the reference. */
import * as ts from "../../ts7/adapter.js";
import { BOOL, typeEquals, typeKey, type IrExpr, type IrStmt, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { isOrBelow, PRIMITIVE_ARMS } from "../lower-class-unions.js";
import type { Lowerer } from "../lowerer.js";
import { slotDisjoint } from "../calls/object-static-is.js";
import { unionOf } from "../stream/callbacks.js";

type UnionType = IrType & { kind: "union" };

/** An operand as the arms it may hold: a plain value is its one arm. */
const armsOf = (L: Lowerer, t: IrType): readonly IrType[] => (t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? []) : [t]);

/** Two different types of one class and its ancestor, instances or class
 * values: the ancestor's. */
function upperClass(L: Lowerer, a: IrType, b: IrType): IrType | null {
  if ((a.kind !== "object" && a.kind !== "classval") || b.kind !== a.kind || a.className === b.className) return null;
  return isOrBelow(L, a.className, b.className) ? b : isOrBelow(L, b.className, a.className) ? a : null;
}

/** Could a value sit under one arm of `a` and a related one of `b`? */
const haveRelatedArms = (L: Lowerer, a: IrType, b: IrType): boolean =>
  armsOf(L, a).some((x) => armsOf(L, b).some((y) => upperClass(L, x, y) !== null));

/** `%union.same.<n>(l, r)`:
 *
 *   if (l holds arm i) { if (r holds arm j) return l.i === r.j; … }   // i, j related classes
 *   return <rest>(l, r);
 *
 * `rest` compares every other pair. */
function relatedHelper(L: Lowerer, lt: IrType, rt: IrType, loc: SrcLoc, rest: (l: IrExpr, r: IrExpr) => IrExpr): string {
  const key = `same:${typeKey(lt)}:${typeKey(rt)}`;
  const existing = L.retagHelpers.get(key);
  if (existing !== undefined) return existing;
  const name = `%union.same.${L.retagHelpers.size}`;
  L.retagHelpers.set(key, name);
  const l: IrExpr = { kind: "varRef", localId: "l.0", type: lt, loc };
  const r: IrExpr = { kind: "varRef", localId: "r.0", type: rt, loc };
  const atArm = (side: IrExpr, tag: number, then: IrStmt[]): IrStmt[] =>
    side.type.kind === "union"
      ? [{ kind: "if", cond: { kind: "unionIsTag", unionId: side.type.unionId, tag, negated: false, value: side, type: BOOL, loc }, then, else_: null, loc }]
      : then;
  const payload = (side: IrExpr, tag: number, type: IrType): IrExpr =>
    side.type.kind === "union" ? { kind: "unionNarrow", unionId: side.type.unionId, tag, value: side, type, loc } : side;
  // (Class values compare as they are: one class object, whatever its type.)
  const upTo = (side: IrExpr, up: IrType): IrExpr => (up.kind === "object" ? L.upcastTo(side, up.className) : side);
  const body: IrStmt[] = [];
  for (const [i, a] of armsOf(L, lt).entries()) {
    const hits = armsOf(L, rt).flatMap((b, j): IrStmt[] => {
      const up = upperClass(L, a, b);
      if (up === null) return [];
      const same: IrExpr = { kind: "bin", op: "===", left: upTo(payload(l, i, a), up), right: upTo(payload(r, j, b), up), type: BOOL, loc };
      return atArm(r, j, [{ kind: "return", value: same, loc }]);
    });
    if (hits.length > 0) body.push(...atArm(l, i, hits));
  }
  if (body.at(-1)?.kind !== "return") body.push({ kind: "return", value: rest(l, r), loc });
  L.liftedFns.push({
    name,
    params: [{ localId: "l.0", name: "l", type: lt }, { localId: "r.0", name: "r", type: rt }],
    returnType: BOOL,
    locals: [{ id: "l.0", name: "l", type: lt, mutable: false }, { id: "r.0", name: "r", type: rt, mutable: false }],
    body,
    loc,
  });
  return name;
}

/** Has the union `union` no arm that could hold a value of the plain type
 * `type`, so that the two share no value but a slot's undefined? For the types
 * that a conversion into the union would stop (strandedCoercionTrap); an object
 * can be under an arm of another type, so none of its arms may be one. */
export function strands(L: Lowerer, union: UnionType, type: IrType): boolean {
  if (type.kind === "f64" || type.kind === "bool" || type.kind === "string") return L.armTag(union.unionId, type) < 0;
  return (type.kind === "record" || type.kind === "array") && armsOf(L, union).every((a) => PRIMITIVE_ARMS.has(a.kind));
}

/** `left === right` where one of them `strands`. */
export function strandedEquality(L: Lowerer, left: IrExpr, right: IrExpr, negated: boolean, loc: SrcLoc): IrExpr {
  const same = slotDisjoint(L, left, right, loc);
  return negated ? { kind: "unary", op: "!", operand: same, type: BOOL, loc } : same;
}

/** `left === right` for two operands `related` says may hold one object
 * under two arms, `rest` for two that can't. */
function compare(L: Lowerer, left: IrExpr, right: IrExpr, negated: boolean, loc: SrcLoc, rest: (l: IrExpr, r: IrExpr, negated: boolean) => IrExpr): IrExpr {
  if (!haveRelatedArms(L, left.type, right.type)) return rest(left, right, negated);
  const callee = relatedHelper(L, left.type, right.type, loc, (l, r) => rest(l, r, false));
  const same: IrExpr = { kind: "call", callee, args: [left, right], type: BOOL, loc };
  return negated ? { kind: "unary", op: "!", operand: same, type: BOOL, loc } : same;
}

/** `left === right`, both of the union `union`; `entered` is the type of a
 * plain operand that was wrapped into it. */
export function sameUnionEquality(L: Lowerer, union: UnionType, left: IrExpr, right: IrExpr, entered: IrType | null, negated: boolean, loc: SrcLoc): IrExpr {
  const eq = (l: IrExpr, r: IrExpr, not: boolean): IrExpr =>
    ({ kind: "unionEq", unionId: union.unionId, negated: not, sameValue: false, left: l, right: r, type: BOOL, loc });
  // Only an instance or a class value can be under two of the arms compared.
  return entered !== null && entered.kind !== "object" && entered.kind !== "classval" ? eq(left, right, negated) : compare(L, left, right, negated, loc, eq);
}

/** An arm whose values compare across unions: see the header. */
const comparesAcross = (L: Lowerer, t: IrType): boolean =>
  PRIMITIVE_ARMS.has(t.kind) || t.kind === "object" ||
  (t.kind === "record" && !(L.shapes.get(t.shapeId)?.fields.some((f) => f.name.startsWith("%")) ?? true));

/** `left === right` over operands of two types, at least one a union. Null
 * where an arm of either can't be compared for sure. */
function acrossUnions(L: Lowerer, left: IrExpr, right: IrExpr, negated: boolean, loc: SrcLoc): IrExpr | null {
  const [la, ra] = [armsOf(L, left.type), armsOf(L, right.type)];
  if (![...la, ...ra].every((a) => comparesAcross(L, a))) return null;
  const all = unionOf(L, [...new Map([...la, ...ra].map((a) => [typeKey(a), a])).values()]) as UnionType;
  // Every arm is one of `all`'s own, so each operand only changes its tag.
  return compare(L, left, right, negated, loc, (l, r, not) => ({
    kind: "unionEq", unionId: all.unionId, negated: not, sameValue: false, across: true,
    left: L.coerceToExpected(l, all), right: L.coerceToExpected(r, all), type: BOOL, loc,
  }));
}

/** `left === right` (`!==` when `negated`), at least one of them a union;
 * the nodes are the operands'. Null where nothing sure answers it: the
 * caller refuses the comparison. */
export function lowerUnionEquality(
  L: Lowerer,
  [leftNode, left]: readonly [ts.Node, IrExpr],
  [rightNode, right]: readonly [ts.Node, IrExpr],
  negated: boolean,
  loc: SrcLoc,
): IrExpr | null {
  const [union, other] = left.type.kind === "union" ? [left.type, right.type] : [right.type as UnionType, left.type];
  if (!L.eqComparableUnion(union.unionId)) return null;
  if (other.kind === "union" && !typeEquals(union, other)) return acrossUnions(L, left, right, negated, loc);
  if (strands(L, union, other)) return strandedEquality(L, left, right, negated, loc);
  // An instance beside a union that lists only classes below its own.
  if (other.kind === "object") {
    const classes = armsOf(L, union).filter((a) => a.kind === "object");
    if (!classes.some((a) => isOrBelow(L, other.className, a.className)) && classes.some((a) => isOrBelow(L, a.className, other.className))) {
      return acrossUnions(L, left, right, negated, loc);
    }
  }
  return sameUnionEquality(L, union, L.coerceInto(leftNode, left, union), L.coerceInto(rightNode, right, union), other.kind === "union" ? null : other, negated, loc);
}
