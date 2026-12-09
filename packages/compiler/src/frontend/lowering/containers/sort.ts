/* Array sort and toSorted: the comparator forms, the default (string) order,
 * and the sort helper functions. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  F64,
  IrExpr,
  IrFunction,
  IrStmt,
  IrType,
  JSVAL,
  STRING,
  SrcLoc,
  UNDEFINED_T,
  arrayOf,
  funcOf,
  isUnitType,
  typeEquals,
} from "../../../ir/nodes.js";
import { isUndefExpr, mayHoldSlotUndef } from "../exprs/undef-values.js";
import { lowerMemberRecv } from "../exprs/undef-guards.js";
import { locOf } from "../../program.js";
import { typeKey } from "../../../ir/nodes.js";
import { adaptVariadicCallback } from "./hof.js";
import { readLenStmt, getElemExpr } from "./loop-builders.js";
import { undefinedArgEffects, isUndefinedTyped, SORT_ANSWERS, lowerBadSortComparator } from "./sort-args.js";

/** `a.sort(cmp)` / `a.toSorted(cmp)`. The WasmGC lanes take V8's sort
   * (lowerWasmArraySortCall). On the c and llvm lanes (SEMANTICS.md S024), desugared
   * to an interned synthetic function like the other array HOFs. sort mutates and returns the receiver;
   * toSorted takes its shallow snapshot INSIDE the helper, after the receiver
   * and comparator expressions have both been evaluated, then sorts and
   * returns that copy without touching the receiver. The loop is a
   * binary-free INSERTION sort: stable (equal-comparing elements keep their
   * source order, which is what Node's stable TimSort produces for any
   * consistent comparator) and JS-faithful on the comparator contract — an
   * element moves left only while cmp(left, v) > 0, so a NaN or 0 result holds
   * position exactly like the spec's "treat as equal". The SEQUENCE of
   * comparator calls differs from V8's TimSort (SEMANTICS.md); results are
   * identical for consistent comparators. The comparator-less form lowers for
   * STRING elements only — JS's default converts every element to string and
   * compares UTF-16 units, so the interned synthesized comparator selects the
   * runtime's code-unit ordering rather than scriptc's documented code-point
   * relational operators. For numbers that default is the notorious string
   * sort ([10, 9, 1] → [1, 10, 9]), deliberately fenced toward an explicit
   * comparator. */
  export function lowerArraySortCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,
    elem: IrType,
    arrT: IrType & { kind: "array" },): IrExpr {
    const loc = locOf(call);
    const method = access.name.text === "toSorted" ? "toSorted" : "sort";
    const copyFirst = method === "toSorted";
    if (L.undefSlots) return lowerWasmArraySortCall(L, call, access, elem, arrT, method);
    if (call.arguments.length === 0 && elem.kind === "string") {
      const receiver = lowerMemberRecv(L, access);
      const cmp = defaultStringCmpHelper(L, loc);
      const fnT = funcOf([STRING, STRING], F64);
      const key = `${method}:${typeKey(STRING)}:2`;
      let helper = L.arrHofHelpers.get(key);
      if (!helper) {
        helper = `%arr.${method}.${L.arrHofHelpers.size}`;
        L.arrHofHelpers.set(key, helper);
        L.liftedFns.push(buildArraySortFn(helper, STRING, 2, copyFirst, null, loc));
      }
      const fnArg: IrExpr = { kind: "closure", fnName: cmp, captures: [], type: fnT, loc };
      return { kind: "call", callee: helper, args: [receiver, fnArg], type: arrT, loc };
    }
    if (call.arguments.length !== 1) {
      L.noLowering(
        `.${method} with ${call.arguments.length} arguments`,
        call,
        "the default string-conversion ordering lowers only for string[] — pass a comparator: " +
          `${method}((a, b) => a - b) for numbers`,
      );
    }
    const receiver = lowerMemberRecv(L, access);
    const argNode = call.arguments[0]!;
    const fnArg = adaptVariadicCallback(L, argNode, L.lowerExpr(argNode), [elem, elem]);
    // The comparator receives exactly (a, b); declaring a prefix is
    // ordinary TS. Its result must be number (the spec coerces arbitrary
    // results — no lowering for that).
    if (
      fnArg.type.kind !== "func" ||
      fnArg.type.params.length > 2 ||
      !fnArg.type.params.every((p) => typeEquals(p, elem)) ||
      fnArg.type.ret.kind !== "f64"
    ) {
      L.badType(argNode, L.typeOf(argNode));
    }
    const arity = fnArg.type.params.length;
    const key = `${method}:${typeKey(elem)}:${arity}`;
    let helper = L.arrHofHelpers.get(key);
    if (!helper) {
      helper = `%arr.${method}.${L.arrHofHelpers.size}`;
      L.arrHofHelpers.set(key, helper);
      const undefinedTag =
        elem.kind === "union" ? L.armTag(elem.unionId, UNDEFINED_T) : -1;
      L.liftedFns.push(
        buildArraySortFn(
          helper,
          elem,
          arity,
          copyFirst,
          undefinedTag >= 0 ? undefinedTag : null,
          loc,
        ),
      );
    }
    return { kind: "call", callee: helper, args: [receiver, fnArg], type: arrT, loc };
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
    const receiver = L.lowerExpr(access.expression);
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
    const fallback = mayHoldSlotUndef(L, fnArg) ? (defaultSortOrder(L, elem, loc) ?? "fence") : null;
    return wasmSortHelperCall(L, method, arrT, receiver, fnArg, loc, fallback);
  }
  const receiver = L.lowerExpr(access.expression);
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

/** JS's default sort comparator for STRING elements, interned once:
   *
   *   (a, b) => a < b ? -1 : a > b ? 1 : 0
   *
   * The dedicated UTF-16 comparison flag keeps this exact across
   * supplementary-plane code points and U+E000..U+FFFF, where the runtime's
   * ordinary code-point relational order deliberately differs. */
  function defaultStringCmpHelper(L: Lowerer, loc: SrcLoc): string {
    const key = "sortCmpStr";
    const existing = L.arrHofHelpers.get(key);
    if (existing) return existing;
    const name = `%arr.sortCmpStr`;
    L.arrHofHelpers.set(key, name);
    const ref = (localId: string): IrExpr => ({ kind: "varRef", localId, type: STRING, loc });
    const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
    const cmp = (op: "<" | ">"): IrExpr => ({
      kind: "strCmp", op, left: ref("a.0"), right: ref("b.0"), utf16: true, type: BOOL, loc,
    });
    const body: IrStmt[] = [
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
    ];
    L.liftedFns.push({
      name,
      params: [
        { localId: "a.0", name: "a", type: STRING },
        { localId: "b.0", name: "b", type: STRING },
      ],
      returnType: F64,
      locals: [
        { id: "a.0", name: "a", type: STRING, mutable: true },
        { id: "b.0", name: "b", type: STRING, mutable: true },
      ],
      body,
      loc,
    });
    return name;
  }

/** The insertion-sort loop, from existing IR nodes:
   *
   *   n = a.length;
    *   for (i = 1; i < n; i++) {
    *     v = a[i]; j = i - 1;
    *     while (j >= 0) {
    *       if (CompareArrayElements(a[j], v, f) > 0) {
    *         a[j + 1] = a[j]; j = j - 1;
    *       } else break;
   *     }
   *     a[j + 1] = v;
   *   }
   *   return a;
   */
  function buildArraySortFn(
    name: string,
    elem: IrType,
    arity: number,
    copyFirst: boolean,
    undefinedTag: number | null,
    loc: SrcLoc,
  ): IrFunction {
    const arrT = arrayOf(elem);
    const fnT = funcOf([elem, elem].slice(0, arity), F64);
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
    const j = ref("j.0", F64);
    const at = (index: IrExpr): IrExpr => ({ kind: "arrayGet", arr: ref("a.0", arrT), index, type: elem, loc });
    const jPlus1: IrExpr = { kind: "bin", op: "+", left: j, right: num(1), type: F64, loc };
    const isUndefined = (value: IrExpr): IrExpr | null => {
      if (elem.kind === "union" && undefinedTag !== null) {
        return {
          kind: "unionIsTag",
          unionId: elem.unionId,
          tag: undefinedTag,
          negated: false,
          value,
          type: BOOL,
          loc,
        };
      }
      if (elem.kind === "jsval") {
        return {
          kind: "jsOp",
          op: "eq",
          args: [
            value,
            { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc },
          ],
          type: BOOL,
          loc,
        };
      }
      return null;
    };
    const compareGreater: IrExpr = {
      kind: "bin",
      op: ">",
      left: {
        kind: "callValue",
        callee: ref("f.0", fnT),
        args: [at(j), ref("v.0", elem)].slice(0, arity),
        type: F64,
        loc,
      },
      right: num(0),
      type: BOOL,
      loc,
    };
    const leftUndefined = isUndefined(at(j));
    const valueUndefined = isUndefined(ref("v.0", elem));
    // CompareArrayElements: undefined always sinks and never reaches the
    // user comparator. Ternaries preserve that callback suppression.
    const shouldShift: IrExpr =
      leftUndefined !== null && valueUndefined !== null
        ? {
            kind: "ternary",
            cond: leftUndefined,
            then: {
              kind: "unary",
              op: "!",
              operand: valueUndefined,
              type: BOOL,
              loc,
            },
            else_: {
              kind: "ternary",
              cond: valueUndefined,
              then: { kind: "boolLit", value: false, type: BOOL, loc },
              else_: compareGreater,
              type: BOOL,
              loc,
            },
            type: BOOL,
            loc,
          }
        : compareGreater;
    const shiftLoop: IrStmt = {
      kind: "while",
      cond: { kind: "bin", op: ">=", left: j, right: num(0), type: BOOL, loc },
      body: [
        {
          kind: "if",
          cond: shouldShift,
          then: [
            { kind: "arraySet", arr: ref("a.0", arrT), index: jPlus1, value: at(j), loc },
            { kind: "assign", localId: "j.0", value: { kind: "bin", op: "-", left: j, right: num(1), type: F64, loc }, loc },
          ],
          else_: [{ kind: "break", loc }],
          loc,
        },
      ],
      loc,
    };
    const body: IrStmt[] = [
      ...(copyFirst
        ? [{
            kind: "assign" as const,
            localId: "a.0",
            value: {
              kind: "arrIntrinsic" as const,
              method: "slice" as const,
              receiver: ref("a.0", arrT),
              args: [],
              type: arrT,
              loc,
            },
            loc,
          }]
        : []),
      readLenStmt(arrT, loc),
      {
        kind: "for",
        init: { kind: "varDecl", localId: "i.0", init: num(1), loc },
        cond: { kind: "bin", op: "<", left: ref("i.0", F64), right: ref("n.0", F64), type: BOOL, loc },
        update: {
          kind: "assign",
          localId: "i.0",
          value: { kind: "bin", op: "+", left: ref("i.0", F64), right: num(1), type: F64, loc },
          loc,
        },
        body: [
          { kind: "varDecl", localId: "v.0", init: getElemExpr(arrT, elem, loc), loc },
          { kind: "varDecl", localId: "j.0", init: { kind: "bin", op: "-", left: ref("i.0", F64), right: num(1), type: F64, loc }, loc },
          shiftLoop,
          { kind: "arraySet", arr: ref("a.0", arrT), index: jPlus1, value: ref("v.0", elem), loc },
        ],
        loc,
      },
      { kind: "return", value: ref("a.0", arrT), loc },
    ];
    return {
      name,
      params: [
        { localId: "a.0", name: "a", type: arrT },
        { localId: "f.0", name: "f", type: fnT },
      ],
      returnType: arrT,
      locals: [
        { id: "a.0", name: "a", type: arrT, mutable: true },
        { id: "f.0", name: "f", type: fnT, mutable: true },
        { id: "n.0", name: "n", type: F64, mutable: false },
        { id: "i.0", name: "i", type: F64, mutable: true },
        { id: "v.0", name: "v", type: elem, mutable: false },
        { id: "j.0", name: "j", type: F64, mutable: true },
      ],
      body,
      loc,
    };
  }
