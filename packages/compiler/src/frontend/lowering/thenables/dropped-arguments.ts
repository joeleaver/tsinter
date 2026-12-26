/* The argument of a `Promise<void>`'s `resolve`, where the function is
 * called through a type that has a parameter.
 *
 * JavaScript's `resolve` takes one argument whatever T is, and adopts it
 * when it has a `then`:
 *
 *   let go: (v: PromiseLike<void>) => void = …;
 *   new Promise<void>((r) => { go = r; }); go(t);
 *
 * Here the `resolve` of a `Promise<void>` is a `() => void`, and JavaScript's
 * rule that surplus arguments are dropped is the caller's business. Where
 * one is dropped that a promise may adopt, the call asks the function first:
 * a `resolve` settles its promise with the argument (IR `voidResolve`), any
 * other function is called as before. The places:
 *
 *   arityWiden        the function in a slot with more parameters
 *   noteDropped       a call the lowering itself writes without the
 *                     argument: a function adapter's, `forEach`'s
 *   dynamic calls     of a boxed function, or of an event's listener
 *                     (noteListener): the runtime asks, through
 *                     IrModule.dynamicResolve
 *
 * A module that makes no `Promise<void>` with a `resolve` is left alone. */
import type { Lowerer } from "../lowerer.js";
import { BOOL, type IrExpr, type IrFunction, type IrStmt, type IrType, JSVAL, type SrcLoc, typeEquals, typeKey, UNDEFINED_T, VOID } from "../../../ir/nodes.js";
import { asGiven, givenType, mayBeThenable } from "./given-value.js";
import { defineHelper } from "./helper-fn.js";
import { typeofIs } from "./late-given.js";
import { eachNode, type Node } from "./settle-points.js";
import { asksResolves, executorOver, whenArm } from "./settle.js";
import { thenableSlot } from "../../types/thenable-slot.js";

type FuncT = IrType & { kind: "func" };
type CallValue = IrExpr & { kind: "callValue" };

const VOID_FN: FuncT = { kind: "func", params: [], ret: VOID };
const isVoidFn = (t: IrType | undefined): boolean => t !== undefined && typeEquals(t, VOID_FN);

const droppedArgs = new WeakMap<object, IrExpr>();
const listens = new WeakMap<object, IrType>();

/** `call`, of a function without parameters, where JavaScript passes `arg`. */
export function noteDropped(call: CallValue, arg: IrExpr | undefined): CallValue {
  if (arg !== undefined && call.args.length === 0 && isVoidFn(call.callee.type)) droppedArgs.set(call, arg);
  return call;
}

/** `f`, a listener of an event emitted with `payload`. */
export function noteListener(f: IrExpr, payload: readonly IrType[]): IrExpr {
  if (payload.length > 0 && isVoidFn(f.type)) listens.set(f, payload[0]!);
  return f;
}

const isDynamic = (t: IrType | undefined): boolean => t?.kind === "dyn" || t?.kind === "jsval";

/** Whether `n` takes a value that holds a `() => void` into dynamic code. */
function boxesVoidFn(L: Lowerer, n: Node): boolean {
  const from = (n["value"] as IrExpr | null | undefined)?.type;
  if (from === undefined || isDynamic(from) || !isDynamic(n["type"] as IrType | undefined)) return false;
  const seen = new Set<string>();
  const holds = (t: IrType): boolean => {
    if (seen.has(typeKey(t))) return false;
    seen.add(typeKey(t));
    switch (t.kind) {
      case "func":
        return isVoidFn(t) || holds(t.ret);
      case "record": {
        const shape = L.shapes.get(t.shapeId);
        return shape !== undefined && [...shape.fields.map((f) => f.type), ...(shape.indexValue ? [shape.indexValue] : [])].some(holds);
      }
      case "object":
        return [...(L.classes.get(t.className)?.fields.values() ?? [])].some(holds);
      case "union":
        return (L.unions.get(t.unionId)?.arms ?? []).some(holds);
      case "array":
      case "set":
        return holds(t.elem);
      case "map":
        return holds(t.key) || holds(t.value);
      case "promise":
        return holds(t.inner);
      default:
        return false;
    }
  };
  return holds(from);
}

/** Whether `n` makes a `Promise<void>` whose `resolve` the program gets. */
function makesVoidResolve(L: Lowerer, n: Node): boolean {
  const type = n["type"] as IrType | undefined;
  if (n["kind"] === "newPromise") return type?.kind === "promise" && type.inner.kind === "void";
  if (n["kind"] !== "promiseWithResolvers" || type?.kind !== "record") return false;
  return isVoidFn(L.shapes.get(type.shapeId)?.fields.find((f) => f.name === "resolve")?.type);
}

/** `f(arg)`, where `f` takes none: settles f's promise with it when f is a
 * `resolve` still to be called. */
function callWith(L: Lowerer, f: IrExpr, arg: IrExpr): IrExpr {
  return { kind: "call", callee: resolveWith(L, arg.type, f.loc), args: [f, arg], type: VOID, loc: f.loc };
}

function resolveWith(L: Lowerer, type: IrType, loc: SrcLoc): string {
  return defineHelper(L, `thenable.resolveWith:${typeKey(type)}`, loc, { params: [VOID_FN, type], ret: VOID }, (fn, f, value) => {
    const call = (complete: boolean): IrStmt[] => called({ kind: "callValue", callee: f!, args: [], ...(complete ? { complete } : {}), type: VOID, keepThis: true, loc });
    const adopts = (given: IrExpr): IrStmt[] => [
      { kind: "exprStmt", expr: { kind: "voidResolve", op: "with", fn: f!, executor: executorOver(L, thenableSlot(L, VOID), given, f!), type: VOID, loc }, loc },
      { kind: "return", value: null, loc },
    ];
    const whenResolve = (then: IrStmt[]): IrStmt => ({ kind: "if", cond: isResolve(f!), then, else_: null, loc });
    if (!asksResolves(L)) return [whenResolve(adopts(asGiven(L, value!, "passed"))), ...call(false)];
    // The call says so where nothing is lost: a `resolve` stops at any other
    // (SEMANTICS.md S172). A dynamic promise may hold a value, so it is one.
    if (type.kind === "dyn" || type.kind === "jsval") {
      const v: IrExpr = type.kind === "jsval" ? value! : { kind: "jsMarshal", value: value!, type: JSVAL, loc };
      return [{ kind: "if", cond: typeofIs(v, "undefined"), then: call(true), else_: null, loc }, ...call(false)];
    }
    const given = fn.local("given", givenType(L));
    const none: IrExpr = { kind: "unionIsTag", unionId: givenType(L).unionId, tag: L.armTag(givenType(L).unionId, UNDEFINED_T), negated: true, value: fn.ref(given), type: BOOL, loc };
    return [
      ...whenArm(L, value!, UNDEFINED_T, () => call(true)),
      whenResolve([
        { kind: "varDecl", localId: given.id, init: asGiven(L, value!, "passed"), loc },
        { kind: "if", cond: none, then: adopts(fn.ref(given)), else_: null, loc },
      ]),
      ...call(false),
    ];
  });
}

const isResolve = (fn: IrExpr): IrExpr => ({ kind: "voidResolve", op: "is", fn, type: BOOL, loc: fn.loc });
const called = (expr: IrExpr): IrStmt[] => [{ kind: "exprStmt", expr, gives: true, loc: expr.loc }, { kind: "return", value: null, loc: expr.loc }];

/** `f` in the slot `to`, whose calls pass it their first argument. It is
 * `f` to `===`. */
function widened(L: Lowerer, f: IrExpr, to: FuncT, loc: SrcLoc): IrExpr {
  const callee = defineHelper(L, `thenable.takes:${typeKey(to)}`, loc, { params: [VOID_FN], ret: to }, (fn, held) => [{
    kind: "return",
    value: fn.closure([held!], to, (_, first) => called(callWith(L, held!, first!)), held),
    loc,
  }]);
  return { kind: "call", callee, args: [f], type: to, loc };
}

/** What `e` becomes, or null: itself. */
function taking(L: Lowerer, e: IrExpr): IrExpr | null {
  switch (e.kind) {
    case "arityWiden": {
      const first = e.type.kind === "func" ? e.type.params[0] : undefined;
      return isVoidFn(e.value.type) && first !== undefined && mayBeThenable(L, first) ? widened(L, e.value, e.type as FuncT, e.loc) : null;
    }
    case "callValue": {
      const arg = droppedArgs.get(e);
      return arg !== undefined && mayBeThenable(L, arg.type) ? callWith(L, e.callee, arg) : null;
    }
    default:
      return null;
  }
}

/** Applies the pass to `functions`, before the pass of `() => void` results
 * (void-results.ts), which follows the calls it writes. Answers the helper
 * a boxed function's call goes through (IrModule.dynamicResolve). */
export function droppedArgumentsPass(L: Lowerer, functions: readonly IrFunction[]): string | null {
  let makes = false;
  let dynamic = false;
  const found: IrExpr[] = [];
  for (const fn of functions) {
    eachNode(fn.body, (n) => {
      makes ||= makesVoidResolve(L, n);
      const payload = listens.get(n);
      dynamic ||= (payload !== undefined && mayBeThenable(L, payload)) || boxesVoidFn(L, n);
      if (n["kind"] === "arityWiden" || n["kind"] === "callValue") found.push(n as unknown as IrExpr);
    });
  }
  if (!makes) return null;
  for (const e of found) {
    const becomes = taking(L, e);
    if (becomes === null) continue;
    for (const key of Object.keys(e)) delete (e as unknown as Node)[key];
    Object.assign(e, becomes);
  }
  return dynamic ? resolveWith(L, JSVAL, functions[0]!.loc) : null;
}
