/* `.then(done, failed)`: on a real promise, where either callback may be
 * null or undefined, and on a PromiseLike<T> value.
 *
 * Both give a promise of nothing: the callbacks return undefined, a
 * Promise<void> or a PromiseLike<void>, whose settlement the result takes.
 * A result of another type is refused: a thenable's `then` is one function
 * (types/thenable-slot.ts), so nothing carries another type out of it. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { CAUGHT, type IrExpr, type IrStmt, type IrType, NULL_T, type SrcLoc, typeEquals, typeKey, UNDEFINED_T, VOID } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { type ThenableSlot, thenableSlot, thenableSlotOf } from "../../types/thenable-slot.js";
import { defineHelper, type HelperFn } from "./helper-fn.js";
import { delegateExpr, delegateTo, reasonOf, refuseOtherThenable, undefinedLit, whenArm, wrapArm } from "./settle.js";
import { noteAdoptedVoid } from "./lost-void.js";

type UnionT = IrType & { kind: "union" };
const VOID_PROMISE: IrType = { kind: "promise", inner: VOID };

/** The callbacks of `call`, lowered into the slot's parameters. */
function callbackArgs(L: Lowerer, call: ts.CallExpression, slot: ThenableSlot): IrExpr[] {
  if (call.arguments.length > 2 || call.arguments.some(ts.isSpreadElement)) {
    L.noLowering(`then with ${call.arguments.length} arguments`, call, "pass at most two callbacks, not a spread");
  }
  return [slot.done, slot.failed].map((into, i) => {
    const arg = call.arguments[i];
    return arg === undefined ? wrapArm(L, undefinedLit(locOf(call)), into) : callbackInto(L, arg, L.lowerExpr(arg), into);
  });
}

/** A callback into its parameter: a function adapts to what `then` calls (a
 * `() => void` gives undefined), and so does the one in a nullable value. */
function callbackInto(L: Lowerer, node: ts.Expression, value: IrExpr, into: UnionT): IrExpr {
  const funcOf = (t: IrType): IrType | undefined =>
    t.kind === "func" ? t : t.kind === "union" ? L.unions.get(t.unionId)?.arms.find((a) => a.kind === "func") : undefined;
  const from = funcOf(value.type);
  const to = funcOf(into)!;
  if (from === undefined || typeEquals(from, to)) return L.coerceInto(node, value, into);
  if (value.type.kind === "func") return wrapArm(L, L.coerceInto(node, value, to), into);
  const loc = value.loc;
  // The adapter the function arm takes, built (or refused) once, here.
  const adapted = (f: IrExpr): IrExpr => L.coerceInto(node, f, to);
  const name = defineHelper(L, `then.callback:${typeKey(value.type)}:${typeKey(into)}`, loc, { params: [value.type], ret: into }, (_, cb) => [
    ...whenArm(L, cb!, from, (f) => [{ kind: "return", value: wrapArm(L, adapted(f), into), loc }]),
    ...whenArm(L, cb!, NULL_T, (n) => [{ kind: "return", value: wrapArm(L, n, into), loc }]),
    { kind: "return", value: wrapArm(L, undefinedLit(loc), into), loc },
  ]);
  return { kind: "call", callee: name, args: [value], type: into, loc };
}

function requireVoidResult(L: Lowerer, call: ts.CallExpression): void {
  const t = L.mapTypeOf(L.typeOf(call));
  if (t !== null && (typeEquals(t, VOID_PROMISE) || thenableSlotOf(L, t)?.inner.kind === "void")) return;
  L.noLowering(
    "then with two callbacks, or on a PromiseLike, whose result is not void",
    call,
    "await the value and use it, or chain .then(...) and .catch(...) on a Promise",
  );
}

/** `%promise.then(p, done, failed)`: async, so `p`'s reaction runs the
 * callback and the result's promise is this function's own. */
function promiseThen(L: Lowerer, slot: ThenableSlot, loc: SrcLoc): string {
  const { inner, promise, done: doneT, failed: failedT } = slot;
  return defineHelper(L, `promise.then:${typeKey(inner)}`, loc, { params: [promise, doneT, failedT], ret: VOID, async: true }, (fn, p, done, failed) => {
    const e = fn.local("e", CAUGHT);
    const awaited: IrExpr = { kind: "awaitExpr", value: p!, type: inner, loc };
    const v = inner.kind === "void" ? null : fn.local("v", inner);
    return [
      {
        kind: "tryCatch",
        tryBody: [v === null ? { kind: "exprStmt", expr: awaited, loc } : { kind: "varDecl", localId: v.id, init: awaited, loc }],
        catchBody: [
          ...callArm(L, fn, failed!, [reasonOf(slot, fn.ref(e))]),
          { kind: "rethrow", localId: e.id, loc },
        ],
        catchLocalId: e.id,
        finallyBody: null,
        loc,
      },
      ...callArm(L, fn, done!, v === null ? [] : [fn.ref(v)]),
      { kind: "return", value: null, loc },
    ];
  });
}

/** `if (cb is a function) return cb(...args)`, the result adopted. The slot's
 * callback takes all that the promise gives. */
function callArm(L: Lowerer, fn: HelperFn, cb: IrExpr, args: IrExpr[]): IrStmt[] {
  if (cb.type.kind !== "union") throw new Error("promise.then: a callback outside its slot");
  const t = L.unions.get(cb.type.unionId)!.arms.find((a) => a.kind === "func");
  if (t?.kind !== "func") throw new Error("promise.then: a slot with no callback");
  return whenArm(L, cb, t, (f) => {
    const given = fn.local("given", t.ret);
    const held = fn.ref(given);
    return [
      { kind: "varDecl", localId: given.id, init: { kind: "callValue", callee: f, args, complete: true, type: t.ret, loc: fn.loc }, loc: fn.loc },
      ...whenArm(L, held, UNDEFINED_T, () => [{ kind: "return", value: null, loc: fn.loc }]),
      { kind: "return", value: delegateExpr(L, thenableSlotOf(L, t.ret)!, held), loc: fn.loc },
    ];
  });
}

/** `p.then(done, failed)` on a lowered real promise. */
export function lowerPromiseThenBoth(L: Lowerer, call: ts.CallExpression, receiver: IrExpr): IrExpr {
  if (receiver.type.kind !== "promise") throw new Error("then on a non-promise");
  requireVoidResult(L, call);
  const slot = thenableSlot(L, receiver.type.inner);
  return { kind: "call", callee: promiseThen(L, slot, receiver.loc), args: [receiver, ...callbackArgs(L, call, slot)], type: VOID_PROMISE, loc: locOf(call) };
}

/** `u.then(done, failed)` on a PromiseLike<T> value, by what it holds. */
export function lowerThenableThen(L: Lowerer, call: ts.CallExpression, access: ts.PropertyAccessExpression, slot: ThenableSlot): IrExpr {
  const loc = locOf(call);
  requireVoidResult(L, call);
  const receiver = L.coerceInto(access.expression, L.lowerExpr(access.expression), slot.union);
  const ret = slot.then.ret;
  const name = defineHelper(L, `thenable.then:${typeKey(slot.inner)}`, loc, { params: [slot.union, slot.done, slot.failed], ret }, (_, u, done, failed) => [
    ...whenArm(L, u!, slot.promise, (p) => [
      { kind: "return", value: wrapArm(L, { kind: "call", callee: promiseThen(L, slot, loc), args: [p, done!, failed!], type: VOID_PROMISE, loc }, ret), loc },
    ]),
    {
      kind: "return",
      value: {
        kind: "callValue",
        callee: { kind: "recordGet", obj: recordArm(L, u!, slot), shapeId: slot.record.shapeId, field: "then", type: slot.then, loc },
        args: [done!, failed!],
        type: ret,
        loc,
      },
      loc,
    },
  ]);
  return { kind: "call", callee: name, args: [receiver, ...callbackArgs(L, call, slot)], type: ret, loc };
}

function recordArm(L: Lowerer, u: IrExpr, slot: ThenableSlot): IrExpr {
  return { kind: "unionNarrow", unionId: slot.union.unionId, tag: L.armTag(slot.union.unionId, slot.record), value: u, type: slot.record, loc: u.loc };
}

/** The end of the one-callback `.then`'s async helper (promise-methods.ts):
 * its promise, of `R`, is resolved with what the callback gave. A promise is
 * ADOPTED exactly like `return p` in any async body (Lowerer.adoptPromise:
 * the thenable job, then the await, which re-throws rejections), a thenable
 * delegated to, anything else coerced into R. */
export function settleWithHandlerResult(L: Lowerer, call: ts.CallExpression, given: IrExpr, R: IrType): IrStmt[] {
  const { loc } = given;
  const handler = call.arguments[0]!;
  const delegated = delegateTo(L, handler, given);
  if (delegated !== null) return [{ kind: "return", value: delegated, loc }];
  for (const sig of L.checker.getCallSignatures(L.typeOf(handler))) {
    refuseOtherThenable(L, handler, L.checker.getReturnTypeOfSignature(sig), given.type, "a then callback returning");
    noteAdoptedVoid(L, handler, L.checker.getReturnTypeOfSignature(sig), given, "a then callback returning");
  }
  if (R.kind === "void") {
    // (What a void callback really gave: void-results.ts.)
    if (given.type.kind === "void") return [{ kind: "return", value: given, loc }];
    const adopted = given.type.kind === "promise" ? L.adoptPromise(given) : given;
    return [{ kind: "exprStmt", expr: adopted, resolves: true, loc }, { kind: "return", value: null, loc }];
  }
  const value = given.type.kind === "promise" && R.kind !== "promise" ? L.adoptPromise(given) : given;
  return [{ kind: "return", value: L.coerceInto(call, value, R), loc }];
}
