/* A given value (given-value.ts) whose object may have a `then`, asked when
 * a promise adopts it and not when the function returned it: in
 *
 *   const r = f();   // f: () => void, which returned `o`
 *   o.then = …;
 *   await r;
 *
 * JavaScript reads `o.then` at the await. So the given value is a void
 * thenable that points at `o` (IR `copyOrigin`), and each place that takes
 * such a record asks `o` then: the settle helpers, and where the value
 * leaves for a type the program sees (`const r: void | PromiseLike<void> =
 * f()`), which holds undefined in place of an object without a `then`.
 *
 * A promise of a value that may have a `then` is given the same way: the
 * promise that adopts it is resolved with the value in turn, which is asked
 * as that happens. Everywhere else it is the promise.
 *
 * Those places are written before the last such object is known. They note
 * themselves (`whereLate`), and `lateGivenPass` puts the question at the
 * head of each; a module without such an object is left alone. */
import type { Lowerer } from "../lowerer.js";
import { BOOL, DYN, type IrExpr, type IrFunction, type IrStmt, type IrType, JSVAL, STRING, typeKey, VOID } from "../../../ir/nodes.js";
import { thenableSlot } from "../../types/thenable-slot.js";
import { givenType } from "./given-value.js";
import { defineHelper, type HelperFn, type VarRef } from "./helper-fn.js";
import { eachNode } from "./settle-points.js";
import { undefinedLit, whenArm, wrapArm } from "./settle.js";
import { asksThen, isCopyOf, noteSource, originalOf, sourcesOf } from "./stored-then.js";

type Place = {
  /** The given value, and the statements that take it. */
  given: IrExpr;
  stmts: IrStmt[];
  /** What runs in their place where it stands for an object without a
   * `then`; absent where that is all the same. */
  none?: IrStmt[];
  /** And where it stands for the promise `p`. */
  promise: (p: IrExpr) => IrStmt[];
};

const places = new WeakMap<Lowerer, Place[]>();

/** `place.stmts`, a place that takes a given value. */
export function whereLate(L: Lowerer, place: Place): IrStmt[] {
  const all = places.get(L) ?? [];
  places.set(L, all);
  all.push(place);
  return place.stmts;
}

export const typeofIs = (x: IrExpr, name: string): IrExpr => {
  const { loc } = x;
  return { kind: "strEq", negated: false, left: { kind: "jsOp", op: "typeof", args: [x], type: STRING, loc }, right: { kind: "strLit", value: name, type: STRING, loc }, type: BOOL, loc };
};

/** Whether the dynamic object `v` has a `then` to call. */
export const dynamicThen = (v: IrExpr): IrExpr => typeofIs({ kind: "jsOp", op: "getProp", name: "then", args: [v], type: JSVAL, loc: v.loc }, "function");

const BOXED = "%dynamic";
const PROMISE = "%promise";

/** A record of the one field `name`, where a given value has to stand for an
 * object. */
function box(L: Lowerer, name: string, value: IrExpr): IrExpr {
  return { kind: "recordLit", fields: [{ name, value }], type: { kind: "record", shapeId: L.shapes.intern([{ name, type: value.type }]) }, loc: value.loc };
}

/** What such a record of type `t` holds under `name`, or null: it is none. */
function inBox(L: Lowerer, name: string, t: IrType): ((v: IrExpr) => IrExpr) | null {
  const field = t.kind === "record" ? L.shapes.get(t.shapeId)?.fields[0] : undefined;
  if (t.kind !== "record" || field?.name !== name) return null;
  return (v) => ({ kind: "recordGet", obj: v, shapeId: t.shapeId, field: name, type: field.type, loc: v.loc });
}

/** The dynamic object `v`, and a promise, as an object to stand for. */
export const boxed = (L: Lowerer, v: IrExpr): IrExpr => box(L, BOXED, { kind: "dynFromJsval", value: v, type: DYN, loc: v.loc });
export const boxedPromise = (L: Lowerer, p: IrExpr): IrExpr => box(L, PROMISE, p);

/** Whether `v`, what a given value stands for, has a `then` to call. */
function asked(L: Lowerer, v: IrExpr): IrExpr {
  const held = inBox(L, BOXED, v.type);
  return held === null ? asksThen(L, v) : dynamicThen({ kind: "jsMarshal", value: held(v), type: JSVAL, loc: v.loc });
}

/** Gives what `made` answers, a void thenable that refuses, to stand for the
 * object `v`. */
export function giveLate(L: Lowerer, fn: HelperFn, v: IrExpr, made: (own: VarRef) => IrExpr, give: (v: IrExpr) => IrStmt): IrStmt[] {
  const { loc } = v;
  const own = fn.local("own", v.type);
  const record = made(fn.ref(own));
  const late = fn.local("late", record.type);
  const set: IrExpr = { kind: "copyOrigin", op: "set", value: fn.ref(late), n: noteSource(L, record.type, v.type), origin: fn.ref(own), type: VOID, loc };
  // (A typed slot may hold its undefined.)
  const there: IrExpr = { kind: "unary", op: "!", operand: { kind: "isUndef", operand: v, type: BOOL, loc }, type: BOOL, loc };
  return [{
    kind: "if",
    cond: there,
    then: [{ kind: "varDecl", localId: own.id, init: v, loc }, { kind: "varDecl", localId: late.id, init: record, loc }, { kind: "exprStmt", expr: set, loc }, give(fn.ref(late))],
    else_: null,
    loc,
  }];
}

/** Asks the objects given values stand for, at every place that takes one. */
export function lateGivenPass(L: Lowerer, functions: readonly IrFunction[]): void {
  const slot = thenableSlot(L, VOID);
  const sources = sourcesOf(L, slot.record).flatMap(({ n, from }) => (from === null ? [] : [{ n, from }]));
  if (sources.length === 0) return;
  const ask = ({ given, stmts, none, promise }: Place): void => {
    const { loc } = given;
    stmts.unshift(...whenArm(L, given, slot.record, (record) => sources.flatMap(({ n, from }): IrStmt[] => {
      const original = originalOf(record, n, from);
      const held = inBox(L, PROMISE, from);
      if (held === null && none === undefined) return [];
      const then: IrStmt[] = held !== null ? promise(held(original))
        : [{ kind: "if", cond: { kind: "unary", op: "!", operand: asked(L, original), type: BOOL, loc }, then: none!, else_: null, loc }];
      return [{ kind: "if", cond: isCopyOf(record, n), then, else_: null, loc }];
    })));
  };
  for (const place of places.get(L) ?? []) ask(place);
  const given = typeKey(givenType(L));
  const globals = L.globalsList.filter((g) => typeKey(g.type) === given).map((g) => g.id);
  // (A thenable helper asks for itself, or hands the value on; so does the
  // one that keeps a given value as a void one, void-kept.ts.)
  for (const fn of functions) if (!fn.name.startsWith("%thenable.") && !fn.name.startsWith("%void.kept.")) showAsked(L, fn, given, globals, ask);
}

/** Each read of a variable of the given type in `fn`: undefined where its
 * object has no `then`, unless the value goes on to another such variable, a
 * parameter, field or element included, or to a promise. */
function showAsked(L: Lowerer, fn: IrFunction, given: string, globals: readonly string[], ask: (place: Place) => void): void {
  const own = [...fn.params, ...(fn.captures ?? [])].map((p) => ({ id: p.localId, type: p.type }));
  const held = new Set([...globals, ...[...own, ...fn.locals].filter((l) => typeKey(l.type) === given).map((l) => l.id)]);
  const kept = new Set<object>();
  const keep = (e: IrExpr | null): void => {
    if (e === null) return;
    kept.add(e);
    if (e.kind === "seqExpr") keep(e.result);
    if (e.kind === "ternary") [e.then, e.else_].forEach(keep);
  };
  const reads: (IrExpr & { kind: "varRef" })[] = [];
  eachNode(fn.body, (n) => {
    const e = n as unknown as IrExpr | IrStmt;
    if (e.kind === "assign" && held.has(e.localId)) keep(e.value);
    if (e.kind === "varDecl" && held.has(e.localId)) keep(e.init);
    if (e.kind === "call" || e.kind === "callValue" || e.kind === "virtualCall") e.args.forEach(keep);
    // A field or an element of the given type (void-places.ts).
    if (e.kind === "recordLit") e.fields.forEach((f) => keep(f.value));
    if (e.kind === "arrayLit") e.elems.forEach(keep);
    if (e.kind === "arrIntrinsic") e.args.forEach(keep);
    if (e.kind === "recordSet" || e.kind === "fieldSet" || e.kind === "arraySet") keep(e.value);
    // A function's result of the given type (`(): void | Promise<void> => f()`).
    if (e.kind === "return" && typeKey(fn.returnType) === given) keep(e.value);
    // (Its arm was tested where the value was read.)
    if (e.kind === "unionNarrow") keep(e.value);
    if (e.kind === "unionIsTag" && e.value.kind === "varRef" && e.value.localId.startsWith("%given")) keep(e.value);
    if (e.kind === "varRef" && held.has(e.localId) && !kept.has(e)) reads.push(e);
  });
  const slot = thenableSlot(L, VOID);
  for (const e of reads) {
    const callee = defineHelper(L, "thenable.shown:void", e.loc, { params: [e.type], ret: e.type }, (_, v) => {
      const give = (value: IrExpr): IrStmt => ({ kind: "return", value, loc: e.loc });
      const stmts = [give(v!)];
      ask({ given: v!, stmts, none: [give(wrapArm(L, undefinedLit(e.loc), e.type))], promise: (p) => [give(wrapArm(L, L.coerceToExpected(p, slot.promise), e.type))] });
      return stmts;
    });
    const read = { ...e };
    delete (e as unknown as Record<string, unknown>)["localId"];
    Object.assign(e, { kind: "call", callee, args: [read] });
  }
}
