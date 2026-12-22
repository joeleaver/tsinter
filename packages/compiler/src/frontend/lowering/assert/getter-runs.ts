/* How often, and in what order, a typed deep comparison runs getters
 * (GH #884). Node's comparison answers identical references without
 * reading them, and a failed assertion then inspects its operands with
 * `getters: true` (assertion_error.js inspectValue) to build a message,
 * which runs every getter once more per inspected operand. The message
 * here is the header only (SEMANTICS.md S054), so the runs are all that
 * is carried over. Types that reach no accessor are left untouched. */
import {
  BOOL, CAUGHT, F64, VOID, accessorSlotProp, isUnitType, shapeHasAccessorSlots, typeKey,
  type IrExpr, type IrRecordShape, type IrStmt, type IrType, type SrcLoc,
} from "../../../ir/nodes.js";
import { accessorMemberOrder } from "../accessor-members.js";
import { typeReachesItself } from "../inspect/render-expr.js";
import type { Lowerer } from "../lowerer.js";

/** util.inspect's `depth` in assertion_error.js. */
const INSPECT_DEPTH = 1000;

/** The types a comparison of `t` reads out of a value. */
function constituents(L: Lowerer, t: IrType): IrType[] {
  switch (t.kind) {
    case "record":
      return L.shapes.get(t.shapeId)?.fields.map((f) => f.type) ?? [];
    case "array":
    case "set":
      return [t.elem];
    case "map":
      return [t.key, t.value];
    case "union":
      return L.unions.get(t.unionId)?.arms ?? [];
    default:
      return [];
  }
}

/** Whether a value of type `t` can hold a get accessor at any depth. */
export function reachesAccessor(L: Lowerer, t: IrType, seen = new Set<string>()): boolean {
  const key = typeKey(t);
  if (seen.has(key)) return false;
  seen.add(key);
  if (t.kind === "record" && L.shapes.get(t.shapeId)?.fields.some((f) => accessorSlotProp(f.name)?.kind === "get")) return true;
  return constituents(L, t).some((c) => reachesAccessor(L, c, seen));
}

/** The order the comparison reads a shape's fields in. Node reads in own
 * key order, which this compiler takes to be member order (S041). The
 * fields' stored (sorted) order is kept when the two would run getters in a
 * different relative order, so a comparison that passes logs as before. */
export function comparisonFieldOrder(L: Lowerer, shape: IrRecordShape): IrRecordShape["fields"] {
  if (!shapeHasAccessorSlots(shape)) return shape.fields;
  const order = accessorMemberOrder(shape);
  const prop = (name: string): string => accessorSlotProp(name)?.prop ?? name;
  const rank = (name: string): number => {
    const i = order.indexOf(prop(name));
    return i < 0 ? order.length : i;
  };
  const sorted = [...shape.fields].sort((a, b) => rank(a.name) - rank(b.name));
  // The members whose read can run a getter, in the order each list reads them.
  const effectful = (fields: IrRecordShape["fields"]): string =>
    fields
      .filter((f) => {
        const slot = accessorSlotProp(f.name);
        // A dual member is read through its data field, a pure accessor through its get slot.
        if (slot !== null) return slot.kind === "get" && !shape.fields.some((d) => d.name === slot.prop);
        return shape.fields.some((g) => g.name === `%get:${f.name}`) || reachesAccessor(L, f.type);
      })
      .map((f) => prop(f.name))
      .join("\n");
  return effectful(sorted) === effectful(shape.fields) ? sorted : shape.fields;
}

/** `%assert.getters.<n>(v, depth)`: runs the getters util.inspect runs
 * while printing `v`, in its order. A getter's throw is swallowed, as
 * inspect prints it instead of raising it. */
function inspectRunsHelper(L: Lowerer, t: IrType, loc: SrcLoc): string {
  const key = `assert.getters:${typeKey(t)}`;
  const existing = L.assertHelpers.get(key);
  if (existing) return existing;
  const name = `%assert.getters.${L.assertHelpers.size}`;
  L.assertHelpers.set(key, name);

  const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
  const v = (): IrExpr => ref("v.0", t);
  const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
  const exprStmt = (expr: IrExpr): IrStmt => ({ kind: "exprStmt", expr, loc });
  const ret: IrStmt = { kind: "return", value: null, loc };
  const depth = (): IrExpr => ref("d.0", F64);
  const deeper: IrExpr = { kind: "bin", op: "+", left: ref("d.0", F64), right: num(1), type: F64, loc };
  const onCycle = typeReachesItself(L, t);
  /** Walk a child value one level down, if it can hold a getter. */
  const child = (ct: IrType, value: IrExpr, level: IrExpr = deeper): IrStmt[] =>
    reachesAccessor(L, ct)
      ? [exprStmt({ kind: "call", callee: inspectRunsHelper(L, ct, loc), args: [value, level], type: VOID, loc })]
      : [];
  const locals = [
    { id: "v.0", name: "v", type: t, mutable: false },
    { id: "d.0", name: "d", type: F64, mutable: false },
  ];
  const body: IrStmt[] = [];
  /** for (i = 0; i < count; i++) each(i) */
  const loop = (count: IrExpr, each: (i: IrExpr) => IrStmt[]): IrStmt => {
    locals.push({ id: "i.0", name: "i", type: F64, mutable: true });
    const i = (): IrExpr => ref("i.0", F64);
    return {
      kind: "for",
      init: { kind: "varDecl", localId: "i.0", init: num(0), loc },
      cond: { kind: "bin", op: "<", left: i(), right: count, type: BOOL, loc },
      update: { kind: "assign", localId: "i.0", value: { kind: "bin", op: "+", left: i(), right: num(1), type: F64, loc }, loc },
      body: each(i()),
      loc,
    };
  };

  switch (t.kind) {
    case "record": {
      const shape = L.shapes.get(t.shapeId);
      if (!shape) throw new Error(`assert getter walk of unknown shape ${t.shapeId}`);
      const byName = new Map(shape.fields.map((f) => [f.name, f.type] as const));
      const get = (field: string, type: IrType): IrExpr => ({ kind: "recordGet", obj: v(), shapeId: t.shapeId, field, type, loc });
      const guarded = (stmts: IrStmt[]): IrStmt => ({ kind: "tryCatch", tryBody: stmts, catchBody: [], catchLocalId: null, finallyBody: null, loc });
      const order = shapeHasAccessorSlots(shape) ? accessorMemberOrder(shape) : shape.declaredOrder ?? shape.fields.map((f) => f.name);
      for (const member of order) {
        const dataT = byName.get(member);
        const getT = byName.get(`%get:${member}`);
        if (dataT === undefined) {
          if (getT?.kind !== "func") continue;
          const call: IrExpr = { kind: "callValue", callee: get(`%get:${member}`, getT), args: [], type: getT.ret, loc };
          const walk = child(getT.ret, call);
          body.push(guarded(walk.length > 0 ? walk : [exprStmt(call)]));
        } else if (getT !== undefined) {
          // A dual member: its field read runs the getter the value holds.
          const walk = child(dataT, get(member, dataT));
          body.push(guarded(walk.length > 0 ? walk : [exprStmt(get(member, dataT))]));
        } else {
          body.push(...child(dataT, get(member, dataT)));
        }
      }
      break;
    }
    case "array": {
      const at = (i: IrExpr): IrExpr => ({ kind: "arrayGet", arr: v(), index: i, type: t.elem, loc });
      const length: IrExpr = { kind: "arrIntrinsic", method: "length", receiver: v(), args: [], type: F64, loc };
      body.push(loop(length, (i) => child(t.elem, at(i))));
      break;
    }
    case "map": {
      const mi = (method: "iterCount" | "iterLive" | "iterKey" | "iterValue", args: IrExpr[], type: IrType): IrExpr => ({ kind: "mapIntrinsic", method, receiver: v(), args, type, loc });
      body.push(loop(mi("iterCount", [], F64), (i) => [{
        kind: "if",
        cond: mi("iterLive", [i], BOOL),
        then: [...child(t.key, mi("iterKey", [i], t.key)), ...child(t.value, mi("iterValue", [i], t.value))],
        else_: null,
        loc,
      }]));
      break;
    }
    case "union": {
      const def = L.unions.get(t.unionId);
      if (!def) throw new Error(`assert getter walk of unknown union ${t.unionId}`);
      def.arms.forEach((arm, tag) => {
        if (isUnitType(arm)) return;
        const then = child(arm, { kind: "unionNarrow", unionId: t.unionId, tag, value: v(), type: arm, loc }, depth());
        if (then.length === 0) return;
        body.push({ kind: "if", cond: { kind: "unionIsTag", unionId: t.unionId, tag, negated: false, value: v(), type: BOOL, loc }, then, else_: null, loc });
      });
      break;
    }
    default:
      throw new Error(`assert getter walk over unexpected type ${typeKey(t)}`);
  }

  // Inspect stops at its depth, and prints a value already on its path as
  // [Circular] without entering it.
  if (t.kind !== "union") {
    const tooDeep: IrStmt = {
      kind: "if",
      cond: { kind: "bin", op: ">", left: depth(), right: num(INSPECT_DEPTH), type: BOOL, loc },
      then: [ret],
      else_: null,
      loc,
    };
    if (onCycle) {
      const enter: IrExpr = { kind: "libCall", fn: "assert.pathEnter", args: [v()], type: BOOL, loc };
      body.unshift({ kind: "if", cond: { kind: "unary", op: "!", operand: enter, type: BOOL, loc }, then: [ret], else_: null, loc });
      body.push(exprStmt({ kind: "libCall", fn: "assert.pathLeave", args: [], type: VOID, loc }));
    }
    body.unshift(tooDeep);
  }

  L.liftedFns.push({
    name,
    params: [
      { localId: "v.0", name: "v", type: t },
      { localId: "d.0", name: "d", type: F64 },
    ],
    returnType: VOID,
    locals,
    body,
    loc,
  });
  return name;
}

/** `%assert.compare.<n>(a, b)`: the comparison, run again after the first
 * one in the process that throws (comparisons.js detectCycles: a catch
 * around the whole walk that retries once, then never guards again). */
export function retryingCompareHelper(L: Lowerer, t: IrType, compare: string, loc: SrcLoc): string {
  const key = `assert.compare:${typeKey(t)}`;
  const existing = L.assertHelpers.get(key);
  if (existing) return existing;
  const name = `%assert.compare.${L.assertHelpers.size}`;
  L.assertHelpers.set(key, name);

  const params = [
    { localId: "a.0", name: "a", type: t },
    { localId: "b.0", name: "b", type: t },
  ];
  const run: IrStmt = {
    kind: "return",
    value: { kind: "call", callee: compare, args: params.map((p): IrExpr => ({ kind: "varRef", localId: p.localId, type: t, loc })), type: BOOL, loc },
    loc,
  };
  L.liftedFns.push({
    name,
    params,
    returnType: BOOL,
    locals: [
      ...params.map((p) => ({ id: p.localId, name: p.name, type: p.type, mutable: false })),
      { id: "e.0", name: "e", type: CAUGHT, mutable: false },
    ],
    body: [{
      kind: "tryCatch",
      tryBody: [run],
      catchBody: [
        { kind: "if", cond: { kind: "libCall", fn: "assert.compareThrew", args: [], type: BOOL, loc }, then: [run], else_: null, loc },
        { kind: "rethrow", localId: "e.0", loc },
      ],
      catchLocalId: "e.0",
      finallyBody: null,
      loc,
    }],
    loc,
  });
  return name;
}

/** `%assert.report.<n>(a, b, msg)`: the whole assertion for a type
 * that reaches an accessor. The message is evaluated by the caller before
 * anything is compared, as Node's arguments are; a failure then runs what
 * inspecting the operands runs. notDeepStrictEqual inspects `actual` only,
 * and nothing under a custom message. */
export function reportingAssertHelper(
  L: Lowerer,
  t: IrType,
  compare: string,
  negated: boolean,
  hasMsg: boolean,
  loc: SrcLoc,
): string {
  const key = `assert.report:${negated}:${hasMsg}:${typeKey(t)}`;
  const existing = L.assertHelpers.get(key);
  if (existing) return existing;
  const name = `%assert.report.${L.assertHelpers.size}`;
  L.assertHelpers.set(key, name);

  const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
  const flag = (value: boolean): IrExpr => ({ kind: "boolLit", value, type: BOOL, loc });
  const msgT: IrType = { kind: "string" };
  const params = [
    { localId: "a.0", name: "a", type: t },
    { localId: "b.0", name: "b", type: t },
    { localId: "m.0", name: "m", type: msgT },
  ];
  const inspected = negated ? (hasMsg ? [] : ["a.0"]) : ["a.0", "b.0"];
  const runs: IrStmt[] = inspected.map((id) => ({
    kind: "exprStmt",
    expr: { kind: "call", callee: inspectRunsHelper(L, t, loc), args: [ref(id, t), { kind: "numLit", value: 0, type: F64, loc }], type: VOID, loc },
    loc,
  }));
  const body: IrStmt[] = [
    { kind: "varDecl", localId: "v.0", init: { kind: "call", callee: compare, args: [ref("a.0", t), ref("b.0", t)], type: BOOL, loc }, loc },
    // It fails when the verdict equals `negated`.
    ...(runs.length > 0
      ? [{ kind: "if", cond: { kind: "bin", op: "===", left: ref("v.0", BOOL), right: flag(negated), type: BOOL, loc }, then: runs, else_: null, loc } satisfies IrStmt]
      : []),
    { kind: "exprStmt", expr: { kind: "libCall", fn: "assert.deepResult", args: [ref("v.0", BOOL), flag(negated), ref("m.0", msgT), flag(hasMsg)], type: VOID, loc }, loc },
  ];
  L.liftedFns.push({
    name,
    params,
    returnType: VOID,
    locals: [
      ...params.map((p) => ({ id: p.localId, name: p.name, type: p.type, mutable: false })),
      { id: "v.0", name: "v", type: BOOL, mutable: false },
    ],
    body,
    loc,
  });
  return name;
}
