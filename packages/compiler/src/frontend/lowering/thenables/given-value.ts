/* What a `() => void` function really gave, as a value.
 *
 * Its type says nothing; a promise, a thenable, or nothing is what matters
 * to a promise that adopts the result. `asGiven` turns the value such a
 * function returned into the void slot's callback result (types/
 * thenable-slot.ts): undefined, a Promise<void>, or a void thenable. An
 * object whose `then` JavaScript would call but no slot describes becomes a
 * thenable whose `then` ends the program by name: it is only ever called
 * by a promise resolved with it. */
import type { Lowerer } from "../lowerer.js";
import { BOOL, DYN, type IrExpr, type IrStmt, type IrType, JSVAL, NULL_T, type SrcLoc, STRING, typeEquals, typeKey, UNDEFINED_T, VOID } from "../../../ir/nodes.js";
import { type ThenableSlot, thenableSlot, thenableSlotOf } from "../../types/thenable-slot.js";
import { defineHelper, type HelperFn } from "./helper-fn.js";
import { undefinedLit, whenArm, wrapArm } from "./settle.js";
import { mayHaveThen, whenThen } from "./stored-then.js";

type FuncT = IrType & { kind: "func" };
type UnionT = IrType & { kind: "union" };

const VOID_PROMISE: IrType = { kind: "promise", inner: VOID };
const funcArm = (L: Lowerer, t: UnionT): FuncT => L.unions.get(t.unionId)!.arms.find((a): a is FuncT => a.kind === "func")!;

/** undefined | Promise<void> | a void thenable. */
export function givenType(L: Lowerer): UnionT {
  return funcArm(L, thenableSlot(L, VOID).done).ret as UnionT;
}

/** Whether a value of `t` may be one a promise adopts. */
export function mayBeThenable(L: Lowerer, t: IrType): boolean {
  switch (t.kind) {
    case "promise":
      return true;
    case "union":
      return (L.unions.get(t.unionId)?.arms ?? []).some((a) => mayBeThenable(L, a));
    case "dyn":
    case "jsval":
      return L.sharedDynamic;
    default:
      return mayHaveThen(L, t);
  }
}

/** Where a given value came from, for the messages. */
type From = "returned" | "passed";

/** `value` as the given type: what a function returned, or (dropped-
 * arguments.ts) what a Promise<void>'s `resolve` was passed. */
export function asGiven(L: Lowerer, value: IrExpr, from: From = "returned"): IrExpr {
  const given = givenType(L);
  if (typeEquals(value.type, given)) return value;
  const { loc } = value;
  if (value.type.kind === "promise") return wrapArm(L, L.coerceToExpected(value, VOID_PROMISE), given);
  if (value.type.kind === "dyn") value = { kind: "jsMarshal", value, type: JSVAL, loc };
  const name = defineHelper(L, `thenable.given${from === "passed" ? "Arg" : ""}:${typeKey(value.type)}`, loc, { params: [value.type], ret: given }, (fn, held) => {
    const give = (v: IrExpr): IrStmt => ({ kind: "return", value: wrapArm(L, v, given), loc });
    const { type } = held!;
    const arms = type.kind === "union" ? L.unions.get(type.unionId)!.arms : [type];
    return [
      ...arms.filter((a) => mayBeThenable(L, a)).flatMap((arm) => whenArm(L, held!, arm, (v) => armGives(L, fn, v, give, from))),
      give(undefinedLit(loc)),
    ];
  });
  return { kind: "call", callee: name, args: [value], type: given, loc };
}

/** One arm's value, given; falls through where it is none to adopt. */
function armGives(L: Lowerer, fn: HelperFn, v: IrExpr, give: (v: IrExpr) => IrStmt, from: From): IrStmt[] {
  const { loc } = v;
  const slot = thenableSlot(L, VOID);
  if (v.type.kind === "promise") return [give(L.coerceToExpected(v, VOID_PROMISE))];
  if (v.type.kind === "dyn") return dynamicGives(L, { kind: "jsMarshal", value: v, type: JSVAL, loc }, slot, give, from);
  if (v.type.kind === "jsval") return dynamicGives(L, v, slot, give, from);
  if (typeEquals(v.type, slot.record)) return [give(v)];
  const own = thenableSlotOf(L, v.type);
  if (own !== null) return [give(withoutValue(L, fn, slot, own, v))];
  return whenThen(L, v, (type, lost) => [give(refusing(L, fn, slot, type, lost, from))]);
}

function recordOf(slot: ThenableSlot, then: IrExpr, loc: SrcLoc): IrExpr {
  return { kind: "recordLit", fields: [{ name: "then", value: then }], type: slot.record, loc };
}

/** A PromiseLike<T> as a void thenable: its `then` gets a reaction that
 * drops the value, which the promise is resolved with all the same. */
function withoutValue(L: Lowerer, fn: HelperFn, slot: ThenableSlot, own: ThenableSlot, v: IrExpr): IrExpr {
  const { loc } = v;
  const then = fn.local("then", own.then);
  const read: IrStmt = { kind: "varDecl", localId: then.id, init: { kind: "recordGet", obj: v, shapeId: own.record.shapeId, field: "then", type: own.then, loc }, loc };
  const reaction = funcArm(L, own.done);
  const made = fn.closure([fn.ref(then)], slot.then, (inner, done, failed) => [
    ...whenArm(L, done!, funcArm(L, slot.done), (f) => {
      const cb = inner.local("cb", f.type);
      return [
        { kind: "varDecl", localId: cb.id, init: f, loc },
        callThen(inner.ref(then), own, wrapArm(L, inner.closure([inner.ref(cb)], reaction, (job, value) => [
          ...(value === undefined ? [] : [{ kind: "exprStmt", expr: value, resolves: true, loc } as const]),
          { kind: "return", value: { kind: "callValue", callee: job.ref(cb), args: [], type: reaction.ret, loc }, loc },
        ]), own.done), failed!),
      ];
    }),
    callThen(inner.ref(then), own, wrapArm(L, undefinedLit(loc), own.done), failed!),
  ]);
  return { kind: "seqExpr", stmts: [read], result: recordOf(slot, made, loc), type: slot.record, loc };
}

function callThen(then: IrExpr, own: ThenableSlot, done: IrExpr, failed: IrExpr): IrStmt {
  const { loc } = then;
  return { kind: "return", value: { kind: "callValue", callee: then, args: [done, failed], type: own.then.ret, loc }, loc };
}

function refusing(L: Lowerer, fn: HelperFn, slot: ThenableSlot, type: IrType, lost: boolean, from: From): IrExpr {
  const { loc } = fn;
  const shown = `a '${L.fmt(type)}' ${from === "returned" ? "a callback returned" : "passed to its 'resolve'"}`;
  return recordOf(slot, fn.closure([], slot.then, () => [{
    kind: "runtimeFence",
    code: "SC1090",
    message: `resolving a promise with ${lost ? `a copy of an object with a 'then' method, ${shown},` : `${shown}, an object with a 'then' method not typed PromiseLike,`} is not supported yet [SC1090 at a ${from === "returned" ? "function returning it" : "call of 'resolve'"}]`,
    loc,
  }]), loc);
}

/** A dynamic value: the promise it is, or the typed thenable it shows. */
function dynamicGives(L: Lowerer, v: IrExpr, slot: ThenableSlot, give: (v: IrExpr) => IrStmt, from: From): IrStmt[] {
  const { loc } = v;
  const what = `${from === "returned" ? "a '() => void' function's result" : "what a 'resolve' was passed,"} that a promise adopts (it takes only a promise, or a thenable shared from a typed 'PromiseLike<void>')`;
  const unview = (type: IrType): IrExpr => ({ kind: "jsUnview", value: v, typeKey: typeKey(type), what, type, loc });
  const typeofIs = (x: IrExpr, name: string): IrExpr => ({ kind: "strEq", negated: false, left: { kind: "jsOp", op: "typeof", args: [x], type: STRING, loc }, right: { kind: "strLit", value: name, type: STRING, loc }, type: BOOL, loc });
  const when = (cond: IrExpr, then: IrStmt[]): IrStmt => ({ kind: "if", cond, then, else_: null, loc });
  const isNull: IrExpr = { kind: "jsOp", op: "eq", args: [v, { kind: "jsOp", op: "nullLit", args: [], type: JSVAL, loc }], type: BOOL, loc };
  return [
    when({ kind: "jsHoldsPromise", value: v, type: BOOL, loc }, [give(unview(slot.promise))]),
    when(isNull, [give(undefinedLit(loc))]),
    when(typeofIs(v, "object"), [when(typeofIs({ kind: "jsOp", op: "getProp", name: "then", args: [v], type: JSVAL, loc }, "function"), [give(unview(slot.record))])]),
  ];
}

/** Whether a `() => void` function's result lands in `to` as what it really
 * was: a union of undefined with a void promise or a void thenable. */
export function takesGiven(L: Lowerer, to: IrType): to is UnionT {
  if (to.kind !== "union") return false;
  const arms = L.unions.get(to.unionId)?.arms ?? [];
  return arms.some((a) => a.kind === "undefinedT") && arms.some((a) => typeEquals(a, VOID_PROMISE)) &&
    arms.every((a) => a.kind === "undefinedT" || typeEquals(a, NULL_T) || typeEquals(a, VOID_PROMISE) || thenableSlotOf(L, a)?.inner.kind === "void");
}

/** A given value in the union `to` (takesGiven). */
export function givenInto(L: Lowerer, value: IrExpr, to: UnionT): IrExpr {
  if (typeEquals(value.type, to)) return value;
  const { loc } = value;
  const slot = thenableSlot(L, VOID);
  const name = defineHelper(L, `thenable.givenInto:${typeKey(to)}`, loc, { params: [value.type], ret: to }, (_, held) => {
    const give = (v: IrExpr): IrStmt => ({ kind: "return", value: wrapArm(L, v, to), loc });
    return [
      ...whenArm(L, held!, VOID_PROMISE, (p) => [give(p)]),
      ...whenArm(L, held!, slot.record, (r) => [L.armTag(to.unionId, slot.record) >= 0 ? give(r) : {
        kind: "runtimeFence",
        code: "SC1090",
        message: `a thenable a '() => void' function returned, where a '${L.fmt(to)}' is expected, is not supported yet [SC1090 at a function returning it]`,
        loc,
      }]),
      ...whenArm(L, held!, UNDEFINED_T, (u) => [give(u)]),
      give(undefinedLit(loc)),
    ];
  });
  return { kind: "call", callee: name, args: [value], type: to, loc };
}

/** A given value in dynamic code: the promise, or the thenable's view. */
export function givenIntoDynamic(L: Lowerer, value: IrExpr, to: IrType): IrExpr {
  const { loc } = value;
  const lifted = L.jsvalLiftExpr(value, loc);
  return to.kind === "dyn" ? { kind: "dynFromJsval", value: lifted, type: DYN, loc } : lifted;
}
