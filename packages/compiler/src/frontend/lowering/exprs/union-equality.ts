/* `===` / `!==` (and `case`) with a union-typed operand.
 *
 * A union value is a tag (its arm) and a payload. `unionEq` compares tags
 * first, so it is right only where no object can sit under two of the arms
 * in play. Elsewhere one value can: a `D` instance in `B | string` and in
 * `D | undefined`, or under either arm of `B | D`. Then equality is asked
 * arm by arm: an interned helper takes both operands, finds the arm each
 * holds, and compares the payloads of every pair of arms that can hold the
 * same JavaScript value. The call evaluates each operand once, left to right.
 *
 * Can two arms of different types hold one object? A value changes its
 * static type only where a coercion (lowererb/coerce.ts) lets it: some keep
 * the object, some copy it, and the rest refuse the build or stop the run,
 * so that neither program gets as far as comparing.
 *
 *   arms                                  one object?  why
 *   two primitives, or one beside any     no           values of two kinds
 *   null or undefined beside another      no           a unit is its own kind
 *   two classes, one above the other      YES          an upcast
 *   two other classes, two instantiations no           refused; through `any`, stopped
 *     of one generic class included
 *   two class values (`typeof A`)         YES          an upcast
 *   two function types                    YES          an arity drop or an adapter, both with
 *                                                      the function's own identity
 *   two promise types                     YES          `Promise<void>` takes any promise
 *   two records, a record and an array    no (copy)    width and tuple copies
 *   two arrays                            no (copy)    width copies; see `any[]` below
 *   a record and a class instance         no (copy)    either way round
 *   two Maps, two Sets, two typed arrays  no           refused
 *   an error beside another class         as classes   the builtin errors are classes here
 *   any other two kinds (handles, URL,    no           refused
 *     RegExp, ArrayBuffer, ... included)
 *   a class value and a record its        UNKNOWN      a projection of the statics, which
 *     statics could fill                               no pass judges
 *   a function and a callable record      UNKNOWN      the record holds the function
 *   an `any[]` beside another array       UNKNOWN      it shares with the dynamic world
 *   `any`, `unknown` beside anything      UNKNOWN      could hold (a view of) either
 *
 * "no (copy)": JavaScript has one object there and this build two. The
 * width-copy pass (SEMANTICS.md S125) reads the helper's name and takes
 * every arm of both operands as compared by identity, as it does for
 * `unionEq`, so a program that makes such a copy refuses to build rather
 * than answering false. UNKNOWN refuses the comparison itself (SC1090). */
import type { Lowerer } from "../lowerer.js";
import type { ClassInfo } from "../classes/class-info.js";
import { BOOL, DYN_HANDLE_KINDS, isUnitType, typeEquals, typeKey, VOID, type IrExpr, type IrStmt, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { isOrBelow } from "../lower-class-unions.js";
import type * as ts from "../../ts7/adapter.js";
import { findStaticOn } from "../classes/hierarchy.js";
import { isUndefExpr } from "./undef-values.js";

/** Can values at two arms be one JavaScript value? "same": compare the
 * payloads; "never": they cannot; "unknown": nothing here can tell. */
type Pair = "never" | "same" | "unknown";

/** Kinds no static equality answers for (the dynamic world's, and void). */
const DYNAMIC = new Set<IrType["kind"]>(["dyn", "jsval", "caught", "void"]);

/** Kinds the `bin` node compares (by value, or by reference), given equal
 * types: the rest go through `unionEq`. */
const BIN_KINDS = new Set<IrType["kind"]>(["f64", "bool", "array", "map", "set", "record", "symbol", "bytes", "arraybuffer", "regex", "promise"]);

/** Could the static side of `className`, or of a class below it, become a
 * record of this shape (lowererb/width-helpers.ts classStaticsProjection)? */
function staticsCouldFill(L: Lowerer, className: string, shapeId: string): boolean {
  const shape = L.shapes.get(shapeId);
  const top = L.classes.get(className);
  if (!shape || !top) return true;
  if (shape.indexValue || shape.tuple) return false;
  const fills = (info: ClassInfo): boolean =>
    shape.fields.every((f) => f.type.kind === "union" || findStaticOn(L, info, f.name) !== null) || info.subclasses.some(fills);
  return fills(top);
}

/** The module's table, for two arms neither of which is a unit. */
function armPair(L: Lowerer, a: IrType, b: IrType): Pair {
  if (DYNAMIC.has(a.kind) || DYNAMIC.has(b.kind)) return "unknown";
  if (typeEquals(a, b)) return "same";
  if (a.kind === "object" && b.kind === "object") {
    return isOrBelow(L, a.className, b.className) || isOrBelow(L, b.className, a.className) ? "same" : "never";
  }
  if (a.kind === "array" && b.kind === "array") return DYNAMIC.has(a.elem.kind) || DYNAMIC.has(b.elem.kind) ? "unknown" : "never";
  if (a.kind === b.kind) return a.kind === "func" || a.kind === "classval" || a.kind === "promise" ? "same" : "never";
  const [record, other] = a.kind === "record" ? [a, b] : [b, a];
  if (record.kind !== "record") return "never";
  if (other.kind === "classval") return staticsCouldFill(L, other.className, record.shapeId) ? "unknown" : "never";
  if (other.kind === "func") return L.shapes.get(record.shapeId)?.fields.some((f) => f.name === "%call") ? "unknown" : "never";
  return "never";
}

/** An operand as the arms it may hold: a plain value is its one arm. */
function armsOf(L: Lowerer, t: IrType): readonly IrType[] {
  return t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? []) : [t];
}

/** `value === value` for a "same" pair: of one type, or of two that differ
 * in the static type alone. */
function samePayload(L: Lowerer, left: IrExpr, right: IrExpr, union: IrType & { kind: "union" }, loc: SrcLoc): IrExpr {
  const t = left.type;
  if (t.kind === "string") return { kind: "strEq", negated: false, left, right, type: BOOL, loc };
  if (t.kind === "object" && right.type.kind === "object") {
    const up = isOrBelow(L, t.className, right.type.className) ? right.type.className : t.className;
    return { kind: "bin", op: "===", left: L.upcastTo(left, up), right: L.upcastTo(right, up), type: BOOL, loc };
  }
  if (t.kind === "promise" && !typeEquals(t, right.type)) {
    const type: IrType = { kind: "promise", inner: VOID };
    const widen = (value: IrExpr): IrExpr => (typeEquals(value.type, type) ? value : { kind: "promiseVoidWiden", value, type, loc });
    return { kind: "bin", op: "===", left: widen(left), right: widen(right), type: BOOL, loc };
  }
  if (BIN_KINDS.has(t.kind) || DYN_HANDLE_KINDS.has(t.kind) || t.kind === "func" || t.kind === "classval") {
    return { kind: "bin", op: "===", left, right, type: BOOL, loc };
  }
  const wrap = (value: IrExpr): IrExpr => ({ kind: "unionWrap", unionId: union.unionId, tag: L.armTag(union.unionId, t), value, type: union, loc });
  return { kind: "unionEq", unionId: union.unionId, negated: false, sameValue: false, left: wrap(left), right: wrap(right), type: BOOL, loc };
}

/** `%union.same.<n>(l, r)`:
 *
 *   if (l is undefined) return r is undefined;   // every slot can hold it (S119)
 *   if (r is undefined) return false;
 *   if (l holds arm i) { if (r holds arm j) return l.i === r.j; … return false; }   // per arm of l
 *   return false;
 *
 * Null when some pair of arms is "unknown". */
function sameHelper(L: Lowerer, lt: IrType, rt: IrType, loc: SrcLoc): string | null {
  const key = `same:${typeKey(lt)}:${typeKey(rt)}`;
  const existing = L.retagHelpers.get(key);
  if (existing !== undefined) return existing;
  const union = (lt.kind === "union" ? lt : rt) as IrType & { kind: "union" };
  const l: IrExpr = { kind: "varRef", localId: "l.0", type: lt, loc };
  const r: IrExpr = { kind: "varRef", localId: "r.0", type: rt, loc };
  const answer = (value: IrExpr): IrStmt => ({ kind: "return", value, loc });
  const no: IrExpr = { kind: "boolLit", value: false, type: BOOL, loc };
  const atArm = (side: IrExpr, tag: number, then: IrStmt[]): IrStmt[] =>
    side.type.kind === "union"
      ? [{ kind: "if", cond: { kind: "unionIsTag", unionId: side.type.unionId, tag, negated: false, value: side, type: BOOL, loc }, then, else_: null, loc }]
      : then;
  const payload = (side: IrExpr, tag: number, type: IrType): IrExpr =>
    side.type.kind === "union" ? { kind: "unionNarrow", unionId: side.type.unionId, tag, value: side, type, loc } : side;
  const body: IrStmt[] = [
    { kind: "if", cond: isUndefExpr(l, false, loc), then: [answer(isUndefExpr(r, false, loc))], else_: null, loc },
    { kind: "if", cond: isUndefExpr(r, false, loc), then: [answer(no)], else_: null, loc },
  ];
  const right = armsOf(L, rt);
  for (const [i, a] of armsOf(L, lt).entries()) {
    if (a.kind === "undefinedT") continue;
    const hits: IrStmt[] = [];
    for (const [j, b] of right.entries()) {
      if (b.kind === "undefinedT") continue;
      if (isUnitType(a) || isUnitType(b)) {
        // A dynamic arm could hold the null itself.
        if (DYNAMIC.has(a.kind) || DYNAMIC.has(b.kind)) return null;
        if (a.kind === b.kind) hits.push(...atArm(r, j, [answer({ kind: "boolLit", value: true, type: BOOL, loc })]));
        continue;
      }
      const pair = armPair(L, a, b);
      if (pair === "unknown") return null;
      if (pair === "same") hits.push(...atArm(r, j, [answer(samePayload(L, payload(l, i, a), payload(r, j, b), union, loc))]));
    }
    if (hits.length === 0) continue;
    body.push(...atArm(l, i, rt.kind === "union" ? [...hits, answer(no)] : hits));
  }
  if (body.at(-1)!.kind !== "return") body.push(answer(no));
  const name = `%union.same.${L.retagHelpers.size}`;
  L.retagHelpers.set(key, name);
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

/** Does `unionEq` over the one union `t` answer for `t` beside itself
 * (`plain` null), or beside `plain`, entered into it? Only where no value
 * can sit under two of the arms in play. */
function tagsAnswer(L: Lowerer, t: IrType, plain: IrType | null): boolean {
  const arms = armsOf(L, t).filter((a) => !isUnitType(a));
  if (plain === null) return !arms.some((a, i) => arms.some((b, j) => i < j && armPair(L, a, b) !== "never"));
  if (isUnitType(plain) || plain.kind === "void") return true;
  const near = arms.filter((a) => armPair(L, a, plain) !== "never");
  if (near.length !== 1) return false;
  const [arm] = near as [IrType];
  return typeEquals(arm, plain) || (arm.kind === "object" && plain.kind === "object" && isOrBelow(L, plain.className, arm.className));
}

/** `left === right` (`!==` when `negated`), at least one of them a union;
 * the nodes are the operands'. Null where nothing sound answers it: the
 * caller refuses the comparison. */
export function lowerUnionEquality(
  L: Lowerer,
  [leftNode, left]: readonly [ts.Node, IrExpr],
  [rightNode, right]: readonly [ts.Node, IrExpr],
  negated: boolean,
  loc: SrcLoc,
): IrExpr | null {
  const both = left.type.kind === "union" && right.type.kind === "union";
  const [union, other] = left.type.kind === "union" ? [left.type, right.type] : [right.type as IrType & { kind: "union" }, left.type];
  if (!L.eqComparableUnion(union.unionId)) return null;
  if (both ? typeEquals(union, other) && tagsAnswer(L, union, null) : tagsAnswer(L, union, other)) {
    return {
      kind: "unionEq",
      unionId: union.unionId,
      negated,
      sameValue: false,
      left: L.coerceInto(leftNode, left, union),
      right: L.coerceInto(rightNode, right, union),
      type: BOOL,
      loc,
    };
  }
  const helper = sameHelper(L, left.type, right.type, loc);
  if (helper === null) return null;
  const same: IrExpr = { kind: "call", callee: helper, args: [left, right], type: BOOL, loc };
  return negated ? { kind: "unary", op: "!", operand: same, type: BOOL, loc } : same;
}
