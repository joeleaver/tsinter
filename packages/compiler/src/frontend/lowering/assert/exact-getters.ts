/* Makes the program's deep comparisons run getters as often, and in the
 * order, Node's do (GH #884).
 *
 * The lowering of an assertion (lower-assert-deep.ts, assert/equal.ts)
 * writes a comparison that is right about the verdict. Where a compared
 * type can hold a getter, this pass then rewrites the comparison's own
 * helpers and the calls of them:
 *
 *   - identical references are equal without a read, a unit getter is read,
 *     members are read in the records' key order, and a Map by the expected
 *     one's entries (exactHelper);
 *   - each whole comparison owns its cycle memo and has Node's one retry
 *     (assert/compare-owner.ts);
 *   - a failed assertion inspects its operands (assert/getter-runs.ts).
 *
 * It is a pass of its own, after the passes that judge the program, because
 * those read the IR as what the program does. `a === b` in a comparison
 * helper is not an identity test the program makes: it only saves reads.
 * Where S125 made a copy of an object JavaScript shares, the test misses and
 * the values are compared in full, for the same verdict (the getters then
 * run as they would for two objects). Nor is handing the operands to an
 * inspection letting them go. So the judgements see the comparison as
 * lowered, for a type with getters as for any other. */
import {
  BOOL, VOID, accessorSlotProp, isUnitType, typeKey,
  type IrExpr, type IrFunction, type IrStmt, type IrType,
} from "../../../ir/nodes.js";
import type { Lowerer } from "../lowerer.js";
import { deepEqHelper } from "../lower-assert-deep.js";
import { typeReachesItself } from "../inspect/render-expr.js";
import { eachNode } from "../thenables/settle-points.js";
import { memoCompareHelper, owningCompareHelper } from "./compare-owner.js";
import { constituents, reachesAccessor, reachesCycle, reportingAssertHelper } from "./getter-runs.js";
import { mapEqualBody } from "./map-equal.js";
import { keyOrders, type KeyOrders } from "./member-order.js";

/** deepEqHelper's functions: `%assert.deq.<n>`, and `%assert.deq.<n>.walk`
 * for a type that can hold itself, which the first then guards. */
const isHelper = (f: IrFunction): boolean => f.name.startsWith("%assert.deq.");
const isWalk = (f: IrFunction): boolean => f.name.endsWith(".walk");

export function exactGetterPass(L: Lowerer, functions: readonly IrFunction[]): void {
  const helpers = functions.filter(isHelper);
  const exact = helpers.filter((f) => reachesAccessor(L, f.params[0]!.type));
  if (exact.length === 0) return;

  const orders = keyOrders(L, functions, shapesIn(L, exact.map((f) => f.params[0]!.type)));
  for (const f of exact) exactHelper(L, orders, f);
  const typeOf = new Map(helpers.map((f) => [f.name, f.params[0]!.type]));
  for (const f of functions) if (!isHelper(f)) exactCalls(L, orders, typeOf, f);
}

/** The record shapes a value of one of `types` can hold. */
function shapesIn(L: Lowerer, types: readonly IrType[]): Set<string> {
  const seen = new Set<string>();
  const shapes = new Set<string>();
  const walk = (t: IrType): void => {
    const key = typeKey(t);
    if (seen.has(key)) return;
    seen.add(key);
    if (t.kind === "record") shapes.add(t.shapeId);
    constituents(L, t).forEach(walk);
  };
  types.forEach(walk);
  return shapes;
}

/** Rewrites one deq helper of a type that can hold a getter. */
function exactHelper(L: Lowerer, orders: KeyOrders, f: IrFunction): void {
  const t = f.params[0]!.type;
  const loc = f.loc;
  const guarded = (t.kind === "record" || t.kind === "array" || t.kind === "map") && typeReachesItself(L, t);
  if (guarded && !isWalk(f)) return; // (it tests identity itself)
  if (t.kind === "record") readInOrder(L, orders, f, t.shapeId);
  if (t.kind === "map") {
    // Node goes through `expected` and looks its keys up in `actual`
    // (mapEquiv).
    const map = mapEqualBody(L, t, "b", (x, y) => isUnitType(t.value)
      ? { kind: "boolLit", value: true, type: BOOL, loc }
      : { kind: "call", callee: deepEqHelper(L, t.value, loc), args: [x, y], type: BOOL, loc }, loc);
    f.locals = [...f.locals.slice(0, f.params.length), ...map.locals];
    f.body = map.body;
  }
  if (guarded || t.kind === "union") return; // (a union's arms are helpers of their own)
  // innerDeepEqual's first line: identical references are equal unread.
  const operand = (i: 0 | 1): IrExpr => ({ kind: "varRef", localId: f.params[i]!.localId, type: t, loc });
  f.body.unshift({
    kind: "if",
    cond: { kind: "bin", op: "===", left: operand(0), right: operand(1), type: BOOL, loc },
    then: [{ kind: "return", value: { kind: "boolLit", value: true, type: BOOL, loc }, loc }],
    else_: null,
    loc,
  });
}

/** Puts a record helper's member reads in key order, and adds those of the
 * getters whose answer the type already tells (nothing but undefined or
 * null), which Node reads too. */
function readInOrder(L: Lowerer, orders: KeyOrders, f: IrFunction, shapeId: string): void {
  const shape = L.shapes.get(shapeId)!;
  if (shape.tuple === true) return;
  const { loc } = f;
  const reads = new Map<string, IrStmt>();
  const body = f.body.filter((s) => {
    const member = L.deqMemberReads.get(s);
    if (member !== undefined) reads.set(member, s);
    return member === undefined;
  });
  /** The member a field is read for. A dual member's slots are not: the
   * read of its data field runs the getter (dual-pass.ts). */
  const memberOf = (name: string): string | null => {
    const slot = accessorSlotProp(name);
    if (slot === null) return name;
    return slot.kind === "get" && !shape.fields.some((d) => d.name === slot.prop) ? slot.prop : null;
  };
  for (const { name, type } of shape.fields) {
    const slot = accessorSlotProp(name);
    if (slot === null || memberOf(name) === null || type.kind !== "func" || !isUnitType(type.ret)) continue;
    const { ret } = type;
    reads.set(slot.prop, {
      kind: "block",
      body: f.params.map((p): IrStmt => {
        const obj: IrExpr = { kind: "varRef", localId: p.localId, type: p.type, loc };
        const getter: IrExpr = { kind: "recordGet", obj, shapeId, field: name, type, loc };
        return { kind: "exprStmt", expr: { kind: "callValue", callee: getter, args: [], type: ret, loc }, loc };
      }),
      loc,
    });
  }
  // (Without a known order, the stored one.)
  const order = orders.get(shapeId) ?? shape.fields.flatMap((d) => memberOf(d.name) ?? []);
  const ordered = order.flatMap((member) => reads.get(member) ?? []);
  // (The last statement is `return true`.)
  f.body = [...body.slice(0, -1), ...ordered, body.at(-1)!];
}

/** Rewrites `f`'s whole comparisons: an assertion's and isDeepStrictEqual's
 * of a type with getters, and every other that uses the cycle memo. Those
 * own it too: one may run inside a getter, and equal cycles there spend the
 * process's retry as well. */
function exactCalls(L: Lowerer, orders: KeyOrders, typeOf: ReadonlyMap<string, IrType>, f: IrFunction): void {
  eachNode(f.body, (n) => {
    const e = n as unknown as IrExpr;
    if (e.kind === "libCall" && e.fn === "assert.deepResult") {
      const [verdict, negated, msg, hasMsg] = e.args;
      const t = verdict?.kind === "call" ? typeOf.get(verdict.callee) : undefined;
      if (verdict?.kind !== "call" || t === undefined || !reachesAccessor(L, t)) return;
      if (negated?.kind !== "boolLit" || hasMsg?.kind !== "boolLit") throw new Error("lowerer bug: an assertion's flags are literals");
      const compare = owningCompareHelper(L, t, verdict.callee, e.loc);
      const report = reportingAssertHelper(L, orders, t, compare, negated.value, hasMsg.value, e.loc);
      // (In place, whatever holds the node.)
      const call: IrExpr = { kind: "call", callee: report, args: [...verdict.args, msg!], type: VOID, loc: e.loc };
      delete (e as Partial<typeof e>).fn;
      Object.assign(e, call);
      return;
    }
    if (e.kind !== "call") return;
    const t = typeOf.get(e.callee);
    if (t === undefined) return;
    if (reachesAccessor(L, t)) e.callee = owningCompareHelper(L, t, e.callee, e.loc);
    else if (reachesCycle(L, t)) e.callee = memoCompareHelper(L, t, e.callee, e.loc);
  });
}
