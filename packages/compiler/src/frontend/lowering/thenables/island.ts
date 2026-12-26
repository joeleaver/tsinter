/* A `PromiseLike<void>` crossing dynamic code (`globalThis.wait = …`, called
 * through `declare function wait(…): PromiseLike<void>`), one-world lanes.
 *
 * IN: the promise by reference, the thenable as its live view (SEMANTICS.md
 * S115), so each is the same object on both sides. The view's `then` is an
 * adapter, since the typed one takes unions of functions: a callback given
 * as null or undefined stays that, a function is called with the reason it
 * gets, and what it gives comes back through the exit.
 *
 * OUT: by what the value holds, the promise itself or the thenable the view
 * shows; any other value ends the program at S115's fence. */
import type { Lowerer } from "../lowerer.js";
import { BOOL, type IrExpr, type IrStmt, type IrType, JSVAL, NULL_T, type SrcLoc, STRING, typeEquals, typeKey, UNDEFINED_T, VOID } from "../../../ir/nodes.js";
import { canMarshalTypedFuncIntoIsland } from "../../../ir/nodes/island.js";
import { type ThenableSlot, thenableSlot, thenableSlotOf } from "../../types/thenable-slot.js";
import { fenceStmt } from "../island-views/shared.js";
import { defineHelper, type HelperFn } from "./helper-fn.js";
import { asksResolves, undefinedLit, wrapArm } from "./settle.js";

type FuncT = IrType & { kind: "func" };
type UnionT = IrType & { kind: "union" };

const isVoidSlot = (L: Lowerer, t: IrType): boolean => L.sharedDynamic && !L.engine && thenableSlotOf(L, t)?.inner.kind === "void";

/** A function giving a PromiseLike<void>, which dynamic code may call: the
 * view pass hands its result over as the view (viewResultFactory). */
export function crossesGivingThenable(L: Lowerer, t: IrType): boolean {
  return t.kind === "func" && isVoidSlot(L, t.ret) &&
    canMarshalTypedFuncIntoIsland({ ...t, ret: JSVAL }, (id) => L.shapes.get(id), (id) => L.unions.get(id));
}

/** A union of a void slot's arms, which thenableExit fills. */
export function exitsAsThenable(L: Lowerer, to: IrType): boolean {
  return to.kind === "union" && isVoidSlot(L, to);
}

/** `v` into the union `to` of a void slot's arms, or null: another type. */
export function thenableExit(L: Lowerer, v: IrExpr, to: IrType): IrExpr | null {
  if (to.kind !== "union" || !exitsAsThenable(L, to)) return null;
  const { loc } = v;
  const slot = thenableSlotOf(L, to)!;
  const name = defineHelper(L, `thenable.exit:${typeKey(to)}`, loc, { params: [JSVAL], ret: to }, (_, held) => {
    const unview = (type: IrType): IrExpr => ({ kind: "jsUnview", value: held!, typeKey: typeKey(type), what: "a 'PromiseLike<void>' slot (it takes only a promise, or a thenable shared from a typed 'PromiseLike<void>')", type, loc });
    const give = (value: IrExpr): IrStmt => ({ kind: "return", value: wrapArm(L, value, to), loc });
    return [
      ...(L.armTag(to.unionId, UNDEFINED_T) >= 0 ? [when(typeofIs(held!, "undefined"), [give(undefinedLit(loc))])] : []),
      when({ kind: "jsHoldsPromise", value: held!, type: BOOL, loc }, [give(unview(slot.promise))]),
      give(unview(slot.record)),
    ];
  });
  return { kind: "call", callee: name, args: [v], type: to, loc };
}

/** The void thenable's `then` as dynamic code sees it, or null: another
 * function. */
export function thenIntoDynamic(L: Lowerer, then: IrExpr, loc: SrcLoc): IrExpr | null {
  if (then.type.kind !== "func" || !isVoidSlot(L, then.type.ret)) return null;
  const slot = thenableSlot(L, VOID);
  if (!typeEquals(then.type, slot.then)) return null;
  const seenT: FuncT = { kind: "func", params: [JSVAL, JSVAL], ret: JSVAL };
  const name = defineHelper(L, "thenable.seen:void", loc, { params: [slot.then], ret: seenT }, (fn, typed) => [{
    kind: "return",
    value: fn.closure([typed!], seenT, (inner, done, failed) => [
      ...callback(L, inner, slot, "done", done!),
      ...callback(L, inner, slot, "failed", failed!),
      {
        kind: "return",
        value: L.jsvalLiftExpr({
          kind: "callValue", callee: typed!, type: slot.then.ret, loc,
          args: inner.locals.filter((l) => l.name === "done" || l.name === "failed").map((l) => inner.ref(l)),
        }, loc),
        loc,
      },
    ]),
    loc,
  }]);
  const value: IrExpr = { kind: "call", callee: name, args: [then], type: seenT, loc };
  return { kind: "jsMarshal", value, type: JSVAL, loc };
}

/** `let <which> = given` as the typed callback: a function adapted, null and
 * undefined themselves. Nothing else has a typed form. */
function callback(L: Lowerer, fn: HelperFn, slot: ThenableSlot, which: "done" | "failed", given: IrExpr & { kind: "varRef" }): IrStmt[] {
  const { loc } = given;
  const into: UnionT = slot[which];
  const local = fn.local(which, into);
  local.mutable = true;
  const set = (value: IrExpr): IrStmt => ({ kind: "assign", localId: local.id, value: wrapArm(L, value, into), loc });
  const t = L.unions.get(into.unionId)!.arms.find((a): a is FuncT => a.kind === "func")!;
  const isNull: IrExpr = { kind: "jsOp", op: "eq", args: [given, { kind: "jsOp", op: "nullLit", args: [], type: JSVAL, loc }], type: BOOL, loc };
  return [
    { kind: "varDecl", localId: local.id, init: wrapArm(L, undefinedLit(loc), into), loc },
    when(typeofIs(given, "function"), [set(fn.closure([given], t, (_, ...args) => {
      const result: IrExpr = { kind: "jsOp", op: "callFn", args: [given, ...args], type: JSVAL, loc };
      // Without a parameter it would lose what the thenable gives it.
      const asks: IrStmt[] = asksResolves(L) && args.length === 0 ? [{ kind: "exprStmt", expr: { kind: "voidResolve", op: "vouched", fn: { kind: "selfRef", type: t, loc }, type: VOID, loc }, loc }] : [];
      return [...asks, { kind: "return", value: thenableExit(L, result, t.ret)!, loc }];
    }))], [
      when(isNull, [set({ kind: "unitLit", unit: "null", type: NULL_T, loc })], [
        when(typeofIs(given, "undefined", true), [fenceStmt("Calling the 'then' of a typed PromiseLike with a callback that is neither a function, null nor undefined is not supported yet", loc)]),
      ]),
    ]),
  ];
}

function when(cond: IrExpr, then: IrStmt[], else_: IrStmt[] | null = null): IrStmt {
  return { kind: "if", cond, then, else_, loc: cond.loc };
}

function typeofIs(v: IrExpr, name: string, negated = false): IrExpr {
  const { loc } = v;
  return { kind: "strEq", negated, left: { kind: "jsOp", op: "typeof", args: [v], type: STRING, loc }, right: { kind: "strLit", value: name, type: STRING, loc }, type: BOOL, loc };
}
