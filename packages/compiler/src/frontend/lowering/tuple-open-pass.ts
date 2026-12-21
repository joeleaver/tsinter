/* A tuple that flows into an array slot of its own element type IS that
 * array (backend record/tuple-open.ts): this pass finds every such flow in
 * the finished function list and makes it a `tupleOpen`, the same object,
 * in place of the copy the conversions build (%tup.arr.N,
 * lowererb/width-helpers.ts tupleArrayWidthHelper).
 *
 * One pass over the finished functions, not a choice at each conversion:
 * the conversions are many (coercions, function adapters), and every one of
 * them builds its copy by calling that helper.
 *
 * What stays a copy, judged by S125 as before:
 *   - a tuple whose elements are stored otherwise in the array;
 *   - a tuple literal written in place, which nothing else can hold;
 *   - a tuple inside another value being converted (a list of tuples, a
 *     record's field, a union's arm): the outer value is rebuilt there, so
 *     opening the inner one would share only half of it;
 *   - a tuple spread into another array, whose elements are only read.
 * A shape no flow names is left as it was, so a program without one
 * compiles to what it always did.
 *
 * Where a shape opens, its length is no longer a constant (settle, below):
 * a folded `t.length` becomes a live read, and a reader that takes the
 * arity from the type checks it first (SEMANTICS.md S164).
 *
 * It runs before every pass that asks what a type's values share: the
 * integrity pass and S125's judgement read the shapes' `opens`. */
import { type IrExpr, type IrFunction, type IrRecordShape, type IrStmt, type IrType, typeEquals } from "../../ir/nodes.js";
import type { Lowerer } from "./lowerer.js";
import { pureReemittable } from "./exprs/operands.js";
import { openedAs } from "./tuple-pairs.js";
import { isCopyHelper } from "./width-copy-tables.js";

const TUPLE_COPY = /^%tup\.arr\.\d+$/;
/** The helpers that rebuild a value around the part they convert. */
const RETAG_HELPER = /^%(union|nullish|narrow)\./;

/** The tuple shape a copy helper rebuilds with nothing converted, or null. */
function sameElements(L: Lowerer, f: IrFunction): IrRecordShape | null {
  const from = f.params[0]?.type;
  const to = f.returnType;
  if (from?.kind !== "record" || to.kind !== "array") return null;
  const shape = L.shapes.get(from.shapeId);
  if (shape?.tuple !== true || shape.fields.length === 0) return null;
  const elem: IrType = to.elem;
  return elem.kind !== "jsval" && shape.fields.every((x) => typeEquals(x.type, elem)) ? shape : null;
}

/** Calls `f` on every node once, a node's children after it. */
function eachNode(functions: IrFunction[], f: (node: Record<string, unknown>, fn: IrFunction) => void): void {
  const seen = new Set<object>();
  const walk = (node: unknown, fn: IrFunction): void => {
    if (node === null || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      for (const item of node) walk(item, fn);
      return;
    }
    f(node as Record<string, unknown>, fn);
    for (const [k, v] of Object.entries(node)) if (k !== "type" && k !== "loc") walk(v, fn);
  };
  for (const fn of functions) walk(fn.body, fn);
}

/** Makes `node` the node `now`, for everything that holds it. */
function become(node: Record<string, unknown>, now: IrExpr): void {
  const next = { ...now };
  for (const k of Object.keys(node)) delete node[k];
  Object.assign(node, next);
}

export function tupleOpenPass(L: Lowerer, functions: IrFunction[]): void {
  const helpers = new Map<string, IrRecordShape>();
  for (const f of functions) {
    if (!TUPLE_COPY.test(f.name)) continue;
    const shape = sameElements(L, f);
    if (shape !== null) helpers.set(f.name, shape);
  }
  if (helpers.size > 0) openFlows(functions, helpers);
  settle(L, functions);
}

function openFlows(functions: IrFunction[], helpers: ReadonlyMap<string, IrRecordShape>): void {
  const kept = new Set<string>();
  /** The operands seen so far that a union arm or a spread takes. */
  const copied = new Set<unknown>();
  eachNode(functions, (node, fn) => {
    const e = node as unknown as IrExpr;
    if (e.kind === "unionWrap") copied.add(e.value);
    else if (e.kind === "arrayLit") for (const i of e.spreads ?? []) copied.add(e.elems[i]);
    else if (e.kind === "arrIntrinsic" && e.method === "pushSpread") copied.add(e.args[0]);
    if (e.kind !== "call" || !helpers.has(e.callee)) return;
    const tuple = e.args[0]!;
    if (tuple.kind === "recordLit" || copied.has(e) || isCopyHelper(fn.name) || RETAG_HELPER.test(fn.name)) {
      kept.add(e.callee);
      return;
    }
    helpers.get(e.callee)!.opens = "tuple";
    become(node, { kind: "tupleOpen", tuple, type: e.type, loc: e.loc });
  });
  for (let i = functions.length - 1; i >= 0; i--) {
    const name = functions[i]!.name;
    if (helpers.has(name) && !kept.has(name)) functions.splice(i, 1);
  }
}

/** Settles what the lowering could not know while it built the functions,
 * whether a tuple's shape opens: the length of one that does is read live,
 * and the marks on one that does not come off. */
function settle(L: Lowerer, functions: IrFunction[]): void {
  const opens = (t: IrExpr): IrRecordShape | null => {
    const shape = t.type.kind === "record" ? L.shapes.get(t.type.shapeId) : undefined;
    return shape?.opens === undefined ? null : shape;
  };
  const lengthOf = (tuple: IrExpr, at: IrExpr): IrExpr => ({ kind: "tupleLength", tuple, type: at.type, loc: at.loc });
  /** Is `s` the check of a tuple that never opens, reading it for nothing
   * else? */
  const idle = (s: unknown): boolean => {
    const x = s as IrStmt;
    return x?.kind === "exprStmt" && x.expr.kind === "tupleCheck" && opens(x.expr.tuple) === null && pureReemittable(x.expr.tuple);
  };
  const dropIdle = (list: unknown[]): boolean => {
    const before = list.length;
    for (let i = before - 1; i >= 0; i--) if (idle(list[i])) list.splice(i, 1);
    return list.length < before;
  };
  for (const f of functions) dropIdle(f.body);
  eachNode(functions, (node) => {
    let dropped = false;
    for (const list of Object.values(node)) if (Array.isArray(list)) dropped = dropIdle(list) || dropped;
    const e = node as unknown as IrExpr;
    if (dropped && e.kind === "seqExpr" && e.stmts.length === 0) become(node, e.result);
    switch (e.kind) {
      case "numLit":
        if (e.tupleOf !== undefined && opens(e.tupleOf) !== null) become(node, lengthOf(e.tupleOf, e));
        return;
      case "seqExpr": {
        const r = e.result;
        if (r.kind !== "numLit" || r.tupleBefore === undefined) return;
        const last = e.stmts.at(-1) as IrStmt & { kind: "exprStmt" };
        if (opens(last.expr) !== null) become(node, { ...e, stmts: e.stmts.slice(0, -1), result: lengthOf(last.expr, r) });
        else delete r.tupleBefore;
        return;
      }
      case "arrayLit": {
        if (e.sameTuple === undefined) return;
        const t = e.sameTuple;
        const array = openedAs(opens(t) ?? undefined);
        if (array !== null && typeEquals(array, e.type)) become(node, { kind: "tupleOpen", tuple: t, type: e.type, loc: e.loc });
        else delete e.sameTuple;
        return;
      }
      case "typedLevel":
        // Whether a tuple is frozen can depend on its having elements.
        if (e.value.kind !== "tupleCheck" && opens(e.value) !== null) e.value = { kind: "tupleCheck", tuple: e.value, type: e.value.type, loc: e.loc };
        return;
      case "tupleCheck":
        if (opens(e.tuple) === null) become(node, e.tuple);
        return;
      default:
    }
  });
}
