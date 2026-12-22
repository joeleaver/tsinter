/* `g() as never`: a void call's value under a cast to `never` (SEMANTICS.md
 * S083).
 *
 * The cast converts nothing, and TypeScript lets its value go into a place
 * of any type. So the place gets what the function gave: undefined, or a
 * string, number, boolean, bigint, null, promise or thenable where the
 * place's type has room for it (`neverInto`). Any other value stops the
 * program by name where it would go in.
 *
 * Storing nothing there and going on would answer undefined to whatever
 * reads the place, so that is done only where it is proven that nothing
 * does. The proof is a fact of the lowered program, which `settleNevers`
 * asks once everything is lowered (void-unread.ts); a place the proof does
 * not know keeps the stop. */
import type { Lowerer } from "../lowerer.js";
import { BIGINT_T, BOOL, DYN, F64, type IrExpr, type IrFunction, type IrStmt, type IrType, JSVAL, NULL_T, STRING, typeEquals, typeKey, UNDEFINED_T, VOID } from "../../../ir/nodes.js";
import { givenInto, takesGiven } from "./given-value.js";
import { defineHelper } from "./helper-fn.js";
import { undefinedLit, whenArm, wrapArm } from "./settle.js";
import { keptDrop, keptGiven, keptType, keptValue, valueTag, voidModeOn, whenValue, wrapValue } from "./void-kept.js";
import { unreadCalls } from "./void-unread.js";

/** The mark on a voidResult a cast to `never` answered: an enumerable
 * symbol, so a pass that rebuilds the node by spreading it keeps it. */
const NEVER = Symbol("cast to never");

/** Marks `e`, the voidResult a cast to `never` answered. */
export function markNever(e: IrExpr): IrExpr {
  const same = { ...e };
  Object.assign(same, { [NEVER]: true });
  return same;
}

/** Whether `e` may have come through a cast to `never`. */
export function mayBeNever(e: IrExpr): boolean {
  if (NEVER in e) return true;
  if (e.kind === "ternary") return mayBeNever(e.then) || mayBeNever(e.else_);
  if (e.kind === "seqExpr") return mayBeNever(e.result);
  return false;
}

/** The scalars, each with the `typeof` its values have (null has a test of
 * its own). A `never` place is an f64, TypeScript's placeholder for it. */
const SCALARS: readonly (readonly [IrType, string])[] = [[STRING, "string"], [F64, "number"], [BOOL, "boolean"], [BIGINT_T, "bigint"]];

/** Whether `neverInto` can fill a place of type `t`: a scalar or a union. */
export const takesNever = (t: IrType): boolean => t.kind === "union" || SCALARS.some(([s]) => typeEquals(s, t));

const KEEPS = "void.neverKept";
const DROPS = "void.neverUnread";
const ADOPTS = "void.neverAdopted";
const UNION = "void.intoUnion";
const UNION_ADOPTS = "void.intoUnionAdopted";
const GIVEN = "void.into";
const GIVEN_ADOPTS = "void.intoAdopted";

/** The helper from the kept type into `to`. What a place does with a value
 * it has no room for is `as`: KEEPS stops; with DROPS nothing reads the
 * place, and it holds undefined; with ADOPTS only a promise adopts from it,
 * so it stops for a promise or a thenable and holds undefined for others.
 * UNION is no cast to `never` but a union the value goes into, which stops
 * like KEEPS, and UNION_ADOPTS like ADOPTS. A union with the voidValue arm (types/void-slot.ts) keeps any
 * value; one of T's own kind goes into T's arm, so that what TypeScript
 * narrows (`typeof x === "number"`) is told by the arm alone. */
function helperInto(L: Lowerer, to: IrType, loc: IrExpr["loc"], as: typeof KEEPS | typeof DROPS | typeof ADOPTS | typeof UNION | typeof UNION_ADOPTS): string {
  const cast = as !== UNION && as !== UNION_ADOPTS;
  return defineHelper(L, `${as}:${typeKey(to)}`, loc, { params: [keptType(L)], ret: to }, (fn, held) => {
    const arms = to.kind === "union" ? L.unions.get(to.unionId)!.arms : [to];
    const has = (t: IrType): boolean => arms.some((a) => typeEquals(a, t));
    const give = (value: IrExpr): IrStmt => ({ kind: "return", value: L.coerceToExpected(value, to), loc });
    const absent: IrStmt = has(UNDEFINED_T) ? give(undefinedLit(loc)) : { kind: "return", value: { kind: "slotUndef", type: to, loc }, loc };
    const local = fn.local("value", DYN);
    const value = fn.ref(local);
    const typeOf: IrExpr = { kind: "jsOp", op: "typeof", args: [{ kind: "jsMarshal", value, type: JSVAL, loc }], type: STRING, loc };
    const when = (cond: IrExpr, then: IrStmt): IrStmt => ({ kind: "if", cond, then: [then], else_: null, loc });
    const stop: IrStmt = { kind: "runtimeFence", code: "SC1090", message: `a '() => void' function's result ${cast ? "cast to 'never'" : "kept in a union"}, where the function returned a value that a '${L.fmt(to)}' does not hold, is not supported yet (SEMANTICS.md S083) [SC1090 at the ${cast ? "cast" : "value"}'s place]`, loc };
    const keeps = to.kind === "union" && valueTag(L, to.unionId) >= 0;
    const promise: IrType = { kind: "promise", inner: VOID };
    return [
      ...whenArm(L, held!, UNDEFINED_T, () => [absent]),
      ...(keeps && has(promise) ? whenArm(L, keptGiven(L, held!), promise, (p) => [{ kind: "return", value: wrapArm(L, p, to), loc }]) : []),
      ...(takesGiven(L, to) ? givenArms(L, keptGiven(L, held!), to as IrType & { kind: "union" }) : []),
      { kind: "varDecl", localId: local.id, init: keptValue(L, held!), loc },
      ...(has(NULL_T) ? [when({ kind: "dynTest", test: "null", value, type: BOOL, loc }, give({ kind: "unitLit", unit: "null", type: NULL_T, loc }))] : []),
      ...SCALARS.filter(([t]) => has(t)).map(([type, name]) =>
        when({ kind: "strEq", negated: false, left: typeOf, right: { kind: "strLit", value: name, type: STRING, loc }, type: BOOL, loc }, give({ kind: "dynCheck", value, type, loc }))),
      ...(as === ADOPTS || as === UNION_ADOPTS ? whenArm(L, keptGiven(L, held!), UNDEFINED_T, () => [absent]) : []),
      ...(keeps ? whenValue(L, held!, (record) => [{ kind: "return", value: wrapValue(L, record, to), loc }]) : []),
      as === DROPS ? absent : stop,
    ];
  });
}

/** What a promise adopts of the value, where the place `to` holds that. */
const givenArms = (L: Lowerer, given: IrExpr, to: IrType & { kind: "union" }): IrStmt[] =>
  L.unions.get((given.type as IrType & { kind: "union" }).unionId)!.arms
    .filter((arm) => arm.kind !== "undefinedT")
    .flatMap((arm) => whenArm(L, given, arm, () => [{ kind: "return", value: givenInto(L, given, to), loc: given.loc }]));

/** The kept value `held`, cast to `never`, in a place of type `to`. */
export const neverInto = (L: Lowerer, held: IrExpr, to: IrType): IrExpr =>
  ({ kind: "call", callee: helperInto(L, to, held.loc, KEEPS), args: [held], type: to, loc: held.loc });

/** The kept value `held` in a place of the union type `to`. */
export const intoUnion = (L: Lowerer, held: IrExpr, to: IrType): IrExpr =>
  ({ kind: "call", callee: helperInto(L, to, held.loc, UNION), args: [held], type: to, loc: held.loc });

/** The kept value `held` in a place of type `to` that has room only for what
 * a promise adopts (`void | PromiseLike<void>`): stops for another value,
 * unless only a promise reads the place (`adopted`). */
export function intoGiven(L: Lowerer, held: IrExpr, to: IrType, adopted = false): IrExpr {
  const { loc } = held;
  const callee = defineHelper(L, `${adopted ? GIVEN_ADOPTS : GIVEN}:${typeKey(to)}`, loc, { params: [keptType(L)], ret: to }, (_, k) => [
    ...(adopted ? [] : [{ kind: "exprStmt", expr: keptDrop(L, k!), loc } as const]),
    { kind: "return", value: givenInto(L, keptGiven(L, k!), to as IrType & { kind: "union" }), loc },
  ]);
  return { kind: "call", callee, args: [held], type: to, loc };
}

/** Drops the stop of every cast to `never` and every value in a union with
 * no room for it, in the lowered program `functions`, whose place is proven
 * unread (for what a promise does not adopt, where one does adopt from it). */
export function settleNevers(L: Lowerer, functions: readonly IrFunction[]): void {
  if (!voidModeOn(L)) return;
  const made = (callee: string, by: string): boolean => callee.startsWith(`%${by}.`);
  for (const { call, adopts } of unreadCalls(L, functions, (callee) => [KEEPS, UNION, GIVEN].some((by) => made(callee, by)))) {
    if (made(call.callee, GIVEN)) call.callee = (intoGiven(L, call.args[0]!, call.type, true) as typeof call).callee;
    else if (call.type.kind === "union" && valueTag(L, call.type.unionId) >= 0) continue;
    else call.callee = helperInto(L, call.type, call.loc, !adopts ? DROPS : made(call.callee, UNION) ? UNION_ADOPTS : ADOPTS);
  }
}
