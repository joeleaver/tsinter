/* The callback methods on TUPLE receivers — map, forEach, every, some,
 * find, findIndex, findLast, findLastIndex, filter, flatMap, reduce and
 * reduceRight — as live, unrolled walks over the positions.
 *
 * Node's array methods read element k just before calling back for it, so
 * a callback that writes a later position sees its own write (GH #119). A
 * tuple's positions are fixed, so the walk unrolls: the receiver and the
 * arguments evaluate once, in order, then one read-and-call per position,
 * in walk order (last to first for findLast, findLastIndex and
 * reduceRight). The short-circuiting methods nest their remaining
 * positions inside the branch that continues, so a position after the
 * answer is never read or called back for.
 *
 * The callback's third parameter (the fourth for reduce) is the tuple
 * itself in Node; here it is a fresh array of the positions, built just
 * before each call. That is exact only while the callback can read it
 * while it still equals the tuple (GH #122, tuple-arr-param.ts);
 * otherwise the call refuses by name. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  DYN,
  F64,
  type IrExpr,
  type IrRecordShape,
  type IrStmt,
  type IrType,
  type SrcLoc,
  UNDEFINED_T,
  VOID,
  arrayOf,
  typeEquals,
} from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { undefFnArgGuard } from "../exprs/undef-guards.js";
import { hofCallbackArg } from "./hof.js";
import { noteMapFill } from "./map-fills.js";
import { tupleArrayParamReadOnly } from "./tuple-arr-param.js";
import { checkFlatMapUnionReturn, dynamicAppend, dynamicResult, flatMapTupleFields, flatMapTupleOutType, isDynamicReturn, tupleAppend } from "./flat-map-reduce.js";

type Field = IrRecordShape["fields"][number];

/** What the walk reads: the tuple receiver (lowered, not yet bound), its
 * shape, its positions in index order, and the element type the
 * callback's value parameter takes (the positions' one type, or their
 * interned union). */
export interface TupleWalkSubject {
  receiver: IrExpr;
  shapeId: string;
  byIndex: Field[];
  elemT: IrType;
}

const PREDICATES = new Set(["every", "some", "find", "findIndex", "findLast", "findLastIndex"]);
const WALKS = new Set([...PREDICATES, "map", "forEach", "filter", "flatMap", "reduce", "reduceRight"]);

/** True when `name` is a callback method the tuple walk lowers. */
export function isTupleWalkMethod(name: string): boolean {
  return WALKS.has(name);
}

/** `t.<name>(callback[, init])` over a tuple receiver, as the unrolled
 * live walk. Refuses by name the call forms it cannot make exact. */
export function lowerTupleWalk(L: Lowerer, call: ts.CallExpression, access: ts.PropertyAccessExpression, name: string, s: TupleWalkSubject): IrExpr {
  const loc = locOf(call);
  const recvText = L.checker.typeToString(L.typeOf(access.expression));
  const reduce = name === "reduce" || name === "reduceRight";
  const maxArgs = reduce ? 2 : 1;
  if (call.arguments.length < 1 || call.arguments.length > maxArgs || call.arguments.some(ts.isSpreadElement)) {
    L.noLowering(
      `.${name} with ${call.arguments.length} arguments`,
      call,
      reduce ? undefined : "the thisArg parameter has no lowering — use an arrow function",
    );
  }
  const argNode = call.arguments[0]!;
  const hasInit = reduce && call.arguments.length === 2;
  const accT: IrType | null = reduce ? (hasInit ? L.irTypeOf(call) : s.elemT) : null;
  if (accT !== null && (accT.kind === "void" || accT.kind === "func")) L.badType(call, L.typeOf(call));
  // With an initial value, V8 evaluates both arguments before it checks
  // that the callback is callable (the guard is applied below).
  const { fnArg, arity } = hofCallbackArg(L, argNode, accT === null ? [s.elemT] : [accT, s.elemT], arrayOf(s.elemT), !hasInit);
  const fnRet = fnArg.type.ret;
  checkCallbackReturn(L, call, argNode, name, fnRet, accT);
  const arrIndex = reduce ? 3 : 2;
  if (arity > arrIndex && !tupleArrayParamReadOnly(L, argNode, arrIndex)) {
    L.noLowering(`${recvText}.${name} with a callback that takes the array`, argNode, "declare (value, index) only and read the tuple by name");
  }

  const stmts: IrStmt[] = [];
  const bind = (label: string, init: IrExpr, mutable = false): IrExpr => {
    const local = L.declareHiddenLocal(label, init.type);
    if (mutable) local.mutable = true;
    stmts.push({ kind: "varDecl", localId: local.id, init, loc });
    return { kind: "varRef", localId: local.id, type: init.type, loc };
  };
  const tRef = bind("%tuple", s.receiver);
  let fRef = bind("%tuplef", fnArg);
  const init = hasInit ? bind("%tuplez", L.lowerExprExpecting(call.arguments[1]!, accT!)) : null;
  if (hasInit) {
    const guarded = undefFnArgGuard(L, fRef, locOf(argNode));
    if (guarded !== fRef) fRef = bind("%tuplef", guarded);
  }

  const read = (f: Field): IrExpr => ({ kind: "recordGet", obj: tRef, shapeId: s.shapeId, field: f.name, type: f.type, loc });
  const asElem = (e: IrExpr): IrExpr => (typeEquals(e.type, s.elemT) ? e : L.coerceInto(access.expression, e, s.elemT));
  /** The callback called for position k with value `v` (and `acc`). */
  const callAt = (k: number, v: IrExpr, acc?: IrExpr): IrExpr => {
    const live: IrExpr = { kind: "arrayLit", elems: s.byIndex.map((f) => asElem(read(f))), sameTuple: tRef, type: arrayOf(s.elemT), loc };
    const args = [...(acc === undefined ? [] : [acc]), asElem(v), { kind: "numLit", value: k, type: F64, loc } as IrExpr, live];
    return { kind: "callValue", callee: fRef, args: args.slice(0, arity), type: fnRet, loc };
  };
  const order = s.byIndex.map((f, k) => ({ f, k }));
  if (name === "findLast" || name === "findLastIndex" || name === "reduceRight") order.reverse();
  const seq = (result: IrExpr): IrExpr => ({ kind: "seqExpr", stmts, result, type: result.type, loc });

  if (PREDICATES.has(name)) return seq(predicateChain(L, call, name, order, read, callAt, loc));
  if (reduce) {
    // Without an initial value the first position in walk order seeds the
    // accumulator, read when the walk starts (the tuple is never empty).
    const steps = hasInit ? order : order.slice(1);
    const acc = bind("%tupleacc", hasInit ? init! : asElem(read(order[0]!.f)), true);
    const accId = (acc as IrExpr & { kind: "varRef" }).localId;
    for (const { f, k } of steps) stmts.push({ kind: "assign", localId: accId, value: callAt(k, read(f), acc), loc });
    return seq(acc);
  }
  if (name === "forEach") {
    for (const { f, k } of order) stmts.push({ kind: "exprStmt", expr: callAt(k, read(f)), loc });
    return seq({ kind: "call", callee: voidHelper(L, loc), args: [], type: VOID, loc });
  }
  // map, filter, flatMap: a fresh output array, appended in walk order.
  // filter keeps the element type, as the array filter does (a type
  // predicate's narrowed result type is not trusted to hold every kept
  // value).
  // A tuple-returning flatMap callback flattens its positions (a tuple is
  // an array at run time — GH #553); a dynamic result flattens when it is
  // an array, into a dynamic output (GH #613).
  const dynamicRet = name === "flatMap" && isDynamicReturn(fnRet);
  const tupleFields = name === "flatMap" && !dynamicRet ? flatMapTupleFields(L, argNode, fnRet) : null;
  const tupleOutT = tupleFields === null ? null : flatMapTupleOutType(L, call, argNode);
  const appender =
    dynamicRet ? dynamicAppend(L, loc)
    : tupleFields === null || tupleOutT === null ? null
    : tupleAppend(L, argNode, tupleFields, tupleOutT, loc);
  const outT: IrType =
    name === "filter" ? arrayOf(s.elemT)
    : dynamicRet ? DYN
    : tupleOutT !== null ? tupleOutT
    : name === "flatMap" && fnRet.kind === "array" ? fnRet
    : arrayOf(fnRet);
  const before = [...stmts];
  const results: IrExpr[] = [];
  const out = bind("%tupleout", { kind: dynamicRet ? "dynArrLit" : "arrayLit", elems: [], type: outT, loc });
  const push = (v: IrExpr, method: "push" | "pushSpread" = "push"): IrExpr => ({ kind: "arrIntrinsic", method, receiver: out, args: [v], type: F64, loc });
  for (const { f, k } of order) {
    if (name === "filter") {
      // The value the callback saw is the one kept (read once, before it).
      const v = bind("%tuplev", read(f));
      stmts.push({ kind: "exprStmt", expr: { kind: "ternary", cond: truthy(callAt(k, v)), then: push(asElem(v)), else_: num(0, loc), type: F64, loc }, loc });
    } else if (appender !== null) {
      stmts.push(...appender.emit(out, bind("%tupler", callAt(k, read(f)))));
    } else {
      const result = callAt(k, read(f));
      results.push(result);
      stmts.push({ kind: "exprStmt", expr: push(result, name === "flatMap" && fnRet.kind === "array" ? "pushSpread" : "push"), loc });
    }
  }
  const list = seq(dynamicRet ? dynamicResult(out, fnRet) : out);
  if (name !== "map") return list;
  return noteMapFill(L, list, {
    count: results.length,
    build: () => ({ before, calls: results }),
    list: (out as IrExpr & { kind: "varRef" }).localId,
    receiver: s.shapeId,
    callback: { node: argNode, value: fnArg },
  });
}

/** The callback's return type each method can use: a predicate's needs a
 * static ToBoolean, map's and flatMap's an element kind an array holds,
 * reduce's the accumulator type. */
function checkCallbackReturn(L: Lowerer, call: ts.CallExpression, argNode: ts.Expression, name: string, fnRet: IrType, accT: IrType | null): void {
  if (PREDICATES.has(name) || name === "filter") {
    const truthyRet =
      fnRet.kind === "bool" || fnRet.kind === "f64" || fnRet.kind === "string" ||
      (fnRet.kind === "union" &&
        (L.unions.get(fnRet.unionId)?.arms ?? []).every((a) => a.kind !== "dyn" && a.kind !== "caught" && a.kind !== "jsval"));
    if (!truthyRet) L.badType(argNode, L.typeOf(argNode));
  } else if (accT !== null) {
    if (!typeEquals(fnRet, accT)) L.badType(argNode, L.typeOf(argNode));
  } else if (name === "flatMap") {
    checkFlatMapUnionReturn(L, argNode, fnRet);
    if (fnRet.kind === "void" || fnRet.kind === "func") L.badType(call, L.typeOf(call));
  } else if (name === "map" && (fnRet.kind === "void" || fnRet.kind === "func")) {
    L.badType(call, L.typeOf(call));
  }
}

/** every/some/find/findIndex/findLast/findLastIndex: one test per
 * position in walk order, each nested in the branch that goes on, so the
 * walk stops at the answer. */
function predicateChain(
  L: Lowerer,
  call: ts.CallExpression,
  name: string,
  order: { f: Field; k: number }[],
  read: (f: Field) => IrExpr,
  callAt: (k: number, v: IrExpr) => IrExpr,
  loc: SrcLoc,
): IrExpr {
  const bool = (value: boolean): IrExpr => ({ kind: "boolLit", value, type: BOOL, loc });
  const find = name === "find" || name === "findLast";
  const index = name === "findIndex" || name === "findLastIndex";
  const resultT: IrType = find ? L.irTypeOf(call) : index ? F64 : BOOL;
  if (find && resultT.kind !== "union") L.badType(call, L.typeOf(call));
  let chain: IrExpr =
    name === "every" ? bool(true)
    : name === "some" ? bool(false)
    : index ? num(-1, loc)
    : L.coerceInto(call, { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc } as IrExpr, resultT);
  for (let j = order.length - 1; j >= 0; j--) {
    const { f, k } = order[j]!;
    const v = L.declareHiddenLocal("%tuplev", f.type);
    const vRef: IrExpr = { kind: "varRef", localId: v.id, type: f.type, loc };
    const test = truthy(callAt(k, vRef));
    const hit: IrExpr = name === "some" ? bool(true) : index ? num(k, loc) : find ? L.coerceInto(call, vRef, resultT) : chain;
    const step: IrExpr =
      name === "every"
        ? { kind: "ternary", cond: test, then: chain, else_: bool(false), type: resultT, loc }
        : { kind: "ternary", cond: test, then: hit, else_: chain, type: resultT, loc };
    chain = { kind: "seqExpr", stmts: [{ kind: "varDecl", localId: v.id, init: read(f), loc }], result: step, type: resultT, loc };
  }
  return chain;
}

/** JS's ToBoolean of a predicate's result (checkCallbackReturn admitted
 * only results with a static answer). */
function truthy(e: IrExpr): IrExpr {
  return e.type.kind === "bool" ? e : { kind: "toBool", operand: e, type: BOOL, loc: e.loc };
}

/** forEach's value: an empty function returning void, interned once (the
 * walk itself is the sequence's statements, and its value has to be the
 * void that the array forEach's call has). */
function voidHelper(L: Lowerer, loc: SrcLoc): string {
  const key = "tuple.forEach.void";
  const existing = L.arrHofHelpers.get(key);
  if (existing) return existing;
  const name = `%tuple.void.${L.arrHofHelpers.size}`;
  L.arrHofHelpers.set(key, name);
  L.liftedFns.push({ name, params: [], returnType: VOID, locals: [], body: [], loc });
  return name;
}

function num(value: number, loc: SrcLoc): IrExpr {
  return { kind: "numLit", value, type: F64, loc };
}
