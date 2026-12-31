/* Typed-array sort and toSorted, and their helper functions. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  F64,
  IrExpr,
  IrFunction,
  IrStmt,
  IrType,
  SrcLoc,
  arrayOf,
} from "../../../ir/nodes.js";
import { lowerMemberRecv } from "../exprs/undef-guards.js";
import { isUndefExpr, mayHoldSlotUndef } from "../exprs/undef-values.js";
import { locOf } from "../../program.js";
import { typeKey } from "../../../ir/nodes.js";
import { undefinedArgEffects, isUndefinedTyped, SORT_ANSWERS, lowerBadSortComparator } from "./sort-args.js";

/** The WasmGC lanes' `sort` / `toSorted` on a typed array: the elements as numbers
 * through `typedSort` (V8's merge sort with a comparator, numeric order without),
 * written back only when it finished, so a throwing comparator leaves the array as it
 * was. `toSorted` does the same over a slice. */
export function lowerWasmBytesSortCall(
  L: Lowerer,
  call: ts.CallExpression,
  access: ts.PropertyAccessExpression,
  bytesT: IrType & { kind: "bytes" },
  method: "sort" | "toSorted",
): IrExpr {
  const loc = locOf(call);
  if (call.arguments.length > 1 || call.arguments.some(ts.isSpreadElement)) {
    L.noLowering(`.${method} with ${call.arguments.length} arguments on a typed array`, call);
  }
  const argNode = call.arguments[0];
  const isUndefinedArg = argNode !== undefined && isUndefinedTyped(L, argNode);
  if (argNode !== undefined && !isUndefinedArg) {
    const badGate = lowerBadSortComparator(L, argNode, access.expression, bytesT, loc);
    if (badGate !== null) return badGate;
  }
  const receiver = lowerMemberRecv(L, access);
  let fnArg: IrExpr | null = null;
  if (argNode !== undefined && !isUndefinedArg) {
    fnArg = L.lowerExpr(argNode);
    if (
      fnArg.type.kind !== "func" ||
      fnArg.type.params.length > 2 ||
      !fnArg.type.params.every((p) => p.kind === "f64") ||
      !SORT_ANSWERS.has(fnArg.type.ret.kind)
    ) {
      L.badType(argNode, L.typeOf(argNode));
    }
  }
  const guarded = fnArg !== null && mayHoldSlotUndef(fnArg);
  const key = `w${method}:${typeKey(bytesT)}:${fnArg === null ? "default" : typeKey(fnArg.type)}:${guarded}`;
  let helper = L.arrHofHelpers.get(key);
  const fnT = fnArg?.type;
  if (!helper) {
    helper = `%bytes.${method}.${L.arrHofHelpers.size}`;
    L.arrHofHelpers.set(key, helper);
    L.liftedFns.push(buildWasmBytesSortFn(helper, bytesT, fnT, method === "toSorted", guarded, loc));
  }
  const sorted = (recv: IrExpr): IrExpr => ({
    kind: "call",
    callee: helper,
    args: fnArg !== null ? [recv, fnArg] : [recv],
    type: bytesT,
    loc,
  });
  const effects = isUndefinedArg && argNode !== undefined ? undefinedArgEffects(L, argNode) : null;
  if (effects === null) return sorted(receiver);
  const saved = L.declareHiddenLocal("%bytesSortRecv", bytesT);
  return {
    kind: "seqExpr",
    stmts: [
      { kind: "varDecl", localId: saved.id, init: receiver, loc },
      { kind: "exprStmt", expr: effects, loc: effects.loc },
    ],
    result: sorted({ kind: "varRef", localId: saved.id, type: bytesT, loc }),
    type: bytesT,
    loc,
  };
}

function buildWasmBytesSortFn(name: string, bytesT: IrType & { kind: "bytes" }, fnT: IrType | undefined, copyFirst: boolean, guarded: boolean, loc: SrcLoc): IrFunction {
  const listT = arrayOf(F64);
  const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
  // (the call tests it)
  const a: IrExpr = { kind: "varRef", localId: "a.0", known: true, type: bytesT, loc };
  const list = ref("l.0", listT);
  const i = ref("i.0", F64);
  const typedSort = (args: IrExpr[]): IrExpr => ({
    kind: "arrIntrinsic",
    method: "typedSort",
    receiver: { kind: "bytesIntrinsic", method: "toArray", receiver: a, args: [], type: listT, loc },
    args,
    type: listT,
    loc,
  });
  const sortedList = fnT === undefined ? typedSort([]) : typedSort([ref("f.0", fnT)]);
  const body: IrStmt[] = [
    ...(copyFirst
      ? [{
          kind: "assign" as const,
          localId: "a.0",
          value: { kind: "bytesIntrinsic" as const, method: "slice" as const, receiver: a, args: [], bytesKind: "Uint8Array" as const, type: bytesT, loc },
          loc,
        }]
      : []),
    {
      kind: "varDecl",
      localId: "l.0",
      init:
        guarded && fnT !== undefined
          ? { kind: "ternary", cond: isUndefExpr(ref("f.0", fnT), false, loc), then: typedSort([]), else_: sortedList, type: listT, loc }
          : sortedList,
      loc,
    },
    {
      kind: "varDecl",
      localId: "n.0",
      init: { kind: "arrIntrinsic", method: "length", receiver: list, args: [], type: F64, loc },
      loc,
    },
    {
      kind: "for",
      init: { kind: "varDecl", localId: "i.0", init: { kind: "numLit", value: 0, type: F64, loc }, loc },
      cond: { kind: "bin", op: "<", left: i, right: ref("n.0", F64), type: BOOL, loc },
      update: {
        kind: "assign",
        localId: "i.0",
        value: { kind: "bin", op: "+", left: i, right: { kind: "numLit", value: 1, type: F64, loc }, type: F64, loc },
        loc,
      },
      body: [{ kind: "bytesSet", arr: a, index: i, value: { kind: "arrayGet", arr: list, index: i, type: F64, loc }, sure: true, loc }],
      loc,
    },
    { kind: "return", value: a, loc },
  ];
  return {
    name,
    params: [
      { localId: "a.0", name: "a", type: bytesT },
      ...(fnT !== undefined ? [{ localId: "f.0", name: "f", type: fnT }] : []),
    ],
    returnType: bytesT,
    locals: [
      { id: "a.0", name: "a", type: bytesT, mutable: true },
      ...(fnT !== undefined ? [{ id: "f.0", name: "f", type: fnT, mutable: false }] : []),
      { id: "l.0", name: "l", type: listT, mutable: false },
      { id: "n.0", name: "n", type: F64, mutable: false },
      { id: "i.0", name: "i", type: F64, mutable: true },
    ],
    body,
    loc,
  };
}
