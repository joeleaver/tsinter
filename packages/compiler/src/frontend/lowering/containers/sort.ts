/* Array sort and toSorted: the comparator forms, the default (string) order,
 * and the sort helper functions. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  F64,
  IrExpr,
  IrStmt,
  IrType,
  STRING,
  SrcLoc,
  funcOf,
  isUnitType,
  typeEquals,
} from "../../../ir/nodes.js";
import { isUndefExpr, mayHoldSlotUndef } from "../exprs/undef-values.js";
import { presentRecv } from "../exprs/present.js";
import { locOf } from "../../program.js";
import { typeKey } from "../../../ir/nodes.js";
import { adaptVariadicCallback } from "./hof.js";
import { undefinedArgEffects, isUndefinedTyped, SORT_ANSWERS, lowerBadSortComparator } from "./sort-args.js";

/** `a.sort(cmp)` / `a.toSorted(cmp)`: V8's sort (lowerWasmArraySortCall). */
export function lowerArraySortCall(
  L: Lowerer,
  call: ts.CallExpression,
  access: ts.PropertyAccessExpression,
  elem: IrType,
  arrT: IrType & { kind: "array" },
): IrExpr {
  return lowerWasmArraySortCall(L, call, access, elem, arrT, access.name.text === "toSorted" ? "toSorted" : "sort");
}

/** The WasmGC lanes' `sort` / `toSorted`: V8's TimSort (backend/wasm/sort.ts), behind
 * an interned `%arr.<method>.<n>(a[, f])` so the receiver and comparator evaluate
 * first, in order, like every other array helper. The sort itself handles undefined
 * and holes (V8's pre-processing), and a comparator that throws or mutates the
 * receiver. The default order is the sort's own for string and number elements; other
 * primitive elements get `(a, b) => compare(String(a), String(b))`. */
function lowerWasmArraySortCall(
  L: Lowerer,
  call: ts.CallExpression,
  access: ts.PropertyAccessExpression,
  elem: IrType,
  arrT: IrType & { kind: "array" },
  method: "sort" | "toSorted",
): IrExpr {
  const loc = locOf(call);
  if (call.arguments.length > 1 || call.arguments.some(ts.isSpreadElement)) {
    L.noLowering(`.${method} with ${call.arguments.length} arguments`, call);
  }
  const argNode = call.arguments[0];
  const isUndefinedArg = argNode !== undefined && isUndefinedTyped(L, argNode);
  if (argNode !== undefined && !isUndefinedArg) {
    const badGate = lowerBadSortComparator(L, argNode, access.expression, arrT, loc);
    if (badGate !== null) return badGate;
    const receiver = sortReceiver(L, access);
    const fnArg = adaptVariadicCallback(L, argNode, L.lowerExpr(argNode), [elem, elem]);
    if (
      fnArg.type.kind !== "func" ||
      fnArg.type.params.length > 2 ||
      !fnArg.type.params.every((p) => typeEquals(p, elem)) ||
      !SORT_ANSWERS.has(fnArg.type.ret.kind)
    ) {
      L.badType(argNode, L.typeOf(argNode));
    }
    // A value that may be undefined behind a cast takes the default order, as in Node.
    const fallback = mayHoldSlotUndef(fnArg) ? (defaultSortOrder(L, elem, loc) ?? "fence") : null;
    return wasmSortHelperCall(L, method, arrT, receiver, fnArg, loc, fallback);
  }
  const receiver = sortReceiver(L, access);
  const order = defaultSortOrder(L, elem, loc);
  if (order === null) {
    L.noLowering(
      `.${method} without a comparator`,
      call,
      "the default string-conversion ordering lowers only for primitive elements — pass a comparator",
    );
  }
  const cmp = order === "native" ? null : order;
  const sorted = wasmSortHelperCall(L, method, arrT, receiver, cmp, loc);
  const effects = isUndefinedArg && argNode !== undefined ? undefinedArgEffects(L, argNode) : null;
  if (effects === null) return sorted;
  // The discarded `undefined` argument still evaluates, after the receiver.
  const saved = L.declareHiddenLocal("%sortRecv", arrT);
  const savedRef: IrExpr = { kind: "varRef", localId: saved.id, type: arrT, loc };
  return {
    kind: "seqExpr",
    stmts: [
      { kind: "varDecl", localId: saved.id, init: receiver, loc },
      { kind: "exprStmt", expr: effects, loc: effects.loc },
    ],
    result: wasmSortHelperCall(L, method, arrT, savedRef, cmp, loc),
    type: arrT,
    loc,
  };
}

/** The array, tested ahead of the arguments (SEMANTICS.md S119). */
function sortReceiver(L: Lowerer, access: ts.PropertyAccessExpression): IrExpr {
  const receiver = L.lowerExpr(access.expression);
  return receiver.type.kind === "array" ? presentRecv(L, access, receiver) : receiver;
}

/** How `elem` sorts without a comparator: "native" for the sort's own string and
 * number order, the comparator closure for other primitives, null where the default
 * order has no lowering. */
function defaultSortOrder(L: Lowerer, elem: IrType, loc: SrcLoc): "native" | IrExpr | null {
  if (elem.kind === "string" || elem.kind === "f64") return "native";
  if (!isPrimitiveSortElem(L, elem)) return null;
  return { kind: "closure", fnName: defaultToStringCmpHelper(L, elem, loc), captures: [], type: funcOf([elem, elem], F64), loc };
}

function isPrimitiveSortElem(L: Lowerer, elem: IrType): boolean {
  if (elem.kind === "bool") return true;
  if (elem.kind !== "union") return false;
  return (L.unions.get(elem.unionId)?.arms ?? []).every((a) => a.kind === "f64" || a.kind === "string" || a.kind === "bool" || isUnitType(a));
}

/** `(a, b) => a' < b' ? -1 : a' > b' ? 1 : 0` over the elements' ToString images, each
 * converted once per comparison, as V8's SortCompareDefault does. */
function defaultToStringCmpHelper(L: Lowerer, elem: IrType, loc: SrcLoc): string {
  const key = `sortCmpStr:${typeKey(elem)}`;
  const existing = L.arrHofHelpers.get(key);
  if (existing) return existing;
  const name = `%arr.sortCmpStr.${L.arrHofHelpers.size}`;
  L.arrHofHelpers.set(key, name);
  const ref = (localId: string): IrExpr => ({ kind: "varRef", localId, type: STRING, loc });
  const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
  const cmp = (op: "<" | ">"): IrExpr => ({ kind: "strCmp", op, left: ref("x.0"), right: ref("y.0"), utf16: true, type: BOOL, loc });
  L.liftedFns.push({
    name,
    params: [
      { localId: "a.0", name: "a", type: elem },
      { localId: "b.0", name: "b", type: elem },
    ],
    returnType: F64,
    locals: [
      { id: "a.0", name: "a", type: elem, mutable: false },
      { id: "b.0", name: "b", type: elem, mutable: false },
      { id: "x.0", name: "x", type: STRING, mutable: false },
      { id: "y.0", name: "y", type: STRING, mutable: false },
    ],
    body: [
      { kind: "varDecl", localId: "x.0", init: { kind: "toString", operand: { kind: "varRef", localId: "a.0", type: elem, loc }, type: STRING, loc }, loc },
      { kind: "varDecl", localId: "y.0", init: { kind: "toString", operand: { kind: "varRef", localId: "b.0", type: elem, loc }, type: STRING, loc }, loc },
      {
        kind: "return",
        value: {
          kind: "ternary",
          cond: cmp("<"),
          then: num(-1),
          else_: { kind: "ternary", cond: cmp(">"), then: num(1), else_: num(0), type: F64, loc },
          type: F64,
          loc,
        },
        loc,
      },
    ],
    loc,
  });
  return name;
}

/** The call of the interned `%arr.<method>.<n>(a[, f])`. */
function wasmSortHelperCall(
  L: Lowerer,
  method: "sort" | "toSorted",
  arrT: IrType & { kind: "array" },
  receiver: IrExpr,
  fnArg: IrExpr | null,
  loc: SrcLoc,
  fallback: "native" | "fence" | IrExpr | null = null,
): IrExpr {
  const key = `w${method}:${typeKey(arrT)}:${fnArg === null ? "default" : typeKey(fnArg.type)}:${fallback === null ? "" : "undef"}`;
  let helper = L.arrHofHelpers.get(key);
  if (!helper) {
    helper = `%arr.${method}.${L.arrHofHelpers.size}`;
    L.arrHofHelpers.set(key, helper);
    const a: IrExpr = { kind: "varRef", localId: "a.0", type: arrT, loc };
    const fnT = fnArg?.type;
    L.liftedFns.push({
      name: helper,
      params: [
        { localId: "a.0", name: "a", type: arrT },
        ...(fnT !== undefined ? [{ localId: "f.0", name: "f", type: fnT }] : []),
      ],
      returnType: arrT,
      locals: [
        { id: "a.0", name: "a", type: arrT, mutable: false },
        ...(fnT !== undefined ? [{ id: "f.0", name: "f", type: fnT, mutable: false }] : []),
      ],
      body: [
        ...(fnT !== undefined && fallback !== null
          ? [{
              kind: "if" as const,
              cond: isUndefExpr({ kind: "varRef", localId: "f.0", type: fnT, loc }, false, loc),
              then: [
                fallback === "fence"
                  ? {
                      kind: "runtimeFence" as const,
                      code: "SC1090",
                      message: `Array.prototype.${method} without a comparator over elements with no default order on this tier (SEMANTICS.md S024)`,
                      loc,
                    }
                  : sortReturn(a, method, arrT, fallback === "native" ? [] : [fallback], loc),
              ],
              else_: null,
              loc,
            }]
          : []),
        sortReturn(a, method, arrT, fnT !== undefined ? [{ kind: "varRef", localId: "f.0", type: fnT, loc }] : [], loc),
      ],
      loc,
    });
  }
  return { kind: "call", callee: helper, args: fnArg !== null ? [receiver, fnArg] : [receiver], type: arrT, loc };
}

function sortReturn(a: IrExpr, method: "sort" | "toSorted", arrT: IrType, args: IrExpr[], loc: SrcLoc): IrStmt {
  return { kind: "return", value: { kind: "arrIntrinsic", method, receiver: a, args, type: arrT, loc }, loc };
}
