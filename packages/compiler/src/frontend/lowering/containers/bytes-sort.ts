/* Typed-array sort and toSorted, and their helper functions. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  BYTES_U8,
  F64,
  IrExpr,
  IrFunction,
  IrLocal,
  IrParam,
  IrStmt,
  IrType,
  SrcLoc,
  arrayOf,
  funcOf,
} from "../../../ir/nodes.js";
import { droppableStatic } from "../exprs/operands.js";
import { isUndefExpr, mayHoldSlotUndef } from "../exprs/undef-values.js";
import { lowerMemberRecv } from "../exprs/undef-guards.js";
import { locOf } from "../../program.js";
import { typeKey } from "../../../ir/nodes.js";
import { lowerStaticallyUndefinedArg } from "./default-args.js";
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
  const receiver = L.lowerExpr(access.expression);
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
  const a = ref("a.0", bytesT);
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
          value: { kind: "bytesIntrinsic" as const, method: "slice" as const, receiver: a, args: [], type: bytesT, loc },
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
      body: [{ kind: "bytesSet", arr: a, index: i, value: { kind: "arrayGet", arr: list, index: i, type: F64, loc }, moved: true, loc }],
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

/** Uint8Array.prototype.toSorted. The receiver/comparator expressions are
 * evaluated before entering the helper; the helper snapshots with
 * TypedArray.prototype.slice before its first comparison, then performs
 * the same stable insertion walk as Array.toSorted. Uint8Array's default
 * comparator is numeric ascending, so its comparator-less form needs no
 * string-conversion machinery. */
  export function lowerBytesToSortedCall(
    L: Lowerer,
    call: ts.CallExpression,
    access: ts.PropertyAccessExpression,
    bytesT: IrType & { kind: "bytes" },
  ): IrExpr {
    const loc = locOf(call);
    if (call.arguments.length > 1 || call.arguments.some(ts.isSpreadElement)) {
      L.noLowering(`.toSorted with ${call.arguments.length} arguments on Uint8Array`, call);
    }
    const receiver = lowerMemberRecv(L, access);
    const undefinedArg = call.arguments[0]
      ? lowerStaticallyUndefinedArg(L, call.arguments[0])
      : null;
    if (call.arguments.length === 0 || undefinedArg) {
      const key = "bytes.toSorted:u8:default";
      let helper = L.arrHofHelpers.get(key);
      if (!helper) {
        helper = `%bytes.toSorted.${L.arrHofHelpers.size}`;
        L.arrHofHelpers.set(key, helper);
        L.liftedFns.push(buildBytesSortFn(helper, 0, false, loc));
      }
      if (!undefinedArg || droppableStatic(undefinedArg)) {
        return { kind: "call", callee: helper, args: [receiver], type: bytesT, loc };
      }
      // The default helper takes no comparator argument. Snapshot the
      // receiver into a hidden local so the discarded undefined argument
      // still evaluates after the receiver and before the helper call.
      const saved = L.declareHiddenLocal("%bytesSortRecv", bytesT);
      const savedRef: IrExpr = {
        kind: "varRef",
        localId: saved.id,
        type: bytesT,
        loc,
      };
      return {
        kind: "seqExpr",
        stmts: [
          { kind: "varDecl", localId: saved.id, init: receiver, loc },
          { kind: "exprStmt", expr: undefinedArg, loc: undefinedArg.loc },
        ],
        result: {
          kind: "call",
          callee: helper,
          args: [savedRef],
          type: bytesT,
          loc,
        },
        type: bytesT,
        loc,
      };
    }
    const argNode = call.arguments[0]!;
    const fnArg = L.lowerExpr(argNode);
    if (
      fnArg.type.kind !== "func" ||
      fnArg.type.params.length > 2 ||
      !fnArg.type.params.every((p) => p.kind === "f64") ||
      fnArg.type.ret.kind !== "f64"
    ) {
      L.badType(argNode, L.typeOf(argNode));
    }
    const arity = fnArg.type.params.length;
    const key = `bytes.toSorted:u8:${arity}`;
    let helper = L.arrHofHelpers.get(key);
    if (!helper) {
      helper = `%bytes.toSorted.${L.arrHofHelpers.size}`;
      L.arrHofHelpers.set(key, helper);
      L.liftedFns.push(buildBytesSortFn(helper, arity, true, loc));
    }
    return {
      kind: "call",
      callee: helper,
      args: [receiver, fnArg],
      type: bytesT,
      loc,
    };
  }

  function buildBytesSortFn(
    name: string,
    arity: number,
    hasComparator: boolean,
    loc: SrcLoc,
  ): IrFunction {
    const bytesT = BYTES_U8;
    const fnT = funcOf([F64, F64].slice(0, arity), F64);
    const ref = (localId: string, type: IrType): IrExpr => ({
      kind: "varRef",
      localId,
      type,
      loc,
    });
    const num = (value: number): IrExpr => ({
      kind: "numLit",
      value,
      type: F64,
      loc,
    });
    const j = ref("j.0", F64);
    const at = (index: IrExpr): IrExpr => ({
      kind: "bytesIntrinsic",
      method: "get",
      receiver: ref("a.0", bytesT),
      args: [index],
      type: F64,
      loc,
    });
    const jPlus1: IrExpr = {
      kind: "bin",
      op: "+",
      left: j,
      right: num(1),
      type: F64,
      loc,
    };
    const compare: IrExpr = hasComparator
      ? {
          kind: "callValue",
          callee: ref("f.0", fnT),
          args: [at(j), ref("v.0", F64)].slice(0, arity),
          type: F64,
          loc,
        }
      : {
          kind: "bin",
          op: "-",
          left: at(j),
          right: ref("v.0", F64),
          type: F64,
          loc,
        };
    const shiftLoop: IrStmt = {
      kind: "while",
      cond: {
        kind: "bin",
        op: ">=",
        left: j,
        right: num(0),
        type: BOOL,
        loc,
      },
      body: [
        {
          kind: "if",
          cond: {
            kind: "bin",
            op: ">",
            left: compare,
            right: num(0),
            type: BOOL,
            loc,
          },
          then: [
            {
              kind: "bytesSet",
              arr: ref("a.0", bytesT),
              index: jPlus1,
              value: at(j),
              moved: true,
              loc,
            },
            {
              kind: "assign",
              localId: "j.0",
              value: {
                kind: "bin",
                op: "-",
                left: j,
                right: num(1),
                type: F64,
                loc,
              },
              loc,
            },
          ],
          else_: [{ kind: "break", loc }],
          loc,
        },
      ],
      loc,
    };
    const params: IrParam[] = [
      { localId: "a.0", name: "a", type: bytesT },
      ...(hasComparator
        ? [{ localId: "f.0", name: "f", type: fnT }]
        : []),
    ];
    const locals: IrLocal[] = [
      { id: "a.0", name: "a", type: bytesT, mutable: true },
      ...(hasComparator
        ? [{ id: "f.0", name: "f", type: fnT, mutable: true }]
        : []),
      { id: "n.0", name: "n", type: F64, mutable: false },
      { id: "i.0", name: "i", type: F64, mutable: true },
      { id: "v.0", name: "v", type: F64, mutable: false },
      { id: "j.0", name: "j", type: F64, mutable: true },
    ];
    const body: IrStmt[] = [
      {
        kind: "assign",
        localId: "a.0",
        value: {
          kind: "bytesIntrinsic",
          method: "slice",
          receiver: ref("a.0", bytesT),
          args: [],
          type: bytesT,
          loc,
        },
        loc,
      },
      {
        kind: "varDecl",
        localId: "n.0",
        init: {
          kind: "bytesIntrinsic",
          method: "length",
          receiver: ref("a.0", bytesT),
          args: [],
          type: F64,
          loc,
        },
        loc,
      },
      {
        kind: "for",
        init: {
          kind: "varDecl",
          localId: "i.0",
          init: num(1),
          loc,
        },
        cond: {
          kind: "bin",
          op: "<",
          left: ref("i.0", F64),
          right: ref("n.0", F64),
          type: BOOL,
          loc,
        },
        update: {
          kind: "assign",
          localId: "i.0",
          value: {
            kind: "bin",
            op: "+",
            left: ref("i.0", F64),
            right: num(1),
            type: F64,
            loc,
          },
          loc,
        },
        body: [
          {
            kind: "varDecl",
            localId: "v.0",
            init: at(ref("i.0", F64)),
            loc,
          },
          {
            kind: "varDecl",
            localId: "j.0",
            init: {
              kind: "bin",
              op: "-",
              left: ref("i.0", F64),
              right: num(1),
              type: F64,
              loc,
            },
            loc,
          },
          shiftLoop,
          {
            kind: "bytesSet",
            arr: ref("a.0", bytesT),
            index: jPlus1,
            value: ref("v.0", F64),
            moved: true,
            loc,
          },
        ],
        loc,
      },
      { kind: "return", value: ref("a.0", bytesT), loc },
    ];
    return {
      name,
      params,
      returnType: bytesT,
      locals,
      body,
      loc,
    };
  }
