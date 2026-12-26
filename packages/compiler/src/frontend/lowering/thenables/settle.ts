/* Settling a promise with a thenable (types/thenable-slot.ts).
 *
 * ECMA-262 resolves a promise with a thenable by queueing one job
 * (NewPromiseResolveThenableJob) that calls the thenable's `then` with the
 * promise's resolve and reject functions: `then` is READ at the resolution
 * and CALLED in the job, a throw out of the call rejects unless one of the
 * two ran first, and only the first settlement counts (the settlers' own
 * rule). `thenable.settle` is that, over the closures of whichever promise
 * is being resolved:
 *
 *   await u            a fresh promise (a real promise awaits as itself)
 *   return u (async)   the function's own promise (asyncDelegate)
 *   a then callback's  the derived promise, the same way
 *
 * Awaiting `u` in place of delegating to it would settle a tick late. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, CAUGHT, DYN, type IrExpr, type IrStmt, type IrType, JSVAL, type SrcLoc, STRING, typeEquals, typeKey, UNDEFINED_T, VOID } from "../../../ir/nodes.js";
import { whereLate } from "./late-given.js";
import { resolvedWith } from "./settle-points.js";
import { alwaysThen, storesThen } from "./stored-then.js";
import { type ThenableSlot, thenableSlotOf } from "../../types/thenable-slot.js";
import { defineHelper, type HelperFn, type VarRef } from "./helper-fn.js";

type FuncT = IrType & { kind: "func" };

const JOB_T: FuncT = { kind: "func", params: [], ret: VOID };
const resolveT = (inner: IrType): FuncT => ({ kind: "func", params: inner.kind === "void" ? [] : [inner], ret: VOID });
const rejectT = (slot: ThenableSlot): FuncT => ({ kind: "func", params: [slot.reason], ret: VOID });
const executorT = (slot: ThenableSlot): FuncT => ({ kind: "func", params: [resolveT(slot.inner), rejectT(slot)], ret: VOID });

/** Whether the lowering is one the void check looks at, which makes a
 * `Promise<void>`'s `resolve` stop unless its call is `complete`. */
export const asksResolves = (L: Lowerer): boolean => L.typeCtx.soleLiterals !== undefined;

const run = (expr: IrExpr): IrStmt => ({ kind: "exprStmt", expr, loc: expr.loc });
/** `complete`: callValue's. Said of a `resolve` given undefined. */
const callValue = (callee: IrExpr, args: IrExpr[], complete = false): IrExpr => {
  if (callee.type.kind !== "func") throw new Error("thenable: a call of a non-function");
  return { kind: "callValue", callee, args, ...(complete ? { complete } : {}), type: callee.type.ret, loc: callee.loc };
};
const queued = (job: IrExpr): IrStmt => run({ kind: "libCall", fn: "async.queueJob", args: [job], type: VOID, loc: job.loc });
export const undefinedLit = (loc: SrcLoc): IrExpr => ({ kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc });

/** A caught exception as a rejection's reason, the value thrown. */
export function reasonOf(slot: ThenableSlot, caught: IrExpr): IrExpr {
  const value: IrExpr = { kind: "caughtToDyn", value: caught, type: DYN, loc: caught.loc };
  return slot.reason.kind === "jsval" ? { kind: "jsMarshal", value, type: JSVAL, loc: caught.loc } : value;
}

/** `arm` as a member of the union `to`. */
export function wrapArm(L: Lowerer, value: IrExpr, to: IrType): IrExpr {
  if (to.kind !== "union") throw new Error("thenable: a wrap into a non-union");
  const tag = L.armTag(to.unionId, value.type);
  if (tag < 0) throw new Error("thenable: a wrap outside the union");
  return { kind: "unionWrap", unionId: to.unionId, tag, value, type: to, loc: value.loc };
}

/** `if (u holds arm) { then(the arm's value) }`; nothing when the union has
 * no such arm. */
export function whenArm(L: Lowerer, u: IrExpr, arm: IrType, then: (value: IrExpr) => IrStmt[]): IrStmt[] {
  if (u.type.kind !== "union") return typeEquals(u.type, arm) ? then(u) : [];
  const unionId = u.type.unionId;
  const tag = L.armTag(unionId, arm);
  if (tag < 0) return [];
  const loc = u.loc;
  const value: IrExpr = arm.kind === "undefinedT" ? undefinedLit(loc) : arm.kind === "nullT" ? { kind: "unitLit", unit: "null", type: arm, loc } : { kind: "unionNarrow", unionId, tag, value: u, type: arm, loc };
  return [{ kind: "if", cond: { kind: "unionIsTag", unionId, tag, negated: false, value: u, type: BOOL, loc }, then: then(value), else_: null, loc }];
}

/** The reactions `then` gets: each settles and gives undefined. For a slot of
 * nothing the first drops a value the program gives it all the same. Where
 * the void check runs it is an adapter of the promise's `resolve`, so whoever
 * calls it calls that (SEMANTICS.md S172). */
function callbacks(L: Lowerer, fn: HelperFn, slot: ThenableSlot, resolve: VarRef, reject: VarRef): IrExpr[] {
  return ([[slot.done, resolve], [slot.failed, reject]] as const).map(([into, settler]) => {
    const t = L.unions.get(into.unionId)!.arms.find((a): a is FuncT => a.kind === "func")!;
    return wrapArm(L, fn.closure([settler], t, (_, ...args) => [
      run(callValue(settler, args)),
      { kind: "return", value: wrapArm(L, undefinedLit(fn.loc), t.ret), loc: fn.loc },
    ], asksResolves(L) && settler === resolve && slot.inner.kind === "void" ? settler : undefined), into);
  });
}

/** `p.then(resolve, reject)` for a real promise, called from the job: the
 * settlers run in p's own reaction. For a slot of nothing, `p` may be a
 * promise of a value, which is asked for a `then` (late-given.ts). */
function promiseReaction(L: Lowerer, slot: ThenableSlot, promise: IrType, loc: SrcLoc): string {
  if (promise.kind !== "promise") throw new Error("thenable: a reaction of no promise");
  const { inner } = promise;
  const drops = slot.inner.kind === "void" && inner.kind !== "void";
  return defineHelper(L, `thenable.react${drops ? "Asked" : ""}:${typeKey(inner)}`, loc, { params: [promise, resolveT(slot.inner), rejectT(slot)], ret: VOID, async: true }, (fn, p, resolve, reject) => {
    const e = fn.local("e", CAUGHT);
    const awaited: IrExpr = { kind: "awaitExpr", value: p!, type: inner, loc };
    const v = inner.kind === "void" ? null : fn.local("v", inner);
    return [
      {
        kind: "tryCatch",
        tryBody: [v === null ? run(awaited) : { kind: "varDecl", localId: v.id, init: awaited, loc }],
        catchBody: [run(callValue(reject!, [reasonOf(slot, fn.ref(e))])), { kind: "return", value: null, loc }],
        catchLocalId: e.id,
        finallyBody: null,
        loc,
      },
      ...(drops ? [run(resolvedWith(L, fn.ref(v!)))] : []),
      run(callValue(resolve!, v === null || drops ? [] : [fn.ref(v)], v === null)),
      { kind: "return", value: null, loc },
    ];
  });
}

/** `thenable.settle(u, resolve, reject)`: resolves the promise the two
 * closures belong to with `u`, of the slot's type or a union of its arms
 * and undefined. */
function settleWith(L: Lowerer, slot: ThenableSlot, uT: IrType, loc: SrcLoc): string {
  const { inner } = slot;
  const done: IrStmt = { kind: "return", value: null, loc };
  const adopt = (fn: HelperFn, p: IrExpr, resolve: VarRef, reject: VarRef): IrStmt[] => {
    const held = fn.local("held", p.type);
    return [
      { kind: "varDecl", localId: held.id, init: p, loc },
      queued(fn.closure([fn.ref(held), resolve, reject], JOB_T, (job) => [
        run({ kind: "call", callee: promiseReaction(L, slot, p.type, loc), args: [job.ref(held), resolve, reject], type: { kind: "promise", inner: VOID }, loc }),
      ])),
      done,
    ];
  };
  return defineHelper(L, `thenable.settle:${typeKey(uT)}`, loc, { params: [uT, resolveT(inner), rejectT(slot)], ret: VOID }, (fn, u, resolve, reject) => whereLate(L, { given: u!, none: [run(callValue(resolve!, [], true)), done], promise: (p) => adopt(fn, p, resolve!, reject!), stmts: [
    ...whenArm(L, u!, slot.record, (r) => {
      const then = fn.local("then", slot.then);
      return [
        { kind: "varDecl", localId: then.id, init: { kind: "recordGet", obj: r, shapeId: slot.record.shapeId, field: "then", type: slot.then, loc }, loc },
        queued(fn.closure([fn.ref(then), resolve!, reject!], JOB_T, (job) => {
          const e = job.local("e", CAUGHT);
          return [{
            kind: "tryCatch",
            // (NewPromiseResolveThenableJob gives this call's result to no one.)
            tryBody: [{ kind: "exprStmt", expr: callValue(job.ref(then), callbacks(L, job, slot, resolve!, reject!)), drops: "job", loc }],
            catchBody: [run(callValue(reject!, [reasonOf(slot, job.ref(e))]))],
            catchLocalId: e.id,
            finallyBody: null,
            loc,
          }];
        })),
        done,
      ];
    }),
    ...whenArm(L, u!, slot.promise, (p) => adopt(fn, p, resolve!, reject!)),
    // Neither: undefined, as an arm or as what a typed slot read past its
    // end holds (SEMANTICS.md S119).
    run(callValue(resolve!, inner.kind === "void" ? [] : [{ kind: "slotUndef", type: inner, loc }], true)),
  ] }));
}

/** The executor `(resolve, reject) => thenable.settle(u, resolve, reject)`.
 * With `resolver`, the `resolve` of a Promise<void> (dropped-arguments.ts),
 * one for its promise, which rejects when resolved with itself. */
export function executorOver(L: Lowerer, slot: ThenableSlot, u: IrExpr, resolver?: IrExpr): IrExpr {
  const { loc } = u;
  const type = executorT(slot);
  const params = resolver === undefined ? [u.type] : [u.type, resolver.type];
  const maker = defineHelper(L, `thenable.executor${resolver === undefined ? "" : "Of"}:${typeKey(u.type)}`, loc, { params, ret: type }, (fn, held, own) => [{
    kind: "return",
    value: fn.closure(own === undefined ? [held!] : [held!, own], type, (_, resolve, reject) => [
      ...(own === undefined ? [] : whenArm(L, held!, slot.promise, (p) => [{
        kind: "if",
        cond: { kind: "bin", op: "===", left: p, right: { kind: "voidResolve", op: "promise", fn: own, type: slot.promise, loc }, type: BOOL, loc },
        then: [run(callValue(reject!, [cycleError(L, slot, loc)])), { kind: "return", value: null, loc }],
        else_: null,
        loc,
      }])),
      run({ kind: "call", callee: settleWith(L, slot, u.type, loc), args: [held!, resolve!, reject!], type: VOID, loc }),
    ]),
    loc,
  }]);
  return { kind: "call", callee: maker, args: resolver === undefined ? [u] : [u, resolver], type, loc };
}

function cycleError(L: Lowerer, slot: ThenableSlot, loc: SrcLoc): IrExpr {
  const message: IrExpr = { kind: "strLit", value: "Chaining cycle detected for promise #<Promise>", type: STRING, loc };
  const error: IrExpr = { kind: "libCall", fn: "error.new", args: [message], type: { kind: "object", className: "%TypeError" }, loc };
  const value: IrExpr = { kind: "dynFrom", value: L.upcastTo(error, "%Error"), type: DYN, loc };
  return slot.reason.kind === "jsval" ? { kind: "jsMarshal", value, type: JSVAL, loc } : value;
}

/** The value `u` of `node`, where a promise is resolved with it, and its
 * slot: u itself, or (T void) one that may be undefined too. Of another T,
 * one the checker narrowed (`if (u) await u`) loses its undefined arm.
 * Null when `u` is no thenable slot. */
function settles(L: Lowerer, node: ts.Expression, u: IrExpr): { slot: ThenableSlot; value: IrExpr } | null {
  const slot = thenableSlotOf(L, u.type);
  if (slot === null) return null;
  if (slot.inner.kind === "void" || u.type.kind !== "union" || L.armTag(u.type.unionId, UNDEFINED_T) < 0) return { slot, value: u };
  const own = L.mapTypeOf(L.typeOf(node));
  if (own === null || !typeEquals(own, slot.union)) {
    L.unsupported("SC1090", node, `resolving with '${L.checker.typeToString(L.typeOf(node))}', a thenable or undefined (test it first: \`if (u !== undefined) …\`)`);
  }
  return { slot, value: L.coerceInto(node, u, slot.union) };
}

/** PromiseResolve(u), what `await u` awaits: a promise is itself, a thenable
 * a fresh promise resolved with it. Null when `u` is no thenable slot. */
export function promiseOfThenable(L: Lowerer, node: ts.Expression, u: IrExpr): (IrExpr & { type: ThenableSlot["promise"] }) | null {
  const settled = settles(L, node, u);
  return settled === null ? null : promiseOfGiven(L, settled.value);
}

/** The same, of a value known to be one. */
export function promiseOfGiven(L: Lowerer, u: IrExpr): IrExpr & { type: ThenableSlot["promise"] } {
  const slot = thenableSlotOf(L, u.type)!;
  const { loc } = u;
  const name = defineHelper(L, `thenable.promise:${typeKey(u.type)}`, loc, { params: [u.type], ret: slot.promise }, (_, held) => whereLate(L, { given: held!, promise: (p) => [{ kind: "return", value: L.coerceToExpected(p, slot.promise), loc }], stmts: [
    ...whenArm(L, held!, slot.promise, (p) => [{ kind: "return", value: p, loc }]),
    { kind: "return", value: { kind: "newPromise", executor: executorOver(L, slot, held!), type: slot.promise, loc }, loc },
  ] }));
  return { kind: "call", callee: name, args: [u], type: slot.promise, loc };
}

/** `return u` in an async function: its own promise resolved with `u`. Null
 * when `u` is no thenable slot. */
export function delegateTo(L: Lowerer, node: ts.Expression, u: IrExpr): (IrExpr & { kind: "asyncDelegate" }) | null {
  if (!L.ctx.isAsync) return null;
  const settled = settles(L, node, u);
  if (settled === null) return null;
  const { slot, value } = settled;
  if (L.ctx.generator) L.unsupported("SC1090", node, "returning a thenable from an async generator");
  if (!typeEquals(slot.inner, L.ctx.returnType)) {
    L.unsupported("SC1090", node, `returning a thenable of '${L.fmt(slot.inner)}' from an async function of '${L.fmt(L.ctx.returnType)}' (await it, then return its value)`);
  }
  return delegateExpr(L, slot, value);
}

export function delegateExpr(L: Lowerer, slot: ThenableSlot, u: IrExpr): IrExpr & { kind: "asyncDelegate" } {
  return { kind: "asyncDelegate", executor: executorOver(L, slot, u), type: slot.inner, loc: u.loc };
}

/** Refuses a value whose type has a callable `then` where JavaScript would
 * call it, but whose representation is no thenable slot: a class instance,
 * or an object whose own type was inferred or declared another way. (One
 * that may hold no function is asked at run time: settle-points.ts.) */
export function refuseOtherThenable(L: Lowerer, node: ts.Node, type: ts.Type, stored: IrType, where: string): void {
  const held = stored.kind === "union" ? (L.unions.get(stored.unionId)?.arms ?? []) : [stored];
  if (!held.some((t) => t.kind === "record" || t.kind === "object")) return;
  if (!held.some((t) => alwaysThen(L, t)) && (!hasCallableThen(L, type) || held.some((t) => storesThen(L, t)))) return;
  const shown = `${where} '${L.checker.typeToString(type)}'`;
  const literal = "`const t: PromiseLike<T> = { then(done, failed) { … } }`";
  L.unsupported("SC1090", node, held.some((t) => t.kind === "object")
    ? `${shown}, an instance of a class with a 'then' method (write the thenable as a literal: ${literal})`
    : `${shown}, an object with a 'then' method not typed PromiseLike (annotate it: ${literal})`);
}

/** Refuses a promise whose settler would take such an object as its value
 * (`new Promise<Query>(…)`, `Promise.withResolvers<Query>()`): `resolve`
 * calls the object's `then` in JavaScript, whoever holds the settler. */
export function refuseThenableValue(L: Lowerer, node: ts.Node, inner: IrType): void {
  const held = inner.kind === "union" ? (L.unions.get(inner.unionId)?.arms ?? []) : [inner];
  if (!held.some((t) => alwaysThen(L, t))) return;
  L.unsupported("SC1090", node, `resolving a promise with '${L.fmt(inner)}', an object with a 'then' method (resolve with its settled value)`);
}

function hasCallableThen(L: Lowerer, type: ts.Type): boolean {
  return (type.isUnionType() ? type.getTypes() : [type]).some((t) => {
    if (L.mapTypeOf(t)?.kind === "promise") return false;
    const then = L.checker.getPropertyOfType(t, "then");
    return then !== undefined && L.checker.getCallSignatures(L.checker.getNonNullableType(L.checker.getTypeOfSymbol(then))).length > 0;
  });
}
